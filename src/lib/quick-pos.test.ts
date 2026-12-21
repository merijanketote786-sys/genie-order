import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { addQuickLine, parseQuickDiscount, parseQuickEntry, quickPayment, quickSaleData } from "./quick-pos";
import type { DbProduct } from "./products.functions";

const product = (over: Partial<DbProduct> = {}): DbProduct => ({
  name: "Sugar", unit: "Kg", p100: null, p250: null, p500: null, sale: 100, stock: 10,
  customSale: null, customP100: null, customP250: null, customP500: null, ...over,
});
const rules = { taxEnabled: false, defaultTaxPct: 0, taxInclusive: false, wholesaleOn: true };

describe("quick POS entry", () => {
  test("a quantity typed before * is used for the item", () => {
    assert.deepEqual(parseQuickEntry("3*sugar"), { qty: 3, term: "sugar" });
    assert.deepEqual(parseQuickEntry("2.5 * 8964"), { qty: 2.5, term: "8964" });
    assert.deepEqual(parseQuickEntry("8964000123"), { qty: 1, term: "8964000123" });
  });

  test("scanning the same item again raises its quantity instead of adding a row", () => {
    const one = addQuickLine([], product(), 1, rules);
    const two = addQuickLine(one?.cart ?? [], product(), 2, rules);
    assert.equal(two?.cart.length, 1);
    assert.equal(two?.cart[0]?.qty, 3);
  });

  test("wholesale rate applies once the minimum quantity is reached", () => {
    const p = product({ wholesale: 90, wholesaleMinQty: 5 });
    assert.equal(addQuickLine([], p, 4, rules)?.cart[0]?.price, 100);
    assert.equal(addQuickLine([], p, 5, rules)?.cart[0]?.price, 90);
  });

  test("an item without a sale rate is not added", () => {
    assert.equal(addQuickLine([], product({ sale: null }), 1, rules), null);
  });

  test("item discount accepts an amount or a percentage and never exceeds the line", () => {
    assert.equal(parseQuickDiscount("50", 400), 50);
    assert.equal(parseQuickDiscount("10%", 400), 40);
    assert.equal(parseQuickDiscount("900", 400), 400);
    assert.equal(parseQuickDiscount("", 400), 0);
    assert.equal(parseQuickDiscount("abc", 400), null);
  });
});

describe("quick POS payment", () => {
  test("empty amount received pays the whole bill by the chosen method", () => {
    const p = quickPayment(350, "", "Cash");
    assert.deepEqual(p.payments, [{ method: "Cash", amount: 350 }]);
    assert.equal(p.change, 0);
    assert.equal(p.credit, 0);
  });

  test("more cash than the bill gives change to return", () => {
    const p = quickPayment(350, "500", "Cash");
    assert.equal(p.change, 150);
    assert.equal(p.credit, 0);
  });

  test("less than the bill leaves the rest on credit", () => {
    const p = quickPayment(350, "100", "Bank");
    assert.deepEqual(p.payments, [{ method: "Bank", amount: 100 }, { method: "Credit", amount: 250 }]);
    assert.equal(p.credit, 250);
  });

  test("Credit puts the whole bill on credit whatever was typed", () => {
    const p = quickPayment(350, "500", "Credit");
    assert.deepEqual(p.payments, [{ method: "Credit", amount: 350 }]);
    assert.equal(p.methodLabel, "Credit");
  });

  test("the saved bill carries the same lines, totals and payments", () => {
    const cart = addQuickLine([], product(), 2, rules)?.cart ?? [];
    const pay = quickPayment(200, "", "Cash");
    const d = quickSaleData({ cart, subtotal: 200, taxTotal: 0, itemDiscount: 0, total: 200, customerName: " Ali ", customerPhone: "", pay, method: "Cash", currency: "Rs", invoiceText: "x", clientRef: "ref-1", creditTaxName: "Credit tax" });
    assert.equal(d.docType, "sale");
    assert.equal(d.customerName, "Ali");
    assert.equal(d.phone, undefined);
    assert.deepEqual(d.items.map((i) => [i.name, i.qty, i.rate, i.lineTotal]), [["Sugar", 2, 100, 200]]);
    assert.deepEqual(d.payments, [{ method: "Cash", amount: 200 }]);
    assert.equal(d.clientRef, "ref-1");
    assert.ok(!("salesmanId" in d.ui) && !("commissionPct" in d.ui));
  });

  test("the saved bill carries the chosen salesman and the one-bill commission %", () => {
    const cart = addQuickLine([], product(), 2, rules)?.cart ?? [];
    const pay = quickPayment(200, "", "Cash");
    const base = { cart, subtotal: 200, taxTotal: 0, itemDiscount: 0, total: 200, customerName: "", customerPhone: "", pay, method: "Cash" as const, currency: "Rs", invoiceText: "x", clientRef: "r", creditTaxName: "Credit tax" };
    const custom = quickSaleData({ ...base, salesmanId: "u-1", commissionPct: " 12.5 " }).ui as Record<string, unknown>;
    assert.equal(custom["salesmanId"], "u-1");
    assert.equal(custom["commissionPct"], "12.5");
    // Empty custom % = the salesman's usual percentage; a cashier's bill sends no percentage at all.
    assert.equal((quickSaleData({ ...base, salesmanId: "u-1", commissionPct: "" }).ui as Record<string, unknown>)["commissionPct"], "");
    assert.ok(!("commissionPct" in quickSaleData({ ...base, salesmanId: "u-1" }).ui));
  });
});

import { modifyForm, modifyQuickLine, withFreeNotes } from "./quick-pos";
import { stockDeduction, lineTotal } from "./pos";
import { parseScaleReading } from "./weighing-scale";

describe("quick POS Modify Item", () => {
  const base = () => addQuickLine([], product({ minSalePrice: 80 }), 2, rules)!.cart[0]!;
  const mrules = { allowFractional: true, minSaleOn: true };
  const ok = (r: ReturnType<typeof modifyQuickLine>) => { if ("error" in r) throw new Error(r.error); return r.line; };

  test("quantity, new price and a percentage discount are applied together", () => {
    const l = ok(modifyQuickLine(base(), { ...modifyForm(base()), qty: "4", price: "90", discBy: "pct", disc: "10" }, mrules));
    assert.equal(l.qty, 4);
    assert.equal(l.price, 90);
    assert.equal(l.priceManual, true);
    assert.equal(l.discount, 36);
    assert.equal(lineTotal(l), 324);
  });

  test("a discount amount is never more than the line", () => {
    assert.equal(ok(modifyQuickLine(base(), { ...modifyForm(base()), discBy: "amt", disc: "999" }, mrules)).discount, 200);
  });

  test("free quantity leaves stock but is not charged, and prints as a note", () => {
    const l = ok(modifyQuickLine(base(), { ...modifyForm(base()), freeQty: "1" }, mrules));
    assert.equal(lineTotal(l), 200);
    assert.equal(stockDeduction(l), 3);
    assert.equal(withFreeNotes([l])[0]?.note, "Free: 1 Kg");
  });

  test("a price below the minimum sale price, a zero quantity and a discount over 100% are refused", () => {
    assert.ok("error" in modifyQuickLine(base(), { ...modifyForm(base()), price: "70" }, mrules));
    assert.ok("error" in modifyQuickLine(base(), { ...modifyForm(base()), qty: "0" }, mrules));
    assert.ok("error" in modifyQuickLine(base(), { ...modifyForm(base()), discBy: "pct", disc: "120" }, mrules));
    assert.ok("error" in modifyQuickLine(base(), { ...modifyForm(base()), qty: "1.5" }, { ...mrules, allowFractional: false }));
  });

  test("a weighing scale line gives the weight and its unit", () => {
    assert.deepEqual(parseScaleReading("ST,GS,+  1.250kg\r\n"), { weight: 1.25, unit: "kg" });
    assert.deepEqual(parseScaleReading("0.300 kg\n  482 g"), { weight: 482, unit: "g" });
    assert.equal(parseScaleReading("- 0.020kg"), null);
  });
});

import { quickBillDiscount, quickCharges, quickSplitPayment } from "./quick-pos";
import { totals, customChargesTotal } from "./pos";

describe("quick POS bill-level buttons", () => {
  test("bill discount as an amount or a percentage comes off the bill total", () => {
    assert.equal(quickBillDiscount("50", 400)?.amount, 50);
    const pct = quickBillDiscount("10%", 400);
    assert.equal(pct?.amount, 40);
    assert.deepEqual(pct?.ui, { billDiscount: "10", discType: "pct" });
    assert.equal(quickBillDiscount("900", 400)?.amount, 400);
    assert.equal(quickBillDiscount("abc", 400), null);
  });

  test("additional charges are added to the bill total", () => {
    const cart = addQuickLine([], product(), 2, rules)?.cart ?? [];
    const charges = quickCharges("150");
    assert.equal(totals(cart, 20, 0, customChargesTotal(charges ?? [])).total, 330);
    assert.deepEqual(quickCharges(""), []);
    assert.equal(quickCharges("-5"), null);
  });

  test("split payments leave only the unpaid part on credit", () => {
    const p = quickSplitPayment(1000, [{ method: "Cash", amount: "400" }, { method: "Bank", amount: "350" }, { method: "Card", amount: "" }]);
    assert.ok(!("error" in p));
    if ("error" in p) return;
    assert.deepEqual(p.payments, [{ method: "Cash", amount: 400 }, { method: "Bank", amount: 350 }, { method: "Credit", amount: 250 }]);
    assert.equal(p.paid, 750);
    assert.equal(p.credit, 250);
  });

  test("split payments can never be more than the bill", () => {
    assert.deepEqual(quickSplitPayment(500, [{ method: "Cash", amount: "400" }, { method: "Bank", amount: "200" }]), { error: "Payments are more than the bill total" });
  });

  test("the saved bill carries bill discount, charges, remarks and every payment", () => {
    const cart = addQuickLine([], product(), 2, rules)?.cart ?? [];
    const pay = quickSplitPayment(330, [{ method: "Cash", amount: "100" }, { method: "Bank", amount: "130" }]);
    if ("error" in pay) throw new Error(pay.error);
    const d = quickSaleData({ cart, subtotal: 200, taxTotal: 0, itemDiscount: 0, total: 330, customerName: "Ali", customerPhone: "", pay, method: "Cash", currency: "Rs", invoiceText: "x", clientRef: "r", creditTaxName: "Credit tax",
      billDiscount: quickBillDiscount("20", 200)!, charges: quickCharges("150")!, notes: " Deliver by 5pm " });
    assert.equal(d.discountTotal, 20);
    assert.equal(d.notes, "Deliver by 5pm");
    assert.deepEqual(d.payments, [{ method: "Cash", amount: 100 }, { method: "Bank", amount: 130 }, { method: "Credit", amount: 100 }]);
    assert.deepEqual(d.ui.pays, [{ method: "Cash", amount: "100" }, { method: "Bank", amount: "130" }]);
    assert.equal(customChargesTotal(d.ui.customFields), 150);
  });
});
