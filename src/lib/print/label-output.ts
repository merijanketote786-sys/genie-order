/** Where barcode labels go: this device's own choice, then the shop's label printer, then the print window. */
import type { PrinterCfg, ResolvedCfg } from "@/lib/pos-config";
import type { DevicePrinters, LabelChoice } from "./device-printers";

type Cfg = Pick<ResolvedCfg, "printers" | "printerDefaults">;
export type LabelOutput = LabelChoice & { name: string; from: "device" | "shop" | "none"; /** the window opens: this is the printer to choose there */ hint?: string };

/** The shop's default label printer; a shop with label printers but no choice yet uses the first one. */
export function shopLabelPrinter(cfg: Cfg): PrinterCfg | null {
  const labels = cfg.printers.filter((p) => p.type === "label");
  return labels.find((p) => p.id === cfg.printerDefaults.label) ?? labels[0] ?? null;
}

/** `desktop` = the HB POS Windows app, the only place that can print to a named Windows printer. */
export function labelOutput(cfg: Cfg, dev: DevicePrinters, desktop: boolean): LabelOutput {
  const mine = dev.label;
  if (mine?.via === "usb") return { ...mine, from: "device" };
  if (mine?.via === "windows" && mine.deviceName) return desktop ? { ...mine, name: mine.deviceName, from: "device" } : { via: "window", name: "Print window", from: "device", hint: mine.deviceName };
  if (mine?.via === "window") return { via: "window", name: "Print window", from: "device" };
  const shop = shopLabelPrinter(cfg);
  if (shop?.deviceName && desktop) return { via: "windows", deviceName: shop.deviceName, name: shop.name, from: "shop" };
  return shop ? { via: "window", name: "Print window", from: "shop", hint: shop.name } : { via: "window", name: "Print window", from: "none" };
}

/** Makes a Windows printer the shop's default for labels; adds it to the shop's printers the first time. */
export function withShopLabelPrinter(cfg: Cfg, deviceName: string, name: string, newId: string) {
  const old = cfg.printers.find((p) => p.type === "label" && p.deviceName === deviceName);
  const printer: PrinterCfg = old ?? { id: newId, name: name.slice(0, 60), type: "label", paper: "custom", copies: 1, deviceName };
  return { printers: old ? cfg.printers : [...cfg.printers, printer], defaults: { ...cfg.printerDefaults, label: printer.id } };
}
