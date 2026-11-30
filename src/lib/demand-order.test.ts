import { test } from "node:test";
import { strict as assert } from "node:assert";
import { demandItems, demandQuantityValid } from "./demand-order";

const products = [
  { id: "out", name: "Empty", sku: "1", barcode: "1", stock: 0, minStock: 5 },
  { id: "low", name: "Low", sku: "2", barcode: "2", stock: 3, minStock: 5 },
  { id: "ready", name: "Available", sku: "3", barcode: "3", stock: 8, minStock: 5 },
];
test("out-of-stock and low-stock sections are separate and All combines demand items", () => {
  assert.deepEqual(demandItems(products, "out", 5).map((p) => p.id), ["out"]);
  assert.deepEqual(demandItems(products, "low", 5).map((p) => p.id), ["low"]);
  assert.deepEqual(demandItems(products, "all", 5).map((p) => p.id), ["out", "low"]);
});
test("purchase order alone does not remove items; received stock removes replenished items from every demand list", () => {
  assert.equal(demandItems(products, "all", 5).length, 2);
  const replenished = products.map((p) => ({ ...p, stock: 10 }));
  for (const filter of ["out", "low", "all"] as const) assert.deepEqual(demandItems(replenished, filter, 5), []);
});
test("partial replenishment remains in Low stock while disappearing from Out of stock", () => {
  const partial = products.map((p) => ({ ...p, stock: 2 }));
  assert.equal(demandItems(partial, "out", 5).length, 0);
  assert.equal(demandItems(partial, "low", 5).length, 3);
});
test("All can include available products without affecting the shortage filters", () => {
  assert.equal(demandItems(products, "all", 5, "", true).length, 3);
  assert.equal(demandItems(products, "out", 5, "", true).length, 1);
});
test("order quantities must be explicitly entered and positive", () => {
  for (const value of ["", "0", "-1", "NaN", "Infinity", "1000000001"]) assert.equal(demandQuantityValid(value), false);
  assert.equal(demandQuantityValid("2.5"), true);
});