import type { PrintDoc } from "./print/render";
import type { SavedSaleRow } from "./pos-saved-invoice";

export type SavedPurchaseRow = {
  id: string; doc_number: string; doc_type: string; status: string; supplier_id: string | null; supplier_name: string | null;
  supplier_bill_no: string | null; ref_purchase_id: string | null; notes: string | null;
  discount_total: number; freight: number; grand_total: number; paid_total: number; balance: number; created_at: string;
};
type PurchaseLine = { name: string; unit: string; qty: number; rate: number; discount: number; taxPercent: number; lineTotal: number };

/** A saved purchase, order or purchase return as it prints, always with its own date. */
export function savedPurchaseToDoc(p: Omit<SavedPurchaseRow, "supplier_id" | "status" | "ref_purchase_id">, items: PurchaseLine[], store?: string): PrintDoc {
  const order = p.doc_type === "order";
  const meta: [string, string][] = [...(store ? [["Store", store] as [string, string]] : []), ...(p.supplier_bill_no ? [["Supplier bill #", p.supplier_bill_no] as [string, string]] : [])];
  return {
    kind: "purchase", id: p.id, title: order ? "Purchase Order" : p.doc_type === "purchase" ? "Purchase Invoice" : "Purchase Return", number: p.doc_number, date: p.created_at,
    party: p.supplier_name ? { label: "Party", name: p.supplier_name } : undefined,
    lines: items.map((i) => ({ name: i.name, unit: i.unit, qty: i.qty, rate: i.rate, discount: i.discount, taxPct: i.taxPercent, total: i.lineTotal })),
    meta: meta.length ? meta : undefined,
    totals: [...(p.discount_total ? [{ label: "Discount", value: -p.discount_total }] : []), ...(p.freight ? [{ label: "Bilty / transport", value: p.freight }] : []), { label: "Grand Total", value: p.grand_total, bold: true }],
    payments: !order && p.paid_total ? [{ method: "Paid", amount: p.paid_total }] : [], paid: order ? 0 : p.paid_total, balance: order ? 0 : p.balance, notes: p.notes ?? undefined,
  } as PrintDoc;
}

export type SavedPayment = { id: string; direction: "in" | "out"; method: string; amount: number; note: string; createdAt: string; party: string; phone: string };

/** Receipt (money in) or voucher (money out) for a saved payment. The balance of that day is not stored, so it is not shown. */
export function savedPaymentToDoc(p: SavedPayment): PrintDoc {
  const inn = p.direction === "in";
  return {
    kind: "receipt", id: p.id, title: inn ? "Payment In Receipt" : "Payment Out Voucher", number: `${inn ? "PIN" : "POUT"}-${p.id.slice(0, 6).toUpperCase()}`, date: p.createdAt,
    party: p.party ? { label: inn ? "Received from" : "Paid to", name: p.party, phone: p.phone || undefined } : undefined,
    payments: [{ method: p.method, amount: p.amount }],
    totals: [{ label: inn ? "Amount received" : "Amount paid", value: p.amount, bold: true }],
    notes: p.note || undefined,
  } as PrintDoc;
}

/** What Billing reads from sessionStorage ("pos-open-doc") to open a saved bill with everything it was saved with. */
export function billingHandoff(s: SavedSaleRow, convert = false): string {
  const cart = s.items.map((i, idx) => ({
    key: `conv-${s.id}-${idx}`, name: i.name, unit: i.unit ?? "pcs", rateType: "custom", price: Number(i.rate), qty: Number(i.qty),
    discount: Number(i.discount), taxPercent: Number(i.tax_percent), sku: i.sku ?? undefined, note: i.note ?? undefined,
  }));
  let saved: Record<string, unknown> = {};
  try {
    const raw: unknown = typeof s.payload === "string" ? JSON.parse(s.payload) : s.payload;
    if (raw && typeof raw === "object") { const ui = (raw as { ui?: unknown }).ui; saved = (ui && typeof ui === "object" ? ui : raw) as Record<string, unknown>; }
  } catch { /* an unreadable payload falls back to the saved lines */ }
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
  const pays = (s.payments ?? []).filter((p) => Number(p.amount) > 0).map((p) => ({ method: p.method, amount: String(Number(p.amount)) }));
  const payload = JSON.stringify({
    ...saved,
    cart: Array.isArray(saved.cart) && saved.cart.length ? saved.cart : cart,
    notes: str(saved.notes) ?? s.notes ?? "",
    customerName: str(saved.customerName) ?? s.customer_name ?? "",
    customerPhone: str(saved.customerPhone) ?? s.customer_phone ?? "",
    delivery: str(saved.delivery) ?? String(Number(s.delivery) || ""),
    pays: pays.length ? pays : undefined,
  });
  return JSON.stringify({ id: s.id, doc_number: s.doc_number, doc_type: s.doc_type, customer_name: s.customer_name, customer_phone: s.customer_phone, grand_total: s.grand_total, created_at: s.created_at, payload, status: s.status, convert: convert && s.doc_type === "quotation" });
}

/** Voucher for an expense or a manual day book entry, with its own date. */
export function voucherDoc(v: { id: string; what: "expense" | "entry"; date: string; category: string; method: string; amount: number; note?: string; store?: string; party?: string; direction?: string; status?: string }): PrintDoc {
  const expense = v.what === "expense";
  const meta: [string, string][] = [["Category", v.category], ["Method", v.method]];
  if (v.store) meta.unshift(["Store", v.store]);
  if (v.party) meta.push(["Person / party", v.party]);
  if (v.status) meta.push(["Status", v.status]);
  return {
    kind: "expense", id: v.id, title: expense ? "Expense Voucher" : v.direction === "in" ? "Cash In Voucher" : "Cash Out Voucher", number: `${expense ? "EXP" : "ENT"}-${v.id.slice(0, 6).toUpperCase()}`, date: v.date,
    meta, notes: v.note || undefined, totals: [{ label: "Amount", value: v.amount, bold: true }],
  } as PrintDoc;
}
