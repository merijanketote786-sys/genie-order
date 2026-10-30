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
