import { test } from "node:test";
import { strict as assert } from "node:assert";
import { ledgerTx, packTx, txRules, unpackTx, type Tx } from "./tx-rules";
import { billingHandoff, savedPaymentToDoc, savedPurchaseToDoc, voucherDoc } from "./saved-docs";
import type { SavedSaleRow } from "./pos-saved-invoice";

const yes = () => true;
const rules = (t: Partial<Tx>, can: (p: string) => boolean = yes, on: (s: string, l: string) => boolean = yes) => txRules({ kind: "sale", id: "1", number: "INV-1", docType: "sale", ...t }, can, on);

test("a saved bill offers everything; a cancelled one can only be printed", () => {
  assert.deepEqual(rules({}), { edit: true, cancelLabel: "Cancel", print: true });
  assert.deepEqual(rules({ kind: "purchase", docType: "purchase" }), { edit: true, cancelLabel: "Cancel", print: true });
  for (const kind of ["sale", "purchase"] as const) assert.deepEqual(rules({ kind, status: "cancelled" }), { edit: false, cancelLabel: null, print: true });
});
test("a sale return is never opened for editing, because Billing would save it as a sale", () => {
  assert.deepEqual(rules({ docType: "return" }), { edit: false, cancelLabel: "Cancel", print: true });
});
test("staff permission and plan switches hide actions", () => {
  assert.equal(rules({}, (p) => p !== "edit_sale").edit, false);
  assert.equal(rules({}, yes, (_s, l) => l !== "Edit / cancel invoice").cancelLabel, null);
  assert.equal(rules({ kind: "purchase" }, (p) => p !== "manage_purchases").edit, false);
});
test("only a payment without a bill can be deleted on its own", () => {
  assert.equal(rules({ kind: "payment", standalone: true }).cancelLabel, "Delete");
  assert.equal(rules({ kind: "payment", standalone: false }).cancelLabel, null);
});
test("ledger rows and report rows point at the right transaction", () => {
  assert.equal(ledgerTx({ id: "a", entity: "sale", kind: "Sale return", ref: "RET-1", standalone: true }).docType, "return");
  assert.equal(ledgerTx({ id: "a", entity: "purchase", kind: "Purchase", ref: "PUR-1", standalone: true }).docType, "purchase");
  assert.deepEqual(unpackTx(packTx({ kind: "sale", id: "a", number: "INV-1", docType: "sale" })), { kind: "sale", id: "a", number: "INV-1", docType: "sale", status: undefined, standalone: false });
  for (const bad of ["", undefined, 5, "{"]) assert.equal(unpackTx(bad), null);
});
test("reprints carry the saved date, not today's", () => {
  const at = "2026-10-20T09:00:00Z";
  const p = savedPurchaseToDoc({ id: "1", doc_number: "PUR-1", doc_type: "purchase", supplier_name: "S", supplier_bill_no: null, notes: null, discount_total: 0, freight: 0, grand_total: 10, paid_total: 0, balance: 10, created_at: at }, []);
  assert.equal(p.date, at);
  assert.equal(savedPaymentToDoc({ id: "abcdef12", direction: "in", method: "Cash", amount: 5, note: "", createdAt: at, party: "A", phone: "" }).date, at);
  assert.equal(voucherDoc({ id: "abcdef12", what: "expense", date: "2026-10-20", category: "Rent", method: "Cash", amount: 5 }).date, "2026-10-20");
});
test("opening a bill for editing keeps its discounts, charges and payments", () => {
  const sale = { id: "1", doc_number: "INV-1", doc_type: "sale", customer_name: "A", customer_phone: "", grand_total: 90, delivery: 0, notes: null, status: "completed", created_at: "2026-10-20T09:00:00Z",
    items: [{ name: "Item", unit: "pcs", qty: 1, rate: 100, discount: 0, tax_percent: 0 }], payments: [{ method: "Cash", amount: 50 }, { method: "Cash", amount: 0 }],
    payload: JSON.stringify({ ui: { cart: [{ key: "k", name: "Item", price: 100, qty: 1 }], discount: "10" } }) } as unknown as SavedSaleRow;
  const out = JSON.parse(billingHandoff(sale)) as { created_at: string; payload: string };
  const ui = JSON.parse(out.payload) as { discount: string; pays: unknown; cart: unknown[] };
  assert.equal(out.created_at, sale.created_at);
  assert.equal(ui.discount, "10");
  assert.equal(ui.cart.length, 1);
  assert.deepEqual(ui.pays, [{ method: "Cash", amount: "50" }]);
});
