import test from "node:test";
import assert from "node:assert/strict";
import { rebaseSettings, settingChanges } from "./settings-changes";
import { BLOCKS, FIELDS, SECTIONS } from "../components/settings/schema";
import type { PosConfig } from "./pos-config";

test("a switch turned off and on again is not a change", () => {
  assert.deepEqual(settingChanges({}, { pos: { scanAutoAdd: true } }), []);
  assert.deepEqual(settingChanges({}, { pos: { scanAutoAdd: false } }), [{ path: "pos.scanAutoAdd", from: true, to: false }]);
});

test("an old default from earlier versions still counts, so the usual value can be saved over it", () => {
  assert.deepEqual(settingChanges({ lowStockDefault: 8 }, { lowStockDefault: 8, inventory: { lowStockThreshold: 5 } }), [{ path: "inventory.lowStockThreshold", from: 8, to: 5 }]);
});

test("clearing a saved text is a change, clearing an empty one is not", () => {
  assert.equal(settingChanges({ terms: "x" }, { terms: "" }).length, 1);
  assert.equal(settingChanges({}, { terms: "" }).length, 0);
});

test("lists are one change, printers are not part of it", () => {
  const c = settingChanges({ payments: { custom: ["A"] } }, { payments: { custom: ["A", "B"] }, printers: [] });
  assert.deepEqual(c.map((x) => x.path), ["payments.custom"]);
});

test("unsaved changes stay when settings are saved on another device", () => {
  const saved: PosConfig = { terms: "old", business: { name: "HB" } };
  const next: PosConfig = { terms: "theirs", business: { name: "HB", phone: "1" }, printers: [{ id: "p", name: "P", type: "a4", paper: "a4" }] };
  assert.deepEqual(rebaseSettings(saved, { terms: "old", business: { name: "Mine" } }, next), { ...next, business: { name: "Mine", phone: "1" } });
});

test("every setting has a place on the page", () => {
  assert.equal(new Set(FIELDS.map((f) => f.path)).size, FIELDS.length);
  for (const s of SECTIONS) assert.ok(BLOCKS[s.id].length, s.id);
  for (const f of FIELDS) {
    assert.ok(BLOCKS[f.s].some((b) => b.id === f.b), `${f.path} → ${f.s}/${f.b}`);
    if (f.when) assert.ok(FIELDS.some((x) => x.path === f.when && x.s === f.s && x.type === "bool"), f.path);
  }
});
