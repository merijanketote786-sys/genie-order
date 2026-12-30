import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { createMiddleware } from "@tanstack/react-start";
import { executeMiddleware } from "@tanstack/start-client-core";
import { runWithStartContext } from "@tanstack/start-storage-context";
import { toJSONAsync, fromJSON } from "seroval";
import { createReplayIdentityMiddleware, type ReplayClient } from "./replay-identity.middleware";
import { IdentityMismatchError } from "./replay-identity";
import { isIdentityError } from "./offline-identity";

/**
 * These tests run the REAL TanStack Start middleware engine (executeMiddleware + createMiddleware + the global functionMiddleware list
 * read from the start context, exactly as the server does). They prove ordering, fail-closed behaviour and error propagation of the
 * library. They do NOT prove the deployed runtime; see the manual checklist.
 */
const U1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", U2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const W1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const S1 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", S2 = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const tok = (name: string) => `h.${Buffer.from(JSON.stringify({ sub: name })).toString("base64url")}.s`;

type World = { tokens: Record<string, string>; ws: string | null; allowed: string[]; rpcThrows?: boolean; calls: string[] };
function client(w: World): ReplayClient {
  return {
    auth: {
      // stand-in for supabase getClaims: ONLY tokens the "auth server" knows are valid; the payload of an unknown token is never trusted
      getClaims: async (t) => { w.calls.push("getClaims"); const sub = w.tokens[t]; return sub ? { data: { claims: { sub } }, error: null } : { data: null, error: new Error("invalid jwt") }; },
    },
    rpc: async (n, a) => {
      w.calls.push(n);
      if (w.rpcThrows) throw new Error("database down");
      if (n === "current_workspace") return { data: w.ws, error: null };
      if (n === "pos_store_allowed") return { data: w.allowed.includes(String(a?._store)), error: null };
      return { data: null, error: new Error("unexpected rpc") };
    },
    activeStoreRow: async (s) => { w.calls.push("activeStoreRow"); return { data: w.allowed.includes(s) ? { id: s } : null, error: null }; },
  };
}
const world = (over: Partial<World> = {}): World => ({ tokens: { [tok("u1")]: U1, [tok("u2")]: U2 }, ws: W1, allowed: [S1], calls: [], ...over });

async function run(w: World | null, headers: Record<string, string>, order: string[]) {
  const identity = createReplayIdentityMiddleware({ getHeader: (n) => headers[n] ?? null, clientFor: () => (w ? client(w) : null) });
  const attach = createMiddleware({ type: "function" }).server(async ({ next }) => { order.push("attach"); return next(); });
  // the per-function middleware (requireSupabaseAuth stand-in) and the handler (terminal)
  const requireAuth = createMiddleware({ type: "function" }).server(async ({ next }) => { order.push("requireSupabaseAuth"); return next(); });
  const handler = createMiddleware({ type: "function" }).server(async ({ next }) => { order.push("handler"); return next(); });
  // the same list src/start.ts registers, in the same order
  const startOptions = { functionMiddleware: [attach, identity] } as never;
  return runWithStartContext({ startOptions, request: new Request("http://x/"), contextAfterGlobalMiddlewares: {} } as never, () =>
    executeMiddleware([requireAuth, handler] as never, "server", { data: {}, context: {} } as never));
}
const replay = (token: string, o: Record<string, string> = {}) => ({
  authorization: `Bearer ${token}`, "x-pos-replay": "1", "x-pos-expect-user": U1, "x-pos-expect-ws": W1, "x-pos-expect-store": S1, "x-pos-store": S1, ...o,
});

describe("H4 server middleware: real TanStack chain", () => {
  test("order: global functionMiddleware (attach, identity) run BEFORE the function's own requireSupabaseAuth and the handler", async () => {
    const order: string[] = [];
    const r = await run(world(), replay(tok("u1")), order);
    assert.equal(r.error, undefined);
    assert.deepEqual(order, ["attach", "requireSupabaseAuth", "handler"]);
  });
  test("the registration in src/start.ts places the identity check after the auth attacher and before any per-function middleware", () => {
    const s = readFileSync("src/start.ts", "utf8");
    assert.match(s, /functionMiddleware:\s*\[attachSupabaseAuth,\s*attachPosStore,\s*enforceReplayIdentity\]/);
    assert.match(readFileSync("src/lib/replay-identity.middleware.ts", "utf8"), /sb\.auth\.getClaims|auth\.getClaims\(token\)/);
  });
  test("a live request passes with no database or auth call", async () => {
    const w = world(); const order: string[] = [];
    const r = await run(w, { "x-pos-store": S1 }, order);
    assert.equal(r.error, undefined);
    assert.deepEqual(w.calls, []);
    assert.deepEqual(order, ["attach", "requireSupabaseAuth", "handler"]);
  });
  test("the user comes from the VERIFIED token, never from the header: a token for user 2 cannot replay an entry for user 1", async () => {
    const order: string[] = []; const w = world();
    const r = await run(w, replay(tok("u2")), order);
    assert.ok(r.error instanceof IdentityMismatchError);
    assert.deepEqual(order, ["attach"]);                               // the handler and requireSupabaseAuth never ran
    assert.ok(w.calls.includes("getClaims"));
  });
  test("a token that decodes to the right user but is NOT verified by the auth server is refused", async () => {
    const forged = tok("u1") + "x"; const order: string[] = [];
    const r = await run(world(), replay(forged), order);
    assert.ok(r.error instanceof IdentityMismatchError);
    assert.equal(order.includes("handler"), false);
  });
  test("fail closed: missing, malformed or absent token; unconfigured server; no firm; store not allowed; database error", async () => {
    const cases: [string, World | null, Record<string, string>][] = [
      ["no authorization header", world(), { ...replay(tok("u1")), authorization: "" }],
      ["not a bearer token", world(), { ...replay(tok("u1")), authorization: tok("u1") }],
      ["malformed jwt", world(), replay("abc")],
      ["server not configured", null, replay(tok("u1"))],
      ["firm unknown", world({ ws: null }), replay(tok("u1"))],
      ["different firm", world({ ws: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }), replay(tok("u1"))],
      ["store not allowed", world({ allowed: [S2] }), replay(tok("u1"))],
      ["store header differs", world({ allowed: [S1, S2] }), replay(tok("u1"), { "x-pos-store": S2 })],
      ["symbolic default store", world(), replay(tok("u1"), { "x-pos-expect-store": "default" })],
      ["marker missing but expectations present", world(), (() => { const h = replay(tok("u1")) as Record<string, string>; delete h["x-pos-replay"]; return h; })()],
      ["an expectation header omitted", world(), (() => { const h = replay(tok("u1")) as Record<string, string>; delete h["x-pos-expect-ws"]; return h; })()],
    ];
    for (const [name, w, h] of cases) {
      const order: string[] = [];
      const r = await run(w, h, order);
      assert.ok(r.error instanceof IdentityMismatchError, name);
      assert.equal(order.includes("handler"), false, name);
      assert.equal(order.includes("requireSupabaseAuth"), false, name);
    }
    const order: string[] = [];
    const r = await run(world({ rpcThrows: true }), replay(tok("u1")), order);   // an outage is also never a pass
    assert.ok(r.error);
    assert.equal(order.includes("handler"), false);
  });
  test("the mismatch reaches the client as a structured, non-retryable error that survives the wire format", async () => {
    const r = await run(world(), replay(tok("u2")), []);
    const wire = JSON.stringify(await toJSONAsync({ result: undefined, error: r.error, context: {} }));
    const back = fromJSON(JSON.parse(wire)) as { error: Error };
    assert.ok(back.error instanceof Error);
    assert.match(back.error.message, /^IDENTITY_MISMATCH/);
    assert.equal(isIdentityError(back.error), true);                      // the outbox holds it (no backoff, no discard)
  });
  test("getMyIdentity is behind requireSupabaseAuth (verified user) and never returns a symbolic default", () => {
    const s = readFileSync("src/lib/identity.functions.ts", "utf8");
    assert.match(s, /\.middleware\(\[requireSupabaseAuth\]\)/);
    assert.equal(/["']default["']/.test(s.replace(/\/\*[\s\S]*?\*\//g, "")), false);
  });
});
