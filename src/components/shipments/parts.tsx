// Shared pieces of the two Shipments areas (ConfirmFlow and Courier CRM).
import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronLeft, ChevronRight, Loader2, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { listCourierAccounts } from "@/lib/courier.functions";
import { COURIER_NAMES, STATUS_LABEL } from "@/lib/courier-ui";
import { viewOf } from "@/lib/courier-crm";
import { csvSafe } from "@/lib/csv-safe";
import { cn } from "@/lib/utils";

export const field = "h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-base text-foreground outline-none focus:border-primary disabled:opacity-60 sm:h-10 sm:text-sm";
export const card = "min-w-0 rounded-xl border border-border bg-card p-3 sm:p-4";
export const errText = (e: unknown, fallback = "Something went wrong. Please try again.") => (e instanceof Error && e.message ? e.message : fallback);
export const fmtDay = (s: string | null | undefined) => (s ? new Date(s.length === 10 ? `${s}T12:00:00+05:00` : s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—");
export const fmtTime = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
export const daysAgo = (s: string | null | undefined) => { if (!s) return ""; const d = Math.floor((Date.now() - new Date(s).getTime()) / 86_400_000); return d <= 0 ? "today" : d === 1 ? "1 day" : `${d} days`; };

export type Account = Awaited<ReturnType<typeof listCourierAccounts>>["accounts"][number];
/** Every connected account. The two areas each pick their own: `crm` never holds ConfirmFlow. */
export function useAccounts() {
  const fn = useServerFn(listCourierAccounts);
  const q = useQuery({ queryKey: ["courier-accounts"], queryFn: () => fn(), staleTime: 30_000 });
  const all = q.data?.accounts ?? [];
  return { q, all, isAdmin: !!q.data?.isAdmin, crm: all.filter((a) => a.courier !== "confirmflow"), confirmflow: all.find((a) => a.courier === "confirmflow" && a.isActive) ?? all.find((a) => a.courier === "confirmflow") ?? null };
}
export const accountName = (a: { label: string; courier: string } | null | undefined, courier = "") => (a ? a.label || COURIER_NAMES[a.courier] || a.courier : COURIER_NAMES[courier] || courier || "—");

/** The courier's own wording when we have it, otherwise our name for the status. */
// The courier's own words say more while a parcel moves ("Attempt Made: Refused"). Before and after that they
// mislead: PostEx calls a parcel it has just booked "Unbooked".
const FINAL = new Set(["booked", "delivered", "returned", "cancelled", "booking_failed"]);
export const statusText = (r: { status: string; courier_status?: string | null }) => ((FINAL.has(r.status) ? "" : r.courier_status) || STATUS_LABEL[r.status] || r.status);
const TONE: Record<string, string> = {
  delivered: "bg-success/15 text-success", problem: "bg-warning/35 text-foreground", returning: "bg-warning/35 text-foreground", returned: "bg-destructive/10 text-destructive", cancelled: "bg-muted text-muted-foreground",
  booked: "bg-secondary text-secondary-foreground", moving: "bg-secondary text-secondary-foreground", waiting: "bg-accent text-accent-foreground", to_book: "bg-accent text-accent-foreground",
};
export function StatusPill({ r }: { r: { status: string; courier_status?: string | null } }) {
  return <span className={cn("inline-block max-w-full truncate rounded-full px-2 py-0.5 align-middle text-xs font-semibold", r.status === "booking_failed" ? "bg-destructive/10 text-destructive" : TONE[viewOf(r.status)])} title={statusText(r)}>{statusText(r)}</span>;
}

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="grid justify-items-center gap-2 rounded-xl border border-dashed border-border bg-card px-4 py-8 text-center">
      <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground"><Icon className="size-5" /></span>
      <p className="text-sm font-semibold text-foreground">{title}</p>
      {children ? <div className="max-w-md text-xs leading-5 text-muted-foreground">{children}</div> : null}
    </div>
  );
}

export function Loading({ text = "Loading…" }: { text?: string }) { return <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card p-8 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {text}</div>; }
export function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"><TriangleAlert className="size-4 shrink-0" /><span className="min-w-0 flex-1">{errText(error, "Could not load.")}</span><Button size="sm" variant="outline" onClick={retry}>Try again</Button></div>;
}

export function Tile({ label, value, note, icon: Icon, tone = "plain", onClick }: { label: string; value: ReactNode; note?: ReactNode; icon?: LucideIcon; tone?: "plain" | "good" | "warn" | "bad"; onClick?: () => void }) {
  const chip = { plain: "bg-muted text-muted-foreground", good: "bg-success/15 text-success", warn: "bg-warning/35 text-foreground", bad: "bg-destructive/10 text-destructive" }[tone];
  const body = <>
    {Icon ? <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", chip)}><Icon className="size-4" /></span> : null}
    <span className="min-w-0"><span className="block text-xs font-medium text-muted-foreground">{label}</span><span className="block text-lg font-bold leading-tight text-foreground [overflow-wrap:anywhere]">{value}</span>{note ? <span className="block text-[11px] leading-4 text-muted-foreground">{note}</span> : null}</span>
  </>;
  const cls = "flex min-w-0 items-center gap-2.5 rounded-xl border border-border bg-card p-3 text-left";
  return onClick ? <button type="button" onClick={onClick} className={cn(cls, "cursor-pointer transition-colors hover:border-primary focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30")}>{body}</button> : <div className={cls}>{body}</div>;
}

export interface TabDef<T extends string> { id: T; label: string; icon: LucideIcon; count?: number; hidden?: boolean }
export function TabBar<T extends string>({ tabs, tab, onTab, label }: { tabs: TabDef<T>[]; tab: T; onTab: (t: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto rounded-xl border border-border bg-card p-1 [scrollbar-width:thin]">
      {tabs.filter((t) => !t.hidden).map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} ref={(el) => { if (el && tab === t.id) { const box = el.parentElement!; if (el.offsetLeft < box.scrollLeft || el.offsetLeft + el.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = el.offsetLeft - 16; } }} onClick={() => onTab(t.id)}
          className={cn("flex h-10 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm font-semibold focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30", tab === t.id ? "bg-sidebar text-sidebar-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
          <t.icon className="size-4" />{t.label}{t.count ? <span className="grid min-w-5 place-items-center rounded-full bg-primary px-1.5 text-[11px] font-bold leading-5 text-primary-foreground">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Chips<T extends string>({ items, value, onChange, label }: { items: { id: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {items.map((i) => <button key={i.id} type="button" aria-pressed={value === i.id} onClick={() => onChange(i.id)} className={cn("h-9 cursor-pointer rounded-full border px-3 text-xs font-semibold focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30", value === i.id ? "border-sidebar bg-sidebar text-sidebar-foreground" : "border-border bg-card text-muted-foreground hover:border-primary hover:text-foreground")}>{i.label}{i.count === undefined ? "" : ` ${i.count}`}</button>)}
    </div>
  );
}

export const RANGES = [{ id: "7", label: "7 days" }, { id: "30", label: "30 days" }, { id: "90", label: "90 days" }] as const;

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (!total) return null;
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="text-muted-foreground">{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}</span>
      <div className="flex items-center gap-1">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft className="size-4" /></Button>
        <span className="px-2 tabular-nums">{page} / {pages}</span>
        <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight className="size-4" /></Button>
      </div>
    </div>
  );
}

/* ---------- Two-line trend ---------- */

/** Two counts per day on one scale. Hover, touch or arrow keys read a day; the table shows every number. */
export function TrendChart({ days, a, b, title }: { days: { day: string; a: number; b: number }[]; a: string; b: string; title: string }) {
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();
  const W = 640, H = 190, L = 32, R = 10, T = 10, B = 24;
  const top = Math.max(4, ...days.map((d) => Math.max(d.a, d.b)));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2500, 5000, 10000].find((s) => top / s <= 4) ?? Math.ceil(top / 4);
  const max = Math.ceil(top / step) * step;
  const x = (i: number) => (days.length < 2 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (days.length - 1));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const line = (k: "a" | "b") => days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join("");
  const short = (d: string) => fmtDay(d).slice(0, 6);
  const marks = days.length < 3 ? days.map((_, i) => i) : [0, Math.floor((days.length - 1) / 2), days.length - 1];
  const now = at === null ? null : days[at];
  const empty = days.every((d) => !d.a && !d.b);
  const series = [["var(--trend-a)", a, "a"], ["var(--trend-b)", b, "b"]] as const;
  return (
    <section className={card} aria-labelledby={id}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h3 id={id} className="text-sm font-bold text-foreground">{title}</h3>
        {series.map(([c, n]) => <span key={n} className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="h-0.5 w-4 rounded" style={{ background: c }} />{n}</span>)}
        <button type="button" className="ml-auto cursor-pointer text-xs font-semibold text-muted-foreground underline-offset-2 hover:underline" onClick={() => setTable(!table)}>{table ? "Show chart" : "Show as table"}</button>
      </div>
      {table ? (
        <div className="mt-2 max-h-56 overflow-y-auto"><table className="w-full text-sm"><thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1 font-medium">Day</th><th className="text-right font-medium">{a}</th><th className="text-right font-medium">{b}</th></tr></thead><tbody>{[...days].reverse().map((d) => <tr key={d.day} className="border-t border-border tabular-nums"><td className="py-1">{fmtDay(d.day)}</td><td className="text-right">{d.a}</td><td className="text-right">{d.b}</td></tr>)}</tbody></table></div>
      ) : empty ? <p className="py-10 text-center text-sm text-muted-foreground">Nothing in these days yet.</p> : (
        <div className="relative mt-2">
          <svg viewBox={`0 0 ${W} ${H}`} className="block w-full touch-pan-y outline-none" role="img" tabIndex={0} aria-label={`${title}. ${a}: ${days.reduce((s, d) => s + d.a, 0)}. ${b}: ${days.reduce((s, d) => s + d.b, 0)}.`}
            onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; setAt(Math.max(0, Math.min(days.length - 1, Math.round(((px - L) / (W - L - R)) * (days.length - 1))))); }}
            onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
            onKeyDown={(e) => { const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (d) { e.preventDefault(); setAt((p) => Math.max(0, Math.min(days.length - 1, (p ?? days.length - 1) + d))); } }}>
            {Array.from({ length: max / step + 1 }, (_, i) => i * step).map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--border)" /><text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--muted-foreground)">{v}</text></g>)}
            {marks.map((i) => <text key={i} x={x(i)} y={H - 6} fontSize="11" textAnchor={i === 0 && days.length > 2 ? "start" : i === days.length - 1 && days.length > 2 ? "end" : "middle"} fill="var(--muted-foreground)">{short(days[i]!.day)}</text>)}
            {now ? <line x1={x(at!)} x2={x(at!)} y1={T} y2={H - B} stroke="var(--muted-foreground)" /> : null}
            {series.map(([c, n, k]) => <g key={n}><path d={line(k)} fill="none" stroke={c} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />{now || days.length === 1 ? <circle cx={x(at ?? 0)} cy={y(days[at ?? 0]![k])} r="5" fill={c} stroke="var(--card)" strokeWidth="2" /> : null}</g>)}
          </svg>
          {now ? <div className="pointer-events-none absolute top-1 rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs shadow-md" style={x(at!) > W / 2 ? { right: `${((W - x(at!)) / W) * 100 + 2}%` } : { left: `${(x(at!) / W) * 100 + 2}%` }}><div className="text-muted-foreground">{fmtDay(now.day)}</div>{series.map(([c, n, k]) => <div key={n} className="flex items-center gap-1.5"><span className="h-0.5 w-3" style={{ background: c }} /><b className="tabular-nums text-foreground">{now[k]}</b><span className="text-muted-foreground">{n}</span></div>)}</div> : null}
        </div>
      )}
    </section>
  );
}

/* ---------- Files ---------- */

export function downloadCsv(name: string, head: string[], rows: unknown[][]) {
  const csv = [head, ...rows].map((l) => l.map((c) => `"${csvSafe(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  save(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }), `${name}-${new Date().toISOString().slice(0, 10)}.csv`);
}
function save(blob: Blob, name: string, open = false) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; if (open) { a.target = "_blank"; a.rel = "noopener"; }
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export function savePdf(base64: string, name: string) { save(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: "application/pdf" }), name, true); }
/** A label comes as a PDF, or as a link on the courier's website. */
export function openLabel(r: { pdf?: string; url?: string }, name: string) {
  if (r.pdf) return savePdf(r.pdf, name);
  if (r.url && /^https:\/\//i.test(r.url)) { const a = document.createElement("a"); a.href = r.url; a.target = "_blank"; a.rel = "noopener noreferrer"; document.body.appendChild(a); a.click(); a.remove(); }
}

/* ---------- Doing many parcels one by one ---------- */

interface BulkState { title: string; done: number; total: number; ok: number; failed: { name: string; why: string }[]; running: boolean }
/** Works through a list one request at a time, shows how far it is, can be stopped, and lists what failed and why. */
export function useBulk() {
  const [st, setSt] = useState<BulkState | null>(null);
  const stop = useRef(false);
  const busy = useRef(false);
  const run = useCallback(async <T,>(title: string, items: T[], name: (t: T) => string, work: (t: T) => Promise<unknown>) => {
    if (busy.current || !items.length) return { ok: 0, failed: 0 };
    busy.current = true; stop.current = false;
    const s: BulkState = { title, done: 0, total: items.length, ok: 0, failed: [], running: true };
    setSt({ ...s });
    for (const it of items) {
      if (stop.current) break;
      try { await work(it); s.ok++; } catch (e) { s.failed = [...s.failed, { name: name(it), why: errText(e) }]; }
      s.done++; setSt({ ...s });
    }
    busy.current = false; s.running = false;
    setSt(s.failed.length ? { ...s } : null);
    if (!s.failed.length) toast.success(`${title}: ${s.ok} done`); else toast.error(`${title}: ${s.ok} done, ${s.failed.length} not done`);
    return { ok: s.ok, failed: s.failed.length };
  }, []);
  const node = st ? (
    <div role="status" className="rounded-xl border border-primary/50 bg-card p-3 text-sm">
      <div className="flex items-center gap-2">{st.running ? <Loader2 className="size-4 animate-spin" /> : <TriangleAlert className="size-4 text-destructive" />}<b>{st.title}</b><span className="tabular-nums text-muted-foreground">{st.done} of {st.total}</span>
        {st.running ? <Button size="sm" variant="outline" className="ml-auto" onClick={() => { stop.current = true; }}>Stop</Button> : <Button size="sm" variant="ghost" className="ml-auto" aria-label="Close" onClick={() => setSt(null)}><X className="size-4" /></Button>}</div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${(st.done / st.total) * 100}%` }} /></div>
      {st.failed.length ? <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs">{st.failed.map((f, i) => <li key={i}><b>{f.name}</b>: <span className="text-destructive">{f.why}</span></li>)}</ul> : null}
    </div>
  ) : null;
  return { run, node, running: !!st?.running };
}

export function Row({ k, v }: { k: string; v: ReactNode }) {
  return <div className="flex gap-3 border-b border-border py-1.5 text-sm last:border-0"><span className="w-28 shrink-0 text-muted-foreground">{k}</span><span className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{v}</span></div>;
}
export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return <input type="search" className={field} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />;
}
/** Remembers the open tab on this device; private browsing simply starts at the first one. */
export function useStoredTab<T extends string>(key: string, first: T, all: readonly T[]) {
  const [tab, set] = useState<T>(() => { try { const v = localStorage.getItem(key) as T; return all.includes(v) ? v : first; } catch { return first; } });
  return [tab, useCallback((t: T) => { set(t); try { localStorage.setItem(key, t); } catch { /* ignore */ } }, [key])] as const;
}
