/** Server-only wiring of the credential vault to the database and the server-side key. */
import { CredentialCryptoError, type Keyring } from "./courier-crypto";
import { migratePlaintext, readSecrets, verifyAccount, writeSecrets, type VaultAccount, type VaultStore } from "./courier-vault";

type Admin = any;

/** Keyring from server secrets. COURIER_CREDENTIALS_KEY_PREVIOUS (optional) allows key rotation. */
export function serverKeyring(): Keyring {
  const cur = process.env["COURIER_CREDENTIALS_KEY"];
  if (!cur) throw new CredentialCryptoError("Credential encryption key is not configured");
  const ring: Keyring = { current: { id: process.env["COURIER_CREDENTIALS_KEY_ID"] || "k1", secret: cur } };
  const prev = process.env["COURIER_CREDENTIALS_KEY_PREVIOUS"];
  if (prev) ring.previous = { id: process.env["COURIER_CREDENTIALS_KEY_PREVIOUS_ID"] || "k0", secret: prev };
  return ring;
}

export function dbStore(a: Admin, userId: string | null = null): VaultStore {
  return {
    async getSecret(id, ws) {
      const { data, error } = await a.from("pos_courier_secrets").select("ciphertext, key_id, field_names").eq("account_id", id).eq("workspace_id", ws).maybeSingle();
      if (error) throw new Error("Could not read saved credentials");
      return data ?? null;
    },
    async putSecret(id, ws, row) {
      const { error } = await a.from("pos_courier_secrets").upsert({ account_id: id, workspace_id: ws, ...row, updated_at: new Date().toISOString(), updated_by: userId });
      if (error) throw new Error("Could not save credentials");
    },
    async deleteSecret(id, ws) { await a.from("pos_courier_secrets").delete().eq("account_id", id).eq("workspace_id", ws); },
    async updateAccount(id, ws, patch) {
      const { error } = await a.from("pos_courier_accounts").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).eq("workspace_id", ws);
      if (error) throw new Error("Could not update courier account");
    },
  };
}

/** Full credentials (plain settings + decrypted secrets) for server-side courier calls only. */
export async function credentialsFor(a: Admin, acc: VaultAccount): Promise<Record<string, string>> {
  if (acc.credentials_status === "needs_migration") await migratePlaintext(dbStore(a), serverKeyring(), acc);
  const { data: fresh } = await a.from("pos_courier_accounts").select("credentials, credentials_status").eq("id", acc.id).eq("workspace_id", acc.workspace_id).maybeSingle();
  if (fresh?.credentials_status === "error") throw new Error("This courier's saved keys could not be secured. Enter them again in Shipments (Couriers, or ConfirmFlow → Setup).");
  const plain = Object.fromEntries(Object.entries(fresh?.credentials ?? {}).filter(([, v]) => typeof v === "string")) as Record<string, string>;
  const secrets = await readSecrets(dbStore(a), serverKeyring(), acc).catch(() => { throw new Error("Saved courier keys could not be unlocked. Enter them again in Shipments (Couriers, or ConfirmFlow → Setup)."); });
  return { ...plain, ...secrets };
}

export async function saveSecrets(a: Admin, userId: string, acc: VaultAccount, changes: Record<string, string | undefined>) {
  return writeSecrets(dbStore(a, userId), serverKeyring(), acc, changes);
}

export async function migrateAccount(a: Admin, acc: VaultAccount) {
  return migratePlaintext(dbStore(a), serverKeyring(), acc);
}

/** Read-only verification (no re-encryption, no writes). */
export async function verifyStored(a: Admin, acc: VaultAccount) {
  return verifyAccount(dbStore(a), serverKeyring(), acc);
}
