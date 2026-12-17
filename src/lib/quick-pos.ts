import { productTaxPercent } from "./pos-tax";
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
    key, name: p.name, unit: p.unit, rateType: "sale", price: p.sale, basePrice: p.sale,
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

/** Same document shape Billing saves, so a quick bill prints, lists and reopens exactly like any other invoice. */
export function quickSaleData(o: {
  cart: CartLine[]; subtotal: number; taxTotal: number; itemDiscount: number; total: number;
  customerName: string; customerPhone: string; pay: QuickPayment; method: PayMethod;
  currency: string; invoiceText: string; clientRef: string; creditTaxName: string;
}) {
  const name = o.customerName.trim(), phone = o.customerPhone.trim();
  return {
    docType: "sale" as const,
    docNumber: undefined,
    customerName: name || undefined,
    phone: phone || undefined,
    subtotal: o.subtotal,
    discountTotal: r2(o.itemDiscount),
    taxTotal: o.taxTotal,
    delivery: 0,
    total: o.total,
    notes: undefined,
    convertFromId: undefined,
    methodLabel: o.pay.methodLabel,
    invoiceText: o.invoiceText,
    payments: o.pay.payments,
    items: o.cart.map((l) => ({
      name: l.name, unit: packLabel(l), rateType: l.rateType, qty: l.qty, stockQty: stockDeduction(l), rate: l.price,
      discount: l.discount || 0, taxPercent: l.taxPercent || 0, taxAmount: lineTax(l), lineTotal: lineTotal(l), note: undefined,
    })),
    ui: {
      cart: o.cart, billDiscount: "", discType: "amt" as const, delivery: "", notes: "",
      pays: [{ method: o.pay.paid > 0 ? o.method : ("Cash" as PayMethod), amount: String(o.pay.paid) }],
      creditTax: { enabled: false, percent: 0, name: o.creditTaxName },
      customerName: name, customerPhone: phone, customerAddress: "", customerCityArea: "", courierServiceName: "", goodsAddaName: "",
      currency: o.currency, customFields: [],
    },
    clientRef: o.clientRef,
  };
}
