import { describe, test as it } from "node:test";
import { strict as assert } from "node:assert";
import { applyRateMode } from "./rate-mode";
import type { DbProduct } from "./products.functions";

const p = { name: "A", unit: "kg", sale: 100, wholesale: 90, onlineSale: 120, onlineWholesale: 110 } as DbProduct;

describe("applyRateMode", () => {
  it("regular rates when online is off", () => assert.equal(applyRateMode(p, { online: false }).sale, 100));
  it("online sale and wholesale when on", () => {
    const r = applyRateMode(p, { online: true });
    assert.deepEqual([r.sale, r.wholesale], [120, 110]);
  });
  it("falls back to regular when online rate not set", () => assert.equal(applyRateMode({ ...p, onlineSale: null }, { online: true }).sale, 100));
  it("customer's last rate wins", () => assert.equal(applyRateMode(p, { online: true, lastRate: 95 }).sale, 95));
});
