import { test } from "node:test";
import { strict as assert } from "node:assert";
import { mapCourierStatus, needsDecision } from "./courier-status";
import { accountForCity, codDue, crmDashboard, customerHistory, localPhone, matchCity, matchPayout, payoutTotals, readPayoutSheet, similarCities, type CrmRow } from "./courier-crm";

test("every courier's own wording lands in the right list", () => {
  const cases: [string, string, string, string?][] = [
    ["leopards", "Delivered", "delivered"], ["leopards", "Delivered to Warehouse", "returned"], ["leopards", "Return To Sender", "returned"], ["leopards", "Being Return", "returning"],
    ["leopards", "Ready for Return", "attempted"], ["leopards", "Pending", "attempted"], ["leopards", "Assigned to Courier", "out_for_delivery"], ["leopards", "Pickup Request not Send", "booked"], ["leopards", "Arrived at Station", "in_transit"],
    ["trax", "Shipment - Delivered", "delivered"], ["trax", "Return - Delivered to Shipper", "returned"], ["trax", "Return - Confirm", "returning"], ["trax", "Return - In Transit", "returning"], ["trax", "Replacement - Collected", "delivered"],
    ["trax", "Shipment - Out for Delivery", "out_for_delivery"], ["trax", "Shipper Advise Requested", "attempted"], ["trax", "Shipment - On Hold", "attempted"], ["trax", "Shipment - Booked", "booked"],
    ["postex", "Out For Return", "returning"], ["postex", "Returned", "returned"], ["postex", "Attempt Made", "attempted"], ["postex", "Un-Assigned By Me", "cancelled"], ["postex", "Unbooked", "booked"], ["postex", "Delivery Under Review", "attempted"], ["postex", "PostEx WareHouse", "in_transit"],
    ["mnp", "Delivered", "delivered"], ["mnp", "Return to Shipper", "returned"], ["mnp", "Failed Delivered", "attempted"], ["mnp", "Return – Out For Delivery", "returning"], ["mnp", "Hold for Advice", "attempted"], ["mnp", "Booked", "booked"],
    ["tcs", "Delivered", "delivered", "OK"], ["tcs", "Partially Delivered", "attempted", "POK"], ["tcs", "Return To Origin", "returning", "RO"], ["tcs", "Returned to shipper", "returned", "RS"], ["tcs", "Out For Delivery", "out_for_delivery"], ["tcs", "Arrived at TCS Facility", "in_transit"],
    ["custom", "Undelivered", "attempted"], ["custom", "Customer refused", "attempted"], ["custom", "Something new", ""], ["custom", "", ""],
  ];
  for (const [courier, text, want, code] of cases) assert.equal(mapCourierStatus(courier, text, code), want, `${courier}: ${text}`);
  assert.ok(needsDecision("Shipper Advise Requested") && needsDecision("Ready for Return") && needsDecision("Hold for Advice"));
  assert.ok(!needsDecision("Out For Delivery") && !needsDecision(null));
});

test("phones are written the way couriers want them", () => {
  for (const p of ["03001234567", "+92 300 1234567", "923001234567", "00923001234567", "3001234567", "0300-1234567"]) assert.equal(localPhone(p), "03001234567", p);
  assert.equal(localPhone("042-35761234"), "04235761234");
});

test("a city only matches the same name; near names are offered, never used", () => {
  const list = [{ name: "LAHORE", code: "1" }, { name: "Lahore Cantt", code: "2" }, { name: "Karachi", code: "3" }];
  assert.equal(matchCity(list, " lahore ")?.code, "1");
  assert.equal(matchCity(list, "Lahor"), null);
  assert.deepEqual(similarCities(list, "Lahor"), ["LAHORE", "Lahore Cantt"]);
  assert.equal(matchCity(list, ""), null);
});

test("the courier for a parcel: city rule, then main courier, then first switched on; never ConfirmFlow", () => {
  const acc = (id: string, courier: string, settings = {}, isActive = true) => ({ id, courier, settings, isActive });
  const all = [acc("cf", "confirmflow"), acc("m", "manual"), acc("p", "postex"), acc("t", "trax", { crmDefault: true }), acc("l", "leopards", { cities: ["Gujrat"] }), acc("x", "tcs", { cities: ["Multan"] }, false)];
  assert.equal(accountForCity(all, "gujrat")?.id, "l");
  assert.equal(accountForCity(all, "Lahore")?.id, "t");
  assert.equal(accountForCity(all, "Multan")?.id, "t");
  assert.equal(accountForCity(all.slice(0, 3), "Lahore")?.id, "p");
  assert.equal(accountForCity(all.slice(0, 1), "Lahore"), null);
});

const NOW = Date.parse("2027-01-10T12:00:00+05:00");
const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const row = (o: Partial<CrmRow>): CrmRow => ({ id: String(Math.random()), status: "booked", courier: "postex", account_id: "p", cod_amount: 1000, city: "Lahore", created_at: ago(2), updated_at: ago(1), booked_at: ago(2), delivered_at: null, returned_at: null, return_received_at: null, settlement_id: null, courier_status: null, ...o });

test("dashboard: counts, money, courier results and what needs attention", () => {
  const d = crmDashboard([
    row({ status: "delivered", delivered_at: ago(1), created_at: ago(3), booked_at: ago(3) }),
    row({ status: "delivered", delivered_at: ago(1), settlement_id: "s", cod_received: 1000, courier_charge: 150, courier_tax: 24 }),
    row({ status: "returned", returned_at: ago(1), city: "Multan" }),
    row({ status: "attempted", courier_status: "Delivery Under Review" }),
    row({ status: "in_transit", updated_at: ago(5), created_at: ago(40), booked_at: ago(40) }),
    row({ status: "booking_failed", booked_at: null }), row({ status: "booking_failed", booked_at: null, booking_uncertain: true }),
    row({ status: "delivered", delivered_at: ago(20), created_at: ago(40), booked_at: ago(40), cod_amount: 500 }),
    row({ status: "cancelled" }),
  ], { sinceDay: "2027-01-04", now: NOW });
  assert.deepEqual([d.counts.all, d.counts.delivered, d.counts.returned, d.counts.to_book, d.counts.cancelled], [7, 2, 1, 2, 1]);
  assert.equal(d.deliveryRate, 66.7);
  assert.deepEqual(d.money, { codBooked: 4000, codOnTheWay: 2000, codDue: 1500, codDueOld: 500, codReceived: 1000, charges: 174 });
  assert.deepEqual(d.attention, { uncertain: 1, failed: 1, decision: 1, attempted: 0, stuck: 1, returnsToReceive: 1, followUps: 0 });
  assert.equal(d.couriers.length, 1);
  assert.deepEqual([d.couriers[0]!.parcels, d.couriers[0]!.rate, d.couriers[0]!.avgDays], [4, 66.7, 1.5]);
  assert.deepEqual(d.returnCities, [{ city: "Multan", returned: 1, finished: 1 }]);
  assert.equal(d.trend.length, 7);
  assert.equal(d.trend.at(-2)!.delivered, 2);
  assert.equal(codDue(row({ status: "returned" })), 0);
});

test("an empty shop gives zeros, not errors", () => {
  const d = crmDashboard([], { sinceDay: "2027-01-10", now: NOW });
  assert.equal(d.deliveryRate, null); assert.equal(d.trend.length, 1); assert.equal(d.counts.all, 0);
});

test("customer history warns about repeated returns", () => {
  const h = (...s: string[]) => customerHistory(s.map((status) => ({ status }))).risk;
  assert.equal(h(), "new"); assert.equal(h("booked"), "new"); assert.equal(h("delivered"), "good"); assert.equal(h("delivered", "returned"), "careful"); assert.equal(h("returned", "returning"), "risky"); assert.equal(h("delivered", "delivered", "delivered", "returned", "returned"), "careful");
});

test("a courier's payment sheet is read by its headings", () => {
  const r = readPayoutSheet([
    ["PostEx Payment Report"], [],
    ["S.No", "Tracking Number", "Order Ref", "COD Amount", "Shipping Charges", "Fuel Charges", "GST", "Status"],
    [1, 28708660000211, "INV-1", "1,500", 150, 10, 25.6, "Delivered"],
    [2, "2870866-0000212", "INV-2", 0, "Rs 100", 0, 16, "Returned"],
    ["", "Total", "", 1500, 250],
  ]);
  assert.equal(r.error, null);
  assert.deepEqual(r.lines, [{ tracking: "28708660000211", cod: 1500, charge: 160, tax: 25.6 }, { tracking: "28708660000212", cod: 0, charge: 100, tax: 16 }]);
  const t = readPayoutSheet([["CN #", "Collected Amount", "Delivery Charges", "Total Charges"], ["LE123456", 900, 100, 116]]);
  assert.deepEqual(t.lines, [{ tracking: "LE123456", cod: 900, charge: 116, tax: 0 }]);
  assert.match(readPayoutSheet([["Name", "Phone"], ["Ali", "0300"]]).error!, /tracking number column/);
});

test("sheet lines are paired with parcels; short payments and strangers are shown", () => {
  const p = (id: string, tn: string, status = "delivered", s: string | null = null) => ({ id, tracking_number: tn, status, cod_amount: 1000, settlement_id: s });
  const line = (tracking: string, cod: number | null = 1000) => ({ tracking, cod, charge: 100, tax: 16 });
  const m = matchPayout([line("A1111"), line("B2222", 900), line("C3333"), line("D4444"), line("R5555", null)], [p("a", "A-1111"), p("b", "b2222"), p("c", "C3333", "delivered", "old"), p("r", "R5555", "returned")]);
  assert.deepEqual(m.matched.map((x) => [x.parcel.id, x.cod, x.short]), [["a", 1000, 0], ["b", 900, 100], ["r", 0, 0]]);
  assert.deepEqual([m.unknown.map((x) => x.tracking), m.already.map((x) => x.tracking)], [["D4444"], ["C3333"]]);
  assert.deepEqual(payoutTotals(m.matched), { cod: 1900, charge: 300, tax: 48, net: 1552 });
});
