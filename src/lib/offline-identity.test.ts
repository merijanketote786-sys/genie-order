import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { toJSONAsync } from "seroval";
import {
  HOLD_TEXT, IdentityUnavailableError, applyPatch, buildOwner, hasSecrets, isIdentityError, legacyId, replayVerdict, retryDelayMs, scrubSecrets, validOwner,
  type OutboxRecord,
} from "./offline-identity";

const NOW = 1_800_000_000_000;
const rec = (over: Partial<OutboxRecord> = {}): OutboxRecord => ({
  v: 2, id: "r1", kind: "posDoc", label: "Bill", number: "D1-0001", clientRef: "11111111-1111-4111-8111-111111111111",
  owner: buildOwner({ userId: "u1", workspaceId: "w1", storeId: "22222222-2222-4222-8222-222222222222", now: NOW }),
  createdAt: new Date(NOW).toISOString(), storeId: "22222222-2222-4222-8222-222222222222", data: { a: 1 }, attempts: 0, nextAttemptAt: null, ...over,
});
const cur = (userId: string | null, workspaceId: string | null) => ({ userId, workspaceId });

describe("H4 identity capture and replay verdict", () => {
  test("1. same user + same firm: replay is allowed", () => {
    assert.deepEqual(replayVerdict(rec(), cur("u1", "w1"), { now: NOW }), { action: "send" });
  });
  test("2. logout (no session): never replayed, never deleted", () => {
    assert.deepEqual(replayVerdict(rec(), cur(null, null), { now: NOW }), { action: "hold", reason: "no-session" });
  });
  test("3. a different user cannot replay the entry", () => {
    assert.deepEqual(replayVerdict(rec(), cur("u2", "w1"), { now: NOW }), { action: "hold", reason: "other-user" });
    assert.deepEqual(replayVerdict(rec(), cur("u2", "w1"), { now: NOW, manual: true }), { action: "hold", reason: "other-user" }); // manual Sync does not bypass identity
  });
  test("4. same user in another firm: held; firm unknown: held", () => {
    assert.deepEqual(replayVerdict(rec(), cur("u1", "w2"), { now: NOW }), { action: "hold", reason: "other-workspace" });
    assert.deepEqual(replayVerdict(rec(), cur("u1", null), { now: NOW }), { action: "hold", reason: "workspace-unknown" });
  });
  test("6. missing or unverifiable identity fails closed", () => {
    const bad = [undefined, null, {}, { userId: "u1" }, { userId: "", workspaceId: "w1", storeId: null, enqueuedAt: "x" }, { userId: "u1", workspaceId: " ", storeId: null, enqueuedAt: "x" }];
    for (const owner of bad) {
      assert.equal(validOwner(owner), false);
      assert.deepEqual(replayVerdict(rec({ owner: owner as never }), cur("u1", "w1"), { now: NOW, manual: true }), { action: "hold", reason: "identity-missing" });
    }
    assert.throws(() => buildOwner({ userId: null, workspaceId: "w1", storeId: null, now: NOW }), IdentityUnavailableError);
    assert.throws(() => buildOwner({ userId: "u1", workspaceId: null, storeId: null, now: NOW }), /connect to the internet/i);
    assert.throws(() => buildOwner({ userId: "u1", workspaceId: "", storeId: null, now: NOW }), IdentityUnavailableError);
  });
  test("the owner is frozen and the enqueue time is fixed", () => {
    const o = buildOwner({ userId: "u1", workspaceId: "w1", storeId: "s1", now: NOW });
    assert.equal(Object.isFrozen(o), true);
    assert.equal(o.storeId, "s1");
    assert.throws(() => buildOwner({ userId: "u1", workspaceId: "w1", storeId: null, now: NOW }), /store/i);
    assert.throws(() => buildOwner({ userId: "u1", workspaceId: "w1", storeId: "", now: NOW }), /store/i);
    assert.equal(o.enqueuedAt, new Date(NOW).toISOString());
  });
  test("bookkeeping patches can never change owner, data or clientRef", () => {
    const r = rec();
    const p = applyPatch(r, { attempts: 3, error: "x", owner: { userId: "evil" }, data: { hacked: 1 }, clientRef: "z", kind: "raw" } as never);
    assert.equal(p.attempts, 3);
    assert.equal(p.error, "x");
    assert.deepEqual(p.owner, r.owner);
    assert.deepEqual(p.data, r.data);
    assert.equal(p.clientRef, r.clientRef);
    assert.equal(p.kind, "posDoc");
  });
  test("a server identity refusal holds the entry until a DIFFERENT identity is current", () => {
    const r = rec({ rejectedFor: "u1|w1", errorKind: "identity" });
    assert.deepEqual(replayVerdict(r, cur("u1", "w1"), { now: NOW, manual: true }), { action: "hold", reason: "identity-rejected" });
    assert.equal(isIdentityError(new Error("IDENTITY_MISMATCH: x")), true);
    assert.ok(HOLD_TEXT["other-workspace"].length > 10);
  });
});

describe("H4 retry timing", () => {
  test("1 minute first, doubling, capped at 15 minutes", () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6, 20].map(retryDelayMs), [60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 900_000]);
    assert.equal(retryDelayMs(0), 60_000);
  });
  test("waits until due, manual bypasses the wait", () => {
    const r = rec({ attempts: 2, nextAttemptAt: NOW + 120_000 });
    assert.deepEqual(replayVerdict(r, cur("u1", "w1"), { now: NOW }), { action: "wait", until: NOW + 120_000 });
    assert.deepEqual(replayVerdict(r, cur("u1", "w1"), { now: NOW + 120_001 }), { action: "send" });
    assert.deepEqual(replayVerdict(r, cur("u1", "w1"), { now: NOW, manual: true }), { action: "send" });
  });
});

describe("H4 secrets are never persisted", () => {
  test("13. nested objects, arrays and every PIN / password / token name", () => {
    const { value, removed } = scrubSecrets({ a: 1, managerPin: "1234", nested: { manager_pin: "1", mfgPin: "2", firmPin: "3", deep: [{ password: "p", ok: 1 }, { access_token: "t", refresh_token: "r", ok: 2 }] }, pin: "9", keep: "x" });
    assert.equal(removed, 8);
    assert.deepEqual(value, { a: 1, nested: { deep: [{ ok: 1 }, { ok: 2 }] }, keep: "x" });
  });
  test("a JSON-string body is cleaned and stays valid JSON", () => {
    const body = JSON.stringify({ data: { managerPin: "1234", n: 1 } });
    const { value, removed } = scrubSecrets(body);
    assert.equal(removed, 1);
    assert.deepEqual(JSON.parse(value), { data: { n: 1 } });
    assert.equal(scrubSecrets("plain text with pin").removed, 0);
  });
  test("the REAL wire format of a server-function request is cleaned (names and values live in parallel arrays)", async () => {
    const wire = JSON.stringify(await toJSONAsync({ data: { docType: "sale", managerPin: "4321", nested: { pin: "88", a: [1, { manager_pin: "7" }] }, total: 5 } }));
    assert.match(wire, /4321/); // proves the PIN really is in the serialized body
    assert.equal(hasSecrets(wire), true);
    const { value } = scrubSecrets(wire);
    for (const secret of ["4321", "\"88\"", "\"7\"", "managerPin", "manager_pin"]) assert.equal(value.includes(secret), false, `${secret} must be gone`);
    assert.match(value, /docType/);
    assert.match(value, /total/);
    JSON.parse(value);
  });
  test("an ordinary payload is left exactly as it was", () => {
    const p = { docType: "sale", items: [{ name: "x", qty: 2 }], clientRef: "r" };
    const { value, removed } = scrubSecrets(p);
    assert.equal(removed, 0);
    assert.deepEqual(value, p);
  });
});

describe("H4 legacy ids", () => {
  test("own id is kept; an id-less record gets a stable content id", () => {
    assert.equal(legacyId({ id: "abc" }, 0), "abc");
    const a = legacyId({ x: 1 }, 3), b = legacyId({ x: 1 }, 3);
    assert.equal(a, b);
    assert.notEqual(a, legacyId({ x: 2 }, 3));
  });
});
