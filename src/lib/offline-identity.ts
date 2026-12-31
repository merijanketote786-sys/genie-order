/**
 * H4: who a queued offline operation belongs to, and the pure rules for replaying it.
 * No imports, so every rule is testable on its own.
 *
 * A record is bound at enqueue time to the signed-in user, the firm (workspace) and the store. Replay is allowed only when the
 * live session matches that identity exactly. Anything missing or unverifiable is HELD (never sent, never deleted, never re-owned).
 */

export const OUTBOX_VERSION = 2;

export type OutboxKind = "posDoc" | "purchase" | "purchaseOrder" | "salesReturn" | "unlinkedReturn" | "raw";

/** Who made the entry. Set once when the entry is queued; never changed afterwards. */
export type Owner = Readonly<{
  userId: string;
  workspaceId: string;
  /** The exact store this entry will be sent to. Always a concrete id, resolved while online; there is no symbolic "default store". */
  storeId: string;
  enqueuedAt: string;
}>;

export type OutboxRecord = {
  v: 2;
  id: string;
  kind: OutboxKind;
  label: string;
  number: string;
  /** The server-side idempotency key. Required for typed kinds; raw kinds carry theirs inside the request when they have one. */
  clientRef: string | null;
  owner: Owner;
  /** Same as owner.enqueuedAt (kept for the screens that list entries). */
  createdAt: string;
  /** Same as owner.storeId. */
  storeId: string;
  data: Record<string, unknown>;
  /** kind "raw": the exact server request (secret-free), replayed with a fresh sign-in token. */
  raw?: { url: string; body: string; headers: Record<string, string> };
  /** Count of server REFUSALS (not network failures). Drives the backoff. */
  attempts: number;
  nextAttemptAt: number | null;
  lastAttemptAt?: number;
  error?: string;
  errorKind?: "rejected" | "identity";
  /** "<userId>|<workspaceId>" the server refused this entry for. Held until a different identity is current. */
  rejectedFor?: string;
};

/** The only fields that may change after an entry is queued. Everything else (owner, data, clientRef…) is immutable. */
export const MUTABLE_FIELDS = ["attempts", "nextAttemptAt", "lastAttemptAt", "error", "errorKind", "rejectedFor"] as const;
export type RecordPatch = Partial<Pick<OutboxRecord, (typeof MUTABLE_FIELDS)[number]>>;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

export function validOwner(o: unknown): o is Owner {
  if (!o || typeof o !== "object") return false;
  const x = o as Record<string, unknown>;
  return nonEmpty(x.userId) && nonEmpty(x.workspaceId) && nonEmpty(x.storeId) && nonEmpty(x.enqueuedAt);
}

export class IdentityUnavailableError extends Error {
  constructor() {
    super("This device has not confirmed your firm yet. Connect to the internet and open POS once, then you can save offline.");
    this.name = "IdentityUnavailableError";
  }
}

export class StoreUnavailableError extends Error {
  constructor(why = "This device has not confirmed which store you use yet. Connect to the internet and open POS once, then you can save offline.") {
    super(why);
    this.name = "StoreUnavailableError";
  }
}

/** What this device last learned from the server (online) about the user's stores. */
export type StoreFacts = { defaultStoreId: string | null; stores: string[] };

/**
 * Picks the ONE concrete store an offline entry is bound to. Pure.
 * - a store was chosen: it must be in the server-confirmed allowed list, otherwise refuse (never fall back to another store);
 * - nothing chosen: the user's server-resolved default store, which must also be in the allowed list;
 * - nothing confirmed: refuse. The result is stored; replay never resolves a default again.
 */
export function resolveQueueStore(requested: string | null, facts: StoreFacts | null): string {
  if (!facts || !Array.isArray(facts.stores) || facts.stores.length === 0) throw new StoreUnavailableError();
  const ok = (id: string) => facts.stores.some((s) => s.toLowerCase() === id.toLowerCase());
  if (nonEmpty(requested)) {
    if (!ok(requested)) throw new StoreUnavailableError("You are not allowed to use the selected store, or this device has not confirmed it yet. Nothing was saved. Connect to the internet and try again.");
    return requested;
  }
  if (!nonEmpty(facts.defaultStoreId) || !ok(facts.defaultStoreId)) throw new StoreUnavailableError();
  return facts.defaultStoreId;
}

/** Builds the immutable owner. Throws (so nothing is queued) when the user or firm is unknown. */
export function buildOwner(i: { userId: string | null; workspaceId: string | null; storeId: string | null; now: number }): Owner {
  if (!nonEmpty(i.userId) || !nonEmpty(i.workspaceId)) throw new IdentityUnavailableError();
  if (!nonEmpty(i.storeId)) throw new StoreUnavailableError();
  return Object.freeze({ userId: i.userId, workspaceId: i.workspaceId, storeId: i.storeId, enqueuedAt: new Date(i.now).toISOString() });
}

/** Applies a patch to a stored record, ignoring every field that is not mutable. Owner, data and clientRef can never change. */
export function applyPatch(rec: OutboxRecord, patch: RecordPatch): OutboxRecord {
  const next: OutboxRecord = { ...rec };
  for (const k of MUTABLE_FIELDS) if (k in patch) (next as Record<string, unknown>)[k] = (patch as Record<string, unknown>)[k];
  return next;
}

// ---------------- replay decision ----------------
export type Current = { userId: string | null; workspaceId: string | null };
export type HoldReason = "identity-missing" | "no-session" | "other-user" | "workspace-unknown" | "other-workspace" | "identity-rejected";
export type Verdict = { action: "send" } | { action: "wait"; until: number } | { action: "hold"; reason: HoldReason };

export function replayVerdict(rec: OutboxRecord, cur: Current, opts: { now: number; manual?: boolean }): Verdict {
  if (!validOwner(rec.owner)) return { action: "hold", reason: "identity-missing" };
  if (!nonEmpty(cur.userId)) return { action: "hold", reason: "no-session" };
  if (cur.userId !== rec.owner.userId) return { action: "hold", reason: "other-user" };
  if (!nonEmpty(cur.workspaceId)) return { action: "hold", reason: "workspace-unknown" };
  if (cur.workspaceId !== rec.owner.workspaceId) return { action: "hold", reason: "other-workspace" };
  if (rec.rejectedFor && rec.rejectedFor === `${cur.userId}|${cur.workspaceId}`) return { action: "hold", reason: "identity-rejected" };
  if (!opts.manual && rec.nextAttemptAt && rec.nextAttemptAt > opts.now) return { action: "wait", until: rec.nextAttemptAt };
  return { action: "send" };
}

export const HOLD_TEXT: Record<HoldReason, string> = {
  "identity-missing": "This entry has no verified owner, so it is held and will not be sent.",
  "no-session": "Sign in to send this entry.",
  "other-user": "This entry belongs to another account and is held on this device.",
  "workspace-unknown": "Connect to the internet so your firm can be confirmed. Held until then.",
  "other-workspace": "Made in a different firm. Held: switch back to that firm to send it.",
  "identity-rejected": "The server refused to send this entry for the current account or firm. Held until the original account and firm are active.",
};

// ---------------- retry timing ----------------
export const RETRY_FIRST_MS = 60_000;
export const RETRY_CAP_MS = 15 * 60_000;
/** attempts = number of server refusals so far (>= 1). 1 min, 2, 4, 8, then 15 min for good. */
export function retryDelayMs(attempts: number): number {
  const n = Math.max(1, Math.floor(attempts));
  return Math.min(RETRY_CAP_MS, RETRY_FIRST_MS * 2 ** (n - 1));
}

export const IDENTITY_ERROR_PREFIX = "IDENTITY_MISMATCH";
export const isIdentityError = (e: unknown) => /IDENTITY_MISMATCH/.test(e instanceof Error ? e.message : String(e ?? ""));

// ---------------- secrets ----------------
/** Keys that must never be written to the device: manager / manufacturing / firm PINs, passwords, tokens. */
export const SENSITIVE_KEY = /^(manager_?pin|mfg_?pin|manufactur\w*_?pin|firm_?pin|pin|password|passwd|new_?password|access_?token|refresh_?token|id_?token|token|authorization|secret|api_?key|service_?role\w*)$/i;

type Json = unknown;
const looksJson = (s: string) => { const t = s.trimStart(); return t.startsWith("{") || t.startsWith("["); };

/**
 * Deep-removes sensitive keys. Handles nested objects and arrays, JSON strings (a stored request body), and the compact object
 * encoding the server-function client uses on the wire ({"p":{"k":[names…],"v":[values…]}}). Returns a copy; the input is untouched.
 */
export function scrubSecrets<T>(value: T): { value: T; removed: number } {
  let removed = 0;
  const walk = (v: Json, depth: number): Json => {
    if (depth > 40) return v;
    if (typeof v === "string") {
      if (!looksJson(v)) return v;
      try {
        const parsed = JSON.parse(v);
        const before = removed;
        const clean = walk(parsed, depth + 1);
        return removed > before ? JSON.stringify(clean) : v;
      } catch { return v; }
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    if (v && typeof v === "object") {
      const o = v as Record<string, Json>;
      const out: Record<string, Json> = {};
      const k = o.k, vals = o.v;
      const pairs = Array.isArray(k) && Array.isArray(vals) && k.length === vals.length && k.every((x) => typeof x === "string");
      for (const [key, val] of Object.entries(o)) {
        if (SENSITIVE_KEY.test(key)) { removed++; continue; }
        if (pairs && (key === "k" || key === "v")) continue;
        out[key] = walk(val, depth + 1);
      }
      if (pairs) {
        const keys: string[] = [], values: Json[] = [];
        (k as string[]).forEach((name, i) => {
          if (SENSITIVE_KEY.test(name)) { removed++; return; }
          keys.push(name); values.push(walk((vals as Json[])[i], depth + 1));
        });
        out.k = keys; out.v = values;
      }
      return out;
    }
    return v;
  };
  const clean = walk(value, 0) as T;
  return { value: clean, removed };
}

export const hasSecrets = (value: unknown) => scrubSecrets(value).removed > 0;

// ---------------- legacy (untagged) records ----------------
export type LegacyEnvelope = { kind: "legacy"; id: string; original: unknown; migratedAt: string };

/** Stable id for an untagged record: its own id when it has one, otherwise a hash of its content (so re-running a migration never duplicates it). */
export function legacyId(item: unknown, index: number): string {
  const id = item && typeof item === "object" ? (item as Record<string, unknown>).id : undefined;
  if (nonEmpty(id)) return id;
  const s = JSON.stringify(item) ?? "";
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `anon-${index}-${(h >>> 0).toString(16)}`;
}
