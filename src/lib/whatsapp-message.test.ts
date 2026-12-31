import test from "node:test";
import assert from "node:assert/strict";
import type { PrintDoc } from "./print/render";
import { waHeading, waMessage } from "./whatsapp-message";
import { withPdfLink } from "./whatsapp-link";

const doc: PrintDoc = {
  kind: "pos", title: "Invoice", number: "INV-1", date: "2026-12-31T08:00:00Z",
  party: { label: "Customer", name: "Ahmad", phone: "03000000001", address: "Karachi" },
  meta: [["Goods adda", "Niazi"]],
  lines: [
    { name: "Surf", unit: "1kg", qty: 2, rate: 420, total: 840 },
    { name: "Soap", unit: "piece", qty: 10, rate: 60.5, discount: 5, taxPct: 10, taxAmount: 60, total: 660, note: "blue" },
  ],
  totals: [{ label: "Subtotal", value: 1440 }, { label: "Tax", value: 60 }, { label: "Discount", value: 100, neg: true }, { label: "Grand Total", value: 1400, bold: true }],
  payments: [{ method: "Cash", amount: 1000 }, { method: "Credit", amount: 400 }], paid: 1000, balance: 400,
};

test("the message carries every figure of the bill", () => {
  assert.equal(waMessage(doc, "HB"), [
    "*HB*", "*Invoice: INV-1*", "Date: 31/12/2026", "Customer: Ahmad", "Phone: 03000000001", "Address: Karachi", "Goods adda: Niazi", "",
    "*Items (2)*", "1. *Surf*", "   Qty: 2 (1kg) × Rs 420 = Rs 840",
    "2. *Soap*", "   Qty: 10 (piece) × Rs 60.5", "   Discount: -Rs 5", "   Tax 10%: Rs 60", "   Item total: Rs 660", "   Note: blue", "",
    "Subtotal: Rs 1,440", "Tax: Rs 60", "Discount: -Rs 100", "*Grand Total: Rs 1,400*", "Paid: Rs 1,000", "Payment: Cash Rs 1,000", "*Balance: Rs 400*", "", "Thank you!",
  ].join("\n"));
});

test("the PDF link stays near the top, before the items", () => {
  const t = withPdfLink(waMessage(doc, "HB"), "https://x/d/abc");
  assert.ok(t.indexOf("PDF: https://x/d/abc") < t.indexOf("*Items"));
});

test("an estimate has no paid or balance line, and a written date is not re-read", () => {
  const t = waMessage({ ...doc, title: "Estimate", paid: undefined, balance: undefined, payments: undefined, date: "01/02/2027" }, "");
  assert.doesNotMatch(t, /Paid|Balance|Payment/);
  assert.match(t, /Date: 01\/02\/2027/);
});

test("a very long bill says how many items are left out and still shows the totals", () => {
  const t = waMessage({ ...doc, lines: Array.from({ length: 300 }, () => doc.lines![0]!) }, "HB");
  assert.match(t, /\.\.\.and \d+ more \(see the PDF\)/);
  assert.match(t, /Grand Total: Rs 1,400/);
  assert.ok(t.length < 6000);
});

test("the PDF button's text is the heading and the link", () => {
  assert.equal(withPdfLink(waHeading(doc, "HB"), "https://x/d/abc"), "*HB*\n*Invoice: INV-1*\nDate: 31/12/2026\nPDF: https://x/d/abc");
});
