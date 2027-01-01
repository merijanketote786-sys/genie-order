/**
 * Direct USB label printing (WebUSB). Android phones with a USB-OTG cable cannot
 * reach a Zebra through the normal print dialog (Android has no driver for it),
 * so we talk to the printer ourselves and send raw ZPL. Chrome / Edge only;
 * iPhone browsers have no USB access.
 */

type UsbEndpoint = { direction: "in" | "out"; type: string; endpointNumber: number };
type UsbAlternate = { alternateSetting: number; interfaceClass: number; endpoints: UsbEndpoint[] };
type UsbInterface = { interfaceNumber: number; alternates: UsbAlternate[] };
export type UsbPrinter = {
  productName?: string;
  manufacturerName?: string;
  vendorId?: number;
  productId?: number;
  serialNumber?: string;
  opened: boolean;
  configuration: { interfaces: UsbInterface[] } | null;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  releaseInterface(n: number): Promise<void>;
  selectAlternateInterface(n: number, alt: number): Promise<void>;
  transferOut(endpoint: number, data: BufferSource): Promise<{ status: string }>;
};
type UsbApi = {
  getDevices(): Promise<UsbPrinter[]>;
  requestDevice(o: { filters: Array<Record<string, number>> }): Promise<UsbPrinter>;
};

const ZEBRA_VENDOR_ID = 0x0a5f;
const TSC_VENDOR_ID = 0x1203;
const PRINTER_CLASS = 0x07;

function usb(): UsbApi | null {
  if (typeof navigator === "undefined") return null;
  return ((navigator as unknown as { usb?: UsbApi }).usb) ?? null;
}

export function usbPrintSupported(): boolean {
  return !!usb();
}

/** Why USB printing is unavailable on this device, for a clear message. */
export function usbBlocker(): "ok" | "ios" | "android-other-browser" | "other" {
  if (usb()) return "ok";
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) return "ios";
  if (/Android/i.test(ua)) return "android-other-browser";
  return "other";
}

/** Android intent link that opens the same page in Google Chrome. */
export function chromeIntentUrl(href: string): string {
  const u = new URL(href);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=${u.protocol.replace(":", "")};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(
    "https://play.google.com/store/apps/details?id=com.android.chrome",
  )};end`;
}

export function printerName(d: UsbPrinter): string {
  return [d.manufacturerName, d.productName].filter(Boolean).join(" ") || "USB printer";
}

/**
 * Returns an already-allowed printer, or asks the user to pick one. Must be
 * called straight from a click (before any await on other work) so the browser
 * allows the device chooser.
 */
export async function pickUsbPrinter(forceChooser = false, saved?: SavedUsb): Promise<UsbPrinter> {
  const api = usb();
  if (!api) {
    throw new Error(
      "This browser cannot reach USB printers. On Android use Google Chrome; iPhone does not support USB printers.",
    );
  }
  if (!forceChooser) {
    const known = await api.getDevices();
    if (saved) {
      const mine = known.filter((d) => d.vendorId === saved.vendorId && d.productId === saved.productId);
      const hit = mine.find((d) => !!saved.serial && d.serialNumber === saved.serial) ?? (mine.length === 1 || !saved.serial ? mine[0] : undefined);
      if (hit) return hit;
      // Never fall back to another printer in silence: the browser asks instead.
      return choose(api);
    }
    const zebra = known.find((d) => d.configuration?.interfaces.some((i) => i.alternates.some((a) => a.interfaceClass === PRINTER_CLASS))) ?? known[0];
    if (zebra) return zebra;
  }
  return choose(api);
}

export type SavedUsb = { vendorId: number; productId: number; serial?: string };
/** TSC and most Xprinter label printers speak TSPL; Zebra and the rest ZPL. */
export function usbLanguage(d: Pick<UsbPrinter, "vendorId" | "productName" | "manufacturerName">): "zpl" | "tspl" {
  return d.vendorId === TSC_VENDOR_ID || /\b(tsc|ttp|xprinter|xp-)/i.test(`${d.manufacturerName ?? ""} ${d.productName ?? ""}`) ? "tspl" : "zpl";
}

async function choose(api: UsbApi): Promise<UsbPrinter> {
  try {
    return await api.requestDevice({ filters: [{ vendorId: ZEBRA_VENDOR_ID }, { vendorId: TSC_VENDOR_ID }, { classCode: PRINTER_CLASS }] });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === "NotFoundError") throw new Error("No printer selected. Connect the printer with the OTG cable, switch it on and try again.");
    if (name === "SecurityError") throw new Error("USB access is blocked here. Open the published app (not the editor preview) in Chrome and try again.");
    throw e;
  }
}

function findOut(device: UsbPrinter): { iface: number; alt: number; endpoint: number } | null {
  const ifaces = device.configuration?.interfaces ?? [];
  const candidates: Array<{ iface: number; alt: number; endpoint: number; cls: number }> = [];
  for (const i of ifaces) {
    for (const a of i.alternates) {
      const ep = a.endpoints.find((e) => e.direction === "out" && e.type === "bulk");
      if (ep) candidates.push({ iface: i.interfaceNumber, alt: a.alternateSetting, endpoint: ep.endpointNumber, cls: a.interfaceClass });
    }
  }
  return candidates.find((c) => c.cls === PRINTER_CLASS) ?? candidates[0] ?? null;
}

/** Sends raw printer commands (ZPL or TSPL) to the device in small chunks. */
export async function sendRawToUsb(device: UsbPrinter, payload: Uint8Array): Promise<void> {
  if (!device.opened) await device.open();
  if (!device.configuration) await device.selectConfiguration(1);
  const target = findOut(device);
  if (!target) throw new Error("This USB device has no print channel. Is it a label printer?");
  try {
    await device.claimInterface(target.iface);
  } catch {
    throw new Error("The printer is busy or used by another app. Unplug it, plug it back in and try again.");
  }
  try {
    if (target.alt) await device.selectAlternateInterface(target.iface, target.alt);
    const bytes = new Uint8Array(payload);
    const CHUNK = 16 * 1024;
    for (let off = 0; off < bytes.length; off += CHUNK) {
      const res = await device.transferOut(target.endpoint, bytes.slice(off, off + CHUNK));
      if (res.status !== "ok") throw new Error("The printer stopped receiving data. Check paper and try again.");
    }
  } finally {
    await device.releaseInterface(target.iface).catch(() => undefined);
    await device.close().catch(() => undefined);
  }
}
