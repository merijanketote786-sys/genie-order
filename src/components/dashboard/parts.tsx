// Small shared pieces of the dashboard.
import { createContext, useContext, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from "lucide-react";
import { rs } from "@/components/pos-subnav";
import { change } from "@/lib/dashboard-board";
import { cn } from "@/lib/utils";

export const card = "min-w-0 rounded-2xl border border-border bg-card p-4 shadow-[var(--shadow-elegant)]";
const focus = "focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/40";
export const pressable = `cursor-pointer transition-[border-color,box-shadow,transform] hover:border-primary active:scale-[0.99] motion-reduce:transform-none ${focus}`;
export const smallBtn = `inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-foreground hover:border-primary disabled:cursor-not-allowed disabled:opacity-50 ${focus} [&_svg]:size-3.5`;

/** True while the person has covered the amounts, so customers at the counter cannot read them. */
export const HideCtx = createContext(false);
export const COVERED = "Rs ••••";
export function useMoney() {
  const hide = useContext(HideCtx);
  return (n: number) => (hide ? COVERED : rs(n));
}

/** 1,250,000 as 1.25M, for chart scales and tight places. */
export function short(n: number): string {
  const a = Math.abs(n);
  const f = (v: number, s: string) => `${Number(v.toFixed(v < 10 ? 2 : v < 100 ? 1 : 0))}${s}`;
  return `${n < 0 ? "-" : ""}${a >= 1e9 ? f(a / 1e9, "B") : a >= 1e6 ? f(a / 1e6, "M") : a >= 1e3 ? f(a / 1e3, "K") : f(a, "")}`;
}

/** Up or down against the compared period. `good` says which direction is welcome. */
export function Delta({ now, before, good = "up", dark }: { now: number; before: number; good?: "up" | "down" | "none"; dark?: boolean }) {
  const c = change(now, before);
  if (c === null) return null;
  const Icon = c === 0 ? Minus : c > 0 ? ArrowUpRight : ArrowDownRight;
  const fine = c === 0 || good === "none" ? null : (c > 0) === (good === "up");
  const tone = dark
    ? fine === null ? "bg-white/10 text-sidebar-foreground" : fine ? "bg-[#5FB37F]/25 text-[#A7E3BD]" : "bg-[#E05A4B]/25 text-[#FFC0B8]"
    : fine === null ? "bg-muted text-muted-foreground" : fine ? "bg-success/12 text-success" : "bg-destructive/10 text-destructive";
  return <span className={cn("inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums", tone)}><Icon className="size-3" aria-hidden />{c > 0 ? "+" : ""}{Math.abs(c) > 999 ? (c > 0 ? "999%+" : "-999%") : `${c}%`}</span>;
}

export function Panel({ title, note, icon: Icon, action, children, className, id }: { title: string; note?: ReactNode; icon?: LucideIcon; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} aria-label={title} className={cn(card, "scroll-mt-4", className)}>
      <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1">
        {Icon ? <Icon className="size-4 text-muted-foreground" aria-hidden /> : null}
        <h3 className="font-display text-[15px] font-bold text-foreground">{title}</h3>
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
        {action ? <div className="ml-auto flex items-center gap-1.5">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function Tile({ label, value, note, delta, icon: Icon, tone, onClick, pf }: { label: string; value: string; note?: ReactNode; delta?: ReactNode; icon: LucideIcon; tone?: "good" | "bad"; onClick?: () => void; pf?: string }) {
  const body = <>
    <span className="flex items-center justify-between gap-2"><span className="truncate text-xs font-semibold text-muted-foreground">{label}</span><Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden /></span>
    <span className={cn("mt-1.5 block font-display text-lg font-bold leading-tight tabular-nums [overflow-wrap:anywhere] sm:text-xl", tone === "bad" ? "text-destructive" : "text-foreground")}>{value}</span>
    <span className="mt-1.5 flex min-h-5 flex-wrap items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">{delta}{note}</span>
  </>;
  return onClick
    ? <button type="button" data-pf={pf} onClick={onClick} className={cn(card, pressable, "block text-left")}>{body}</button>
    : <div data-pf={pf} className={card}>{body}</div>;
}

export function Segments<T extends string>({ label, items, value, onChange, dark }: { label: string; items: readonly { id: T; label: string }[]; value: T; onChange: (v: T) => void; dark?: boolean }) {
  return (
    <div role="group" aria-label={label} className={cn("no-scrollbar flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-xl p-0.5", dark ? "bg-white/10" : "bg-muted")}>
      {items.map((x) => <button key={x.id} type="button" aria-pressed={value === x.id} onClick={() => onChange(x.id)} className={cn("h-9 shrink-0 cursor-pointer whitespace-nowrap rounded-[10px] px-3 text-xs font-semibold sm:h-8", focus, value === x.id ? dark ? "bg-sidebar-primary text-[#1B2A3A]" : "bg-card text-foreground shadow-sm" : dark ? "text-sidebar-foreground/80 hover:bg-white/10" : "text-muted-foreground hover:text-foreground")}>{x.label}</button>)}
    </div>
  );
}

export const Nothing = ({ children }: { children: ReactNode }) => <p className="py-8 text-center text-sm text-muted-foreground">{children}</p>;
