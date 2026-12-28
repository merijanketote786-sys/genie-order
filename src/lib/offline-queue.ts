/**
 * H4: the outbox engine (enqueue, replay, backoff, holds) with every outside dependency injected, so the rules are testable
 * without a browser, a server or the real server functions. src/lib/offline-sync.ts wires the real ones.
 */
import { createPinVault, scrubPins, splitPin } from "@/lib/offline-pin";
import {
  buildOwner, hasSecrets, isIdentityError, isUuid, replayVerdict, resolveQueueStore, retryDelayMs, scrubSecrets,
  type HoldReason, type OutboxKind, type OutboxRecord, type Owner, type StoreFacts,
} from "@/lib/offline-identity";
import type { OutboxStore } from "@/lib/offline-outbox-store";

export type TypedKind = Exclude<OutboxKind, "raw">;
export const TYPED_KINDS: TypedKind[] = ["posDoc", "purchase", "purchaseOrder", "salesReturn", "unlinkedReturn"];

// ---------------- cross-tab mutex ----------------
type LockManagerLike = { request(name: string, opts: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<unknown>): Promise<unknown> };
export function createLockRunner(locks: LockManagerLike | undefined | null) {
  return {
    /** false = this browser has no Web Locks: replay is switched off (queuing still works, every record has its own key). */
    available: !!locks && typeof locks.request === "function",
    async run<T>(name: string, fn: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }> {
      if (!locks) return { ran: false };
      let out: { ran: true; value: T } | { ran: false } = { ran: false };
      await locks.request(name, { ifAvailable: true }, async (lock) => {
        if (!lock) return; // another tab is already syncing
        out = { ran: true, value: await fn() };
      });
      return out;
    },
  };
}
export type LockRunner = ReturnType<typeof createLockRunner>;

export type SendCtx = { expectUser: string; expectWs: string; store: string; pin: string | null };
export type FlushResult = { sent: number; failed: number; held: number; skipped?: "offline" | "no-locks" | "busy" | "no-session" | "network" | "identity-unavailable" | "session-changed" };

export type EngineDeps = {
  store: OutboxStore;
  lock: LockRunner;
  now(): number;
  isOnline(): boolean;
  newId(): string;
  isNetworkError(e: unknown): boolean;
  /** Who is signed in on this device right now (local, works offline). Used only to stamp new entries. */
  localUserId(): Promise<string | null>;
  /** The firm this device last confirmed for that user while online. */
  cachedWorkspace(userId: string): string | null;
  /** The user's server-confirmed default store and allowed stores, as last learned online. Null = never confirmed. */
  storeFacts(userId: string): StoreFacts | null;
  /** Who is signed in with a LIVE session (null = signed out). Used to decide replay. */
  sessionUserId(): Promise<string | null>;
  /** The server's own answer: who the token belongs to and which firm that user is in right now. Throws a network error when offline. */
  liveIdentity(): Promise<{ userId: string; workspaceId: string }>;
  /** Performs the real request for one record. Must not queue anything itself. */
  send(rec: OutboxRecord, ctx: SendCtx): Promise<unknown>;
  changed(): void;
  nextNumber(): string;
};

export function createEngine(deps: EngineDeps) {
  const vault = createPinVault();

  /** `requested` = the store the user has selected (null = none, use their default). Resolved to ONE concrete, server-confirmed store id now; replay never picks a default. */
  async function ownerFor(requested: string | null): Promise<Owner> {
    const userId = await deps.localUserId();
    const workspaceId = userId ? deps.cachedWorkspace(userId) : null;
    if (!userId || !workspaceId) return buildOwner({ userId, workspaceId, storeId: null, now: deps.now() }); // throws IdentityUnavailableError
    const storeId = resolveQueueStore(requested, deps.storeFacts(userId));
    return buildOwner({ userId, workspaceId, storeId, now: deps.now() });
  }

  /** Queues a typed save. The identity is captured HERE, at enqueue time. Throws (nothing queued) when it cannot be established. */
  async function enqueueTyped(kind: TypedKind, data: Record<string, unknown>, opts: { label: string; numberField?: string; storeId: string | null }): Promise<{ queued: true; number: string; id: string }> {
    const { safe, pin } = splitPin(data);
    const clean = scrubSecrets(safe).value as Record<string, unknown>; // nested PIN / password / token fields never reach the disk
    const clientRef = clean.clientRef;
    if (!isUuid(clientRef)) throw new Error("This entry has no idempotency reference, so it cannot be saved offline safely.");
    const owner = await ownerFor(opts.storeId);
    const number = opts.numberField && typeof clean[opts.numberField] === "string" && clean[opts.numberField] ? String(clean[opts.numberField]) : deps.nextNumber();
    const payload = opts.numberField ? { ...clean, [opts.numberField]: number } : clean;
    const id = deps.newId();
    const rec: OutboxRecord = { v: 2, id, kind, label: opts.label, number, clientRef, owner, createdAt: owner.enqueuedAt, storeId: owner.storeId, data: payload, attempts: 0, nextAttemptAt: null };
    await deps.store.add(rec);
    vault.hold(id, pin); // memory only
    deps.changed();
    return { queued: true, number, id };
  }

  /** Queues an allow-listed raw request. Refused outright when the request carries any PIN, password or token. */
  async function enqueueRaw(r: { url: string; body: string; headers: Record<string, string>; label: string; storeId: string | null }): Promise<{ queued: true; number: string; id: string }> {
    // The sign-in token and cookies are never stored (replay attaches a fresh token). Anything else secret in the request means: do not queue it.
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.headers)) if (!/^(authorization|cookie|x-pos-replay|x-pos-expect-.*)$/i.test(k)) headers[k] = v;
    if (hasSecrets(r.body) || hasSecrets(headers)) throw new Error("This action needs internet (it carries a PIN and cannot be saved offline).");
    const owner = await ownerFor(r.storeId);
    const number = deps.nextNumber();
    const id = deps.newId();
    const rec: OutboxRecord = { v: 2, id, kind: "raw", label: r.label, number, clientRef: null, owner, createdAt: owner.enqueuedAt, storeId: owner.storeId, data: {}, raw: { url: r.url, body: r.body, headers }, attempts: 0, nextAttemptAt: null };
    await deps.store.add(rec);
    deps.changed();
    return { queued: true, number, id };
  }

  async function doFlush(opts: { manual: boolean; onlyId?: string }): Promise<FlushResult> {
    const res: FlushResult = { sent: 0, failed: 0, held: 0 };
    const userId = await deps.sessionUserId();
    if (!userId) return { ...res, skipped: "no-session" };
    const mine = (await deps.store.list()).filter((r) => r.owner?.userId === userId && (!opts.onlyId || r.id === opts.onlyId));
    if (!mine.length) return res;
    let live: { userId: string; workspaceId: string };
    try { live = await deps.liveIdentity(); } catch (e) { return { ...res, skipped: deps.isNetworkError(e) ? "network" : "identity-unavailable" }; }
    if (live.userId !== userId) return { ...res, skipped: "session-changed" };
    for (const rec of mine) {
      const v = replayVerdict(rec, { userId: live.userId, workspaceId: live.workspaceId }, { now: deps.now(), manual: opts.manual });
      if (v.action === "hold") { res.held++; continue; }
      if (v.action === "wait") continue;
      if ((await deps.sessionUserId()) !== userId) return { ...res, skipped: "session-changed" }; // signed out / switched while syncing
      try {
        await deps.send(rec, { expectUser: rec.owner.userId, expectWs: rec.owner.workspaceId, store: rec.owner.storeId, pin: vault.take(rec.id) });
        await deps.store.remove(rec.id); // only a confirmed server answer removes the record, and only this one
        vault.drop(rec.id);
        res.sent++;
      } catch (e) {
        if (deps.isNetworkError(e)) return { ...res, skipped: "network" }; // record untouched: same owner, same clientRef, same attempts
        vault.drop(rec.id);
        const msg = e instanceof Error ? e.message : "Sync failed";
        if (isIdentityError(e)) {
          await deps.store.patch(rec.id, { error: msg, errorKind: "identity", rejectedFor: `${live.userId}|${live.workspaceId}`, lastAttemptAt: deps.now() });
          res.held++;
        } else {
          const attempts = rec.attempts + 1;
          await deps.store.patch(rec.id, { error: msg, errorKind: "rejected", attempts, nextAttemptAt: deps.now() + retryDelayMs(attempts), lastAttemptAt: deps.now() });
          res.failed++;
        }
      }
    }
    return res;
  }

  /** Replays the signed-in user's own entries. At most one tab runs it at a time. manual = bypass the backoff wait. */
  async function flush(opts: { manual?: boolean; onlyId?: string } = {}): Promise<FlushResult> {
    if (!deps.isOnline()) return { sent: 0, failed: 0, held: 0, skipped: "offline" };
    if (!deps.lock.available) return { sent: 0, failed: 0, held: 0, skipped: "no-locks" };
    const r = await deps.lock.run("hbpos-outbox-flush", () => doFlush({ manual: !!opts.manual, onlyId: opts.onlyId }));
    deps.changed();
    return r.ran ? r.value : { sent: 0, failed: 0, held: 0, skipped: "busy" };
  }

  type Summary = { own: OutboxRecord[]; holds: Map<string, HoldReason>; otherAccounts: number; legacy: number };
  /** What the signed-in user may see: only their own entries. Other accounts and old untagged entries are counts, never details. */
  async function summary(current: { userId: string | null; workspaceId: string | null }): Promise<Summary> {
    const all = await deps.store.list();
    const own = current.userId ? all.filter((r) => r.owner?.userId === current.userId) : [];
    const holds = new Map<string, HoldReason>();
    for (const r of own) {
      const v = replayVerdict(r, current, { now: deps.now(), manual: true });
      if (v.action === "hold") holds.set(r.id, v.reason);
    }
    return { own, holds, otherAccounts: all.length - own.length, legacy: await deps.store.legacyCount() };
  }

  /** Entries that belong to this user (any firm). Used to keep firm switching and sign-out honest. */
  async function ownPendingCount(userId: string | null): Promise<number> {
    if (!userId) return 0;
    return (await deps.store.list()).filter((r) => r.owner?.userId === userId).length;
  }

  /** The owner may discard their own entry; nobody can discard someone else's. */
  async function discardOwn(id: string, userId: string | null): Promise<boolean> {
    const rec = await deps.store.get(id);
    if (!rec || !userId || rec.owner?.userId !== userId) return false;
    vault.drop(id);
    await deps.store.remove(id);
    deps.changed();
    return true;
  }

  return { enqueueTyped, enqueueRaw, flush, summary, ownPendingCount, discardOwn, vault };
}
export type Engine = ReturnType<typeof createEngine>;

// ---------------- offlineFetch ----------------
export type QueueMode = "typed" | "raw" | null;
export function createOfflineFetch(d: {
  fetch: typeof fetch;
  isOnline(): boolean;
  isNetworkError(e: unknown): boolean;
  modeFor(url: string): QueueMode;
  labelFor(url: string): string | null;
  engine: Pick<Engine, "enqueueRaw">;
  storeFromHeaders(h: Headers): string | null;
  onQueued?(label: string, number: string): void;
}): typeof fetch {
  return async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
    const canQueue = method === "POST" && typeof init?.body === "string";
    if (d.isOnline() || !canQueue) {
      try { return await d.fetch(input, init); } catch (e) { if (!canQueue || !d.isNetworkError(e)) throw e; }
    }
    const mode = d.modeFor(url);
    // Typed saves are queued by runOrQueue (one record, with the clientRef and the in-memory PIN). Never a second, raw copy.
    if (mode === "typed") throw new TypeError("Failed to fetch");
    const label = d.labelFor(url);
    if (mode !== "raw" || !label) throw new Error("No internet — this action needs internet. Please try again when online.");
    const headers = new Headers(init?.headers);
    const plain: Record<string, string> = {};
    headers.forEach((v, k) => { plain[k] = v; });
    const q = await d.engine.enqueueRaw({ url, body: init!.body as string, headers: plain, label, storeId: d.storeFromHeaders(headers) });
    d.onQueued?.(label, q.number);
    const answer = { queued: true, offline: true, number: q.number, invoiceNumber: q.number, id: "", ok: true };
    return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
  };
}

// re-export so callers have one import
export { scrubPins };
export { retryDelayMs };
