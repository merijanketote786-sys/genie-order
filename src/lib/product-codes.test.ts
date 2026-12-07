import { test } from "node:test";
import { strict as assert } from "node:assert";
import { findByCode, nextCodes, productCode, setWithCodes } from "./product-codes";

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

test("auto codes continue after the highest existing number, 8 digits by default", () => {
  assert.deepEqual(nextCodes(["00011595", "ABC", "", "00000012"], 3), ["00011596", "00011597", "00011598"]);
  assert.deepEqual(nextCodes([], 2), ["00000001", "00000002"]);
});

test("auto codes skip codes already in use and respect prefix, start and digits", () => {
  assert.deepEqual(nextCodes(["HB0005", "hb0007"], 3, { prefix: "HB", digits: 4, start: 6 }), ["HB0006", "HB0008", "HB0009"]);
  assert.deepEqual(nextCodes(["HB12", "77"], 1, { prefix: "HB" }), ["HB00000013"]);
});

test("new item auto barcode fills both fields and skips existing item codes and barcodes", () => {
  const [code] = nextCodes(["00000100", "00000105"], 1);
  assert.equal(code, "00000106");
  if (!code) throw new Error("Expected a generated code");
  assert.deepEqual(setWithCodes({ name: "Item", sku: "", barcode: "" }, "barcode", code), {
    name: "Item", sku: "00000106", barcode: "00000106",
  });
});

test("generated barcode can be replaced with a custom number in either field", () => {
  const generated = { sku: "00000106", barcode: "00000106" };
  assert.deepEqual(setWithCodes(generated, "barcode", "8964001234567"), {
    sku: "8964001234567", barcode: "8964001234567",
  });
  assert.deepEqual(setWithCodes(generated, "sku", "12345"), { sku: "12345", barcode: "12345" });
});
