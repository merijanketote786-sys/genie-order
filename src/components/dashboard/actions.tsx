// Quick actions: the tiles on the dashboard and the window with every action.
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, LayoutGrid, List, Search, Star, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MAX_PINS, moved } from "@/lib/dashboard-board";
import { pf } from "@/lib/plan-gate";
import { cn } from "@/lib/utils";
import { pressable } from "./parts";

export type Group = "Sales" | "Purchases" | "Cash & bank" | "Stock" | "People" | "Reports & more";
export type Action = { id: string; label: string; hint: string; group: Group; icon: LucideIcon; kw: string; run: () => void; /** Live line under the name, e.g. "5 low". */ note?: string; warn?: boolean };
/** One colour per kind of work, so the eye finds the tile before reading it. */
const COLOR: Record<Group, string> = { Sales: "var(--primary)", Purchases: "var(--trend-a)", "Cash & bank": "var(--success)", Stock: "#8A63C9", People: "#C4587E", "Reports & more": "var(--chart-5)" };
const chip = (g: Group) => ({ background: `color-mix(in oklab, ${COLOR[g]} 18%, var(--card))`, color: `color-mix(in oklab, ${COLOR[g]} 72%, var(--foreground))` });

export const DEFAULT_PINS = ["sale", "quick", "payment-in", "purchase", "expense", "items", "parties"];
export const matches = (a: { label: string; kw: string; group?: string }, text: string) => { const t = `${a.label} ${a.kw} ${a.group ?? ""}`.toLowerCase(); return text.toLowerCase().split(/\s+/).filter(Boolean).every((w) => t.includes(w)); };

export function ActionTiles({ actions, pins, onAll }: { actions: Action[]; pins: string[] | null; onAll: () => void }) {
  const shown = pinned(actions, pins);
  return (
    <section aria-label="Quick actions">
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))] sm:gap-3">
        {shown.map((a, i) => (
          <button key={a.id} type="button" onClick={a.run} title={`${a.hint}${i < 9 ? ` (Alt+${i + 1})` : ""}`}
            className={cn("group relative flex min-h-[5.75rem] flex-col items-center justify-start gap-1.5 rounded-2xl border border-border bg-card px-1 pb-2 pt-3 text-center shadow-[var(--shadow-elegant)] sm:min-h-28 sm:items-start sm:px-3.5 sm:text-left", pressable)}>
            <span className="grid size-10 place-items-center rounded-xl transition-transform group-hover:scale-105 motion-reduce:transform-none" style={chip(a.group)}><a.icon className="size-5" aria-hidden /></span>
            {i < 9 ? <kbd className="absolute right-3 top-3 hidden rounded-md border border-border bg-muted px-1.5 font-sans text-[10px] font-semibold text-muted-foreground xl:block">Alt {i + 1}</kbd> : null}
            <span className="w-full">
              <span className="line-clamp-2 text-xs font-bold leading-4 text-foreground sm:text-[13px]">{a.label}</span>
              {a.note ? <span className={cn("mt-0.5 block truncate text-[10px] leading-4 sm:text-[11px]", a.warn ? "font-semibold text-destructive" : "text-muted-foreground")}>{a.note}</span> : null}
            </span>
          </button>
        ))}
        <button type="button" onClick={onAll} className={cn("flex min-h-[5.75rem] flex-col items-center justify-start gap-1.5 rounded-2xl border border-dashed border-border bg-transparent px-1 pb-2 pt-3 text-center sm:min-h-28 sm:items-start sm:px-3.5 sm:text-left", pressable)}>
          <span className="grid size-10 place-items-center rounded-xl bg-sidebar text-sidebar-foreground"><LayoutGrid className="size-5" aria-hidden /></span>
          <span><span className="block text-xs font-bold leading-4 text-foreground sm:text-[13px]">All actions</span><span className="mt-0.5 hidden text-[11px] leading-4 text-muted-foreground sm:block">{actions.length} in one place</span></span>
        </button>
      </div>
    </section>
  );
}

/** The person's own tiles in their order; the standard ones until they choose. Actions they may no longer use drop out. */
export function pinned(actions: Action[], pins: string[] | null): Action[] {
  return (pins ?? DEFAULT_PINS).map((id) => actions.find((a) => a.id === id)).filter((a): a is Action => !!a);
}

export function AllActions({ open, onOpenChange, actions, pins, onPins }: { open: boolean; onOpenChange: (v: boolean) => void; actions: Action[]; pins: string[] | null; onPins: (p: string[] | null) => void }) {
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState(false);
  const [view, setView] = useState<"grid" | "list">(() => { try { return localStorage.getItem("pos-quick-view") === "list" ? "list" : "grid"; } catch { return "grid"; } });
  const mine = pinned(actions, pins);
  const ids = mine.map((a) => a.id);
  const found = useMemo(() => actions.filter((a) => matches(a, q)), [actions, q]);
  const groups = [...new Set(found.map((a) => a.group))];
  const full = ids.length >= MAX_PINS;
  const toggle = (id: string) => onPins(ids.includes(id) ? ids.filter((x) => x !== id) : full ? ids : [...ids, id]);
  const close = (v: boolean) => { if (!v) { setQ(""); setEdit(false); } onOpenChange(v); };
  const run = (a: Action) => { close(false); a.run(); };
  const swap = () => { const n = view === "grid" ? "list" : "grid"; setView(n); try { localStorage.setItem("pos-quick-view", n); } catch { /* not kept */ } };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent aria-describedby={undefined} className="flex max-h-[88dvh] max-w-4xl flex-col gap-3 overflow-hidden p-4 sm:p-5">
        <DialogHeader className="pr-12"><DialogTitle className="text-left">All actions</DialogTitle></DialogHeader>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && found[0] && q.trim() && !edit) { e.preventDefault(); run(found[0]); } }} placeholder="Find an action" aria-label="Find an action" className="h-11 w-full rounded-xl border border-border bg-background pl-9 pr-3 text-base outline-none focus:border-primary sm:text-sm" />
          </div>
          <Button data-pf={pf("app", "Quick actions list / grid")} variant="outline" size="icon" onClick={swap} aria-label={view === "grid" ? "Show as list" : "Show as grid"} title={view === "grid" ? "List view" : "Grid view"}>{view === "grid" ? <List /> : <LayoutGrid />}</Button>
          <Button variant={edit ? "default" : "outline"} onClick={() => setEdit(!edit)}><Star /> {edit ? "Done" : "Choose tiles"}</Button>
        </div>
        {edit ? (
          <div className="rounded-xl border border-border bg-muted/50 p-3">
            <p className="text-xs text-muted-foreground">Press the star to put an action on your dashboard ({ids.length} of {MAX_PINS}). Use the arrows to change the order.</p>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {mine.map((a, i) => <li key={a.id} className="flex items-center rounded-lg border border-border bg-card text-xs font-semibold">
                <button type="button" className="grid size-9 cursor-pointer place-items-center disabled:opacity-30" disabled={i === 0} onClick={() => onPins(moved(ids, a.id, -1))} aria-label={`Move ${a.label} earlier`}><ChevronLeft className="size-4" /></button>
                <span>{a.label}</span>
                <button type="button" className="grid size-9 cursor-pointer place-items-center disabled:opacity-30" disabled={i === mine.length - 1} onClick={() => onPins(moved(ids, a.id, 1))} aria-label={`Move ${a.label} later`}><ChevronRight className="size-4" /></button>
              </li>)}
            </ul>
            {pins ? <button type="button" onClick={() => onPins(null)} className="mt-2 cursor-pointer text-xs font-semibold text-muted-foreground underline underline-offset-2 hover:text-foreground">Use the standard tiles</button> : null}
          </div>
        ) : null}
        <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-1 pb-1">
          {!found.length ? <p className="py-10 text-center text-sm text-muted-foreground">No action found for “{q}”.</p> : null}
          {groups.map((g) => (
            <div key={g}>
              <p className="mb-1.5 text-xs font-bold text-muted-foreground">{g}</p>
              <div className={cn("grid gap-2", view === "grid" ? "grid-cols-3 sm:grid-cols-4 md:grid-cols-5" : "sm:grid-cols-2")}>
                {found.filter((a) => a.group === g).map((a) => {
                  const on = ids.includes(a.id);
                  return (
                    <button key={a.id} type="button" onClick={() => (edit ? toggle(a.id) : run(a))} disabled={edit && full && !on} aria-pressed={edit ? on : undefined}
                      className={cn("relative flex gap-2.5 rounded-xl border bg-card p-2.5 text-foreground disabled:opacity-45", edit && on ? "border-primary" : "border-border", view === "grid" ? "min-h-24 flex-col items-center justify-center text-center" : "min-h-14 items-center text-left", pressable)}>
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl" style={chip(a.group)}><a.icon className="size-5" aria-hidden /></span>
                      <span className="min-w-0"><span className="block text-xs font-bold leading-4 sm:text-[13px]">{a.label}</span>{view === "list" ? <span className="block text-[11px] leading-4 text-muted-foreground">{a.hint}</span> : null}</span>
                      {edit ? <Star className={cn("absolute right-2 top-2 size-4", on ? "fill-primary text-primary" : "text-muted-foreground")} aria-hidden /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
