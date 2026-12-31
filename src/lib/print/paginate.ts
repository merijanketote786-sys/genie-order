/**
 * Lays a rendered document out on real pages before printing. Letting the browser cut one long page
 * started page 2 at the paper edge (where most printers cannot print) and could not number pages.
 * Rolls get their real length, because `@page{size:80mm auto}` is not valid CSS and was ignored.
 */
import type { PageSpec } from "./render";

const PX_PER_MM = 96 / 25.4;

export type FlowItem = { top: number; bottom: number; /** header height repeated above this row on a new page */ head?: number };

/** Assigns items (blocks and table rows, in order) to pages. null = something is taller than a page. */
export function assignPages(items: FlowItem[], firstAvail: number, nextAvail: number): number[] | null {
  const out: number[] = [];
  let page = 0, base = 0, startY = items[0]?.top ?? 0, empty = true;
  for (const [i, it] of items.entries()) {
    const avail = page === 0 ? firstAvail : nextAvail;
    // A table's first row brings its header along; its own `top` already includes it.
    if (!empty && base + it.bottom - startY > avail) {
      page++; empty = true;
      const continues = it.head != null && items[i - 1]?.head != null && it.top >= items[i - 1]!.bottom - 1;
      base = continues ? it.head! : 0;
      startY = it.top;
    }
    if (empty && base + it.bottom - startY > (page === 0 ? firstAvail : nextAvail)) return null;
    out.push(page);
    empty = false;
  }
  return out;
}

const px = (v: string) => Math.max(0, parseFloat(v) || 0);

/** Splits one `.sheet` into page elements; null = keep it as it is. */
function splitSheet(sheet: HTMLElement, pageH: number, label: string): HTMLElement[] | null {
  const d = sheet.ownerDocument, win = d.defaultView!;
  if (sheet.getBoundingClientRect().height <= pageH) return null;
  const cs = win.getComputedStyle(sheet);
  const top1 = px(cs.paddingTop), topN = Math.max(top1, 8 * PX_PER_MM), bottom = Math.max(px(cs.paddingBottom), 10 * PX_PER_MM);
  type Unit = FlowItem & { el: HTMLElement; table?: HTMLTableElement };
  const units: Unit[] = [];
  const widths = new Map<HTMLTableElement, number[]>();
  for (const el of Array.from(sheet.children) as HTMLElement[]) {
    const r = el.getBoundingClientRect();
    const rows = el.matches("table.items") ? (Array.from(el.querySelectorAll(":scope > tbody > tr")) as HTMLElement[]) : [];
    const thead = rows.length ? el.querySelector(":scope > thead") : null;
    if (!thead) { units.push({ el, top: r.top, bottom: r.bottom }); continue; }
    const table = el as HTMLTableElement, head = thead.getBoundingClientRect().height;
    widths.set(table, Array.from(thead.querySelectorAll("th")).map((c) => c.getBoundingClientRect().width));
    rows.forEach((row, i) => { const b = row.getBoundingClientRect(); units.push({ el: row, table, head, top: i ? b.top : r.top, bottom: b.bottom }); });
  }
  const pages = assignPages(units, pageH - top1 - bottom, pageH - topN - bottom);
  if (!pages) return null;
  const total = pages[pages.length - 1]! + 1;
  const out: HTMLElement[] = [];
  let table: HTMLTableElement | null = null, body: HTMLElement | null = null;
  units.forEach((u, i) => {
    const p = pages[i]!;
    if (!out[p]) {
      const pg = d.createElement("div");
      pg.className = "copy sheet pg";
      pg.style.cssText = `height:${pageH}px;padding-top:${p ? topN : top1}px;padding-bottom:0;position:relative;overflow:hidden`;
      out[p] = pg; table = null;
    }
    const pg = out[p]!;
    if (!u.table) {
      const c = u.el.cloneNode(true) as HTMLElement;
      if (p && !pg.childElementCount) c.style.marginTop = "0";
      pg.append(c); table = null;
      return;
    }
    if (table !== u.table) {
      const t = u.table.cloneNode(false) as HTMLTableElement;
      t.style.tableLayout = "fixed";
      const cols = d.createElement("colgroup");
      for (const w of widths.get(u.table)!) { const c = d.createElement("col"); c.style.width = `${w}px`; cols.append(c); }
      body = d.createElement("tbody");
      t.append(cols, u.table.querySelector(":scope > thead")!.cloneNode(true), body);
      pg.append(t); table = u.table;
    }
    body!.append(u.el.cloneNode(true));
  });
  out.forEach((pg, i) => {
    const n = d.createElement("div");
    n.className = "pgno";
    n.style.cssText = `position:absolute;right:${cs.paddingRight};bottom:${4.5 * PX_PER_MM}px;font-size:7.5pt;line-height:1;color:#444`;
    n.textContent = `${label ? `${label} · ` : ""}Page ${i + 1} of ${total}`;
    pg.append(n);
  });
  return out;
}

/** True when every page still holds its content above the page number (fonts can wrap a line differently). */
const fits = (pages: HTMLElement[]) => pages.every((pg) => {
  const no = pg.querySelector(".pgno")!.getBoundingClientRect().top;
  return Array.from(pg.children).every((c) => c.classList.contains("pgno") || c.getBoundingClientRect().bottom <= no + 0.5);
});

export type Paged = { html: string; spec: PageSpec; pages: number };

/** `label` (the document number) is printed beside the page number. */
export async function layoutPages(html: string, spec: PageSpec, label = ""): Promise<Paged> {
  if (typeof document === "undefined") return { html, spec, pages: 1 };
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${Math.ceil(spec.widthMm * PX_PER_MM)}px;height:1200px;border:0`;
  document.body.appendChild(frame);
  try {
    const d = frame.contentWindow!.document;
    d.open(); d.write(html); d.close();
    // A logo on a slow connection must not hold up a bill for long.
    await Promise.race([
      Promise.all(Array.from(d.images).map((i) => (i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; })))),
      new Promise((r) => setTimeout(r, 4000)),
    ]);
    const style = d.createElement("style");
    let out = spec, count = 1;
    if (spec.heightMm == null) {
      const tallest = Math.max(...Array.from(d.querySelectorAll(".copy")).map((c) => c.getBoundingClientRect().height), 1);
      // Never shorter than wide: some printer drivers turn such a page sideways.
      out = { ...spec, heightMm: Math.max(spec.widthMm + 1, Math.ceil(tallest / PX_PER_MM) + 1) };
      style.textContent = `@page{size:${out.widthMm}mm ${out.heightMm}mm;margin:0}`;
    } else {
      const pageH = spec.heightMm * PX_PER_MM - 1.5; // a hair under the paper, so rounding never adds an empty page
      const sheets = Array.from(d.querySelectorAll<HTMLElement>(".sheet"));
      count = 0;
      for (const sheet of sheets) {
        const pages = splitSheet(sheet, pageH, label);
        if (pages) {
          sheet.replaceWith(...pages);
          if (!fits(pages)) return { html: flowMargins(html, d), spec, pages: 1 };
        } else if (sheet.getBoundingClientRect().height > pageH + 1.5) return { html: flowMargins(html, d), spec, pages: 1 };
        count += pages?.length ?? 1;
      }
      style.textContent = "@media screen{.pg+.pg{box-shadow:0 -1px 0 #888}}";
    }
    d.head.append(style);
    return { html: `<!doctype html>${d.documentElement.outerHTML}`, spec: out, pages: count };
  } finally {
    frame.remove();
  }
}

/** For browsers that choose the paper themselves: let them cut the pages, with a margin on every page. */
export function flowMargins(html: string, d?: Document): string {
  const sheet = d?.querySelector(".sheet");
  const cs = sheet ? d!.defaultView!.getComputedStyle(sheet) : null;
  const mm = (v?: string) => Math.max(8, Math.round((px(v ?? "0") / PX_PER_MM) * 10) / 10);
  const css = `@media print{@page{margin:${mm(cs?.paddingTop)}mm 0 ${mm(cs?.paddingBottom)}mm}.sheet{padding-top:0!important;padding-bottom:0!important}}`;
  return html.replace("</head>", `<style>${css}</style></head>`);
}

/** Only computer Chrome/Edge and the desktop app obey our page size; phones, Safari and Firefox pick the paper in their own dialog. */
export function obeysPageSize(ua = typeof navigator === "undefined" ? "" : navigator.userAgent): boolean {
  return /Chrome\//.test(ua) && !/Android|Mobile|iPhone|iPad/i.test(ua);
}
