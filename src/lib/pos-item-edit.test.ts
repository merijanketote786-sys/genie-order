import { test } from "node:test";
import { strict as assert } from "node:assert";
import { applyProductEdit, type CartLine } from "./pos";

const line = (o: Partial<CartLine> = {}): CartLine => ({ key: "Aloe vera|sale", name: "Aloe vera", unit: "kg", rateType: "sale", price: 780, basePrice: 780, qty: 1, discount: 0, taxPercent: 0, ...o });

test("sale price changed 780 to 900 in the pencil editor updates the bill line rate to 900", () => {
  const [l] = applyProductEdit([line()], "Aloe vera", { salePrice: 900 });
  assert.equal(l!.price, 900);
  assert.equal(l!.basePrice, 900);
});
test("renamed item shows the new name and code on the bill line", () => {
  const [l] = applyProductEdit([line()], "aloe vera", { name: "Aloe Vera Gel", sku: "00011595", barcode: "00011595" });
  assert.equal(l!.name, "Aloe Vera Gel");
  assert.equal(l!.key, "Aloe Vera Gel|sale");
  assert.equal(l!.sku, "00011595");
});
test("a rate typed by hand on the line is kept when the item's sale price changes", () => {
  const [l] = applyProductEdit([line({ price: 700, priceManual: true })], "Aloe vera", { salePrice: 900 });
  assert.equal(l!.price, 700);
});
test("other items on the bill are not touched", () => {
  const other = line({ key: "Neem|sale", name: "Neem", price: 50, basePrice: 50 });
  const out = applyProductEdit([line(), other], "Aloe vera", { salePrice: 900 });
  assert.equal(out[1], other);
});
