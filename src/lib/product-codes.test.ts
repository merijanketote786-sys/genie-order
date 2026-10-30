import { test } from "node:test";
import { strict as assert } from "node:assert";
import { findByCode, productCode, setWithCodes } from "./product-codes";

test("typing an item code fills the barcode", () => {
  assert.deepEqual(setWithCodes({ sku: "", barcode: "", name: "A" }, "sku", "1001"), { sku: "1001", barcode: "1001", name: "A" });
});
test("typing a barcode fills the item code", () => {
  assert.deepEqual(setWithCodes({ sku: "OLD", barcode: "OLD" }, "barcode", "8964000"), { sku: "8964000", barcode: "8964000" });
});
test("other fields do not touch the codes", () => {
  assert.deepEqual(setWithCodes({ sku: "1", barcode: "1", brand: "" }, "brand", "HB"), { sku: "1", barcode: "1", brand: "HB" });
});
test("display code falls back to barcode", () => {
  assert.equal(productCode({ sku: null, barcode: "55" }), "55");
});
test("scanned barcode 8964000 finds the item with that code", () => {
  const list = [{ name: "A", sku: "1001", barcode: "1001" }, { name: "B", sku: "8964000", barcode: "8964000" }];
  assert.equal(findByCode(list, " 8964000 ")?.name, "B");
});
test("a partial code does not pick an item", () => {
  assert.equal(findByCode([{ sku: "8964000", barcode: "8964000" }], "8964"), undefined);
});
