import { test } from "node:test";
import { strict as assert } from "node:assert";
import { customerDue, filterParties, mergeParties, partyTotals, planAdjust, supplierDues } from "./party-balance";

const cust = (o: object) => ({ id: "c", name: "Ali", phone: "03001234567", balance: 0, address: "", city: "Lahore", ...o });
const sup = (o: object) => ({ id: "s", name: "Ali", phone: "+923001234567", balance: 0, address: "", ...o });

test("adjusting lands exactly on the typed balance, up or down, for every kind of party", () => {
  for (const [hasCustomer, hasSupplier] of [[true, false], [false, true], [true, true]] as const)
    for (const current of [-20000, 0, 500.5, 20000])
      for (const target of [-15000, -25000, 0, 15000, 25000.75]) {
        const p = planAdjust({ hasCustomer, hasSupplier, current, target });
        assert.equal(current + (p.side === "customer" ? p.delta : -p.delta), target);
        assert.ok(p.side === "customer" ? hasCustomer : hasSupplier);
      }
});
test("20,000 to pay becomes 15,000 to pay through the supplier's opening balance", () => {
  assert.deepEqual(planAdjust({ hasCustomer: true, hasSupplier: true, current: -20000, target: -15000 }), { side: "supplier", delta: -5000 });
});
test("same balance changes nothing", () => assert.equal(planAdjust({ hasCustomer: false, hasSupplier: true, current: -5, target: -5 }).delta, 0));

test("dues from documents", () => {
  assert.equal(customerDue({ sales: [{ doc_type: "sale", grand_total: 110, payload: { customFields: [{ addToTotal: true, value: "10" }] } }, { doc_type: "return", grand_total: 20 }], pays: [{ direction: "in", amount: 30 }, { direction: "out", amount: 5 }] }), 55);
  assert.equal(supplierDues([{ supplier_id: "s", doc_type: "purchase", grand_total: 100, paid_total: 40 }, { supplier_id: "s", doc_type: "return", grand_total: 10, paid_total: 0 }], [{ supplier_id: "s", kind: "supplier_payment", amount: 20 }, { supplier_id: "s", kind: "purchase_refund", amount: 5 }]).get("s"), 35);
});

test("customer and supplier with one phone are one party; no record is hidden", () => {
  const one = mergeParties([cust({ balance: 100 })], [sup({ balance: 300 })]);
  assert.equal(one.length, 1);
  assert.equal(one[0].balance, -200);
  assert.equal(mergeParties([cust({}), cust({ id: "c2", phone: "+92 300 1234567" })], []).length, 2);
  assert.equal(mergeParties([cust({})], [sup({}), sup({ id: "s2" })]).length, 3);
});
test("search, filter, sort and totals", () => {
  const l = mergeParties([cust({ balance: 100 }), cust({ id: "c2", name: "Babar", phone: "", balance: 900 }), cust({ id: "c3", name: "Zed", phone: "" })], [sup({ id: "s", name: "Mill", phone: "", balance: 50 })]);
  const names = (o: object) => filterParties(l, o).map((p) => p.name);
  assert.deepEqual(names({ q: "+92 300" }), ["Ali"]);
  assert.deepEqual(names({ q: "0300123" }), ["Ali"]);
  assert.deepEqual(names({ filter: "receive", sort: "high" }), ["Babar", "Ali"]);
  assert.deepEqual(names({ filter: "pay" }), ["Mill"]);
  assert.deepEqual(names({ filter: "settled" }), ["Zed"]);
  assert.deepEqual(partyTotals(l), { all: 4, receive: 2, pay: 1, settled: 1, toReceive: 1000, toPay: 50 });
});
