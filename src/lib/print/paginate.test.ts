import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveCfg, type PrinterCfg } from "@/lib/pos-config";
import { plainNote, savedSaleToDoc, type SavedSaleRow } from "@/lib/pos-saved-invoice";
import { deviceFormat, devicePrinter, withDevicePrinter } from "./device-printers";
import { assignPages, obeysPageSize } from "./paginate";

const rows = (n: number, top: number, h: number, head: number) => Array.from({ length: n }, (_, i) => ({ top: i ? top + head + i * h : top, bottom: top + head + (i + 1) * h, head }));

test("rows move whole to the next page, leaving room for the repeated header", () => {
  const items = [{ top: 0, bottom: 100 }, ...rows(50, 100, 20, 20), { top: 1130, bottom: 1200 }];
  const p = assignPages(items, 500, 480)!;
  assert.equal(p.filter((x) => x === 0).length, 1 + 19); // 100 + 20 header + 19 rows = 500
  assert.equal(p.filter((x) => x === 1).length, 23); // 20 header + 23 rows = 480
  assert.equal(p.at(-1), 2);
});
test("a table that starts on a new page does not count its header twice", () => {
  const p = assignPages([{ top: 0, bottom: 490 }, ...rows(24, 490, 20, 20)], 500, 500)!;
  assert.deepEqual([p[0], p[1], p.at(-1)], [0, 1, 1]);
});
test("a block taller than a page is left to the browser", () => {
  assert.equal(assignPages([{ top: 0, bottom: 10 }, { top: 10, bottom: 900 }], 500, 500), null);
});
test("only computer Chrome and the desktop app get fixed pages", () => {
  assert.equal(obeysPageSize("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"), true);
  assert.equal(obeysPageSize("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36"), false);
  assert.equal(obeysPageSize("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1"), false);
});

const P = (id: string, paper: PrinterCfg["paper"]): PrinterCfg => ({ id, name: id, type: "thermal", paper });
test("a counter's own printer wins, sets the receipt width, and other firms' choices stay", () => {
  const cfg = resolveCfg({ printers: [P("a", "t80"), P("b", "t58"), P("c", "a4")] });
  let dev = withDevicePrinter(cfg, { roles: { pos: ["other-firm"] } }, "pos", "b");
  assert.equal(devicePrinter(cfg, "pos", dev)?.id, "b");
  assert.equal(deviceFormat(cfg, "pos", dev), "t58");
  assert.equal(deviceFormat(cfg, "sale", dev), "a4");
  dev = withDevicePrinter(cfg, dev, "pos", null);
  assert.equal(devicePrinter(cfg, "pos", dev), null);
  assert.deepEqual(dev.roles?.pos, ["other-firm"]);
  assert.equal(deviceFormat(cfg, "pos", dev), "t80");
});
test("an A4 printer does not turn an A5 document into A4", () => {
  const cfg = resolveCfg({ printers: [P("c", "a4")], printing: { defaults: { sale: "a5" } } });
  assert.equal(deviceFormat(cfg, "sale", { roles: { sales: ["c"] } }), "a5");
});

test("a reprinted bill shows the balance saved with it; old bills and estimates show none", () => {
  const row = (doc_type: string, ui: object) => ({ id: "1", doc_number: "INV-1", doc_type, status: "active", payment_status: "paid", customer_name: "A", customer_phone: null, subtotal: 10, discount_total: 0, tax_total: 0, delivery: 0, grand_total: 10, paid_total: 0, balance: 10, notes: null, created_at: "2026-12-31T00:00:00Z", payload: { ui }, items: [], payments: [] }) as SavedSaleRow;
  const prev = (r: SavedSaleRow) => savedSaleToDoc(r).totals?.find((t) => t.label === "Previous balance")?.value;
  assert.equal(prev(row("sale", { previousBalance: 500 })), 500);
  assert.equal(prev(row("sale", {})), undefined);
  assert.equal(prev(row("quotation", { previousBalance: 500 })), undefined);
});

test("saved bill notes lose the quotes the database adds, and an empty note prints nothing", () => {
  assert.equal(plainNote('""'), null);
  assert.equal(plainNote('"Deliver \\"today\\"\\nplease"'), 'Deliver "today"\nplease');
  assert.equal(plainNote("plain"), "plain");
  assert.equal(plainNote(null), null);
});
