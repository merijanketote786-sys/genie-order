/**
 * Authenticated encryption for courier credentials (AES-256-GCM, WebCrypto — works in Workers and tests).
 * Pure: the caller supplies the keyring; key material never touches the database or the browser.
 *
 * Envelope format: "v1.<keyId>.<iv base64url>.<ciphertext+tag base64url>"
 * The additional authenticated data (AAD) binds a ciphertext to one firm + courier account, so a copied
 * envelope cannot be decrypted under another account or firm.
 */

export interface KeyringEntry { id: string; secret: string }
export interface Keyring { current: KeyringEntry; previous?: KeyringEntry }

export class CredentialCryptoError extends Error {
  constructor(message: string) { super(message); this.name = "CredentialCryptoError"; }
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const KEY_ID = /^[a-z0-9_-]{1,16}$/i;

function b64url(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s: string) {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function aesKey(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < 32) throw new CredentialCryptoError("Credential encryption key is not configured");
  // HKDF turns the stored secret into a dedicated 256-bit AES key.
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("hbpos-courier-credentials"), info: enc.encode("aes-256-gcm/v1") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

export function credentialAad(workspaceId: string, accountId: string) {
  return `courier:${workspaceId}:${accountId}`;
}

export async function encryptCredentials(ring: Keyring, values: Record<string, string>, aad: string): Promise<string> {
  if (!KEY_ID.test(ring.current.id)) throw new CredentialCryptoError("Invalid encryption key id");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(ring.current.secret);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, enc.encode(JSON.stringify(values))));
  return `v1.${ring.current.id}.${b64url(iv)}.${b64url(ct)}`;
}

export function envelopeKeyId(envelope: string): string | null {
  const p = envelope.split(".");
  return p.length === 4 && p[0] === "v1" ? p[1]! : null;
}

/** Decrypts with the matching key from the ring. Errors never include key material or plaintext. */
export async function decryptCredentials(ring: Keyring, envelope: string, aad: string): Promise<Record<string, string>> {
  const p = envelope.split(".");
  if (p.length !== 4 || p[0] !== "v1") throw new CredentialCryptoError("Saved credentials are in an unknown format");
  const entry = [ring.current, ring.previous].find((k) => k && k.id === p[1]);
  if (!entry) throw new CredentialCryptoError("Saved credentials use an encryption key that is no longer available");
  try {
    const key = await aesKey(entry.secret);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64url(p[2]!), additionalData: enc.encode(aad) }, key, unb64url(p[3]!));
    const obj = JSON.parse(dec.decode(pt));
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("shape");
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj)) if (typeof v === "string") out[k] = v;
    return out;
  } catch {
    throw new CredentialCryptoError("Saved credentials could not be decrypted");
  }
}

/** True when an envelope was written with an older key and should be re-encrypted. */
export function needsReencrypt(ring: Keyring, envelope: string) {
  return envelopeKeyId(envelope) !== ring.current.id;
}

/** Replaces every occurrence of the given secret values in text (for safe logs/errors). */
export function redactSecrets(text: string, secrets: (string | undefined | null)[]): string {
  let out = text;
  for (const s of secrets) {
    if (!s || s.length < 4) continue;
    out = out.split(s).join("[redacted]");
  }
  return out;
}
