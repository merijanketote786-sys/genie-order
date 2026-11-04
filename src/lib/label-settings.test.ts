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

import { addLayout, defaultConfig, normalizeConfig, presetLayout, removeLayout, switchLayout } from "./label-settings";

test("existing label setups get Standard, Name + quantity and Barcode only profiles", () => {
  const old = { printers: defaultConfig().printers, activePrinterId: "default", fields: defaultConfig().fields, barcode: defaultConfig().barcode };
  const c = normalizeConfig(old);
  assert.deepEqual(c.layouts.map((l) => l.name), ["Standard", "Name + quantity", "Barcode only"]);
  assert.equal(c.activeLayoutId, "standard");
});

test("Name + quantity profile prints only the product name and pack quantity", () => {
  const l = presetLayout("name-qty", defaultConfig().printers[0]!);
  assert.deepEqual(l.fields.map((f) => f.template), ["{{name}}", "{{pack}}"]);
  assert.equal(l.barcode.enabled, false);
});

test("Barcode only profile prints the barcode and no text", () => {
  const l = presetLayout("barcode", defaultConfig().printers[0]!);
  assert.equal(l.fields.length, 0);
  assert.equal(l.barcode.enabled, true);
});

test("switching profiles keeps each profile's own design after saving and reloading", () => {
  let c = defaultConfig();
  c = { ...c, fields: [...c.fields, { ...c.fields[0]!, id: "extra", template: "MY TEXT" }] };
  c = switchLayout(c, "barcode");
  assert.equal(c.fields.length, 0);
  const reloaded = normalizeConfig(JSON.parse(JSON.stringify(c)));
  assert.equal(reloaded.fields.length, 0);
  assert.equal(reloaded.activeLayoutId, "barcode");
  const back = switchLayout(reloaded, "standard");
  assert.ok(back.fields.some((f) => f.template === "MY TEXT"));
});

test("the last label profile cannot be deleted", () => {
  let c = defaultConfig();
  c = removeLayout(removeLayout(c, "name-qty"), "barcode");
  assert.equal(removeLayout(c, "standard").layouts.length, 1);
  c = addLayout(c, { ...presetLayout("barcode", c.printers[0]!, "b2"), name: "Big barcode" });
  assert.equal(c.activeLayoutId, "b2");
});

test("deleting the active profile keeps the next profile's own sticker size", () => {
  let c = defaultConfig();
  const p50 = { ...c.printers[0]!, id: "p50", widthMm: 50, heightMm: 25 };
  const p38 = { ...c.printers[0]!, id: "p38", widthMm: 38, heightMm: 25 };
  c = { ...c, printers: [p50, p38], activePrinterId: "p50" };
  c = { ...c, layouts: c.layouts.map((l) => ({ ...l, printerId: l.id === "barcode" ? "p38" : "p50" })) };
  c = switchLayout(c, "barcode");
  assert.equal(c.activePrinterId, "p38");
  c = removeLayout(c, "barcode");
  assert.equal(c.activeLayoutId, "standard");
  assert.equal(c.activePrinterId, "p50");
  const saved = normalizeConfig(JSON.parse(JSON.stringify(c)));
  assert.equal(saved.layouts.find((l) => l.id === "standard")!.printerId, "p50");
});
