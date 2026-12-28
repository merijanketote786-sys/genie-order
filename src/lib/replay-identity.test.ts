import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { verifyReplayIdentity, IdentityMismatchError, type ReplayDeps } from "./replay-identity";

const U1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", U2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const W1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc", W2 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const S1 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", S2 = "ffffffff-ffff-4fff-8fff-ffffffffffff";

const hdrs = (o: Record<string, string>) => (n: string) => o[n] ?? null;
const deps = (over: Partial<{ user: string | null; ws: string | null; allowed: string[]; calls: string[] }> = {}): ReplayDeps & { calls: string[] } => {
  const calls: string[] = over.calls ?? [];
  const allowed = over.allowed ?? [S1];
  return {
    calls,
    actualUser: async () => { calls.push("user"); return over.user === undefined ? U1 : over.user; },
    actualWorkspace: async () => { calls.push("ws"); return over.ws === undefined ? W1 : over.ws; },
    storeAllowed: async (_w, s) => { calls.push("store"); return allowed.includes(s); },
  };
};
const replay = { "x-pos-replay": "1", "x-pos-expect-user": U1, "x-pos-expect-ws": W1, "x-pos-expect-store": S1, "x-pos-store": S1 };
const refused = (p: Promise<unknown>) => assert.rejects(p, (e: unknown) => e instanceof IdentityMismatchError && /^IDENTITY_MISMATCH/.test((e as Error).message));

describe("H4 server-side replay identity", () => {
  test("a live request (no replay headers) passes without any database call", async () => {
    const d = deps();
    await verifyReplayIdentity(hdrs({ "x-pos-store": S1 }), d);
    assert.deepEqual(d.calls, []);
  });
  test("a matching replay passes", async () => { await verifyReplayIdentity(hdrs(replay), deps()); });
  test("different user: the TOKEN's user decides, not the header", async () => {
    await refused(verifyReplayIdentity(hdrs(replay), deps({ user: U2 })));
    await refused(verifyReplayIdentity(hdrs(replay), deps({ user: null })));
  });
  test("different firm is refused (the firm comes from the database)", async () => {
    await refused(verifyReplayIdentity(hdrs(replay), deps({ ws: W2 })));
    await refused(verifyReplayIdentity(hdrs(replay), deps({ ws: null })));
  });
  test("store the user may not use, or a store header that differs from the entry, is refused", async () => {
    await refused(verifyReplayIdentity(hdrs({ ...replay, "x-pos-expect-store": S2, "x-pos-store": S2 }), deps({ allowed: [S1] })));
    await refused(verifyReplayIdentity(hdrs({ ...replay, "x-pos-store": S2 }), deps({ allowed: [S1, S2] })));
    await refused(verifyReplayIdentity(hdrs({ ...replay, "x-pos-store": "" }), deps()));
  });
  test("a symbolic 'default' store is refused: the entry must name one exact store", async () => {
    const d = { ...replay, "x-pos-expect-store": "default" } as Record<string, string>;
    delete d["x-pos-store"];
    await refused(verifyReplayIdentity(hdrs(d), deps()));
    await refused(verifyReplayIdentity(hdrs({ ...d, "x-pos-store": S1 }), deps()));
    await refused(verifyReplayIdentity(hdrs({ ...d, "x-pos-store": "default" }), deps()));
  });
  test("a store header is mandatory and must equal the entry's store (the server never falls back to a default)", async () => {
    const d = { ...replay } as Record<string, string>;
    delete d["x-pos-store"];
    await refused(verifyReplayIdentity(hdrs(d), deps()));
  });
  test("omitting any expectation header is refused, never skipped", async () => {
    for (const k of ["x-pos-expect-user", "x-pos-expect-ws", "x-pos-expect-store"]) {
      const h = { ...replay } as Record<string, string>; delete h[k];
      await refused(verifyReplayIdentity(hdrs(h), deps()));
    }
  });
  test("expectation headers without the replay marker, or a bad marker, are refused", async () => {
    const noMarker = { ...replay } as Record<string, string>; delete noMarker["x-pos-replay"];
    await refused(verifyReplayIdentity(hdrs(noMarker), deps()));
    await refused(verifyReplayIdentity(hdrs({ ...replay, "x-pos-replay": "yes" }), deps()));
    await refused(verifyReplayIdentity(hdrs({ ...replay, "x-pos-expect-user": "not-a-uuid" }), deps()));
  });
  test("the refusal message does not reveal the real user or firm", async () => {
    await assert.rejects(verifyReplayIdentity(hdrs(replay), deps({ user: U2, ws: W2 })), (e: Error) => !e.message.includes(U2) && !e.message.includes(W2) && !e.message.includes(W1));
  });
});
