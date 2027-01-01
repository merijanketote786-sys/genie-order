/** Turns a print list into pages: several stickers per page, equal pages counted once. */
import type { PrinterProfile } from "./label-settings";

export type LabelRow = { id: string; name: string; code: string; price: string; pack: string; qty: number; batch?: string; mfg?: string; expiry?: string };
export type JobPage = { /** one entry per sticker place; null = left empty */ cells: (LabelRow | null)[]; copies: number };

export const MAX_LABELS = 5000;
export const rowFilled = (r: LabelRow) => !!(r.name.trim() || r.code.trim());
export const countLabels = (rows: LabelRow[]) => rows.filter(rowFilled).reduce((n, r) => n + Math.max(1, r.qty), 0);

export function pageSize(p: PrinterProfile) {
  return p.media === "a4" ? { widthMm: 210, heightMm: 297 } : { widthMm: p.widthMm * p.columns + p.colGapMm * (p.columns - 1) + p.leftMm * 2, heightMm: p.heightMm };
}
export const perPage = (p: PrinterProfile) => (p.media === "a4" ? p.columns * p.rows : p.columns);

export function cellAt(p: PrinterProfile, i: number) {
  const col = i % p.columns, row = Math.floor(i / p.columns);
  return { leftMm: p.leftMm + col * (p.widthMm + p.colGapMm) + p.shiftXMm, topMm: (p.media === "a4" ? p.topMm + row * (p.heightMm + p.rowGapMm) : 0) + p.shiftYMm };
}

/** `skip` = sticker places already used on the first A4 page. */
export function jobPages(rows: LabelRow[], p: PrinterProfile, skip = 0): JobPage[] {
  const size = perPage(p);
  const pages: JobPage[] = [];
  let cells: (LabelRow | null)[] = Array.from({ length: p.media === "a4" ? Math.min(size - 1, Math.max(0, Math.floor(skip))) : 0 }, () => null);
  const push = () => {
    const last = pages.at(-1);
    if (last && last.cells.length === cells.length && last.cells.every((c, i) => c === cells[i])) last.copies++;
    else pages.push({ cells, copies: 1 });
    cells = [];
  };
  for (const r of rows.filter(rowFilled)) {
    for (let n = Math.max(1, r.qty); n > 0; n--) { cells.push(r); if (cells.length === size) push(); }
  }
  if (cells.some(Boolean)) push();
  return pages;
}

/** Splits page HTML into print jobs small enough for the Windows app (a page address there holds about 2 MB). */
export function splitJob(pages: { html: string; copies: number }[], maxChars: number): string[] {
  const out: string[] = [];
  let part: string[] = [], size = 0;
  const flush = () => { if (part.length) out.push(part.join("")); part = []; size = 0; };
  for (const p of pages) {
    const len = encodeURIComponent(p.html).length;
    for (let i = 0; i < p.copies; i++) {
      if (size + len > maxChars) flush();
      part.push(p.html);
      size += len;
    }
  }
  flush();
  return out;
}
