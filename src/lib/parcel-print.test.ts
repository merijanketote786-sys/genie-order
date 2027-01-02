import { test } from "node:test";
import assert from "node:assert/strict";
import { handoverHtml, labelsHtml, type PrintParcel } from "./parcel-print";

const shop = { name: "A & B", phone: "0300", address: "Road" };
const row = (x: Partial<PrintParcel> = {}): PrintParcel => ({ doc_number: "INV-1", courier: "postex", tracking_number: "CX1", consignee_name: '<img src=x onerror="alert(1)">', consignee_phone: "0300", consignee_address: "House 1", city: "Lahore", cod_amount: 1500, weight_kg: 0.5, pieces: 1, item_summary: "<b>Soap</b>", ...x });

test("labels escape customer text and show COD, paid and unbooked parcels plainly", () => {
  const html = labelsHtml([row(), row({ cod_amount: 0, tracking_number: null })], shop, () => "<svg/>");
  assert.ok(!html.includes("<img") && !html.includes("<b>Soap") && html.includes("A &amp; B"));
  assert.match(html, /Rs 1,500/); assert.match(html, /No cash to collect/); assert.match(html, /Not booked yet/);
});

test("the handover list has one page per courier with its own totals", () => {
  const html = handoverHtml([row(), row({ cod_amount: 500 }), row({ courier: "tcs" })], shop, "now");
  assert.equal(html.match(/<section>/g)!.length, 2); assert.match(html, /2 parcels/); assert.match(html, /Rs 2,000/); assert.ok(!html.includes("<img"));
});
