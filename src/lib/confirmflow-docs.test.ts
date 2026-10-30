import { test } from "node:test";
import { strict as assert } from "node:assert";
import { sourceEstimateNumber, estimateInvoiceNumber } from "./pos-doc-number";
import { canPushDoc } from "../components/confirmflow-push";

test("open estimates and invoices can be pushed; cancelled or converted ones cannot", () => {
  assert.equal(canPushDoc({ doc_type: "quotation", status: "completed" }), true);
  assert.equal(canPushDoc({ doc_type: "sale", status: "completed" }), true);
  assert.equal(canPushDoc({ doc_type: "quotation", status: "converted" }), false);
  assert.equal(canPushDoc({ doc_type: "sale", status: "cancelled" }), false);
  assert.equal(canPushDoc({ doc_type: "return", status: "completed" }), false);
});

test("an invoice converted from an estimate maps back to that estimate number", () => {
  assert.equal(sourceEstimateNumber(estimateInvoiceNumber("QT-00053")), "QT-00053");
  assert.equal(sourceEstimateNumber("SALE-9"), null);
});

import { buildConfirmFlowOrder, draftExternalId, draftTag } from "./confirmflow-order";

test("an unsaved bill gets one stable ConfirmFlow ID from its save reference", () => {
  const ref = "1a2b3c4d-5e6f-4a1b-8c9d-0e1f2a3b4c5d";
  assert.equal(draftTag(ref), "DRAFT-1A2B3C4D5E6F");
  assert.equal(draftExternalId("HBPOS-", ref), "HBPOS-DRAFT-1A2B3C4D5E6F");
  assert.equal(draftExternalId("HBPOS-", ref), draftExternalId("HBPOS-", ref));
});

test("the WhatsApp message goes as the order note with its line breaks", () => {
  const { order } = buildConfirmFlowOrder({ externalId: "HBPOS-DRAFT-1", name: "Ali", phone: "03001234567", city: "Lahore", address: "House 10, Road", total: 1000, delivery: 0, cod: 1000, lines: [{ name: "Soap", qty: 1, rate: 1000 }], note: "*Shop*\nInvoice: Draft\n\n\n\nTotal: 1000" });
  assert.equal(order!.note, "*Shop*\nInvoice: Draft\n\nTotal: 1000");
});
