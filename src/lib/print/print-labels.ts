/** Sends finished label pages to the printer: a named Windows printer, a USB printer, or the print window. */
import { splitJob, pageSize } from "@/lib/label-job";
import type { PrinterProfile } from "@/lib/label-settings";
import { mmToDots, packMonochrome, tsplLabel, zplLabel } from "@/lib/zpl";
import { sendRawToUsb, type UsbPrinter } from "@/lib/usb-label-printer";
import { browserPrint, printBridge } from "./dispatch";

type Page = { html: string; copies: number };
export function readPages(root: HTMLElement): Page[] {
  return [...root.querySelectorAll<HTMLElement>(".label-page")].map((el) => ({ html: el.outerHTML, copies: Number(el.dataset.copies) || 1 }));
}

/** The page is exactly the sticker (or the row of stickers), so nothing is turned or split over two stickers. */
export function labelHtml(body: string, size: { widthMm: number; heightMm: number }): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Labels</title><style>
@page { size: ${size.widthMm}mm ${size.heightMm}mm; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.label-page { break-inside: avoid; break-after: page; }
.label-page:last-child { break-after: auto; }
svg { display: block; width: 100%; height: 100%; }
</style></head><body>${body}</body></html>`;
}

export async function printToWindow(root: HTMLElement, p: PrinterProfile) {
  await browserPrint(labelHtml(splitJob(readPages(root), Infinity).join(""), pageSize(p)));
}

export async function printToWindows(root: HTMLElement, p: PrinterProfile, deviceName: string): Promise<{ ok: boolean; error?: string }> {
  const bridge = printBridge();
  if (!bridge) return { ok: false, error: "This printer works only in the HB POS Windows app" };
  const size = pageSize(p);
  for (const body of splitJob(readPages(root), 1_400_000)) {
    const r = await bridge.print({ html: labelHtml(body, size), deviceName, widthMm: size.widthMm, heightMm: size.heightMm, copies: 1, silent: true }).catch((e: unknown) => ({ ok: false, error: String(e) }));
    if (!r.ok) return { ok: false, error: r.error || "The printer did not respond" };
  }
  return { ok: true };
}

/** Each different page becomes a black and white picture at the printer's own dots, so it looks like the design on any printer. */
export async function printToUsb(root: HTMLElement, p: PrinterProfile, device: UsbPrinter, lang: "zpl" | "tspl") {
  const { toCanvas } = await import("html-to-image");
  const size = pageSize(p);
  const w = mmToDots(size.widthMm, p.dpi), h = mmToDots(size.heightMm, p.dpi);
  const parts: Uint8Array[] = [];
  for (const page of root.querySelectorAll<HTMLElement>(".label-page")) {
    const src = await toCanvas(page, { backgroundColor: "#ffffff", pixelRatio: p.dpi / 96, skipFonts: true, cacheBust: false });
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This phone could not prepare the label image.");
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(src, 0, 0, w, h);
    const bits = packMonochrome(ctx.getImageData(0, 0, w, h).data, w, h);
    const copies = Number(page.dataset.copies) || 1;
    parts.push(lang === "tspl" ? tsplLabel({ ...size, gapMm: p.gapMm, heightDots: h, ...bits, copies }) : new TextEncoder().encode(zplLabel({ widthDots: w, heightDots: h, ...bits, copies })));
  }
  const all = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of parts) { all.set(x, at); at += x.length; }
  await sendRawToUsb(device, all);
}
