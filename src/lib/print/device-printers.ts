/** Printer choices of this computer (counter). They win over the shop's defaults and are never sent to the server. */
import type { DocKind, PaperFormat, PrinterCfg, PrinterRole, ResolvedCfg } from "@/lib/pos-config";

const KEY = "hb-device-printers";
export type DeviceRole = Extract<PrinterRole, "pos" | "sales" | "report">;
/** Several ids per role: one per firm used on this computer (printer ids differ between firms). */
export type DevicePrinters = { roles?: Partial<Record<DeviceRole, string[]>>; /** "printer" = leave the receipt length to the printer driver */ rollLength?: "fit" | "printer"; /** where barcode labels go from this device (label-output.ts) */ label?: LabelChoice };
export type LabelChoice =
  | { via: "window" }
  | { via: "windows"; deviceName: string }
  | { via: "usb"; vendorId: number; productId: number; serial?: string; name: string; lang: "zpl" | "tspl" };

export const ROLE_FOR_KIND: Record<DocKind, DeviceRole> = {
  pos: "pos", sale: "sales", quotation: "sales", return: "sales", purchase: "sales", purchase_return: "sales",
  statement: "report", receipt: "pos", expense: "pos", report: "report",
};

export function readDevicePrinters(): DevicePrinters {
  try { const v = JSON.parse(localStorage.getItem(KEY) || "{}"); return v && typeof v === "object" ? (v as DevicePrinters) : {}; } catch { return {}; }
}
export function writeDevicePrinters(v: DevicePrinters) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); return true; } catch { return false; }
}

type Cfg = Pick<ResolvedCfg, "printers">;
export function devicePrinter(cfg: Cfg, role: DeviceRole, dev = readDevicePrinters()): PrinterCfg | null {
  const ids = dev.roles?.[role];
  return Array.isArray(ids) ? cfg.printers.find((p) => ids.includes(p.id)) ?? null : null;
}
/** null = same as the shop. Choices made for other firms stay. */
export function withDevicePrinter(cfg: Cfg, dev: DevicePrinters, role: DeviceRole, id: string | null): DevicePrinters {
  const others = (dev.roles?.[role] ?? []).filter((x) => !cfg.printers.some((p) => p.id === x));
  return { ...dev, roles: { ...dev.roles, [role]: id ? [id, ...others] : others } };
}

const isRoll = (f: PaperFormat) => f === "t58" || f === "t80";
/** Paper for a document on this computer: a counter with a 58mm printer prints 58mm receipts even if the shop uses 80mm. */
export function deviceFormat(cfg: ResolvedCfg, kind: DocKind, dev = readDevicePrinters()): PaperFormat {
  const shop = cfg.printing.defaults[kind];
  const p = devicePrinter(cfg, ROLE_FOR_KIND[kind], dev);
  // An A4 printer also takes A5: only a receipt roll changes the paper.
  return p && (isRoll(p.paper) || isRoll(shop)) ? p.paper : shop;
}
