/**
 * Credential vault logic (pure; storage and keyring are injected so it can be tested without a database).
 * Secrets are written only as AES-256-GCM envelopes; plaintext copies are removed only after a
 * read-back decrypt matches exactly.
 */
import { credentialAad, CredentialCryptoError, decryptCredentials, encryptCredentials, needsReencrypt, type Keyring } from "./courier-crypto";
import { secretKeysFor, splitCredentials, type CustomCourierConfig } from "./courier-config";

export interface VaultAccount {
  id: string;
  workspace_id: string;
  courier: string;
  credentials: Record<string, unknown> | null;
  config?: unknown;
  credentials_status?: string;
}
export interface SecretRow { ciphertext: string; key_id: string; field_names: string[] }

export interface VaultStore {
  getSecret(accountId: string, workspaceId: string): Promise<SecretRow | null>;
  putSecret(accountId: string, workspaceId: string, row: SecretRow): Promise<void>;
  deleteSecret(accountId: string, workspaceId: string): Promise<void>;
  updateAccount(accountId: string, workspaceId: string, patch: { credentials?: Record<string, string>; credentials_status?: string; is_active?: boolean }): Promise<void>;
}

const strMap = (o: Record<string, unknown> | null | undefined) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => typeof v === "string" && v !== "")) as Record<string, string>;
const cfgOf = (a: VaultAccount) => (a.courier === "custom" ? (a.config as CustomCourierConfig) : null);

export async function readSecrets(store: VaultStore, ring: Keyring, a: VaultAccount): Promise<Record<string, string>> {
  const row = await store.getSecret(a.id, a.workspace_id);
  if (!row) return {};
  const aad = credentialAad(a.workspace_id, a.id);
  const values = await decryptCredentials(ring, row.ciphertext, aad);
  if (needsReencrypt(ring, row.ciphertext)) {
    // Key rotation: quietly move the envelope to the current key.
    const ciphertext = await encryptCredentials(ring, values, aad);
    await store.putSecret(a.id, a.workspace_id, { ciphertext, key_id: ring.current.id, field_names: Object.keys(values).sort() });
  }
  return values;
}

/** Applies a credential edit. "" removes a field; undefined/absent keeps the saved value. */
export async function writeSecrets(store: VaultStore, ring: Keyring, a: VaultAccount, changes: Record<string, string | undefined>): Promise<string[]> {
  const current = await readSecrets(store, ring, a);
  const next = { ...current };
  for (const [k, v] of Object.entries(changes)) {
    if (v === undefined) continue;
    if (v === "") delete next[k]; else next[k] = v.trim();
  }
  const allowed = new Set(secretKeysFor(a.courier, cfgOf(a)));
  for (const k of Object.keys(next)) if (!allowed.has(k)) delete next[k];
  if (!Object.keys(next).length) {
    await store.deleteSecret(a.id, a.workspace_id);
    await store.updateAccount(a.id, a.workspace_id, { credentials_status: "none" });
    return [];
  }
  const aad = credentialAad(a.workspace_id, a.id);
  const ciphertext = await encryptCredentials(ring, next, aad);
  const field_names = Object.keys(next).sort();
  await store.putSecret(a.id, a.workspace_id, { ciphertext, key_id: ring.current.id, field_names });
  await store.updateAccount(a.id, a.workspace_id, { credentials_status: "encrypted" });
  return field_names;
}

export type MigrationResult = { status: "nothing" | "migrated"; fields: string[] } | { status: "failed"; reason: string };

/**
 * Moves plaintext secrets out of the account row. Order: encrypt → store → read back and compare →
 * only then strip plaintext. On any failure the integration is switched off and plaintext is kept
 * (server-only) so nothing is lost; the owner must re-enter the keys.
 */
export async function migratePlaintext(store: VaultStore, ring: Keyring, a: VaultAccount): Promise<MigrationResult> {
  const { secret, plain } = splitCredentials(a.courier, strMap(a.credentials), cfgOf(a));
  if (!Object.keys(secret).length) {
    // Flagged but holding only empty secret fields: strip the leftovers so the flag clears.
    if (a.credentials_status === "needs_migration" || plaintextSecretFields(a).length) {
      const existing = await store.getSecret(a.id, a.workspace_id);
      await store.updateAccount(a.id, a.workspace_id, { credentials: plain, credentials_status: existing ? "encrypted" : "none" });
    }
    return { status: "nothing", fields: [] };
  }
  try {
    const existing = await readSecrets(store, ring, a).catch((e) => { if (e instanceof CredentialCryptoError) return {}; throw e; });
    const merged = { ...existing, ...secret };
    const aad = credentialAad(a.workspace_id, a.id);
    const ciphertext = await encryptCredentials(ring, merged, aad);
    await store.putSecret(a.id, a.workspace_id, { ciphertext, key_id: ring.current.id, field_names: Object.keys(merged).sort() });
    const back = await store.getSecret(a.id, a.workspace_id);
    if (!back) throw new Error("not stored");
    const check = await decryptCredentials(ring, back.ciphertext, aad);
    for (const [k, v] of Object.entries(merged)) if (check[k] !== v) throw new Error("verify mismatch");
    await store.updateAccount(a.id, a.workspace_id, { credentials: plain, credentials_status: "encrypted" });
    return { status: "migrated", fields: Object.keys(secret).sort() };
  } catch {
    await store.updateAccount(a.id, a.workspace_id, { credentials_status: "error", is_active: false }).catch(() => undefined);
    return { status: "failed", reason: "Saved courier keys could not be secured. The courier was switched off — please re-enter its keys." };
  }
}

/** Secret field names still present (as keys, even if empty) in the plain account row. */
export function plaintextSecretFields(a: VaultAccount): string[] {
  const secretKeys = new Set(secretKeysFor(a.courier, cfgOf(a)));
  return Object.keys(a.credentials ?? {}).filter((k) => secretKeys.has(k) || LEGACY_SECRET_KEYS.has(k) || k.startsWith("header:")).sort();
}
/** Names that were ever used for secrets; never valid as plain settings for any courier. */
const LEGACY_SECRET_KEYS = new Set(["token", "apiKey", "apiPassword", "webhookSecret", "username", "password"]);

export interface VerifyReport {
  /** Secret names still sitting unencrypted in the account row (should be empty). */
  plaintextFields: string[];
  /** An encrypted envelope exists for this account. */
  encrypted: boolean;
  /** The envelope opens with the server key and is bound to this firm + account. */
  decrypts: boolean;
  /** Stored field names match the decrypted content. */
  fieldsMatch: boolean;
  /** Written with the current key (false = will be re-encrypted on next use). */
  currentKey: boolean;
  /** Secret fields this courier needs that are not saved. */
  missing: string[];
  ok: boolean;
}

/** Read-only security check of one account's credentials. Reports names and flags only, never values. */
export async function verifyAccount(store: VaultStore, ring: Keyring, a: VaultAccount): Promise<VerifyReport> {
  const plaintextFields = plaintextSecretFields(a);
  const row = await store.getSecret(a.id, a.workspace_id);
  let decrypts = false, fieldsMatch = false, names: string[] = [];
  if (row) {
    try {
      const values = await decryptCredentials(ring, row.ciphertext, credentialAad(a.workspace_id, a.id));
      decrypts = true;
      names = Object.keys(values).sort();
      fieldsMatch = JSON.stringify(names) === JSON.stringify([...row.field_names].sort());
    } catch { /* reported as decrypts=false */ }
  }
  const missing = secretKeysFor(a.courier, cfgOf(a)).filter((k) => !names.includes(k));
  const encrypted = !!row;
  const currentKey = row ? !needsReencrypt(ring, row.ciphertext) : true;
  const ok = !plaintextFields.length && (!encrypted || (decrypts && fieldsMatch));
  return { plaintextFields, encrypted, decrypts, fieldsMatch, currentKey, missing, ok };
}

/** What the browser may see about credentials: field names and "saved" flags, never values. */
export function credentialSummary(a: VaultAccount, secretRow: Pick<SecretRow, "field_names"> | null) {
  const secretKeys = secretKeysFor(a.courier, cfgOf(a));
  const saved = new Set(secretRow?.field_names ?? []);
  const plain = splitCredentials(a.courier, strMap(a.credentials), cfgOf(a)).plain;
  return {
    secretFields: secretKeys.map((k) => ({ key: k, saved: saved.has(k), preview: saved.has(k) ? "•••••• saved" : "" })),
    settings: plain,
  };
}
