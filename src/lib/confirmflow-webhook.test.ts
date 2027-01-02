import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readConfirmFlowEvent as read } from "./confirmflow-webhook";

test("only a real confirmation counts as confirmed", () => {
  for (const s of ["Confirmed", "order.confirmed", "order_confirmed"]) assert.equal(read({ status: s }).decision, "confirmed", s);
  for (const s of ["Pending Confirmation", "Awaiting confirmation", "Unconfirmed", "Not confirmed", "No answer"]) { const e = read({ status: s }); assert.equal(e.decision, null, s); assert.equal(e.delivery, "", s); }
  for (const s of ["Cancelled", "Rejected by customer"]) assert.equal(read({ status: s }).decision, "cancelled", s);
});

test("delivery wording is mapped; unknown wording changes nothing", () => {
  assert.equal(read({ status: "Out for delivery" }).delivery, "out_for_delivery");
  assert.equal(read({ status: "Delivered" }).delivery, "delivered");
  assert.equal(read({ status: "Return in transit" }).delivery, "returning");
  assert.equal(read({ status: "Something new" }).delivery, "");
  assert.equal(read({}).delivery, "");
});

test("references are found in every shape, with tracking and courier", () => {
  const e = read({ event: "order.updated", data: { external_id: "HBPOS-INV-1", order_number: "INV-1", order_id: 55, status: "Dispatched", tracking_number: "TN1", courier: "PostEx" } });
  assert.deepEqual(e.refs, ["HBPOS-INV-1", "INV-1", "55"]);
  assert.deepEqual([e.orderId, e.tracking, e.courier, e.text, e.delivery], [55, "TN1", "PostEx", "Dispatched", "in_transit"]);
  assert.deepEqual(read(null).refs, []);
  assert.deepEqual(read([1]).refs, []);
});

test("the overview counts what reached ConfirmFlow and what did not", async () => {
  const { confirmFlowOverview } = await import("./confirmflow-overview");
  const now = Date.parse("2027-01-10T12:00:00+05:00"), at = (d: number) => new Date(now - d * 86_400_000).toISOString();
  const r = (status: string, d: number, city = "lahore") => ({ status, confirmflow_status: "Pending Confirmation", created_at: at(d), cod: 800, total: 1000, city });
  const o = confirmFlowOverview([r("created", 0), r("duplicate", 3, "LAHORE"), r("created", 9, "Multan"), r("failed", 1), r("retry", 1), r("sending", 0)], { sinceDay: "2027-01-01", now });
  assert.deepEqual([o.sent, o.sentToday, o.sentWeek, o.problem, o.sending, o.cod, o.value, o.average], [3, 1, 2, 2, 1, 2400, 3000, 1000]);
  assert.deepEqual(o.cities, [{ name: "Lahore", count: 2 }, { name: "Multan", count: 1 }]);
  assert.equal(o.trend.length, 10);
});
