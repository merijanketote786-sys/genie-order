import assert from "node:assert/strict";
import { test } from "node:test";
import type { DocKind, PaperFormat, PrinterCfg } from "@/lib/pos-config";
import { claimJobs, guessPreset, printerChanges, printerStatus, takesPaper, uniqueName } from "./printer-setup";

const P = (id: string, paper: PaperFormat, type: PrinterCfg["type"] = "thermal"): PrinterCfg => ({ id, name: id, type, paper, copies: 1 });
const paperOf = (k: DocKind): PaperFormat => (k === "pos" ? "t80" : "a4");

test("a new printer takes only free jobs whose paper it can print", () => {
  const r = P("r", "t80"), a = P("a", "a4", "a4");
  const one = claimJobs({}, [], r, paperOf);
  assert.deepEqual(one, { pos: "r" });
  assert.deepEqual(claimJobs(one, [r], a, paperOf), { pos: "r", sales: "a", report: "a" });
  assert.deepEqual(claimJobs(one, [r], P("r2", "t80"), paperOf), { pos: "r" });
  assert.deepEqual(claimJobs({ pos: "deleted" }, [], r, paperOf), { pos: "r" });
  assert.deepEqual(claimJobs({}, [], P("l", "custom", "label"), paperOf), {});
});
test("rolls need the exact width, sheets fit A4 and A5", () => {
  assert.equal(takesPaper("t80", "t58"), false);
  assert.equal(takesPaper("a4", "a5"), true);
  assert.equal(takesPaper("a4", "t80"), false);
});
test("the save bar names every change and nothing when a change is undone", () => {
  const base = { list: [P("a", "a4"), P("b", "t80")], defs: { pos: "b" } };
  assert.deepEqual(printerChanges(base, { list: [...base.list], defs: { pos: "b", sales: undefined } }), []);
  assert.deepEqual(printerChanges(base, { list: [{ ...P("a", "a4"), copies: 2 }, P("c", "t58")], defs: { pos: "c" } }), ["a changed", "c added", "b removed", "What prints where"]);
  assert.deepEqual(printerChanges({ list: [{ ...P("a", "a4"), deviceName: "HP" }], defs: {} }, { list: [P("a", "a4")], defs: {} }), ["a changed"]);
});
test("names, Windows status and guesses", () => {
  assert.equal(uniqueName("A4 printer", [{ name: "a4 printer" }, { name: "A4 printer 2" }]), "A4 printer 3");
  assert.deepEqual(printerStatus(0), { ok: true, text: "Ready" });
  assert.deepEqual(printerStatus(0x80), { ok: false, text: "Offline" });
  assert.equal(printerStatus(0x400).ok, true);
  assert.equal(guessPreset("XP-58").key, "t58");
  assert.equal(guessPreset("TSC TTP-244 Pro").key, "label");
  assert.equal(guessPreset("HP LaserJet 1020").key, "a4");
});
