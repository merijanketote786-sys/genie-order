/**
 * Print dispatch: printer resolve -> (desktop app silent print) ya (browser print window).
 * Browser JavaScript OS printers ko na dekh sakta hai na chun sakta hai — is liye web par
 * browser ka print dialog khulta hai (sahi paper size ke saath). Desktop app (Electron) me
 * `window.hbPrint` bridge asli Windows printers list aur silent print karta hai.
 */
import type { DocKind, PaperFormat, PrinterCfg, PrinterRole, ResolvedCfg } from "@/lib/pos-config";
import { deviceFormat, devicePrinter, readDevicePrinters, ROLE_FOR_KIND } from "./device-printers";
import { flowMargins, layoutPages, obeysPageSize } from "./paginate";
import { takesPaper } from "./printer-setup";
import { renderPrint, type PrintDoc } from "./render";

export type BridgePrinter = { name: string; displayName: string; description?: string; isDefault: boolean; status: number };
type Bridge = {
  getPrinters: () => Promise<BridgePrinter[]>;
  print: (o: { html: string; deviceName?: string; widthMm: number; heightMm: number | null; copies: number; silent: boolean }) => Promise<{ ok: boolean; error?: string }>;
};

export function printBridge(): Bridge | null {
  if (typeof window === "undefined") return null;
  return ((window as unknown as { hbPrint?: Bridge }).hbPrint) ?? null;
}

const ROLE_FOR_FORMAT: Record<PaperFormat, PrinterRole | null> = { a4: "a4", a5: "a5", t58: "thermal", t80: "thermal", custom: null };

/** Document + format ke liye saved printer: pehle format-role (A4/A5/thermal), phir document-role. */
export function resolvePrinter(cfg: ResolvedCfg, kind: DocKind, format: PaperFormat): PrinterCfg | null {
  const mine = devicePrinter(cfg, ROLE_FOR_KIND[kind]);
  return mine && takesPaper(mine.paper, format) ? mine : shopPrinter(cfg, kind, format);
}

/** The same without this device's own choices. */
export function shopPrinter(cfg: ResolvedCfg, kind: DocKind, format: PaperFormat): PrinterCfg | null {
  const d = cfg.printerDefaults;
  const byId = (id?: string) => (id ? cfg.printers.find((p) => p.id === id) ?? null : null);
  const fr = ROLE_FOR_FORMAT[format];
  const docP = byId(d[ROLE_FOR_KIND[kind]]);
  if (docP && docP.paper === format) return docP;
  return (fr ? byId(d[fr]) : null) ?? docP ?? cfg.printers.find((p) => p.paper === format) ?? null;
}

export function browserPrint(html: string) {
  // Phone app: its embedded browser has no print dialog, so the app shell prints the page itself.
  const native = (window as unknown as { hbNativePrint?: (html: string) => void }).hbNativePrint;
  if (typeof native === "function") { native(html); return Promise.resolve(); }
  return new Promise<void>((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    document.body.appendChild(frame);
    const d = frame.contentWindow!.document;
    d.open(); d.write(html); d.close();
    const active = document.activeElement as HTMLElement | null;
    const go = () => {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
      // The hidden print page kept the keyboard, so counter shortcuts were dead until a click. (print() waits here in Chrome.)
      if (obeysPageSize()) { window.focus(); if (active?.isConnected) active.focus({ preventScroll: true }); }
      setTimeout(() => frame.remove(), 60000);
      resolve();
    };
    const imgs = Array.from(d.images);
    if (!imgs.length) setTimeout(go, 200);
    else Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; })))).then(() => setTimeout(go, 100));
  });
}

/** The document as it goes to the printer: real pages with numbers, and the true length of a receipt. */
async function renderForPrinter(doc: PrintDoc, cfg: ResolvedCfg, o: Parameters<typeof renderPrint>[2]) {
  const { html, spec } = await renderPrint(doc, cfg, o);
  const phoneApp = typeof (window as unknown as { hbNativePrint?: unknown }).hbNativePrint === "function";
  if (phoneApp || !obeysPageSize()) return { html: spec.roll ? html : flowMargins(html), spec };
  if (spec.roll && readDevicePrinters().rollLength === "printer") return { html, spec };
  return layoutPages(html, spec, doc.number);
}

export type PrintResult = { via: "desktop" | "browser"; printer?: string; error?: string };

export async function printDocument(doc: PrintDoc, cfg: ResolvedCfg, o: { format?: PaperFormat; copies?: number; template?: import("@/lib/pos-config").TemplateId; /** test print: this printer, whatever the settings say */ printer?: PrinterCfg } = {}): Promise<PrintResult> {
  const format = o.format ?? deviceFormat(cfg, doc.kind);
  const printer = o.printer ?? resolvePrinter(cfg, doc.kind, format);
  const copies = Math.max(1, Math.round(o.copies ?? printer?.copies ?? cfg.printing.layout.copies ?? 1));
  const bridge = printBridge();
  if (bridge && printer?.deviceName) {
    const { html, spec } = await renderForPrinter(doc, cfg, { format, template: o.template, copies: 1 });
    const r = await bridge.print({ html, deviceName: printer.deviceName, widthMm: spec.widthMm, heightMm: spec.heightMm, copies, silent: true }).catch((e: unknown) => ({ ok: false, error: String(e) }));
    if (r.ok) return { via: "desktop", printer: printer.name };
    // silent print fail -> browser dialog fallback, error report
    const fb = await renderForPrinter(doc, cfg, { format, template: o.template, copies });
    await browserPrint(fb.html);
    return { via: "browser", printer: printer.name, error: r.error || "The printer did not respond" };
  }
  const { html } = await renderForPrinter(doc, cfg, { format, template: o.template, copies });
  await browserPrint(html);
  return { via: "browser", printer: printer?.name };
}

/** PDF file ka naam (download/share dono ke liye). */
export function pdfFileName(doc: PrintDoc) {
  return `${(doc.number || doc.title).replace(/[^\w.-]+/g, "_")}.pdf`;
}

const BLANK_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

/** Images ko data URL bana deta hai taa ke snapshot me logo/QR kabhi miss na ho aur cross-origin se snapshot fail na ho. */
async function inlineImages(d: Document) {
  await Promise.all(Array.from(d.images).map(async (img) => {
    const src = img.getAttribute("src") || "";
    if (!src || src.startsWith("data:")) return;
    try {
      const res = await fetch(img.src, { mode: "cors", cache: "force-cache" });
      if (!res.ok) return;
      const blob = await res.blob();
      const url = await new Promise<string>((r, j) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.onerror = j; fr.readAsDataURL(blob); });
      img.src = url;
      await img.decode().catch(() => null);
    } catch { /* keep original src */ }
  }));
}

function isBlankCanvas(c: HTMLCanvasElement) {
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return true;
  const step = Math.max(4, Math.floor(c.height / 200));
  for (let y = 0; y < c.height; y += step) {
    const row = ctx.getImageData(0, y, c.width, 1).data;
    for (let i = 0; i < row.length; i += 16) if (row[i] < 245 || row[i + 1] < 245 || row[i + 2] < 245) return false;
  }
  return true;
}

/**
 * Page ko image banata hai. Pehle browser ki apni text rendering (html-to-image / SVG) use hoti hai —
 * is se text bilkul print jaisa apni jagah rehta hai (html2canvas iPhone/Safari par letters ke beech gap
 * aur lines ek doosre par chadha deta tha). Khaali ya fail ho to dobara koshish, phir html2canvas fallback.
 */
async function snapshot(body: HTMLElement, widthPx: number): Promise<HTMLCanvasElement> {
  const height = Math.max(1, body.scrollHeight);
  try {
    const { toCanvas } = await import("html-to-image");
    const opts = { pixelRatio: 2, backgroundColor: "#ffffff", width: widthPx, height, canvasWidth: widthPx, canvasHeight: height, skipFonts: true, cacheBust: false, imagePlaceholder: BLANK_PNG };
    // Safari pehli dafa images/fonts kabhi kabhi miss karta hai — warm-up pass, phir zarurat ho to ek aur.
    await toCanvas(body, opts).catch(() => null);
    for (let attempt = 0; attempt < 2; attempt++) {
      const c = await toCanvas(body, opts).catch(() => null);
      if (c && c.width > 0 && c.height > 0 && !isBlankCanvas(c)) return c;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error("empty canvas");
  } catch (e) {
    console.warn("Native PDF snapshot failed, using fallback:", e);
    const { default: html2canvas } = await import("html2canvas");
    return html2canvas(body, { scale: 2, backgroundColor: "#ffffff", width: widthPx, windowWidth: widthPx, useCORS: true });
  }
}

/** Safe cut points (CSS px from the top of the body): row/block edges, copy starts and table header spans. */
function measureBreaks(d: Document) {
  const top0 = d.body.getBoundingClientRect().top;
  const y = (el: Element, edge: "top" | "bottom") => el.getBoundingClientRect()[edge] - top0;
  const breaks: number[] = [];
  d.querySelectorAll(".sheet > *, tr, .end, .foot").forEach((el) => {
    breaks.push(y(el, "top"), y(el, "bottom"));
  });
  const forced = Array.from(d.querySelectorAll(".copy")).slice(1).map((el) => y(el, "top"));
  const spans = Array.from(d.querySelectorAll("table")).flatMap((t) => {
    const head = t.querySelector("thead");
    if (!head || !t.querySelector("tbody tr")) return [];
    return [{ headTop: y(head, "top"), bodyTop: y(head, "bottom"), bottom: y(t, "bottom") }];
  });
  const sheet = d.querySelector(".sheet");
  const cs = sheet ? d.defaultView!.getComputedStyle(sheet) : null;
  const pad = (v?: string) => Math.max(0, parseFloat(v || "0") || 0);
  return { breaks, forced, spans, padTop: pad(cs?.paddingTop), padBottom: pad(cs?.paddingBottom) };
}

/** PDF ko Blob banata hai (share/download dono ke liye). Pages rows ke beech se kat-te hain, beech se nahi. */
export async function buildPdfBlob(doc: PrintDoc, cfg: ResolvedCfg, o: { format?: PaperFormat; template?: import("@/lib/pos-config").TemplateId } = {}): Promise<Blob> {
  const format = o.format ?? cfg.printing.defaults[doc.kind];
  const { html, spec } = await renderPrint(doc, cfg, { format, template: o.template, copies: 1 });
  const { jsPDF } = await import("jspdf");
  const { planPages } = await import("./pdf-pages");
  const pxPerMm = 96 / 25.4;
  const widthPx = Math.ceil(spec.widthMm * pxPerMm);
  const frame = document.createElement("iframe");
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${widthPx}px;height:2000px;border:0`;
  document.body.appendChild(frame);
  try {
    const d = frame.contentWindow!.document;
    d.open(); d.write(html); d.close();
    await new Promise((r) => setTimeout(r, 250));
    await Promise.all(Array.from(d.images).map((i) => (i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; }))));
    await inlineImages(d);
    frame.style.height = `${Math.max(400, d.body.scrollHeight + 20)}px`;
    await new Promise((r) => setTimeout(r, 50));
    const m = measureBreaks(d);
    const canvas = await snapshot(d.body, widthPx);
    const s = canvas.width / widthPx; // canvas px per CSS px (2)
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const isBlankRows = (y0: number, y1: number) => {
      for (let yy = Math.max(0, Math.floor(y0)); yy < Math.min(canvas.height, y1); yy += 4) {
        const row = ctx.getImageData(0, yy, canvas.width, 1).data;
        for (let i = 0; i < row.length; i += 16) if (row[i] < 245 || row[i + 1] < 245 || row[i + 2] < 245) return false;
      }
      return true;
    };
    // Last row with ink -> neeche ka khaali safed hissa kaat do
    let lastInk = canvas.height;
    for (let yy = canvas.height - 1; yy >= 0; yy -= 4) {
      if (!isBlankRows(yy, yy + 1)) { lastInk = Math.min(canvas.height, yy + 24); break; }
      if (yy < 4) lastInk = 1;
    }
    const totalCss = Math.max(1, lastInk) / s;
    const contentMm = totalCss / pxPerMm;
    const pageH = spec.heightMm ?? Math.max(40, contentMm);
    const orient = spec.widthMm > pageH ? "landscape" : "portrait";
    const pageCss = pageH * pxPerMm;
    // Continuation pages get the same top/bottom margin as the sheet (min 8mm) instead of starting at the paper edge.
    const marginTop = Math.max(m.padTop, 8 * pxPerMm);
    const marginBottom = Math.max(m.padBottom, 8 * pxPerMm);
    const plan = spec.heightMm
      ? planPages({ total: totalCss, firstAvail: pageCss - marginBottom, nextAvail: pageCss - marginTop - marginBottom, breaks: m.breaks, forced: m.forced, spans: m.spans })
      : [{ start: 0, end: totalCss, header: null }];
    const pdf = new jsPDF({ unit: "mm", format: [spec.widthMm, pageH], orientation: orient });
    let first = true;
    for (const p of plan) {
      const y0 = Math.round(p.start * s), y1 = Math.min(canvas.height, Math.round(p.end * s));
      if (y1 <= y0) continue;
      if (!first && isBlankRows(y0, y1)) continue;
      const offset = first ? 0 : Math.round(marginTop * s);
      const hy0 = p.header ? Math.round(p.header.headTop * s) : 0;
      const hh = p.header ? Math.round((p.header.bodyTop - p.header.headTop) * s) : 0;
      const slice = document.createElement("canvas");
      slice.width = canvas.width; slice.height = offset + hh + (y1 - y0);
      const sc = slice.getContext("2d")!;
      sc.fillStyle = "#ffffff"; sc.fillRect(0, 0, slice.width, slice.height);
      if (hh > 0) sc.drawImage(canvas, 0, hy0, canvas.width, hh, 0, offset, canvas.width, hh);
      sc.drawImage(canvas, 0, y0, canvas.width, y1 - y0, 0, offset + hh, canvas.width, y1 - y0);
      if (!first) pdf.addPage([spec.widthMm, pageH], orient);
      pdf.addImage(slice.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, spec.widthMm, slice.height / s / pxPerMm);
      first = false;
    }
    const total = pdf.getNumberOfPages();
    if (spec.heightMm && total > 1) {
      pdf.setFontSize(7.5).setTextColor(70);
      for (let i = 1; i <= total; i++) pdf.setPage(i).text(`Page ${i} of ${total}`, spec.widthMm - Math.max(8, m.padTop / pxPerMm), pageH - 4.5, { align: "right" });
    }
    return pdf.output("blob");
  } finally {
    frame.remove();
  }
}

/** PDF: rendered HTML ko exact paper size par snapshot karke pages banata hai aur download karta hai. */
export async function downloadPdf(doc: PrintDoc, cfg: ResolvedCfg, o: { format?: PaperFormat; template?: import("@/lib/pos-config").TemplateId } = {}) {
  const blob = await buildPdfBlob(doc, cfg, o);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = pdfFileName(doc);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
