import { test } from "node:test";
import { strict as assert } from "node:assert";
import { classifyPostex, postexDashboard } from "./postex-dashboard";

test("PostEx wording wins over our status", () => {
  assert.equal(classifyPostex({ status: "in_transit", courier_status: "Out For Return" }), "out_for_return");
  assert.equal(classifyPostex({ status: "booked", courier_status: "Un-Booked" }), "unbooked");
  assert.equal(classifyPostex({ status: "in_transit", courier_status: "PostEx WareHouse" }), "warehouse");
  assert.equal(classifyPostex({ status: "delivered", courier_status: "Delivery Under Review" }), "under_review");
  assert.equal(classifyPostex({ status: "delivered", courier_status: null }), "delivered");
});
test("pending amount only counts open parcels", () => {
  const d = postexDashboard([
    { status: "booked", cod_amount: 1000, created_at: "2026-11-15T05:00:00Z" },
    { status: "delivered", cod_amount: 500, created_at: "2026-11-10T05:00:00Z" },
  ], "2026-11-08T00:00:00Z", "2026-11-15T00:00:00Z");
  assert.equal(d.total, 2); assert.equal(d.pendingAmount, 1000); assert.equal(d.todayOrders, 1);
});
