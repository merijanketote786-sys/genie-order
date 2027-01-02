import { REPORT_GROUPS } from "./report-catalog";

export type FeatureSection = { key: string; label: string; features: string[]; optional: boolean };

const DETAILS: Record<string, string[]> = {
  returns: ["Linked invoice return", "Bill-free sale return", "Refunds", "Return print / PDF"],
  purchases: ["New purchase", "Purchase orders", "Convert order to purchase", "Purchase returns", "Purchase history", "Edit / cancel purchase", "Supplier search", "Purchase print / PDF"],
  credit: ["Receivables", "Payables", "Outstanding balances"],
  expenses: ["Expense entry", "Expense categories", "Store-wise expenses", "Expense history"],
  daybook: ["Daily money in / out", "Daily transaction summary", "Cash count"],
  shifts: ["Open cash drawer shift", "Opening cash", "Close shift", "Closing cash reconciliation", "Shift report"],
  reports: REPORT_GROUPS.flatMap((g) => g.reports.map((r) => r[1])),
  labels: ["Barcode label printing", "Saved label profiles", "Custom label design", "Bulk item labels", "USB label printing"],
  courier: ["Courier accounts", "Default shipping method", "Shipment booking", "Manual shipment orders", "Shipment tracking", "Shipment activity history", "PostEx dashboard", "PostEx airway bills", "PostEx pickup / cancellation", "ConfirmFlow order push", "Customer order confirmation", "Custom courier API configuration", "Delivery follow-up", "Courier returns", "COD payouts", "Courier rate calculator", "Delivery GST / COD withholding calculator"],
  stock_transfer: ["Store transfer orders", "Sister-firm transfer orders", "From / To stock lookup", "Edit open transfer order", "Fulfil transfer order", "Cancel / reject transfer order", "Transfer print / PDF / WhatsApp", "Instant transfer between own stores", "Low stock refill list", "Transfer history export"],
  manufacturing: ["Item manufacturing recipes", "Raw materials / quantities", "Manufacturing expenses", "Recipe quantity / amount totals", "Production", "Finished-goods cost"],
  fixed_assets: ["Fixed asset register", "Add / edit fixed asset", "Asset search"],
  attendance: ["Staff / labour register", "Attendance marking", "Biometric device setup", "Attendance file import", "Salary sheet"],
  accounting: ["Chart of accounts", "Accounting journals", "Bank statement", "Trial balance", "Balance sheet", "Profit & loss"],
};

export const CORE_FEATURE_SECTIONS: FeatureSection[] = [
  { key: "billing", label: "Billing & rates", optional: false, features: ["New sale / invoice", "Estimate / quotation", "Estimate conversion", "Multiple bill tabs", "Quick POS screen", "Hold / restore bill", "Product search", "Barcode scanning", "Scale barcodes", "Retail / wholesale rates", "Minimum wholesale quantity", "Online sale / wholesale rates", "Customer previous rates", "Customer rate reference", "Dated promotional sale prices", "Minimum sale price", "Item / bill discounts", "Inclusive / exclusive item tax", "Custom invoice charges", "Credit charge on remaining amount", "Custom credit charge name", "Received / remaining amount", "Cash / credit payments"] },
  { key: "documents", label: "Invoices & sharing", optional: false, features: ["Invoices list", "Estimates list", "D-O", "Edit / cancel invoice", "Invoice payment collection", "Print preview", "A4 / A5 / thermal printing", "PDF download", "WhatsApp bill sharing", "Shared PDF links", "Product barcode on print / PDF"] },
  { key: "products", label: "Items & inventory", optional: false, features: ["Add / edit item", "Automatic barcode / item code", "Custom barcode / item code", "Bulk item update", "Multiple item filters", "Bulk percentage pricing", "CSV item / rate imports", "Item numbering", "Smart item delete / inactivate", "Product history", "Stock adjustment", "Per-store stock", "Low-stock / out-of-stock lists", "Demand order", "Demand purchase-order selection", "Units / sub-units / conversions", "Item categories"] },
  { key: "parties", label: "Parties & payments", optional: false, features: ["Customers / suppliers", "Add / edit party", "Party search", "Phone contact picker (supported devices)", "Party opening balance", "Party statement", "Party transaction details", "Payment In", "Payment Out", "Optional payment invoice reference", "WhatsApp reminders", "Party import"] },
  { key: "settings", label: "Settings & printing", optional: false, features: ["Business details / logo", "Document numbering", "Billing settings", "Sales settings", "Purchase settings", "Inventory settings", "Party settings", "Payment methods", "Tax rates", "Invoice field visibility", "Print templates / paper sizes", "Print fonts / typography", "Printer setup / test print", "Notifications", "Backup / restore", "Audit logs", "Advanced settings"] },
  { key: "access", label: "Staff & stores", optional: false, features: ["Staff accounts", "Roles / permissions", "Manager PIN", "Staff permission overview", "Per-user store access", "Salesman commission", "Store selection", "Firm switching"] },
  { key: "app", label: "Dashboard & app", optional: false, features: ["POS dashboard", "Quick actions list / grid", "Grouped side menu", "Menu feature search", "POS Guide", "Support WhatsApp", "Offline transaction queue", "Offline stock / query cache", "Installable app", "Mobile / tablet layouts", "Portrait / landscape layouts", "Light / dark theme"] },
];

export function detailKey(section: string, label: string): string {
  return `detail:${section}:${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
}

export const DETAIL_KEYS = [
  ...CORE_FEATURE_SECTIONS.flatMap((s) => s.features.map((f) => detailKey(s.key, f))),
  ...Object.entries(DETAILS).flatMap(([key, labels]) => labels.map((f) => detailKey(key, f))),
];
/** Parts of the POS that every plan keeps: without them the app cannot bill, list or open. */
const ALWAYS_ON: Record<string, string[]> = {
  billing: ["New sale / invoice", "Product search", "Received / remaining amount", "Cash / credit payments"],
  documents: ["Invoices list", "Print preview"],
  products: ["Add / edit item", "Per-store stock", "Item numbering"],
  parties: ["Customers / suppliers", "Party search"],
  settings: ["Business details / logo"],
  access: ["Store selection"],
  app: ["POS dashboard", "Grouped side menu", "Offline transaction queue", "Offline stock / query cache", "Installable app", "Mobile / tablet layouts", "Portrait / landscape layouts"],
};
export const ALWAYS_ON_KEYS = Object.entries(ALWAYS_ON).flatMap(([key, labels]) => labels.map((f) => detailKey(key, f)));
export { DETAILS };
