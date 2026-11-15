import { test } from "node:test";
import { strict as assert } from "node:assert";
import { paymentReferenceNote } from "./payment-reference";

test("invoice reference is optional for party payments", () => {
  assert.equal(paymentReferenceNote("", "Cash received"), "Cash received");
  assert.equal(paymentReferenceNote(" ", " "), undefined);
});
test("invoice reference and note both remain available in the saved statement reference", () => {
  assert.equal(paymentReferenceNote(" INV-455 ", " Part payment "), "Invoice reference: INV-455 · Part payment");
});