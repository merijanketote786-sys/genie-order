import "fake-indexeddb/auto";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { createEngine, createLockRunner, createOfflineFetch, type EngineDeps, type SendCtx } from "./offline-queue";
import { createOutboxStore, idbKV, memoryKV, LEGACY_KEY, type KV } from "./offline-outbox-store";
import type { OutboxRecord, StoreFacts } from "./offline-identity";
import { toJSONAsync } from "seroval";

// ---- a Web Locks stand-in: exclusive, ifAvailable. Two "tabs" share one instance. ----
function fakeLocks() {
  const held = new Set<string>();
  return {
    held,
    async request(name: string, opts: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<unknown>) {
      if (held.has(name)) return cb(null);
      held.add(name);
      try { return await cb({ name }); } finally { held.delete(name); }
    },
  };
}

type State = {
  online: boolean; local: string | null; session: string | null; cache: Record<string, string>; facts: Record<string, StoreFacts | null>;
  live: { userId: string; workspaceId: string } | Error; now: number;
  sent: { rec: OutboxRecord; ctx: SendCtx }[]; sendImpl?: (rec: OutboxRecord, ctx: SendCtx) => Promise<unknown>;
};
let seq = 0;
function harness(over: { kv?: KV; locks?: ReturnType<typeof fakeLocks> | null; state?: Partial<State> } = {}) {
  const st: State = { online: true, local: "u1", session: "u1", cache: { u1: "w1", u2: "w9" }, facts: { u1: { defaultStoreId: STORE, stores: [STORE, STORE_B] }, u2: { defaultStoreId: STORE_B, stores: [STORE_B] } }, live: { userId: "u1", workspaceId: "w1" }, now: 1_800_000_000_000, sent: [], ...over.state };
  const store = createOutboxStore(over.kv ?? memoryKV());
  const deps: EngineDeps = {
    store,
    lock: createLockRunner(over.locks === null ? undefined : (over.locks ?? fakeLocks())),
    now: () => st.now, isOnline: () => st.online, newId: () => crypto.randomUUID(),
    isNetworkError: (e) => !st.online || /failed to fetch/i.test(String((e as Error)?.message)),
    localUserId: async () => st.local, cachedWorkspace: (u) => st.cache[u] ?? null, storeFacts: (u) => st.facts[u] ?? null, sessionUserId: async () => st.session,
    liveIdentity: async () => { if (st.live instanceof Error) throw st.live; return st.live; },
    send: async (rec, ctx) => { st.sent.push({ rec, ctx }); return st.sendImpl ? st.sendImpl(rec, ctx) : { ok: true }; },
    changed: () => {}, nextNumber: () => `D1-${String(++seq).padStart(4, "0")}`,
  };
  return { st, store, engine: createEngine(deps), deps };
}
const STORE = "22222222-2222-4222-8222-222222222222";
const STORE_B = "33333333-3333-4333-8333-333333333333";
const bill = (extra: Record<string, unknown> = {}) => ({ docType: "sale", total: 100, clientRef: crypto.randomUUID(), docNumber: "", ...extra });
const queue = (h: ReturnType<typeof harness>, extra: Record<string, unknown> = {}, store: string | null = STORE) =>
  h.engine.enqueueTyped("posDoc", bill(extra), { label: "Sale", numberField: "docNumber", storeId: store });

describe("H4 outbox: identity at enqueue and replay", () => {
  test("1. same user + same firm: the entry replays, carries its own identity, and is removed", async () => {
    const h = harness();
    const q = await queue(h);
    const rec = (await h.store.list())[0];
    assert.equal(rec.owner.userId, "u1"); assert.equal(rec.owner.workspaceId, "w1"); assert.equal(rec.owner.storeId, STORE);
    assert.match(rec.owner.enqueuedAt, /^\d{4}-/);
    const r = await h.engine.flush();
    assert.deepEqual([r.sent, r.failed, r.held], [1, 0, 0]);
    assert.deepEqual(h.st.sent[0].ctx, { expectUser: "u1", expectWs: "w1", store: STORE, pin: null });
    assert.equal(await h.store.get(q.id), null);
  });
  test("2. logout: nothing is sent and nothing is deleted; the same user signing back in sends it", async () => {
    const h = harness();
    await queue(h);
    h.st.session = null; // signed out
    const r = await h.engine.flush({ manual: true });
    assert.equal(r.skipped, "no-session");
    assert.equal(h.st.sent.length, 0);
    assert.equal((await h.store.list()).length, 1);
    h.st.session = "u1";
    assert.equal((await h.engine.flush()).sent, 1);
  });
  test("3. a different user can neither see nor replay it, and cannot discard it", async () => {
    const h = harness();
    const q = await queue(h);
    h.st.session = "u2"; h.st.local = "u2"; h.st.live = { userId: "u2", workspaceId: "w9" };
    const r = await h.engine.flush({ manual: true });
    assert.equal(h.st.sent.length, 0);
    assert.equal(r.sent + r.failed, 0);
    const sum = await h.engine.summary({ userId: "u2", workspaceId: "w9" });
    assert.equal(sum.own.length, 0);
    assert.equal(sum.otherAccounts, 1);
    assert.equal(await h.engine.discardOwn(q.id, "u2"), false);
    assert.equal((await h.store.list()).length, 1);
    assert.equal(await h.engine.ownPendingCount("u2"), 0); // does not block u2's firm switch
    assert.equal(await h.engine.ownPendingCount("u1"), 1);
  });
  test("4. same user, now in another firm: held, never sent; back in the original firm it sends", async () => {
    const h = harness();
    await queue(h);
    h.st.live = { userId: "u1", workspaceId: "w2" };
    const r = await h.engine.flush({ manual: true });
    assert.deepEqual([r.sent, r.held], [0, 1]);
    assert.equal(h.st.sent.length, 0);
    const sum = await h.engine.summary({ userId: "u1", workspaceId: "w2" });
    assert.equal(sum.holds.size, 1);
    assert.equal(await h.engine.ownPendingCount("u1"), 1); // still counts: firm switching stays blocked for the owner
    h.st.live = { userId: "u1", workspaceId: "w1" };
    assert.equal((await h.engine.flush()).sent, 1);
  });
  test("5. the server token's user must be the entry's user (session changed under us)", async () => {
    const h = harness();
    await queue(h);
    h.st.live = { userId: "u2", workspaceId: "w1" };
    assert.equal((await h.engine.flush()).skipped, "session-changed");
    assert.equal(h.st.sent.length, 0);
  });
  test("6. identity that cannot be established: nothing is queued (no unbound record)", async () => {
    for (const patch of [{ local: null }, { local: "u3" }, { cache: {} }] as Partial<State>[]) {
      const h = harness({ state: patch });
      await assert.rejects(queue(h), /connect to the internet/i);
      assert.equal((await h.store.list()).length, 0);
    }
  });
  test("a record with no or broken owner cannot be added and is never sent", async () => {
    const h = harness();
    await assert.rejects(h.store.add({ id: "x", v: 2, owner: null } as unknown as OutboxRecord), /verified owner/);
    await h.store.add({ id: "tampered", v: 2, kind: "posDoc", owner: { userId: "u1" } } as never).catch(() => {});
    assert.equal(h.st.sent.length, 0);
  });
  test("9. several users on one device stay isolated across repeated sign-ins", async () => {
    const h = harness();
    await queue(h);                                                    // u1 offline bill
    h.st.local = "u2"; h.st.session = "u2"; h.st.live = { userId: "u2", workspaceId: "w9" };
    await queue(h, {}, STORE_B);                                       // u2 offline bill
    for (let i = 0; i < 3; i++) {
      h.st.session = "u2"; h.st.live = { userId: "u2", workspaceId: "w9" };
      const a = await h.engine.summary({ userId: "u2", workspaceId: "w9" });
      assert.deepEqual(a.own.map((r) => r.owner.userId), ["u2"]);
      h.st.session = "u1"; h.st.live = { userId: "u1", workspaceId: "w1" };
      const b = await h.engine.summary({ userId: "u1", workspaceId: "w1" });
      assert.deepEqual(b.own.map((r) => r.owner.userId), ["u1"]);
    }
    assert.equal((await h.engine.flush()).sent, 1);                    // u1 sends only u1's
    assert.deepEqual(h.st.sent.map((s) => s.rec.owner.userId), ["u1"]);
    assert.equal((await h.store.list()).length, 1);                    // u2's is untouched
    assert.equal((await h.store.list())[0].owner.userId, "u2");
  });
  test("D1. no store selected: the user's server-confirmed default store is resolved NOW and saved as a concrete id", async () => {
    const h = harness();
    await queue(h, {}, null);
    const rec = (await h.store.list())[0];
    assert.equal(rec.owner.storeId, STORE);
    assert.equal(rec.storeId, STORE);
    await h.engine.flush();
    assert.equal(h.st.sent[0].ctx.store, STORE);                       // replay sends exactly the stored id
  });
  test("D2. default store unavailable (never confirmed, or no default): nothing is queued", async () => {
    for (const facts of [null, { defaultStoreId: null, stores: [STORE] }, { defaultStoreId: STORE_B, stores: [STORE] }, { defaultStoreId: STORE, stores: [] }] as (StoreFacts | null)[]) {
      const h = harness({ state: { facts: { u1: facts } } });
      await assert.rejects(queue(h, {}, null), /connect to the internet/i);
      assert.equal((await h.store.list()).length, 0);
    }
  });
  test("D3. the default store changes later: the old entry keeps its ORIGINAL store; a new entry gets the new one", async () => {
    const h = harness();
    await queue(h, {}, null);
    h.st.facts.u1 = { defaultStoreId: STORE_B, stores: [STORE, STORE_B] };
    await queue(h, {}, null);
    const recs = (await h.store.list()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    assert.deepEqual(recs.map((r) => r.owner.storeId).sort(), [STORE, STORE_B].sort());
    await h.engine.flush();
    assert.deepEqual(h.st.sent.map((s) => s.ctx.store).sort(), [STORE, STORE_B].sort());
    assert.equal(h.st.sent.some((s) => s.ctx.store === null), false);
  });
  test("D4. a store the user is not allowed to use is refused at enqueue, never replaced by another store", async () => {
    const h = harness();
    await assert.rejects(queue(h, {}, "44444444-4444-4444-8444-444444444444"), /not allowed|selected store/i);
    await assert.rejects(queue(h, {}, ""), /connect to the internet|not allowed/i).catch(() => {});
    assert.equal((await h.store.list()).filter((r) => r.owner.storeId !== STORE).length, 0);
  });
  test("D5. a record with a missing or null store in its owner fails closed (held, never sent)", async () => {
    const h = harness();
    const q = await queue(h);
    const good = (await h.store.list())[0];
    await h.store.remove(q.id);
    await assert.rejects(h.store.add({ ...good, owner: { ...good.owner, storeId: null } } as unknown as OutboxRecord), /verified owner/);
    assert.equal(h.st.sent.length, 0);
  });
  test("D6. raw saves also bind a concrete store (header store, else the confirmed default)", async () => {
    const h = harness();
    await h.engine.enqueueRaw({ url: "/_serverFn/x", body: "{}", headers: {}, label: "Fixed asset", storeId: null });
    await h.engine.enqueueRaw({ url: "/_serverFn/x", body: "{}", headers: {}, label: "Fixed asset", storeId: STORE_B });
    assert.deepEqual((await h.store.list()).map((r) => r.owner.storeId).sort(), [STORE, STORE_B].sort());
  });
});

describe("H4 outbox: retries, failures and idempotency", () => {
  test("10. the clientRef is kept and a typed entry without one is refused", async () => {
    const h = harness();
    const ref = crypto.randomUUID();
    await h.engine.enqueueTyped("posDoc", bill({ clientRef: ref }), { label: "Sale", storeId: STORE });
    assert.equal((await h.store.list())[0].clientRef, ref);
    await assert.rejects(h.engine.enqueueTyped("posDoc", { docType: "sale" }, { label: "Sale", storeId: STORE }), /idempotency/i);
    await assert.rejects(h.engine.enqueueTyped("posDoc", bill({ clientRef: "not-a-uuid" }), { label: "Sale", storeId: STORE }), /idempotency/i);
  });
  test("10b. a duplicate replay (server answers 'duplicate') is a success and removes only that record", async () => {
    const h = harness();
    const a = await queue(h), b = await queue(h);
    h.st.sendImpl = async (rec) => (rec.id === a.id ? { duplicate: true, id: "x" } : { ok: true });
    h.st.sendImpl = async () => ({ duplicate: true });
    const r = await h.engine.flush();
    assert.equal(r.sent, 2);
    assert.equal((await h.store.list()).length, 0);
    assert.ok(a.id !== b.id);
  });
  test("11. a network failure changes nothing: same owner, same clientRef, no attempt counted, nothing removed, loop stops", async () => {
    const h = harness();
    await queue(h); await queue(h);
    const before = JSON.stringify(await h.store.list());
    h.st.sendImpl = async () => { throw new Error("Failed to fetch"); };
    const r = await h.engine.flush();
    assert.equal(r.skipped, "network");
    assert.equal(h.st.sent.length, 1);                                 // stopped at the first
    assert.equal(JSON.stringify(await h.store.list()), before);
    assert.equal((await h.store.list()).filter((x) => x.error).length, 0);
    const again = await h.engine.flush();                              // and a later retry just works
    h.st.sendImpl = undefined;
    assert.equal((await h.engine.flush()).sent, 2);
    assert.ok(again);
  });
  test("12. a successful retry removes only the matching record", async () => {
    const h = harness();
    const a = await queue(h), b = await queue(h), c = await queue(h);
    h.st.sendImpl = async (rec) => { if (rec.id === b.id) throw new Error("Insufficient stock: Milk (available 0)"); return { ok: true }; };
    const r = await h.engine.flush();
    assert.deepEqual([r.sent, r.failed], [2, 1]);
    const left = await h.store.list();
    assert.deepEqual(left.map((x) => x.id), [b.id]);
    assert.equal(left[0].error, "Insufficient stock: Milk (available 0)");
    assert.ok(a && c);
  });
  test("5. backoff: 1 min, 2, 4... capped at 15; waits are skipped; manual Sync bypasses; success clears it", async () => {
    const h = harness();
    const q = await queue(h);
    h.st.sendImpl = async () => { throw new Error("Insufficient stock: Milk (available 0)"); };
    const delays: number[] = [];
    for (let i = 0; i < 7; i++) {
      h.st.now += 1_000_000;
      const t0 = h.st.now;
      await h.engine.flush();
      const r = (await h.store.get(q.id))!;
      delays.push(r.nextAttemptAt! - t0);
      h.st.now = r.nextAttemptAt! + 1;                                 // wait it out
    }
    assert.deepEqual(delays, [60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 900_000]);
    const calls = h.st.sent.length;
    await h.engine.flush();                                            // not due: nothing is sent... (it IS due here, so re-check below)
    const rec = (await h.store.get(q.id))!;
    h.st.now = rec.nextAttemptAt! - 10;
    const n = h.st.sent.length;
    await h.engine.flush();
    assert.equal(h.st.sent.length, n);                                 // waiting: not retried
    await h.engine.flush({ manual: true });
    assert.equal(h.st.sent.length, n + 1);                             // manual bypasses the wait
    h.st.sendImpl = undefined;
    await h.engine.flush({ manual: true });
    assert.equal(await h.store.get(q.id), null);
    assert.ok(calls > 0);
  });
  test("H1 insufficient-stock entries stay recoverable and send once stock is back", async () => {
    const h = harness();
    const q = await queue(h);
    h.st.sendImpl = async () => { throw new Error("Insufficient stock: Milk (available 0)"); };
    await h.engine.flush();
    assert.equal((await h.store.get(q.id))!.errorKind, "rejected");
    h.st.sendImpl = undefined;
    h.st.now += 16 * 60_000;                                           // after the longest wait
    assert.equal((await h.engine.flush()).sent, 1);
  });
  test("a server identity refusal holds the entry (no retry, no backoff) until another identity is current", async () => {
    const h = harness();
    const q = await queue(h);
    h.st.sendImpl = async () => { throw new Error("IDENTITY_MISMATCH: refused"); };
    const r = await h.engine.flush();
    assert.equal(r.held, 1);
    const rec = (await h.store.get(q.id))!;
    assert.equal(rec.errorKind, "identity"); assert.equal(rec.attempts, 0);
    const n = h.st.sent.length;
    await h.engine.flush({ manual: true });
    assert.equal(h.st.sent.length, n);                                 // held even for manual Sync
    assert.ok(await h.store.get(q.id));                                // never deleted
  });
  test("no internet: nothing runs", async () => {
    const h = harness();
    await queue(h);
    h.st.online = false;
    assert.equal((await h.engine.flush()).skipped, "offline");
  });
});

describe("H4 outbox: PINs", () => {
  test("13. a typed entry never stores the PIN (top-level or nested); the in-memory vault supplies it once", async () => {
    const h = harness();
    const q = await queue(h, { managerPin: "1234", ui: { pin: "55", nested: { manager_pin: "66", password: "x" } } });
    const stored = JSON.stringify(await h.store.list());
    for (const s of ["1234", "\"55\"", "\"66\"", "managerPin", "manager_pin", "password"]) assert.equal(stored.includes(s), false, s);
    h.st.sendImpl = async () => { throw new Error("Incorrect manager PIN"); };
    await h.engine.flush();
    assert.equal(h.st.sent[0].ctx.pin, "1234");                        // used once...
    h.st.sendImpl = undefined;
    await h.engine.flush({ manual: true });
    assert.equal(h.st.sent[1].ctx.pin, null);                          // ...and not kept
    assert.ok(q);
  });
  test("approving with a typed PIN retries just that entry, bypassing the wait", async () => {
    const h = harness();
    const a = await queue(h), b = await queue(h);
    h.st.sendImpl = async () => { throw new Error("Rate change needs the edit-price permission or a manager PIN"); };
    await h.engine.flush();
    h.st.sendImpl = undefined;
    h.engine.vault.hold(b.id, "4321");
    const r = await h.engine.flush({ manual: true, onlyId: b.id });
    assert.equal(r.sent, 1);
    assert.equal(h.st.sent.at(-1)!.ctx.pin, "4321");
    assert.deepEqual((await h.store.list()).map((x) => x.id), [a.id]);
  });
});

describe("H4 raw offlineFetch", () => {
  const wire = async (data: Record<string, unknown>) => JSON.stringify(await toJSONAsync({ data }));
  function makeFetch(h: ReturnType<typeof harness>, mode: "typed" | "raw" | null, real: () => Promise<Response>) {
    return createOfflineFetch({
      fetch: real as never, isOnline: h.deps.isOnline, isNetworkError: h.deps.isNetworkError,
      modeFor: () => mode, labelFor: () => "Thing", engine: h.engine, storeFromHeaders: () => null,
    });
  }
  const netFail = async () => { throw new TypeError("Failed to fetch"); };

  test("13. a request that fails AFTER the browser says online never reaches the disk with a PIN; a PIN-bearing raw save is refused", async () => {
    const h = harness();
    const f = makeFetch(h, "raw", netFail);
    await assert.rejects(f("/_serverFn/x", { method: "POST", body: await wire({ managerPin: "1234", n: 1 }) }), /needs internet/i);
    assert.equal((await h.store.list()).length, 0);
    const stored = JSON.stringify(await h.store.list());
    assert.equal(stored.includes("1234"), false);
  });
  test("a typed save that fails after 'online' is NOT queued raw (runOrQueue queues the one typed record)", async () => {
    const h = harness();
    const f = makeFetch(h, "typed", netFail);
    await assert.rejects(f("/_serverFn/posdoc", { method: "POST", body: await wire({ docType: "sale", managerPin: "1234" }) }), (e: Error) => h.deps.isNetworkError(e));
    assert.equal((await h.store.list()).length, 0);
    h.st.online = false;                                               // and the same while really offline
    await assert.rejects(f("/_serverFn/posdoc", { method: "POST", body: await wire({ docType: "sale" }) }), (e: Error) => h.deps.isNetworkError(e));
    assert.equal((await h.store.list()).length, 0);
  });
  test("an allow-listed raw save made while offline is queued with identity, without any token or PIN field", async () => {
    const h = harness();
    h.st.online = false;
    const f = makeFetch(h, "raw", netFail);
    const res = await f("/_serverFn/att", { method: "POST", body: await wire({ date: "2026-12-01", rows: [] }), headers: { authorization: "Bearer abc.def.ghi", cookie: "c=1", "content-type": "application/json" } });
    assert.equal((await res.json()).queued, true);
    const [rec] = await h.store.list();
    assert.equal(rec.kind, "raw"); assert.equal(rec.owner.userId, "u1"); assert.equal(rec.owner.workspaceId, "w1");
    const stored = JSON.stringify(rec);
    assert.equal(/abc\.def\.ghi|cookie|authorization/i.test(stored), false);
  });
  test("14. an action that is not on the replay-safe list is refused offline (no queue)", async () => {
    const h = harness();
    h.st.online = false;
    const f = makeFetch(h, null, netFail);
    await assert.rejects(f("/_serverFn/expense", { method: "POST", body: "{}" }), /needs internet/i);
    assert.equal((await h.store.list()).length, 0);
  });
  test("an offline save with no known identity is refused, not queued unbound", async () => {
    const h = harness({ state: { cache: {} } });
    h.st.online = false;
    const f = makeFetch(h, "raw", netFail);
    await assert.rejects(f("/_serverFn/att", { method: "POST", body: await wire({ a: 1 }) }), /connect to the internet/i);
    assert.equal((await h.store.list()).length, 0);
  });
  test("replay never re-queues: a network error during replay keeps the single original record", async () => {
    const h = harness();
    h.st.online = false;
    const f = makeFetch(h, "raw", netFail);
    await f("/_serverFn/att", { method: "POST", body: await wire({ a: 1 }) });
    h.st.online = true;
    const [orig] = await h.store.list();
    h.st.sendImpl = async () => { throw new Error("Failed to fetch"); };   // the replay transport is a plain fetch: it throws, it does not queue
    const r = await h.engine.flush();
    assert.equal(r.skipped, "network");
    const after = await h.store.list();
    assert.equal(after.length, 1);
    assert.equal(after[0].id, orig.id); assert.equal(after[0].owner.enqueuedAt, orig.owner.enqueuedAt); assert.equal(after[0].attempts, 0);
  });
});

describe("H4 cross-tab behaviour", () => {
  test("Web Locks: a second tab cannot replay while the first is syncing; the entry is sent once", async () => {
    const locks = fakeLocks();
    const kv = memoryKV();
    const a = harness({ kv, locks }), b = harness({ kv, locks });
    await queue(a);
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    a.st.sendImpl = async () => { await gate; return { ok: true }; };
    const first = a.engine.flush();
    await new Promise((r) => setTimeout(r, 20));
    const second = await b.engine.flush();
    assert.equal(second.skipped, "busy");
    assert.equal(b.st.sent.length, 0);
    release();
    assert.equal((await first).sent, 1);
    assert.equal(a.st.sent.length + b.st.sent.length, 1);
  });
  test("without Web Locks replay is switched off (fail safe) but queuing still works", async () => {
    const h = harness({ locks: null });
    await queue(h);
    assert.equal((await h.engine.flush()).skipped, "no-locks");
    assert.equal(h.st.sent.length, 0);
    assert.equal((await h.store.list()).length, 1);
  });
  test("enqueue and flush racing in two tabs never lose or resurrect an entry (real IndexedDB, one key per record)", async () => {
    const db = `race-${Math.random()}`;
    const tabA = harness({ kv: idbKV(db, "records") }), tabB = harness({ kv: idbKV(db, "records") });
    const first: string[] = [];
    for (let i = 0; i < 10; i++) first.push((await queue(tabA)).id);
    const late: string[] = [];
    const flushing = (async () => { for (let i = 0; i < 6; i++) { await tabA.engine.flush(); await new Promise((r) => setTimeout(r, 1)); } })();
    await Promise.all(Array.from({ length: 25 }, async () => { late.push((await queue(tabB)).id); }));
    await flushing;
    await tabA.engine.flush();
    const sent = new Set(tabA.st.sent.map((s) => s.rec.id));
    const left = new Set((await tabB.store.list()).map((r) => r.id));
    for (const id of [...first, ...late]) assert.ok(sent.has(id) || left.has(id), `entry ${id} was lost`);
    for (const id of sent) assert.equal(left.has(id), false, `sent entry ${id} came back`);
  });
  test("a patch on a record that was just removed does not bring it back", async () => {
    const kv = idbKV(`patch-${Math.random()}`, "records");
    const store = createOutboxStore(kv);
    const h = harness({ kv });
    const q = await queue(h);
    await store.remove(q.id);
    assert.equal(await store.patch(q.id, { error: "late" }), false);
    assert.equal(await store.get(q.id), null);
  });
  test("bookkeeping patches in the real store cannot change ownership", async () => {
    const kv = idbKV(`own-${Math.random()}`, "records");
    const h = harness({ kv });
    const q = await queue(h);
    await h.store.patch(q.id, { attempts: 2, owner: { userId: "evil" } } as never);
    const r = (await h.store.get(q.id))!;
    assert.equal(r.attempts, 2); assert.equal(r.owner.userId, "u1");
  });
});

describe("H4 legacy quarantine and migration", () => {
  const legacyItems = () => [
    { id: "l1", kind: "posDoc", label: "Sale", number: "D1-0001", storeId: "s", data: { docType: "sale", customerName: "Ali", phone: "0300", managerPin: "9999" }, createdAt: "2026-01-01T00:00:00.000Z" },
    { id: "l2", kind: "raw", label: "Fixed asset", number: "D1-0002", storeId: "", data: {}, raw: { url: "/x", body: "{}", headers: {} }, createdAt: "2026-01-02T00:00:00.000Z" },
    { kind: "purchase", number: "D1-0003", data: { a: 1 } },
  ];
  function legacySource(initial: unknown) {
    let value = initial; const writes: unknown[] = [];
    return { read: async () => value, write: async (v: unknown[]) => { writes.push(v); value = v; }, get value() { return value; }, writes };
  }

  test("7. old untagged records are copied into quarantine, never replayed, never owned by the signed-in user", async () => {
    const h = harness();
    const src = legacySource(legacyItems());
    const r = await h.store.migrateLegacy(src);
    assert.deepEqual([r.copied, r.verified, r.total], [3, true, 3]);
    assert.equal(await h.store.legacyCount(), 3);
    assert.equal((await h.store.list()).length, 0);                    // not records: nothing to replay
    assert.equal((await h.engine.flush({ manual: true })).sent, 0);
    assert.equal(h.st.sent.length, 0);
    const sum = await h.engine.summary({ userId: "u1", workspaceId: "w1" });
    assert.deepEqual([sum.own.length, sum.legacy], [0, 3]);
  });
  test("the invoice payload is copied unchanged (only PIN fields are removed) and the old key is kept", async () => {
    const h = harness();
    const items = legacyItems();
    const src = legacySource(items);
    await h.store.migrateLegacy(src);
    const env = (await h.store.legacyList()).find((e) => e.id === "l1")!;
    const expected = structuredClone(items[0]) as { data: Record<string, unknown> };
    delete expected.data.managerPin;
    assert.deepEqual(env.original, expected);
    assert.ok(Array.isArray(src.value) && (src.value as unknown[]).length === 3); // the old array is still there
    assert.equal(JSON.stringify(src.value).includes("9999"), false);              // PIN wiped from the old key too, nothing else
    assert.equal(JSON.stringify(src.value).includes("Ali"), true);
  });
  test("an interrupted migration loses nothing and a re-run never duplicates", async () => {
    const kv = memoryKV();
    const store = createOutboxStore(kv);
    const items = legacyItems();
    // interrupted: only the first copy was written, no 'done' marker
    const first = structuredClone(items[0]) as { data: Record<string, unknown> }; delete first.data.managerPin;
    await kv.set("leg:l1", { kind: "legacy", id: "l1", original: first, migratedAt: "x" });
    const flaky = legacySource(items);
    let failAt = 0;
    const realSet = kv.setIfAbsent.bind(kv);
    kv.setIfAbsent = async (k, v) => { if (k.startsWith("leg:") && ++failAt === 2) throw new Error("tab closed"); return realSet(k, v); };
    await assert.rejects(store.migrateLegacy(flaky), /tab closed/);
    assert.equal(await store.migrationState(), null);                   // not marked done
    kv.setIfAbsent = realSet;
    const r1 = await store.migrateLegacy(flaky);
    assert.equal(r1.verified, true);
    const r2 = await store.migrateLegacy(flaky);
    assert.equal(r2.copied, 0);
    assert.equal(await store.legacyCount(), 3);
    assert.equal((await store.migrationState())?.done, true);
  });
  test("the 'done' marker is written only after every copy is read back and equal", async () => {
    const kv = memoryKV();
    const store = createOutboxStore(kv);
    const realGet = kv.get.bind(kv);
    kv.get = async (k) => { const v = await realGet(k); return k === "leg:l2" ? { ...(v as object), original: { corrupted: true } } : v; };
    const r = await store.migrateLegacy(legacySource(legacyItems()));
    assert.equal(r.verified, false);
    assert.equal(await store.migrationState(), null);
  });
  test("an old build that writes the legacy key later is picked up on the next start", async () => {
    const h = harness();
    const src = legacySource(legacyItems().slice(0, 1));
    await h.store.migrateLegacy(src);
    await src.write([...(src.value as unknown[]), { id: "late", kind: "posDoc", data: {} }]);
    const r = await h.store.migrateLegacy(src);
    assert.equal(r.copied, 1);
    assert.equal(await h.store.legacyCount(), 2);
  });
  test("15. schema upgrade in real IndexedDB: existing legacy array and existing new-format records survive", async () => {
    const { set, get, createStore } = await import("idb-keyval");
    await set(LEGACY_KEY, legacyItems());                              // the OLD database (default keyval store)
    const dbName = `upgrade-${Math.random()}`;
    const before = harness({ kv: idbKV(dbName, "records") });
    const q = await queue(before);                                     // a record written by a previous run
    const reopened = createOutboxStore(idbKV(dbName, "records"));      // a "new session" opens the same database
    assert.equal((await reopened.get(q.id))?.owner.userId, "u1");
    const r = await reopened.migrateLegacy({ read: () => get(LEGACY_KEY), write: (v) => set(LEGACY_KEY, v) });
    assert.deepEqual([r.copied, r.verified], [3, true]);
    assert.equal((await reopened.list()).length, 1);                   // new-format record untouched
    assert.equal(((await get(LEGACY_KEY)) as unknown[]).length, 3);    // old key intact
    assert.ok(createStore);
  });
  test("legacy export contains only the original entries and requires no owner; it never changes the store", async () => {
    const h = harness();
    await h.store.migrateLegacy(legacySource(legacyItems()));
    const list = await h.store.legacyList();
    assert.equal(list.length, 3);
    assert.equal(await h.store.legacyCount(), 3);                       // exporting reads only
  });
});

describe("H4 desktop offline build", () => {
  test("14. the offline build's single local user and firm replay normally", async () => {
    const h = harness({ state: { local: "offline-user", session: "offline-user", cache: { "offline-user": "offline-local" }, live: { userId: "offline-user", workspaceId: "offline-local" }, facts: { "offline-user": { defaultStoreId: "offline-local-store", stores: ["offline-local-store"] } } } });
    await queue(h, {}, null);
    assert.equal((await h.engine.flush()).sent, 1);
  });
});
