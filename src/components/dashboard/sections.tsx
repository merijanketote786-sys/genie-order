// The lower parts of the dashboard: what needs attention, the goal, stock, collections, best sellers, busy hours and activity.
import { useContext, useState } from "react";
import { ArrowDownLeft, ChevronRight, CircleAlert, CircleCheck, Clock, History, Info, MessageCircle, PackageX, Pencil, Target, TriangleAlert, Trophy, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { useTxActions } from "@/components/tx-actions";
import { RUN_OUT_DAYS, busiest, dayDiff, goalPlan, type Activity, type Rank } from "@/lib/dashboard-board";
import type { Party } from "@/lib/party-balance";
import { pf } from "@/lib/plan-gate";
import type { PosDashboard } from "@/lib/pos-dashboard.functions";
import { cn } from "@/lib/utils";
import { HideCtx, Nothing, Panel, pressable, Segments, smallBtn, useMoney } from "./parts";

export type Todo = { id: string; tone: "bad" | "warn" | "info"; text: string; note?: string; run?: () => void };

export function Attention({ todo }: { todo: Todo[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? todo : todo.slice(0, 6);
  return (
    <Panel title="Needs attention" icon={CircleAlert} note={todo.length ? `${todo.length} to look at` : undefined}>
      {todo.length ? <ul className="grid gap-2 md:grid-cols-2">
        {shown.map((x) => {
          const Icon = x.tone === "bad" ? CircleAlert : x.tone === "warn" ? TriangleAlert : Info;
          const body = <>
            <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", x.tone === "bad" ? "bg-destructive/10 text-destructive" : x.tone === "warn" ? "bg-warning/35 text-foreground" : "bg-muted text-muted-foreground")}><Icon className="size-4" aria-hidden /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold leading-5 text-foreground">{x.text}</span>{x.note ? <span className="block text-xs leading-4 text-muted-foreground">{x.note}</span> : null}</span>
            {x.run ? <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : null}
          </>;
          const cls = "flex min-h-14 w-full items-center gap-3 rounded-xl border border-border bg-background/60 px-3 py-2 text-left";
          return <li key={x.id}>{x.run ? <button type="button" onClick={x.run} className={cn(cls, pressable)}>{body}</button> : <div className={cls}>{body}</div>}</li>;
        })}
      </ul> : <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground"><CircleCheck className="size-5 text-success" /> All clear. Nothing is waiting for you.</p>}
      {todo.length > 6 ? <button type="button" className={cn(smallBtn, "mt-2")} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${todo.length - 6} more`}</button> : null}
    </Panel>
  );
}

export function Goal({ month, goal, onGoal }: { month: PosDashboard["month"]; goal: number; onGoal: (n: number) => void }) {
  const money = useMoney();
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState("");
  const g = goalPlan(goal, month.sales, month.day, month.days);
  const R = 46, C = 2 * Math.PI * R, part = Math.min(100, g.percent) / 100;
  const start = () => { setText(goal ? String(goal) : ""); setEdit(true); };
  return (
    <Panel title="Monthly goal" icon={Target} action={goal && !edit ? <button type="button" className={smallBtn} onClick={start}><Pencil /> Change</button> : null}>
      {edit ? (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); onGoal(Math.max(0, Number(text.replace(/,/g, "")) || 0)); setEdit(false); }}>
          <label className="block text-xs font-semibold text-muted-foreground" htmlFor="dash-goal">How much do you want to sell in one month?</label>
          <input id="dash-goal" autoFocus inputMode="numeric" value={text} onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ""))} placeholder="e.g. 1500000" className="h-11 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:border-primary" />
          <div className="flex gap-2"><Button type="submit" size="sm">Save goal</Button><Button type="button" size="sm" variant="ghost" onClick={() => setEdit(false)}>Cancel</Button></div>
        </form>
      ) : goal ? (
        <div className="flex items-center gap-4">
          <svg viewBox="0 0 110 110" className="size-28 shrink-0" role="img" aria-label={`${g.percent}% of the goal`}>
            <circle cx="55" cy="55" r={R} fill="none" stroke="var(--muted)" strokeWidth="10" />
            <circle cx="55" cy="55" r={R} fill="none" stroke={g.percent >= 100 ? "var(--success)" : "var(--primary)"} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${C * part} ${C}`} transform="rotate(-90 55 55)" opacity={part ? 1 : 0} />
            <text x="55" y="61" textAnchor="middle" fontSize="20" fontWeight="700" fill="var(--foreground)">{g.percent}%</text>
          </svg>
          <div className="min-w-0 space-y-1 text-sm">
            <p><b className="tabular-nums">{money(month.sales)}</b> <span className="text-muted-foreground">of {money(goal)}</span></p>
            {g.left > 0 ? <p className="text-muted-foreground">Sell <b className="text-foreground tabular-nums">{money(g.perDay)}</b> a day for the {g.daysLeft === 1 ? "last day" : `${g.daysLeft} days left`}.</p> : <p className="font-semibold text-success">Goal reached.</p>}
            <p className="text-xs text-muted-foreground">At this speed the month ends near {money(g.forecast)}.</p>
          </div>
        </div>
      ) : (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">Sold this month: <b className="text-foreground tabular-nums">{money(month.sales)}</b>. At this speed it ends near <b className="text-foreground tabular-nums">{money(g.forecast)}</b>.</p>
          <p className="text-muted-foreground">Set a goal and see every day how much is left.</p>
          <Button size="sm" onClick={start}><Target /> Set a goal</Button>
        </div>
      )}
    </Panel>
  );
}

export function StockRunning({ d, onOpen }: { d: PosDashboard; onOpen?: () => void }) {
  const money = useMoney();
  const [all, setAll] = useState(false);
  const rows = all ? d.running : d.running.slice(0, 6);
  return (
    <Panel id="dash-stock" title="Stock finishing soon" icon={PackageX} action={onOpen ? <button type="button" className={smallBtn} onClick={onOpen}>Open Inventory</button> : null}>
      <p className="-mt-2 mb-3 text-xs text-muted-foreground">Counted from how fast each item sold in the last 30 days.{d.see.profit ? <> All stock is worth <b className="text-foreground tabular-nums">{money(d.stock.value)}</b> at purchase price.</> : null}</p>
      {rows.length ? <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 py-2">
            <span className={cn("grid w-16 shrink-0 place-items-center rounded-lg py-1.5 text-center text-xs font-bold leading-4", r.daysLeft <= 3 ? "bg-destructive/10 text-destructive" : "bg-warning/35 text-foreground")}>{r.stock <= 0 ? "Finished" : r.daysLeft < 1 ? "Today" : `${r.daysLeft} day${r.daysLeft === 1 ? "" : "s"}`}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{r.name}</span><span className="block truncate text-xs text-muted-foreground">{r.stock} {r.unit} left, sells {r.perDay} a day</span></span>
            {r.order > 0 ? <span className="shrink-0 text-right text-xs text-muted-foreground">Buy for 30 days<b className="block text-sm text-foreground tabular-nums">{r.order} {r.unit}</b></span> : null}
          </li>
        ))}
      </ul> : <Nothing>No item will finish in the next {RUN_OUT_DAYS} days.</Nothing>}
      {d.running.length > 6 ? <button type="button" className={cn(smallBtn, "mt-2")} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${d.running.length - 6} more`}</button> : null}
    </Panel>
  );
}

export function Collect({ parties, loading, failed, d, onReceive, onRemind, onOpen }: { parties: Party[]; loading: boolean; failed: boolean; d: PosDashboard; onReceive?: (id: string) => void; onRemind: (p: Party) => void; onOpen: () => void }) {
  const money = useMoney();
  const rows = parties.filter((p) => p.balance > 0.009).sort((a, b) => b.balance - a.balance);
  const since = (p: Party) => {
    const last = p.customerId ? d.lastPaid[p.customerId] : undefined;
    const days = last ? dayDiff(last, d.today) : 99;
    return days > 30 ? "No payment in 30 days" : days <= 0 ? "Paid something today" : `Last paid ${days} day${days === 1 ? "" : "s"} ago`;
  };
  return (
    <Panel id="dash-collect" title="Money to collect" icon={Users} note={rows.length ? `${rows.length} parties` : undefined} action={<button type="button" className={smallBtn} onClick={onOpen}>Open Parties</button>}>
      {rows.length ? <ul className="divide-y divide-border">
        {rows.slice(0, 6).map((p) => (
          <li key={p.key} className="flex items-center gap-2.5 py-2 sm:gap-3">
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{p.name}</span><span className="block truncate text-xs text-muted-foreground">{since(p)}</span></span>
            <b className="shrink-0 text-sm tabular-nums">{money(p.balance)}</b>
            <span className="flex shrink-0 gap-1.5">
              {p.customerId && onReceive ? <button type="button" data-pf={pf("parties", "Payment In")} className={smallBtn} aria-label={`Receive payment from ${p.name}`} title="Receive payment" onClick={() => onReceive(p.customerId!)}><ArrowDownLeft /><span className="hidden sm:inline">Receive</span></button> : null}
              <button type="button" data-pf={pf("parties", "WhatsApp reminders")} className={smallBtn} disabled={!p.phone} title={p.phone ? "Send a reminder on WhatsApp" : "No phone number saved"} aria-label={`WhatsApp reminder to ${p.name}`} onClick={() => onRemind(p)}><MessageCircle /></button>
            </span>
          </li>
        ))}
      </ul> : <Nothing>{loading ? "Loading balances…" : failed ? "Balances could not load. Press Refresh." : "Nobody owes you anything."}</Nothing>}
    </Panel>
  );
}

type Board = "items" | "customers" | "salesmen" | "methods";
export function Best({ d }: { d: PosDashboard }) {
  const money = useMoney();
  const [tab, setTab] = useState<Board>("items");
  const tabs: { id: Board; label: string; rows: Rank[]; unit: (r: Rank) => string }[] = [
    { id: "items", label: "Items", rows: d.topItems, unit: (r) => `${r.qty.toLocaleString("en-PK")} sold` },
    { id: "customers", label: "Customers", rows: d.topCustomers, unit: (r) => `${r.qty} bill${r.qty === 1 ? "" : "s"}` },
    ...(d.salesmen.length ? [{ id: "salesmen" as const, label: "Salesmen", rows: d.salesmen, unit: (r: Rank) => `${r.qty} bill${r.qty === 1 ? "" : "s"}` }] : []),
    ...(d.see.money ? [{ id: "methods" as const, label: "Payment types", rows: d.methods, unit: (r: Rank) => `${r.qty} payment${r.qty === 1 ? "" : "s"}` }] : []),
  ];
  const t = tabs.find((x) => x.id === tab) ?? tabs[0]!;
  const max = Math.max(1, ...t.rows.map((r) => r.amount));
  return (
    <Panel title="Best sellers" icon={Trophy} action={<Segments label="Best sellers by" items={tabs} value={t.id} onChange={setTab} />}>
      {t.rows.length ? <ol className="space-y-3">
        {t.rows.map((r, i) => (
          <li key={r.id} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-2 text-sm">
            <span className="pt-0.5 text-right text-xs font-bold text-muted-foreground tabular-nums">{i + 1}</span>
            <div>
              <div className="flex justify-between gap-3"><span className="truncate font-semibold">{r.label}</span><b className="shrink-0 tabular-nums">{money(r.amount)}</b></div>
              <div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${Math.max(1, (r.amount / max) * 100)}%`, background: "var(--trend-a)" }} /></div>
              <p className="mt-1 text-xs text-muted-foreground">{t.unit(r)}{r.profit !== null && t.id !== "methods" ? <> · profit <span className={cn("tabular-nums", r.profit < 0 && "font-semibold text-destructive")}>{money(r.profit)}</span></> : null}</p>
            </div>
          </li>
        ))}
      </ol> : <Nothing>No sales in these days.</Nothing>}
    </Panel>
  );
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hour = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
export function BusyHours({ heat }: { heat: number[][] }) {
  const money = useMoney();
  const hide = useContext(HideCtx);
  const top = busiest(heat);
  const [at, setAt] = useState<{ day: number; hour: number } | null>(null);
  if (!top) return <Panel title="Busy hours" icon={Clock}><Nothing>Shows after the first sales.</Nothing></Panel>;
  const used = Array.from({ length: 24 }, (_, h) => h).filter((h) => heat.some((r) => r[h]));
  const from = Math.max(0, Math.min(used[0]!, 23 - 7)), to = Math.min(23, Math.max(used[used.length - 1]!, from + 7));
  const hours = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const max = heat[top.day]![top.hour]!;
  const sel = at ?? top;
  return (
    <Panel title="Busy hours" icon={Clock} note="sales of the last 30 days">
      <p className="-mt-1 mb-3 text-sm text-foreground" aria-live="polite">{at ? null : "Busiest: "}<b>{DAYS[sel.day]}, {hour(sel.hour)} to {hour((sel.hour + 1) % 24)}</b> <span className="text-muted-foreground">{money(heat[sel.day]![sel.hour]!)}</span></p>
      <div className="grid gap-[3px]" style={{ gridTemplateColumns: `2.25rem repeat(${hours.length}, minmax(0, 1fr))` }} onPointerLeave={() => setAt(null)}>
        {[1, 2, 3, 4, 5, 6, 0].map((day) => [
          <span key={`d${day}`} className="self-center text-[11px] text-muted-foreground">{DAYS[day]!.slice(0, 3)}</span>,
          ...hours.map((h) => {
            const v = heat[day]![h]!;
            return <button key={`${day}-${h}`} type="button" onPointerEnter={() => setAt({ day, hour: h })} onFocus={() => setAt({ day, hour: h })} onClick={() => setAt({ day, hour: h })} tabIndex={v ? 0 : -1} aria-label={`${DAYS[day]} ${hour(h)}: ${hide ? "hidden" : money(v)}`}
              className={cn("h-7 rounded-[4px] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring", sel.day === day && sel.hour === h && "ring-2 ring-foreground/50")} style={{ background: v ? `color-mix(in oklab, var(--trend-a) ${Math.round(16 + 84 * Math.sqrt(v / max))}%, var(--card))` : "var(--muted)" }} />;
          }),
        ])}
        <span />
        {hours.map((h, i) => <span key={h} className="overflow-visible whitespace-nowrap text-[10px] text-muted-foreground">{i % Math.ceil(hours.length / 5) === 0 ? hour(h) : ""}</span>)}
      </div>
      <p className="mt-2 flex items-center justify-end gap-1 text-[11px] text-muted-foreground">Quiet {[16, 40, 65, 100].map((n) => <i key={n} className="size-3 rounded-[3px]" style={{ background: `color-mix(in oklab, var(--trend-a) ${n}%, var(--card))` }} />)} Busy</p>
    </Panel>
  );
}

const KINDS = [
  { id: "all", label: "All", has: () => true },
  { id: "sales", label: "Sales", has: (a: Activity) => a.docType === "sale" },
  { id: "estimates", label: "Estimates", has: (a: Activity) => a.docType === "quotation" },
  { id: "returns", label: "Returns", has: (a: Activity) => a.docType === "return" },
  { id: "purchases", label: "Purchases", has: (a: Activity) => a.kind === "purchase" },
  { id: "payments", label: "Payments", has: (a: Activity) => a.kind === "payment" },
] as const;
type Kind = (typeof KINDS)[number]["id"];
const TYPE = (a: Activity) => (a.kind === "payment" ? a.docType : a.docType === "quotation" ? "Estimate" : a.kind === "purchase" ? (a.docType === "return" ? "Purchase return" : "Purchase") : a.docType === "return" ? "Sale return" : "Sale");
const when = (iso: string, today: string) => { const t = new Date(iso); return `${t.toLocaleDateString("en-CA") === today ? "" : `${t.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, `}${t.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`; };

export function Recent({ d, tx, names, onAll }: { d: PosDashboard; tx: ReturnType<typeof useTxActions>; names: Map<string, string>; onAll?: () => void }) {
  const money = useMoney();
  const [kind, setKind] = useState<Kind>("all");
  const kinds = KINDS.filter((k) => (k.id !== "purchases" || d.see.purchases) && (k.id !== "payments" || d.see.money));
  const rows = d.activity.filter(KINDS.find((k) => k.id === kind)!.has).slice(0, 12);
  const tone = (s: string) => (s === "unpaid" ? "bg-destructive/10 text-destructive" : s === "partial" ? "bg-warning/35 text-foreground" : s === "paid" ? "bg-success/12 text-success" : "bg-muted text-muted-foreground");
  return (
    <Panel title="Recent activity" icon={History} action={onAll ? <button type="button" className={smallBtn} onClick={onAll}>All invoices</button> : null}>
      <Segments label="Kind of activity" items={kinds} value={kind} onChange={setKind} />
      {rows.length ? <ul className="mt-2 divide-y divide-border">
        {rows.map((a) => {
          const t = { kind: a.kind, id: a.id, number: a.kind === "payment" ? "this payment" : a.number, docType: a.docType, status: a.status, standalone: a.standalone };
          const party = a.party || names.get(a.customerId ?? "") || names.get(a.supplierId ?? "") || "";
          return (
            <li key={`${a.kind}-${a.id}`} {...tx.rowProps(t)} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 rounded-lg py-1.5 hover:bg-accent/60 sm:grid-cols-[9rem_minmax(0,1fr)_7rem_8rem_auto] sm:px-2">
              <span className="min-w-0 sm:order-none"><span className="block truncate text-sm font-semibold">{a.number || TYPE(a)}</span><span className="block truncate text-xs text-muted-foreground"><span className="sm:hidden">{[TYPE(a), party, when(a.at, d.today)].filter(Boolean).join(" · ")}</span><span className="hidden sm:inline">{TYPE(a)}</span></span></span>
              <span className="hidden min-w-0 truncate text-sm sm:block">{party}</span>
              <span className="hidden text-xs text-muted-foreground sm:block">{when(a.at, d.today)}</span>
              <span className="text-right"><b className="block text-sm tabular-nums">{money(a.amount)}</b>{a.status && a.status !== "completed" ? <span className={cn("inline-block rounded-full px-1.5 text-[10px] font-semibold capitalize leading-4", tone(a.status))}>{a.status}</span> : null}</span>
              {tx.menu(t)}
            </li>
          );
        })}
      </ul> : <Nothing>Nothing here yet.</Nothing>}
    </Panel>
  );
}

export function LossBills({ open, onOpenChange, d, tx }: { open: boolean; onOpenChange: (v: boolean) => void; d: PosDashboard; tx: ReturnType<typeof useTxActions> }) {
  const money = useMoney();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="p-4 sm:p-5">
        <DialogHeader className="pr-12"><DialogTitle className="text-left">Bills sold below cost</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">On these bills the items cost more than the customer paid. Check the sale price, the discount, or the item's purchase price.</p>
        <ul className="divide-y divide-border">{d.lossBills.map((b) => { const t = { kind: "sale" as const, id: b.id, number: b.number, docType: "sale" }; return <li key={b.id} {...tx.rowProps(t)} className="flex items-center gap-3 py-1.5"><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{b.number}</span><span className="block truncate text-xs text-muted-foreground">{b.party}</span></span><b className="text-sm tabular-nums text-destructive">-{money(b.loss)}</b>{tx.menu(t)}</li>; })}</ul>
      </DialogContent>
    </Dialog>
  );
}
