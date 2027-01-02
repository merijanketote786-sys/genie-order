import { useContext, useEffect, useId, useRef, useState } from "react";
import type { Board, Point } from "@/lib/dashboard-board";
import { rs } from "@/components/pos-subnav";
import { cn } from "@/lib/utils";
import { HideCtx, Segments, short } from "./parts";

type Metric = "sales" | "profit" | "purchases" | "expenses";
const NAMES: Record<Metric, string> = { sales: "Sales", profit: "Profit", purchases: "Purchases", expenses: "Expenses" };
const hourName = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
const dayName = (d: string, long = false) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", ...(long ? { weekday: "short" as const } : {}) });

/** Hours before the shop opens and after it closes say nothing, so the chart starts and ends with activity. */
function trim(points: Point[]): Point[] {
  const used = points.map((p) => !!(p.sales || p.prev || p.profit || p.purchases || p.expenses));
  const first = used.indexOf(true), last = used.lastIndexOf(true);
  if (first < 0) return points.slice(9, 21);
  const now = points.findIndex((p) => p.ahead), end = Math.max(last, now > 0 ? now - 1 : 0);
  return points.slice(Math.max(0, Math.min(first, end - 5)), Math.min(24, Math.max(end, first + 5) + 1));
}

/** Sales through the period on the dark header: gold for the chosen period, a dashed line for the one before. */
export function Trend({ board, against }: { board: Board & { see: { profit: boolean; purchases: boolean; expenses: boolean } }; against: string }) {
  const hide = useContext(HideCtx);
  const id = useId();
  const [metric, setMetric] = useState<Metric>("sales");
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  // Drawn at its real width, so the scale stays readable on a phone.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const o = new ResizeObserver(() => setW(Math.max(240, Math.round(el.clientWidth))));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const hourly = board.window.hourly;
  const points = hourly ? trim(board.points) : board.points;
  const choices = (Object.keys(NAMES) as Metric[]).filter((m) => m === "sales" || board.see[m]).map((m) => ({ id: m, label: NAMES[m] }));
  const withPrev = metric === "sales" && points.some((p) => p.prev);
  const val = (p: Point) => p[metric];

  const H = 230, L = 46, R = 12, T = 12, B = 26;
  const values = points.flatMap((p) => [val(p), ...(withPrev ? [p.prev] : [])]);
  const hi = Math.max(1, ...values), lo = Math.min(0, ...values);
  const raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((s) => s * mag >= raw) ?? 10) * mag;
  const max = Math.ceil(hi / step) * step, min = Math.floor(lo / step) * step;
  const x = (i: number) => (points.length < 2 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (points.length - 1));
  const y = (v: number) => T + ((max - v) / (max - min)) * (H - T - B);
  const path = (get: (p: Point) => number, skipAhead: boolean) => points.map((p, i) => (skipAhead && p.ahead ? "" : `${i ? "L" : "M"}${x(i).toFixed(1)},${y(get(p)).toFixed(1)}`)).join("");
  const lastNow = points.reduce((n, p, i) => (p.ahead ? n : i), 0);
  const line = path(val, true);
  const label = (p: Point, long = false) => (hourly ? hourName(Number(p.key)) : dayName(p.key, long));
  const every = Math.max(1, Math.ceil(points.length / Math.max(3, Math.floor(W / 90))));
  const sel = at === null ? null : points[Math.min(at, points.length - 1)]!;
  const money = (n: number) => (hide ? "Rs ••••" : rs(n));
  const empty = !values.some((v) => v);
  const grid = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + i * step);

  return (
    <div ref={box} className="flex min-w-0 flex-col">
      <div className="flex flex-wrap items-center gap-2">
        <Segments dark label="What the chart shows" items={choices} value={metric} onChange={setMetric} />
        {withPrev ? <span className="flex items-center gap-3 text-[11px] text-sidebar-muted">
          <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 rounded bg-sidebar-primary" />This period</span>
          <span className="flex items-center gap-1.5"><svg width="16" height="2" aria-hidden><line x1="0" x2="16" y1="1" y2="1" stroke="currentColor" strokeWidth="2" strokeDasharray="4 3" /></svg>Before</span>
        </span> : null}
        <button type="button" onClick={() => setTable(!table)} className="ml-auto h-8 cursor-pointer rounded-lg px-2 text-[11px] font-semibold text-sidebar-muted hover:bg-white/10 hover:text-sidebar-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-primary">{table ? "Chart" : "Table"}</button>
      </div>
      {table ? (
        <div className="mt-2 max-h-[230px] overflow-auto text-sidebar-foreground"><table className="w-full text-xs tabular-nums">
          <thead className="sticky top-0 bg-sidebar text-left text-sidebar-muted"><tr><th className="py-1 font-medium">{hourly ? "Hour" : "Day"}</th><th className="text-right font-medium">{NAMES[metric]}</th>{withPrev ? <th className="text-right font-medium">Before</th> : null}</tr></thead>
          <tbody>{points.filter((p) => !p.ahead).map((p) => <tr key={p.key} className="border-t border-sidebar-border"><td className="py-1">{label(p, true)}</td><td className="text-right">{money(val(p))}</td>{withPrev ? <td className="text-right">{money(p.prev)}</td> : null}</tr>)}</tbody>
        </table></div>
      ) : (
        <div className="relative mt-2">
          <svg viewBox={`0 0 ${W} ${H}`} className="block w-full touch-pan-y rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-sidebar-primary" role="img" tabIndex={0}
            aria-label={`${NAMES[metric]} per ${hourly ? "hour" : "day"}, compared with ${against}. Use the arrow keys to read each one, or press Table.`}
            onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; setAt(Math.max(0, Math.min(points.length - 1, Math.round(((px - L) / (W - L - R)) * (points.length - 1))))); }}
            onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
            onKeyDown={(e) => { const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (d) { e.preventDefault(); setAt((p) => Math.max(0, Math.min(points.length - 1, (p ?? lastNow) + d))); } }}>
            <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--sidebar-primary)" stopOpacity="0.38" /><stop offset="1" stopColor="var(--sidebar-primary)" stopOpacity="0" /></linearGradient></defs>
            {grid.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--sidebar-border)" strokeWidth={Math.abs(v) < step / 1000 ? 1.5 : 1} /><text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--sidebar-muted)">{hide ? "••" : short(v)}</text></g>)}
            {points.map((p, i) => (i % every === 0 && (points.length - 1 - i >= every || i === points.length - 1 || points.length - 1 - i === 0)) || i === points.length - 1 ? <text key={p.key} x={x(i)} y={H - 7} fontSize="11" textAnchor={points.length > 1 && i === points.length - 1 ? "end" : i === 0 && points.length > 1 ? "start" : "middle"} fill="var(--sidebar-muted)">{label(p)}</text> : null)}
            {empty ? null : <>
              {withPrev ? <path d={path((p) => p.prev, false)} fill="none" stroke="var(--sidebar-muted)" strokeWidth="2" strokeDasharray="5 5" strokeLinejoin="round" /> : null}
              {lastNow > 0 ? <path d={`${line}L${x(lastNow).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`} fill={`url(#${id})`} /> : null}
              <path d={line} fill="none" stroke="var(--sidebar-primary)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
              {sel ? <line x1={x(at!)} x2={x(at!)} y1={T} y2={H - B} stroke="var(--sidebar-muted)" /> : null}
              {sel && withPrev ? <circle cx={x(at!)} cy={y(sel.prev)} r="4.5" fill="var(--sidebar-muted)" stroke="var(--sidebar)" strokeWidth="2" /> : null}
              {!sel || !sel.ahead ? <circle cx={x(at ?? lastNow)} cy={y(val(sel ?? points[lastNow]!))} r="5" fill="var(--sidebar-primary)" stroke="var(--sidebar)" strokeWidth="2" /> : null}
            </>}
          </svg>
          {empty ? <p className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-sidebar-muted">Nothing here yet for these days.</p> : null}
          {sel && !empty ? <div className={cn("pointer-events-none absolute top-1 z-10 rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-lg")} style={x(at!) > W / 2 ? { right: `${((W - x(at!)) / W) * 100 + 2}%` } : { left: `${(x(at!) / W) * 100 + 2}%` }}>
            <div className="text-muted-foreground">{label(sel, true)}</div>
            {sel.ahead ? null : <div><b className="tabular-nums">{money(val(sel))}</b> <span className="text-muted-foreground">{NAMES[metric].toLowerCase()}</span></div>}
            {withPrev ? <div><b className="tabular-nums">{money(sel.prev)}</b> <span className="text-muted-foreground">before</span></div> : null}
          </div> : null}
        </div>
      )}
    </div>
  );
}
