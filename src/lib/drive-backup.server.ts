/**
 * Automatic Google Drive backups (server only). One Google connection per firm.
 *
 * The app asks Google for `drive.file` only: it can see and change the files it created itself, nothing else in the Drive.
 * The Google refresh token is stored encrypted (same key as the courier credentials) and never reaches the browser.
 * The database builds the whole file in one snapshot and this code only passes the bytes on, so a run stays small enough for Cloudflare's
 * limits (CPU time, 50 requests) however many bills the firm has.
 */
import { decryptCredentials, encryptCredentials, type Keyring } from "./courier-crypto";
import { serverKeyring } from "./courier-secrets.server";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const CALLBACK_PATH = "/api/public/google-drive/callback";
const SITE = "https://www.hbpos.click";
const RETURN_TO = new Set([SITE, "https://hbpos.click"]);
const FOLDER_NAME = "HB POS Backups";
const MAX_BYTES = 90 * 1024 * 1024; // the server has 128 MB of memory
const STATE_AAD = "google-drive:connect";
const STATE_MINUTES = 15;

type Admin = any;
type Fetch = typeof fetch;
export interface DriveDeps { admin: Admin; fetch?: Fetch; ring?: Keyring }
export interface DriveRow {
  workspace_id: string; connected_by: string; google_email: string; token_ciphertext: string; folder_id: string | null;
  frequency: string; run_hour: number; weekday: number; month_day: number; keep_count: number;
  next_run_at: string | null; last_run_at: string | null; last_ok_at: string | null; last_error: string | null; needs_reconnect: boolean;
}

/** A problem that can be shown to the shop as it is. `reconnect`: only connecting the Drive again can fix it. */
export class DriveError extends Error {
  reconnect: boolean;
  constructor(message: string, reconnect = false) { super(message); this.name = "DriveError"; this.reconnect = reconnect; }
}

export function googleClient(): { id: string; secret: string } | null {
  const id = process.env["GOOGLE_DRIVE_CLIENT_ID"], secret = process.env["GOOGLE_DRIVE_CLIENT_SECRET"];
  return id && secret ? { id, secret } : null;
}
const needClient = () => { const c = googleClient(); if (!c) throw new DriveError("Google Drive is not set up on the server yet"); return c; };
/** One fixed address, because Google accepts only the exact address saved in the Google project. */
const redirectUri = () => (process.env["GOOGLE_DRIVE_REDIRECT_ORIGIN"] || SITE) + CALLBACK_PATH;
const tokenAad = (ws: string) => `google-drive:${ws}`;

// ------------------------------------------------------------------ connecting
export async function connectUrl(ws: string, userId: string, origin: string, ring = serverKeyring()) {
  const client = needClient();
  const back = RETURN_TO.has(origin) || origin === process.env["GOOGLE_DRIVE_REDIRECT_ORIGIN"] ? origin : SITE;
  const state = await encryptCredentials(ring, { ws, uid: userId, back, exp: String(Date.now() + STATE_MINUTES * 60_000) }, STATE_AAD);
  // consent + offline: Google then always returns a refresh token.
  const q = new URLSearchParams({ client_id: client.id, redirect_uri: redirectUri(), response_type: "code", scope: DRIVE_SCOPE, access_type: "offline", prompt: "consent", state });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

/** Google sends the browser here after the person presses Allow. Returns the page to go back to. */
export async function finishConnect(params: URLSearchParams, { admin, fetch: f = fetch, ring = serverKeyring() }: DriveDeps): Promise<string> {
  let back = SITE;
  const page = (result: string) => `${back}/pos-settings?drive=${result}`;
  let st: Record<string, string>;
  try { st = await decryptCredentials(ring, params.get("state") ?? "", STATE_AAD); } catch { return page("expired"); }
  back = st["back"] || SITE;
  if (!(Number(st["exp"]) > Date.now())) return page("expired");
  const code = params.get("code");
  if (!code) return page("cancelled");
  const { ws, uid } = st as { ws: string; uid: string };
  const { data: allowed } = await admin.rpc("pos_drive_may_backup", { _uid: uid, _ws: ws });
  if (allowed !== true) return page("denied");
  const client = needClient();
  const res = await f("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ code, client_id: client.id, client_secret: client.secret, redirect_uri: redirectUri(), grant_type: "authorization_code" }) });
  const tok = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; scope?: string; error?: string };
  if (!res.ok || !tok.access_token || !tok.refresh_token) { console.error("google-drive: code exchange failed", res.status, tok.error); return page("failed"); }
  // Google lets the person untick the Drive permission and still continue.
  if (!(tok.scope ?? "").split(" ").includes(DRIVE_SCOPE)) return page("noaccess");
  const about = await f("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)", { headers: { Authorization: `Bearer ${tok.access_token}` } });
  if (!about.ok) { console.error("google-drive: about failed", about.status, (await about.text()).slice(0, 300)); return page("failed"); }
  const email = ((await about.json()) as { user?: { emailAddress?: string } }).user?.emailAddress ?? "";
  const token_ciphertext = await encryptCredentials(ring, { refresh_token: tok.refresh_token }, tokenAad(ws));
  const { error } = await admin.from("pos_drive_backup").upsert({ workspace_id: ws, connected_by: uid, google_email: email, token_ciphertext, needs_reconnect: false, last_error: null });
  if (error) { console.error("google-drive: could not save the connection", error); return page("failed"); }
  return page("connected");
}

export async function disconnect(ws: string, { admin, fetch: f = fetch, ring = serverKeyring() }: DriveDeps) {
  const { data: row } = await admin.from("pos_drive_backup").select("google_email, token_ciphertext").eq("workspace_id", ws).maybeSingle();
  if (!row) return;
  const { error } = await admin.from("pos_drive_backup").delete().eq("workspace_id", ws);
  if (error) throw new DriveError("Could not disconnect. Please try again.");
  // Google drops ALL of this app's access for the account at once, so keep it while another firm still uses the same account.
  const { data: others, error: othersError } = await admin.from("pos_drive_backup").select("workspace_id").eq("google_email", row.google_email).limit(1);
  if (othersError || others?.length) return;
  try {
    const { refresh_token } = await decryptCredentials(ring, row.token_ciphertext, tokenAad(ws));
    await f("https://oauth2.googleapis.com/revoke", { method: "POST", body: new URLSearchParams({ token: refresh_token! }) });
  } catch (e) { console.error("google-drive: revoke failed", e); }
}

// ------------------------------------------------------------------ one backup
async function accessToken(row: DriveRow, f: Fetch, ring: Keyring) {
  const client = needClient();
  let refresh: string;
  try { refresh = (await decryptCredentials(ring, row.token_ciphertext, tokenAad(row.workspace_id)))["refresh_token"]!; }
  catch { throw new DriveError("The saved Google connection could not be opened. Connect Google Drive again.", true); }
  const res = await f("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, refresh_token: refresh, grant_type: "refresh_token" }) });
  const t = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (t.error === "invalid_grant") throw new DriveError("Google Drive access has ended. Connect Google Drive again.", true);
  if (!res.ok || !t.access_token) { console.error("google-drive: token refresh failed", res.status, t.error); throw new DriveError("Google did not answer. It will be tried again."); }
  return t.access_token;
}

async function driveFailure(res: Response, what: string): Promise<DriveError> {
  const text = (await res.text().catch(() => "")).slice(0, 2000);
  console.error(`google-drive: ${what} failed`, res.status, text.slice(0, 300));
  if (/storageQuotaExceeded/.test(text)) return new DriveError("Your Google Drive is full. Free some space in it.");
  if (/accessNotConfigured|SERVICE_DISABLED/.test(text)) return new DriveError("The Google Drive API is not switched on in the Google project.");
  return new DriveError(`Google Drive did not accept the backup (${what}). It will be tried again.`);
}

const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

/** Pakistan time, e.g. "HBPOS-Karachi Shop-2026-12-31-0200.json". */
export function backupFileName(firm: string, at: Date) {
  const pk = new Date(at.getTime() + 5 * 3_600_000).toISOString();
  const clean = firm.replace(/[^\p{L}\p{N} _-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  return `HBPOS-${clean ? clean + "-" : ""}${pk.slice(0, 10)}-${pk.slice(11, 16).replace(":", "")}.json`;
}

/** Reads the finished file from the database as raw bytes: parsing it here would cost more CPU time than Cloudflare allows. */
async function readBackup(ws: string, f: Fetch): Promise<ArrayBuffer> {
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"]!;
  const res = await f(`${process.env["SUPABASE_URL"]}/rest/v1/rpc/pos_backup_json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, ...(key.startsWith("sb_") ? {} : { Authorization: `Bearer ${key}` }) },
    body: JSON.stringify({ _ws: ws }),
  });
  if (!res.ok) { console.error("google-drive: reading the backup failed", res.status, (await res.text()).slice(0, 300)); throw new DriveError("The shop data could not be read. It will be tried again."); }
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) throw new DriveError("The backup is too large for automatic upload. Contact support.");
  const head = new TextDecoder().decode(bytes.slice(0, 60)), end = new TextDecoder().decode(bytes.slice(-1));
  if (!head.includes('"app":"hb-pos"') || end !== "}") throw new DriveError("The backup file was not complete. It will be tried again.");
  return bytes;
}

async function backupFolder(row: DriveRow, auth: Record<string, string>, f: Fetch, admin: Admin): Promise<string> {
  if (row.folder_id) {
    const r = await f(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(row.folder_id)}?fields=id,trashed`, { headers: auth });
    if (r.ok) { if (!((await r.json()) as { trashed?: boolean }).trashed) return row.folder_id; }
    else if (r.status !== 404) throw await driveFailure(r, "folder");
  }
  const r = await f("https://www.googleapis.com/drive/v3/files?fields=id", { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ name: FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" }) });
  if (!r.ok) throw await driveFailure(r, "folder");
  const id = ((await r.json()) as { id: string }).id;
  await admin.from("pos_drive_backup").update({ folder_id: id }).eq("workspace_id", row.workspace_id);
  return id;
}

/** Moves this firm's oldest files to the Drive bin (Google keeps them there 30 days). Only files this app made for this firm. */
async function trimOld(row: DriveRow, folder: string, auth: Record<string, string>, f: Fetch) {
  if (!row.keep_count) return;
  const query = `'${q(folder)}' in parents and trashed = false and appProperties has { key='hbposFirm' and value='${q(row.workspace_id)}' }`;
  const r = await f(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q: query, orderBy: "createdTime desc", pageSize: "1000", fields: "files(id)" })}`, { headers: auth });
  if (!r.ok) { console.error("google-drive: listing old backups failed", r.status); return; }
  const old = ((await r.json()) as { files?: { id: string }[] }).files?.slice(row.keep_count) ?? [];
  // A few per run: after the limit is lowered the rest go on the following runs.
  for (const x of old.slice(-20)) {
    const d = await f(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(x.id)}?fields=id`, { method: "PATCH", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) });
    if (!d.ok) { console.error("google-drive: removing an old backup failed", d.status); return; }
  }
}

/** Makes one backup and records the result. Never throws: the answer says whether it worked. */
export async function runBackup(row: DriveRow, { admin, fetch: f = fetch, ring }: DriveDeps): Promise<{ ok: true; file: string } | { ok: false; error: string }> {
  const { data: firm } = await admin.from("workspace_settings").select("business_name").eq("workspace_id", row.workspace_id).maybeSingle();
  const file = backupFileName(firm?.business_name ?? "", new Date());
  const finish = async (ok: boolean, error: string | null, reconnect = false) => {
    const { error: e } = await admin.rpc("pos_drive_finish", { _ws: row.workspace_id, _ok: ok, _file: file, _error: error, _reconnect: reconnect, _actor: row.connected_by });
    if (e) console.error("google-drive: could not record the result", e);
  };
  try {
    const auth = { Authorization: `Bearer ${await accessToken(row, f, ring ?? serverKeyring())}` };
    const folder = await backupFolder(row, auth, f, admin);
    const bytes = await readBackup(row.workspace_id, f);
    const start = await f("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json", "X-Upload-Content-Type": "application/json", "X-Upload-Content-Length": String(bytes.byteLength) },
      body: JSON.stringify({ name: file, parents: [folder], mimeType: "application/json", appProperties: { hbposFirm: row.workspace_id } }),
    });
    const put = start.headers.get("location");
    if (!start.ok || !put) throw await driveFailure(start, "upload");
    const done = await f(put, { method: "PUT", headers: { "Content-Type": "application/json" }, body: bytes });
    if (!done.ok) throw await driveFailure(done, "upload");
    const saved = (await done.json()) as { size?: string };
    if (Number(saved.size) !== bytes.byteLength) throw new DriveError("Google Drive saved an incomplete file. It will be tried again.");
    await finish(true, null);
    await trimOld(row, folder, auth, f).catch((e) => console.error("google-drive: trim failed", e));
    return { ok: true, file };
  } catch (e) {
    if (!(e instanceof DriveError)) console.error("google-drive: backup failed", e);
    const error = e instanceof DriveError ? e.message : "The backup failed. It will be tried again.";
    await finish(false, error, e instanceof DriveError && e.reconnect);
    return { ok: false, error };
  }
}

/** Called by the Cloudflare timer. One firm per tick keeps every run inside the free plan's limits; the next tick takes the next firm. */
export async function runDueBackup(deps: DriveDeps) {
  if (!googleClient()) return null;
  const { data, error } = await deps.admin.rpc("pos_drive_claim");
  if (error) { if (error.code !== "PGRST202") console.error("google-drive: could not look for due backups", error); return null; } // PGRST202: database update not applied yet
  const row = (data as DriveRow[] | null)?.[0];
  return row ? runBackup(row, deps) : null;
}
