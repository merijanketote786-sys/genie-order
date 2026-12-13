import { DETAIL_KEYS } from "./plan-feature-catalog";

/**
 * Group gates hide optional POS areas; stable detail keys store independent feature
 * choices. Core routes stay reachable. New choices default on for existing firms.
 */
export type PlanFeature = { key: string; label: string; hint: string; nav: string[] };

export const PLAN_FEATURES: PlanFeature[] = [
  { key: "returns", label: "Returns", hint: "Sale and purchase returns", nav: ["/returns"] },
  { key: "purchases", label: "Purchases", hint: "Purchases, purchase orders, demand order", nav: ["/purchases"] },
  { key: "credit", label: "Credit ledger", hint: "Receivables and payables screen", nav: ["/ledger"] },
  { key: "expenses", label: "Expenses", hint: "Daily expenses", nav: ["/expenses"] },
  { key: "daybook", label: "Day Book", hint: "Daily money in / out and cash count", nav: ["/daybook"] },
  { key: "shifts", label: "Shifts", hint: "Cash drawer shifts", nav: ["/shifts"] },
  { key: "reports", label: "Reports", hint: "Sales, profit and stock reports", nav: ["/reports"] },
  { key: "labels", label: "Barcode labels", hint: "Label printing", nav: ["/pos-labels"] },
  { key: "courier", label: "Courier & shipments", hint: "Shipments and courier calculator", nav: ["/shipments", "/courier-calculator"] },
  { key: "stock_transfer", label: "Stock transfer", hint: "Move stock between stores / firms", nav: ["stock-transfer"] },
  { key: "manufacturing", label: "Manufacturing", hint: "Recipes and production", nav: ["/item-manufacturing", "manufacture"] },
  { key: "fixed_assets", label: "Fixed assets", hint: "Machinery and equipment register", nav: ["/fixed-assets"] },
  { key: "attendance", label: "Staff attendance", hint: "Attendance and salaries", nav: ["/attendance", "attendance-mark"] },
  { key: "accounting", label: "Accounting", hint: "Chart of accounts, journals, balance sheet", nav: ["/accounting"] },
];

const ALL = PLAN_FEATURES.map((f) => f.key);
const except = (...keep: string[]) => ALL.filter((k) => !keep.includes(k));

/** One-click starting points per business type; every switch can still be changed afterwards. */
export const BUSINESS_PRESETS: { type: string; label: string; off: string[] }[] = [
  { type: "full", label: "Wholesale / Distribution / Manufacturing (all features)", off: [] },
  { type: "retail", label: "Retail shop / Mart / Kiryana", off: ["courier", "stock_transfer", "manufacturing", "fixed_assets", "attendance", "accounting"] },
  { type: "clothing", label: "Clothing / Shoes / Boutique", off: ["stock_transfer", "manufacturing", "fixed_assets", "attendance", "accounting", "shifts"] },
  { type: "restaurant", label: "Restaurant / Cafe / Food", off: except("purchases", "expenses", "daybook", "shifts", "reports") },
  { type: "starter", label: "Starter (billing + stock only)", off: except("purchases", "reports") },
];

/** Cleans a stored value into a list of known OFF keys. */
export function normalizeOff(value: unknown): string[] {
  return Array.isArray(value) ? [...ALL, ...DETAIL_KEYS].filter((k) => value.includes(k)) : [];
}

export function featureOn(off: unknown, key: string): boolean {
  const list = normalizeOff(off);
  if (list.includes(key)) return false;
  if (!ALL.includes(key)) return true;
  const children = DETAIL_KEYS.filter((k) => k.startsWith(`detail:${key}:`));
  return children.some((k) => !list.includes(k));
}

/** True when a menu key or page path is not part of a switched-off feature. */
export function navAllowed(off: unknown, key: string): boolean {
  const list = normalizeOff(off);
  if (!list.length) return true;
  const path = key.startsWith("/") ? key.replace(/\/+$/, "") || "/" : key;
  return !PLAN_FEATURES.some((f) => (list.includes(f.key) || DETAIL_KEYS.filter((k) => k.startsWith(`detail:${f.key}:`)).every((k) => list.includes(k))) && f.nav.includes(path));
}
