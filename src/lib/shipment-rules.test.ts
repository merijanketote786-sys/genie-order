import { test } from "node:test";
import { strict as assert } from "node:assert";
import { codFromInvoice, duplicateShipmentError, shipmentFieldErrors, statusesFor, summarize } from "./shipment-rules";

test("an invoice with an open shipment cannot get a second one unless marked additional parcel", () => {
  const existing = [{ status: "booked", doc_number: "INV-1", tracking_number: "CN9" }];
  assert.match(duplicateShipmentError(existing, false) ?? "", /already has a shipment \(tracking CN9\)/);
  assert.equal(duplicateShipmentError(existing, true), null);
});

test("a cancelled or returned shipment frees the invoice for a new one", () => {
  assert.equal(duplicateShipmentError([{ status: "cancelled", doc_number: "INV-1", tracking_number: null }], false), null);
  assert.equal(duplicateShipmentError([{ status: "returned", doc_number: "INV-1", tracking_number: "X" }], false), null);
});

test("COD comes from the unpaid invoice balance and is never negative", () => {
  assert.equal(codFromInvoice({ balance: 1250.5 }), 1250.5);
  assert.equal(codFromInvoice({ balance: -20 }), 0);
  assert.equal(codFromInvoice({ balance: 900, status: "cancelled" }), 0);
});

test("booking and delivery filters combine", () => {
  assert.deepEqual(statusesFor("failed", "all"), ["booking_failed"]);
  assert.deepEqual(statusesFor("booked", "delivered"), ["delivered"]);
  assert.deepEqual(statusesFor("not_booked", "delivered"), []);
  assert.equal(statusesFor("all", "all"), null);
});

test("summary cards count each status group", () => {
  const s = summarize(["booked", "in_transit", "attempted", "delivered", "returned", "cancelled", "booking_failed", "draft"].map((status) => ({ status })));
  assert.deepEqual(s, { total: 8, booked: 1, inTransit: 2, delivered: 1, returned: 1, cancelled: 1, failed: 1 });
});

test("a city ID is not asked for (it is looked up); COD limits of a courier are checked before booking", () => {
  const f = { name: "Ali", phone: "03001234567", address: "Street 1", city: "Lahore", weightKg: 0.5, pieces: 1, cod: 100 };
  for (const c of ["postex", "trax", "leopards", "tcs", "mnp", "manual"]) assert.deepEqual(shipmentFieldErrors(c, f), []);
  assert.match(shipmentFieldErrors("mnp", { ...f, cod: 100_000 })[0]!, /99,999/);
  assert.match(shipmentFieldErrors("tcs", { ...f, cod: 250_001 })[0]!, /250,000/);
});
