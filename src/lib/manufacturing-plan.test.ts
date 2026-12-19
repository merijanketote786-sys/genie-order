import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { batchPlan, batchUnitCost } from "./manufacturing-batch";

describe("manufacturing loss and batch products", () => {
  test("260 kg calculated with 10 kg loss gives 250 kg actual yield", () => {
    assert.deepEqual(batchPlan(260, 10, []), { ok: true, yieldQty: 250, mainQty: 250, splits: [] });
  });
  test("the loss raises the cost per unit", () => {
    assert.equal(batchUnitCost(26000, 260, 260, 260), 100);
    assert.equal(batchUnitCost(26000, 260, 260, 250), 104);
  });
  test("150 + 50 + 50 kg uses the whole 250 kg batch", () => {
    const p = batchPlan(250, 0, [{ productId: "a", qty: 150 }, { productId: "b", qty: 50 }, { productId: "c", qty: 50 }]);
    assert.equal(p.ok && p.mainQty, 0);
  });
  test("products cannot add up to more than the actual yield", () => {
    assert.equal(batchPlan(260, 10, [{ productId: "a", qty: 251 }]).ok, false);
    assert.equal(batchPlan(260, 260, []).ok, false);
  });
});
