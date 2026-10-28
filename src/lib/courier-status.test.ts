import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { normalizeStatus, postexTrackResult } from "./courier-booking.server";

describe("courier status mapping", () => {
  test("delivered", () => assert.equal(normalizeStatus("Delivered to customer"), "delivered"));
  test("undelivered is not delivered", () => assert.notEqual(normalizeStatus("Undelivered - customer not available"), "delivered"));
  test("returned", () => assert.equal(normalizeStatus("Returned to shipper"), "returned"));
  test("out for delivery", () => assert.equal(normalizeStatus("Out For Delivery"), "out_for_delivery"));
  test("in transit", () => assert.equal(normalizeStatus("Arrived at hub"), "in_transit"));
});

describe("PostEx portal statuses", () => {
  test("Un-Assigned By Me is a merchant cancellation", () => assert.equal(normalizeStatus("Un-Assigned By Me"), "cancelled"));
  test("Unbooked stays booked (waiting for pickup), not in transit", () => assert.equal(normalizeStatus("Unbooked"), "booked"));
  test("Expired is cancelled", () => assert.equal(normalizeStatus("Expired"), "cancelled"));
  test("Delivery Under Review is an attempt, not delivered", () => assert.equal(normalizeStatus("Delivery Under Review"), "attempted"));
  test("Out For Return is a return", () => assert.equal(normalizeStatus("Out For Return"), "returned"));
  test("Picked By PostEx is in transit", () => assert.equal(normalizeStatus("Picked By PostEx"), "in_transit"));
  test("PostEx WareHouse is in transit", () => assert.equal(normalizeStatus("PostEx WareHouse"), "in_transit"));
  test("unknown wording keeps the current status", () => assert.equal(normalizeStatus("Something new"), ""));
  test("track result shows the exact portal wording", () => {
    const r = postexTrackResult({ dist: { transactionStatus: "Un-Assigned By Me", transactionStatusHistory: [{ transactionStatusMessage: "Booking Cancelled by Merchant" }] } });
    assert.equal(r.detail, "Un-Assigned By Me");
    assert.equal(r.status, "cancelled");
    assert.equal(r.note, "Booking Cancelled by Merchant");
  });
});
