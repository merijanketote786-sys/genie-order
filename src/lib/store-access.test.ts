import { test } from "node:test";
import { strict as assert } from "node:assert";
import { toggleStoreAccess } from "./store-access";

const all = ["main", "shop2", "godown"];

test("turning a store off for a user with all stores keeps only the others", () => {
  assert.deepEqual(toggleStoreAccess(all, { storeIds: null, defaultStoreId: null }, "godown"), { storeIds: ["main", "shop2"], defaultStoreId: null });
});

test("turning the last store off is refused", () => {
  assert.ok("error" in toggleStoreAccess(all, { storeIds: ["shop2"], defaultStoreId: "shop2" }, "shop2"));
});

test("default store is cleared when its access is turned off", () => {
  assert.deepEqual(toggleStoreAccess(all, { storeIds: null, defaultStoreId: "shop2" }, "shop2"), { storeIds: ["main", "godown"], defaultStoreId: null });
});

test("default store stays when another store is turned off", () => {
  assert.deepEqual(toggleStoreAccess(all, { storeIds: null, defaultStoreId: "shop2" }, "main"), { storeIds: ["shop2", "godown"], defaultStoreId: "shop2" });
});

test("turning every store back on means all stores, including new ones", () => {
  assert.deepEqual(toggleStoreAccess(all, { storeIds: ["main", "shop2"], defaultStoreId: "main" }, "godown"), { storeIds: null, defaultStoreId: "main" });
});
