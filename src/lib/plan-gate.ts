import { ALWAYS_ON_KEYS, DETAIL_KEYS, detailKey } from "./plan-feature-catalog";
import { normalizeOff } from "./plan-features";

/** Marker for JSX: `data-pf={pf("billing", "Hold / restore bill")}` hides the element when that switch is off. */
export function pf(section: string, label: string): string {
  return detailKey(section, label).slice("detail:".length);
}

/** True when one feature switch is on (its whole optional group must be on too). */
export function planFeatureOn(off: unknown, section: string, label: string): boolean {
  const key = detailKey(section, label);
  if (ALWAYS_ON_KEYS.includes(key)) return true;
  const list = normalizeOff(off);
  return !list.includes(section) && !list.includes(key);
}

/** True while at least one of the listed switches is on. */
export function planAnyOn(off: unknown, gates: readonly (readonly [string, string])[]): boolean {
  return gates.some(([s, l]) => planFeatureOn(off, s, l));
}

/** One stylesheet hides every element marked with a switched-off feature. */
export function planOffCss(off: unknown): string {
  const list = normalizeOff(off);
  if (!list.length) return "";
  const keys = DETAIL_KEYS.filter((k) => !ALWAYS_ON_KEYS.includes(k) && (list.includes(k) || list.includes(k.split(":")[1] ?? "")));
  return keys.map((k) => `[data-pf~="${k.slice("detail:".length)}"]`).join(",") + (keys.length ? "{display:none!important}" : "");
}

/** POS Settings sections: a section disappears once all of its switches are off. */
export const SETTINGS_GATES: Record<string, [string, string][]> = {
  numbering: [["settings", "Document numbering"]],
  pos: [["settings", "Billing settings"]],
  sales: [["settings", "Sales settings"]],
  purchases: [["settings", "Purchase settings"]],
  inventory: [["settings", "Inventory settings"]],
  customers: [["settings", "Party settings"]],
  payments: [["settings", "Payment methods"]],
  taxes: [["settings", "Tax rates"]],
  invoices: [["settings", "Invoice field visibility"]],
  printing: [["settings", "Print templates / paper sizes"], ["settings", "Print fonts / typography"]],
  printers: [["settings", "Printer setup / test print"]],
  users: [["access", "Staff accounts"], ["access", "Roles / permissions"], ["access", "Manager PIN"], ["access", "Staff permission overview"], ["access", "Per-user store access"]],
  notifications: [["settings", "Notifications"]],
  backup: [["settings", "Backup / restore"]],
  audit: [["settings", "Audit logs"]],
  attendance: [["attendance", "Staff / labour register"], ["attendance", "Biometric device setup"], ["attendance", "Attendance file import"]],
  advanced: [["settings", "Advanced settings"]],
};
