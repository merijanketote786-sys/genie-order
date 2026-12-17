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
  });
});
