import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrinterCfg } from "@/lib/pos-config";
import { usbLanguage } from "@/lib/usb-label-printer";
import { tsplLabel } from "@/lib/zpl";
import { labelOutput, withShopLabelPrinter } from "./label-output";

const P = (id: string, type: PrinterCfg["type"], deviceName?: string): PrinterCfg => ({ id, name: id, type, paper: "custom", ...(deviceName ? { deviceName } : {}) });
const cfg = (printers: PrinterCfg[], label?: string) => ({ printers, printerDefaults: label ? { label } : {} });

test("this device's choice wins, then the shop's, then the print window", () => {
  const shop = cfg([P("bill", "thermal", "XP-80"), P("l1", "label", "TSC A"), P("l2", "label", "TSC B")], "l2");
  assert.deepEqual(labelOutput(shop, {}, true), { via: "windows", deviceName: "TSC B", name: "l2", from: "shop" });
  assert.equal(labelOutput(shop, { label: { via: "windows", deviceName: "Zebra" } }, true).name, "Zebra");
  assert.equal(labelOutput(shop, { label: { via: "window" } }, true).via, "window");
  assert.equal(labelOutput(cfg([P("bill", "thermal", "XP-80")]), {}, true).from, "none");
});
test("a browser cannot print to a Windows printer: the window opens and names the printer", () => {
  assert.deepEqual(labelOutput(cfg([P("l1", "label", "TSC A")]), {}, false), { via: "window", name: "Print window", from: "shop", hint: "l1" });
  assert.equal(labelOutput(cfg([]), { label: { via: "windows", deviceName: "Zebra" } }, false).hint, "Zebra");
});
test("making a printer the shop's default adds it once and keeps the other defaults", () => {
  const base = { printers: [P("bill", "thermal")], printerDefaults: { pos: "bill" } };
  const one = withShopLabelPrinter(base, "TSC A", "TSC", "new");
  assert.deepEqual([one.printers.length, one.defaults], [2, { pos: "bill", label: "new" }]);
  assert.equal(withShopLabelPrinter({ printers: one.printers, printerDefaults: one.defaults }, "TSC A", "TSC", "again").printers.length, 2);
});
test("TSC and Xprinter get TSPL with black as 0 bits; others ZPL", () => {
  assert.equal(usbLanguage({ vendorId: 0x1203 }), "tspl");
  assert.equal(usbLanguage({ productName: "XP-365B" }), "tspl");
  assert.equal(usbLanguage({ vendorId: 0x0a5f, productName: "LP 2844-Z" }), "zpl");
  const out = tsplLabel({ widthMm: 50, heightMm: 25, gapMm: 2, heightDots: 1, bytesPerRow: 2, data: new Uint8Array([0xff, 0x0f]), copies: 3 });
  const text = new TextDecoder("latin1").decode(out);
  assert.ok(text.startsWith("SIZE 50 mm,25 mm\r\nGAP 2 mm,0 mm\r\n") && text.endsWith("\r\nPRINT 1,3\r\n"));
  const at = text.indexOf("BITMAP 0,0,2,1,0,") + "BITMAP 0,0,2,1,0,".length;
  assert.deepEqual([...out.slice(at, at + 2)], [0x00, 0xf0]);
});
