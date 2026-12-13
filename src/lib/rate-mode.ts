import type { DbProduct } from "@/lib/products.functions";

/** Local date as YYYY-MM-DD. */
export const todayIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Discount sale price active on `day` (from/to inclusive), else null. */
export function activePromo(p: DbProduct, online: boolean, day = todayIso()): number | null {
  if (!p.promoFrom || !p.promoTo || day < p.promoFrom || day > p.promoTo) return null;
  const v = online ? (p.promoOnlineSale ?? null) : (p.promoSale ?? null);
  return v != null && v > 0 ? v : null;
}

/**
 * Billing rate for one item. Priority: this customer's last billed rate,
 * then online rates (when the Online toggle is on and set), then regular rates.
 * A discount sale active today replaces the retail rate (and the last rate if lower).
 */
export function applyRateMode(p: DbProduct, opt: { online: boolean; lastRate?: number | undefined; day?: string; promo?: boolean }): DbProduct {
  const promo = opt.promo === false ? null : activePromo(p, opt.online, opt.day);
  if (opt.lastRate != null && opt.lastRate > 0) return { ...p, sale: promo != null && promo < opt.lastRate ? promo : opt.lastRate, wholesale: null };
  const sale = opt.online && p.onlineSale != null && p.onlineSale > 0 ? p.onlineSale : p.sale;
  const wholesale = opt.online && p.onlineWholesale != null && p.onlineWholesale > 0 ? p.onlineWholesale : p.wholesale ?? null;
  return { ...p, sale: promo ?? sale, wholesale };
}
