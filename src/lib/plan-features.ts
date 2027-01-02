import { ALWAYS_ON_KEYS, DETAIL_KEYS, detailKey } from "./plan-feature-catalog";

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
  { key: "stock_transfer", label: "Stock transfer", hint: "Move stock between stores / firms", nav: ["stock-transfer", "/stock-transfer"] },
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
  return Array.isArray(value) ? [...ALL, ...DETAIL_KEYS].filter((k) => value.includes(k) && !ALWAYS_ON_KEYS.includes(k)) : [];
}

export function featureOn(off: unknown, key: string): boolean {
  const list = normalizeOff(off);
  if (list.includes(key)) return false;
  if (!ALL.includes(key)) return true;
  const children = DETAIL_KEYS.filter((k) => k.startsWith(`detail:${key}:`));
  return children.some((k) => !list.includes(k));
}

/** Side-menu entries and pages that belong to a single switch. */
export const NAV_GATES: Record<string, [string, string][]> = {
  "/pos-guide": [["app", "POS Guide"]],
  "/quick-pos": [["billing", "Quick POS screen"]],
  "/courier-calculator": [["courier", "Courier rate calculator"], ["courier", "Delivery GST / COD withholding calculator"]],
  "/shipments": [["courier", "Shipment booking"], ["courier", "Manual shipment orders"], ["courier", "Shipment tracking"], ["courier", "Shipment activity history"], ["courier", "PostEx dashboard"], ["courier", "PostEx airway bills"], ["courier", "PostEx pickup / cancellation"], ["courier", "ConfirmFlow order push"], ["courier", "Customer order confirmation"], ["courier", "Courier accounts"], ["courier", "Default shipping method"], ["courier", "Custom courier API configuration"], ["courier", "Delivery follow-up"], ["courier", "Courier returns"], ["courier", "COD payouts"]],
  "attendance-mark": [["attendance", "Attendance marking"]],
  "/item-manufacturing": [["manufacturing", "Item manufacturing recipes"], ["manufacturing", "Raw materials / quantities"], ["manufacturing", "Manufacturing expenses"], ["manufacturing", "Recipe quantity / amount totals"]],
  manufacture: [["manufacturing", "Production"], ["manufacturing", "Finished-goods cost"]],
};

/** True when a menu key or page path is not part of a switched-off feature. */
export function navAllowed(off: unknown, key: string): boolean {
  const list = normalizeOff(off);
  if (!list.length) return true;
  const path = key.startsWith("/") ? key.replace(/\/+$/, "") || "/" : key;
  const gates = NAV_GATES[path];
  if (gates && !gates.some(([s, l]) => !list.includes(s) && !list.includes(detailKey(s, l)))) return false;
  return !PLAN_FEATURES.some((f) => (list.includes(f.key) || DETAIL_KEYS.filter((k) => k.startsWith(`detail:${f.key}:`)).every((k) => list.includes(k))) && f.nav.includes(path));
}
