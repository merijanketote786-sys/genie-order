import type { DbProduct } from "@/lib/products.functions";

/**
 * Billing rate for one item. Priority: this customer's last billed rate,
 * then online rates (when the Online toggle is on and set), then regular rates.
 */
export function applyRateMode(p: DbProduct, opt: { online: boolean; lastRate?: number | undefined }): DbProduct {
  if (opt.lastRate != null && opt.lastRate > 0) return { ...p, sale: opt.lastRate, wholesale: null };
  if (!opt.online) return p;
  return {
    ...p,
    sale: p.onlineSale != null && p.onlineSale > 0 ? p.onlineSale : p.sale,
    wholesale: p.onlineWholesale != null && p.onlineWholesale > 0 ? p.onlineWholesale : p.wholesale ?? null,
  };
}
