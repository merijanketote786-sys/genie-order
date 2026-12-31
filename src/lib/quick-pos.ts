import { billDiscountAmount, productTaxPercent } from "./pos-tax";
import type { InvoiceCustomField } from "./pos-config";
import { autoRate, lineTax, lineTotal, packLabel, stockDeduction, type CartLine, type PayMethod, type PaymentPart } from "./pos";
import type { DbProduct } from "./products.functions";

const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** "3*sugar" or "2.5 * 8964" = quantity first, then the item; anything else is the item with quantity 1. */
export function parseQuickEntry(text: string): { qty: number; term: string } {
  const t = text.trim();
  const m = /^(\d+(?:\.\d+)?)\s*\*\s*(.+)$/.exec(t);
  const qty = m ? Number(m[1]) : 1;
  return m && qty > 0 ? { qty, term: (m[2] ?? "").trim() } : { qty: 1, term: t };
}

/** Item discount typed as an amount ("50") or a percentage of the line ("10%"); never more than the line. */
export function parseQuickDiscount(text: string, gross: number): number | null {
  const t = text.trim();
  if (!t) return 0;
  const pct = /^(\d+(?:\.\d+)?)\s*%$/.exec(t);
  const v = pct ? (gross * Math.min(100, Number(pct[1]))) / 100 : Number(t);
  if (!Number.isFinite(v) || v < 0) return null;
  return r2(Math.min(v, Math.max(0, gross)));
}

export type QuickLineRules = { taxEnabled: boolean; defaultTaxPct: number; taxInclusive: boolean; wholesaleOn: boolean };

/** Adds an item at its sale rate; the same item scanned again only raises the quantity. */
export function addQuickLine(cart: CartLine[], p: DbProduct, qty: number, rules: QuickLineRules): { cart: CartLine[]; key: string } | null {
  if (p.sale == null) return null;
  const key = `${p.name}|sale`;
  const q = qty > 0 ? qty : 1;
  if (cart.some((l) => l.key === key)) {
    return { key, cart: cart.map((l) => (l.key === key ? withRate({ ...l, qty: r3(l.qty + q) }) : l)) };
  }
  const line: CartLine = {
    key, ...(p.id ? { productId: p.id } : {}), name: p.name, unit: p.unit, rateType: "sale", price: p.sale, basePrice: p.sale,
    wholesalePrice: rules.wholesaleOn ? p.wholesale ?? null : null,
    wholesaleMinQty: rules.wholesaleOn ? p.wholesaleMinQty ?? null : null,
    minSalePrice: p.minSalePrice ?? null, qty: q, discount: 0,
    taxPercent: productTaxPercent(rules.taxEnabled, p.taxPercent, rules.defaultTaxPct), taxIncl: rules.taxInclusive,
    ...(p.sku ? { sku: p.sku } : {}), ...(p.barcode ? { barcode: p.barcode } : {}),
  };
  return { key, cart: [...cart, withRate(line)] };
}

/** Quantity changes switch the rate between sale and wholesale unless the cashier typed a rate. */
export const withRate = (l: CartLine): CartLine => ({ ...l, price: autoRate(l) });

/** What the cashier typed in the Modify Item popup; the discount is either a percentage or an amount. */
export type ModifyForm = { qty: string; unit: string; discBy: "pct" | "amt"; disc: string; price: string; freeQty: string };
export type ModifyRules = { allowFractional: boolean; minSaleOn: boolean; money?: (n: number) => string };

export const modifyForm = (l: CartLine): ModifyForm => ({
  qty: String(l.qty), unit: packLabel(l), discBy: l.discount ? "amt" : "pct", disc: l.discount ? String(l.discount) : "",
  price: String(l.price), freeQty: l.freeQty ? String(l.freeQty) : "",
});

/** Line discount in rupees for the typed quantity and price; null when the text is not a valid discount. */
export function modifyDiscount(f: Pick<ModifyForm, "discBy" | "disc">, gross: number): number | null {
  const t = f.disc.trim();
  if (!t) return 0;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return null;
  if (f.discBy === "pct") return n > 100 ? null : r2((gross * n) / 100);
  return r2(Math.min(n, Math.max(0, gross)));
}

/** Applies the Modify Item popup to one bill line, or says which field is wrong. */
export function modifyQuickLine(l: CartLine, f: ModifyForm, rules: ModifyRules): { line: CartLine } | { error: string } {
  const qty = Number(f.qty.trim());
  if (!f.qty.trim() || !Number.isFinite(qty) || qty <= 0) return { error: "Quantity must be greater than 0" };
  const free = f.freeQty.trim() === "" ? 0 : Number(f.freeQty.trim());
  if (!Number.isFinite(free) || free < 0) return { error: "Free quantity is invalid" };
  if (!rules.allowFractional && (!Number.isInteger(qty) || !Number.isInteger(free))) return { error: "Decimal quantity not allowed (Settings > Inventory)" };
  const price = Number(f.price.trim());
  if (!f.price.trim() || !Number.isFinite(price) || price < 0) return { error: "Enter a valid price" };
  if (rules.minSaleOn && l.minSalePrice != null && l.minSalePrice > 0 && price < l.minSalePrice) {
    return { error: `${l.name}: minimum sale price is Rs ${rules.money ? rules.money(l.minSalePrice) : l.minSalePrice}` };
  }
  const typedPrice = price !== l.price;
  const { unitOverride: _unit, freeQty: _free, ...rest } = l;
  const unit = f.unit.trim();
  let next: CartLine = {
    ...rest, qty: r3(qty),
    ...(unit && unit !== l.unit ? { unitOverride: unit } : {}),
    ...(free > 0 ? { freeQty: r3(free) } : {}),
  };
  next = typedPrice ? { ...next, price, priceManual: true } : withRate(next);
  const discount = modifyDiscount(f, next.price * next.qty);
  if (discount == null) return { error: f.discBy === "pct" ? "Discount % must be between 0 and 100" : "Enter a valid discount amount" };
  return { line: { ...next, discount } };
}

/** Free quantity is printed and stored as the line's note, so every invoice layout shows it. */
export const withFreeNotes = (cart: CartLine[]): CartLine[] =>
  cart.map((l) => (l.freeQty && l.freeQty > 0 ? { ...l, note: `Free: ${l.freeQty} ${packLabel(l)}` } : l));

export type QuickPayment = { payments: PaymentPart[]; paid: number; change: number; credit: number; methodLabel: string };

/**
 * Amount received left empty = the whole bill is paid by the chosen method (fast counter sale).
 * A smaller amount leaves the rest on credit; a bigger one gives change. "Credit" puts the whole bill on credit.
 */
export function quickPayment(total: number, receivedText: string, method: PayMethod): QuickPayment {
  const typed = Number(receivedText.replace(/[^\d.]/g, ""));
  const paid = method === "Credit" ? 0 : receivedText.trim() === "" || !Number.isFinite(typed) ? total : r2(typed);
  const credit = Math.max(0, r2(total - paid));
  const payments: PaymentPart[] = [
    ...(paid > 0 ? [{ method, amount: paid }] : []),
    ...(credit > 0 ? [{ method: "Credit" as const, amount: credit }] : []),
  ];
  return { payments, paid, credit, change: Math.max(0, r2(paid - total)), methodLabel: paid > 0 ? method : "Credit" };
}

/** Other/Credit Payments: the bill split over several methods; whatever is left unpaid goes on credit. */
export function quickSplitPayment(total: number, parts: { method: PayMethod; amount: string | number }[]): QuickPayment | { error: string } {
  const paidParts: PaymentPart[] = [];
  for (const p of parts) {
    const text = String(p.amount).trim();
    if (!text || p.method === "Credit") continue;
    const amount = Number(text);
    if (!Number.isFinite(amount) || amount < 0) return { error: `${p.method}: enter a valid amount` };
    if (amount > 0) paidParts.push({ method: p.method, amount: r2(amount) });
  }
  const paid = r2(paidParts.reduce((s, p) => s + p.amount, 0));
  if (paid > total) return { error: "Payments are more than the bill total" };
  const credit = r2(total - paid);
  return {
    payments: [...paidParts, ...(credit > 0 ? [{ method: "Credit" as const, amount: credit }] : [])],
    paid, credit, change: 0, methodLabel: paidParts.length ? paidParts.map((p) => p.method).join(" + ") : "Credit",
  };
}

/** Bill discount typed as an amount or "10%", taken after tax and never more than the items total. */
export function quickBillDiscount(text: string, gross: number): { amount: number; ui: { billDiscount: string; discType: "amt" | "pct" } } | null {
  const t = text.trim();
  const amount = parseQuickDiscount(t, gross);
  if (amount == null) return null;
  const pct = /^(\d+(?:\.\d+)?)\s*%$/.exec(t);
  return { amount: billDiscountAmount(amount, gross), ui: pct ? { billDiscount: String(Math.min(100, Number(pct[1]))), discType: "pct" } : { billDiscount: amount ? String(amount) : "", discType: "amt" } };
}

/** Additional charges are saved as a custom invoice charge that is added to the bill total. */
export function quickCharges(text: string, label = "Additional charges"): InvoiceCustomField[] | null {
  const t = text.trim();
  if (!t) return [];
  const amount = Number(t);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return amount > 0 ? [{ label, value: String(r2(amount)), addToTotal: true, show: true }] : [];
}

/** Same document shape Billing saves, so a quick bill prints, lists and reopens exactly like any other invoice. */
export function quickSaleData(o: {
  cart: CartLine[]; subtotal: number; taxTotal: number; itemDiscount: number; total: number;
  customerName: string; customerPhone: string; pay: QuickPayment; method: PayMethod;
  currency: string; invoiceText: string; clientRef: string; creditTaxName: string;
  billDiscount?: { amount: number; ui: { billDiscount: string; discType: "amt" | "pct" } }; charges?: InvoiceCustomField[]; notes?: string;
  /** Salesman picked on the bill (empty = the person saving); commissionPct is sent only by an admin/manager, "" = the usual %. */
  salesmanId?: string; commissionPct?: string;
  /** Customer's balance before this bill, for reprints. */
  previousBalance?: number;
  /** Manager PIN that unlocked rate/discount changes for this bill (verified and never stored by the database). */
  managerPin?: string;
}) {
  const notes = (o.notes ?? "").trim();
  const paidParts = o.pay.payments.filter((p) => p.method !== "Credit");
  const name = o.customerName.trim(), phone = o.customerPhone.trim();
  return {
    docType: "sale" as const,
    docNumber: undefined,
    customerName: name || undefined,
    phone: phone || undefined,
    subtotal: o.subtotal,
    discountTotal: r2(o.itemDiscount + (o.billDiscount?.amount ?? 0)),
    taxTotal: o.taxTotal,
    delivery: 0,
    total: o.total,
    notes: notes || undefined,
    convertFromId: undefined,
    methodLabel: o.pay.methodLabel,
    invoiceText: o.invoiceText,
    payments: o.pay.payments,
    items: o.cart.map((l) => ({
      ...(l.productId ? { productId: l.productId } : {}), name: l.name, unit: packLabel(l), rateType: l.rateType, qty: l.qty, stockQty: stockDeduction(l), rate: l.price,
      discount: l.discount || 0, taxPercent: l.taxPercent || 0, taxAmount: lineTax(l), lineTotal: lineTotal(l), note: l.note || undefined,
    })),
    ui: {
      cart: o.cart, billDiscount: o.billDiscount?.ui.billDiscount ?? "", discType: o.billDiscount?.ui.discType ?? ("amt" as const), delivery: "", notes,
      pays: paidParts.length > 1
        ? paidParts.map((p) => ({ method: p.method, amount: String(p.amount) }))
        : [{ method: o.pay.paid > 0 ? (paidParts[0]?.method ?? o.method) : ("Cash" as PayMethod), amount: String(o.pay.paid) }],
      creditTax: { enabled: false, percent: 0, name: o.creditTaxName },
      customerName: name, customerPhone: phone, customerAddress: "", customerCityArea: "", courierServiceName: "", goodsAddaName: "",
      ...(o.salesmanId ? { salesmanId: o.salesmanId } : {}), ...(o.commissionPct != null ? { commissionPct: o.commissionPct.trim() } : {}),
      ...(o.previousBalance ? { previousBalance: o.previousBalance } : {}),
      currency: o.currency, customFields: o.charges ?? [],
    },
    clientRef: o.clientRef,
    ...(o.managerPin ? { managerPin: o.managerPin } : {}),
  };
}
