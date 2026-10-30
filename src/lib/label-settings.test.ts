import { test } from "node:test";
import { strict as assert } from "node:assert";
import { itemCodeField, renderTemplate, type LabelValues } from "./label-settings";

const base: LabelValues = { business: "HB", name: "Acid", price: "100", currency: "Rs", pack: "", code: "1001", itemcode: "1001", qty: "1", date: "" };

test("label prints the product's item code", () => {
  assert.equal(renderTemplate(itemCodeField({ widthMm: 50, heightMm: 25 }).template, base), "Item code: 1001");
});
test("label prints nothing when there is no item code", () => {
  assert.equal(renderTemplate("Item code: {{itemcode}}", { ...base, itemcode: "" }), "");
});
