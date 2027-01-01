import assert from "node:assert/strict";
import { test } from "node:test";
import { cellAt, countLabels, jobPages, pageSize, splitJob, type LabelRow } from "./label-job";
import { PRINTER_PRESETS, type PrinterProfile } from "./label-settings";
import { readMemory, rememberJob } from "./label-memory";

const size = (name: string): PrinterProfile => ({ id: "x", ...PRINTER_PRESETS.find((p) => p.name.startsWith(name))! });
const row = (id: string, qty: number): LabelRow => ({ id, name: id, code: id, price: "", pack: "", qty });
const shape = (rows: LabelRow[], p: PrinterProfile, skip = 0) => jobPages(rows, p, skip).map((x) => [x.cells.map((c) => c?.id ?? "-").join(""), x.copies]);

test("one sticker per page: copies are counted, not repeated", () => {
  assert.deepEqual(shape([row("a", 500), row("b", 1), { ...row("", 3), code: "" }], size("50 x 25")), [["a", 500], ["b", 1]]);
  assert.equal(countLabels([row("a", 500), row("b", 0), { ...row("", 3), code: "" }]), 501);
});
test("side by side: a row is filled with the next item and nothing is lost", () => {
  const p = size("38 x 25 mm, 2");
  assert.deepEqual(shape([row("a", 5), row("b", 2)], p), [["aa", 2], ["ab", 1], ["b", 1]]);
  assert.deepEqual(pageSize(p), { widthMm: 78, heightMm: 25 });
  assert.deepEqual(cellAt(p, 1), { leftMm: 40, topMm: 0 });
});
test("A4: used places stay empty on the first page only, and every sticker stays on the paper", () => {
  const p = size("A4 page, 21");
  const pages = jobPages([row("a", 21)], p, 3);
  assert.deepEqual(pages.map((x) => x.cells.filter(Boolean).length), [18, 3]);
  for (const a4 of PRINTER_PRESETS.filter((x) => x.media === "a4")) {
    const last = cellAt({ id: "", ...a4 }, a4.columns * a4.rows - 1);
    assert.ok(last.leftMm + a4.widthMm <= 210.01 && last.topMm + a4.heightMm <= 297.01, a4.name);
  }
});
test("big jobs are split and keep every label in order", () => {
  const parts = splitJob([{ html: "<a>", copies: 5 }, { html: "<b>", copies: 2 }], 20);
  assert.equal(parts.join(""), "<a><a><a><a><a><b><b>");
  assert.ok(parts.every((p) => encodeURIComponent(p).length <= 20));
});
test("the same print twice is remembered once; damaged storage is ignored", () => {
  const one = rememberJob([], [row("a", 1)], 1, 1);
  assert.equal(rememberJob(one, [{ ...row("a", 1), id: "other" , name: "a" }], 1, 2).length, 1);
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => '{"rows":[{"id":1},{"id":"k","name":"n","code":"","qty":2}],"past":5}' };
  assert.deepEqual(readMemory("x"), { rows: [{ id: "k", name: "n", code: "", qty: 2, price: "", pack: "" }], past: [] });
});
