import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { resolveIdentity, type IdentityClient } from "./identity-resolve";

const W = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "aaaaaaaa-0000-4000-8000-000000000002", C = "aaaaaaaa-0000-4000-8000-000000000003";

function client(o: { ws?: string | null; stores?: { id: string; is_default: boolean }[]; allowed?: string[]; userDefault?: string | null; listError?: boolean }): IdentityClient {
  const stores = (o.stores ?? [{ id: A, is_default: true }, { id: B, is_default: false }]).map((s) => ({ ...s, name: s.id }));
  return {
    rpc: async (n, a) => {
      if (n === "current_workspace") return { data: o.ws === undefined ? W : o.ws, error: null };
      if (n === "pos_store_allowed") return { data: (o.allowed ?? [A, B]).includes(String(a?._store)), error: null };
      if (n === "pos_user_default_store") return { data: o.userDefault ?? null, error: null };
      return { data: null, error: new Error("unexpected") };
    },
    listStores: async () => (o.listError ? { data: null, error: new Error("rls") } : { data: stores, error: null }),
  };
}

describe("H4 default store resolution (server side of getMyIdentity)", () => {
  test("a restricted user gets THEIR default store (pos_user_default_store), a concrete id", async () => {
    const r = await resolveIdentity(client({ userDefault: B, allowed: [B] }), "u1");
    assert.deepEqual([r.workspaceId, r.defaultStoreId, r.stores], [W, B, [B]]);
  });
  test("an admin (no per-user default) gets the firm's default store, only if active and allowed", async () => {
    const r = await resolveIdentity(client({}), "u1");
    assert.equal(r.defaultStoreId, A);
    assert.deepEqual(r.stores.sort(), [A, B].sort());
  });
  test("the default is never symbolic and never a store the user may not use", async () => {
    const r = await resolveIdentity(client({ userDefault: C, allowed: [A, B] }), "u1"); // C is not an active store of the firm
    assert.equal(r.defaultStoreId, null);
    const r2 = await resolveIdentity(client({ userDefault: null, allowed: [B] }), "u1");   // firm default A not allowed
    assert.equal(r2.defaultStoreId, null);
    assert.equal(JSON.stringify(r2).includes("default\""), false);
  });
  test("unavailable: store list unreadable or firm unknown gives no default / an error (so offline queueing is refused)", async () => {
    assert.deepEqual((await resolveIdentity(client({ listError: true }), "u1")).stores, []);
    assert.equal((await resolveIdentity(client({ listError: true }), "u1")).defaultStoreId, null);
    await assert.rejects(resolveIdentity(client({ ws: null }), "u1"), /firm/i);
  });
});
