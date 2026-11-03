/**
 * Pure page planner for image-based PDFs: decides where each page starts and ends so a cut never
 * goes through a table row or block (rows used to be sliced in half across pages), and when a page
 * continues an items table its column header is repeated at the top. All values are CSS px.
 */
export type HeaderSpan = { headTop: number; bodyTop: number; bottom: number };
export type PagePlan = { start: number; end: number; header: HeaderSpan | null };

export function planPages(o: {
  total: number;
  firstAvail: number;
  nextAvail: number;
  breaks: number[];
  forced?: number[];
  spans?: HeaderSpan[];
}): PagePlan[] {
  const total = Math.max(0, o.total);
  const breaks = [...new Set(o.breaks.filter((b) => b > 0 && b <= total))].sort((a, b) => a - b);
  const forced = [...new Set((o.forced ?? []).filter((b) => b > 0 && b < total))].sort((a, b) => a - b);
  const spans = o.spans ?? [];
  const pages: PagePlan[] = [];
  let start = 0;
  let first = true;
  while (start < total - 0.5 && pages.length < 500) {
    const header = first ? null : spans.find((s) => start > s.bodyTop + 0.5 && start < s.bottom - 0.5) ?? null;
    const headH = header ? header.bodyTop - header.headTop : 0;
    const avail = Math.max(20, (first ? o.firstAvail : o.nextAvail) - headH);
    const limit = start + avail;
    const f = forced.find((x) => x > start + 0.5);
    let end: number;
    if (f !== undefined && f <= limit) end = f;
    else if (limit >= total) end = total;
    else {
      let cand: number | undefined;
      for (const b of breaks) {
        if (b > limit) break;
        if (b >= start + avail * 0.3) cand = b;
      }
      end = cand ?? limit;
    }
    pages.push({ start, end, header });
    start = end;
    first = false;
  }
  return pages;
}
