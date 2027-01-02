// Shipments > ConfirmFlow: everything about sending orders to ConfirmFlow. Courier CRM parcels are never shown here.
import { useCallback, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Activity, CheckCircle2, CircleAlert, Clock, Inbox, LayoutDashboard, ListChecks, ListOrdered, MapPin, PlugZap, Send, Settings2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { MissingDialog, type Needs } from "@/components/confirmflow-push";
import { rs } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import { usePosAccess } from "@/components/pos-access";
import { listConfirmFlowEvents, listConfirmFlowReady, getConfirmFlowOverview } from "@/lib/confirmflow-crm.functions";
import { pushOrderToConfirmFlow } from "@/lib/courier.functions";
import { pf } from "@/lib/plan-gate";
import { cn } from "@/lib/utils";
import { CfOrders } from "./cf-orders";
import { CfSetup } from "./cf-setup";
import { card, Chips, Empty, errText, Failed, fmtDay, fmtTime, Loading, RANGES, SearchBox, TabBar, Tile, TrendChart, useAccounts, useBulk, useStoredTab, type TabDef } from "./parts";

type Tab = "dashboard" | "orders" | "ready" | "activity" | "setup";
type Ref = { saleId: string } | { shipmentId: string };
export type CfState = "all" | "sent" | "problem" | "sending";
/** Sends one order and asks for missing customer details. "silent" is for bulk work: it throws the reason instead. */
export interface CfSender { one: (ref: Ref, label: string) => Promise<void>; busy: string | null; bulk: ReturnType<typeof useBulk>["run"]; running: boolean; quiet: (ref: Ref) => Promise<void>; ask: (ref: Ref, label: string, needs: Needs) => void; refresh: () => void }

export function ConfirmFlowArea() {
  const qc = useQueryClient();
  const acc = useAccounts();
  const bulk = useBulk();
  const push = useServerFn(pushOrderToConfirmFlow);
  const [tab, setTab] = useStoredTab<Tab>("ship-cf-tab", "dashboard", ["dashboard", "orders", "ready", "activity", "setup"]);
  const [state, setState] = useState<{ key: number; s: CfState }>({ key: 0, s: "all" });
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ ref: Ref; label: string; needs: Needs } | null>(null);
  const last = useRef(0);
  const refresh = useCallback(() => { for (const k of ["confirmflow-crm", "confirmflow-status", "crm", "shipments"]) void qc.invalidateQueries({ queryKey: [k] }); }, [qc]);

  async function one(ref: Ref, label: string, overrides?: Partial<Needs>) {
    if (busy) return;
    setBusy("saleId" in ref ? ref.saleId : ref.shipmentId);
    try {
      const r = await push({ data: { ...ref, overrides: overrides ?? {} } });
      if (r.ok) { toast.success(`${label}: ${r.message}`); setAsking(null); } else if ("needs" in r) setAsking({ ref, label, needs: r.needs }); else toast.error(`${label}: ${r.error}`);
    } catch (e) { toast.error(errText(e, "Could not send to ConfirmFlow")); } finally { setBusy(null); refresh(); }
  }
  /** ConfirmFlow takes 60 orders a minute, so bulk work leaves a second between two orders. */
  async function quiet(ref: Ref) {
    const wait = last.current + 1050 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last.current = Date.now();
    const r = await push({ data: { ...ref, overrides: {} } });
    if (!r.ok) throw new Error("needs" in r ? `Missing: ${r.needs.missing.join(", ")}` : r.error);
  }
  const sender: CfSender = { one, busy, quiet, running: bulk.running, bulk: async (...a) => { const r = await bulk.run(...a); refresh(); return r; }, ask: (ref, label, needs) => setAsking({ ref, label, needs }), refresh };
  const tabs: TabDef<Tab>[] = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard }, { id: "orders", label: "Orders", icon: ListOrdered }, { id: "ready", label: "Ready to send", icon: ListChecks },
    { id: "activity", label: "Updates", icon: Activity, hidden: !acc.isAdmin }, { id: "setup", label: "Setup", icon: Settings2, hidden: !acc.isAdmin },
  ];
  const shown = acc.q.isLoading ? tab : tabs.find((t) => t.id === tab && !t.hidden)?.id ?? "dashboard";
  const connected = !!acc.confirmflow?.isActive;

  return (
    <div data-pf={pf("courier", "ConfirmFlow order push")} className="@container min-w-0 space-y-3">
      <TabBar tabs={tabs} tab={shown} onTab={setTab} label="ConfirmFlow" />
      {!acc.q.isLoading && !connected && shown !== "setup" ? <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/50 bg-primary/10 p-3 text-sm"><PlugZap className="size-4" /><span className="min-w-0 flex-1">ConfirmFlow is not connected{acc.isAdmin ? "." : ". Ask your admin to connect it."}</span>{acc.isAdmin ? <Button size="sm" onClick={() => setTab("setup")}>Connect ConfirmFlow</Button> : null}</div> : null}
      {bulk.node}
      {shown === "dashboard" ? <Dashboard onState={(s) => { setState((x) => ({ key: x.key + 1, s })); setTab("orders"); }} onSetup={acc.isAdmin ? () => setTab("setup") : undefined} /> : null}
      {shown === "orders" ? <CfOrders key={state.key} initial={state.s} sender={sender} /> : null}
      {shown === "ready" ? <Ready sender={sender} connected={connected} /> : null}
      {shown === "activity" ? <Updates onSetup={() => setTab("setup")} /> : null}
      {shown === "setup" ? <CfSetup acc={acc} /> : null}
      {asking ? <MissingDialog label="Send to ConfirmFlow" ask={{ target: { label: asking.label }, needs: asking.needs }} busy={!!busy} onClose={() => setAsking(null)} onSubmit={(v) => one(asking.ref, asking.label, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x ?? "").trim()]).filter(([k, x]) => x && k !== "missing")))} /> : null}
    </div>
  );
}

function Dashboard({ onState, onSetup }: { onState: (s: CfState) => void; onSetup?: () => void }) {
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const fn = useServerFn(getConfirmFlowOverview);
  const q = useQuery({ queryKey: ["confirmflow-crm", "overview", days], queryFn: () => fn({ data: { days: Number(days) } }), placeholderData: (p) => p });
  const d = q.data;
  if (!d) return q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : <Loading />;
  const bars = (title: string, rows: { name: string; count: number }[], none: string) => (
    <section className={card} aria-label={title}><h3 className="text-sm font-bold text-foreground">{title}</h3>
      {rows.length ? <ul className="mt-2 space-y-2">{rows.map((c) => <li key={c.name} className="text-sm"><div className="flex justify-between gap-2"><span className="min-w-0 truncate">{c.name}</span><b className="tabular-nums">{c.count}</b></div><div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${(c.count / rows[0]!.count) * 100}%`, background: "var(--trend-a)" }} /></div></li>)}</ul> : <p className="py-8 text-center text-sm text-muted-foreground">{none}</p>}
    </section>);
  return (
    <div className={cn("space-y-3", q.isPlaceholderData && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-2"><Chips label="Days" items={RANGES.map((r) => ({ ...r }))} value={days} onChange={setDays} />
        {d.account ? <button type="button" disabled={!onSetup} onClick={onSetup} className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground enabled:cursor-pointer enabled:hover:underline">{d.account.isActive && d.account.keySaved ? <CheckCircle2 className="size-4 text-success" /> : <CircleAlert className="size-4 text-destructive" />}{!d.account.isActive ? "Switched off" : !d.account.keySaved ? "API key missing" : d.account.lastOkAt ? `Connected, last test ${fmtTime(d.account.lastOkAt)}` : "Key saved, not tested yet"}</button> : null}</div>
      <div className="grid grid-cols-2 gap-2 @3xl:grid-cols-4">
        <Tile label="Sent today" value={d.sentToday} icon={Send} onClick={() => onState("sent")} />
        <Tile label="Sent this week" value={d.sentWeek} note="last 7 days" icon={Send} onClick={() => onState("sent")} />
        <Tile label="In ConfirmFlow" value={d.sent} note={`last ${d.days} days`} icon={CheckCircle2} tone="good" onClick={() => onState("sent")} />
        <Tile label="Not sent" value={d.problem} note={d.problem ? "Press to see why" : "No problem"} icon={CircleAlert} tone={d.problem ? "bad" : "plain"} onClick={() => onState("problem")} />
        <Tile label="COD in these orders" value={rs(d.cod)} icon={Wallet} />
        <Tile label="Order value" value={rs(d.value)} icon={Wallet} />
        <Tile label="Average order" value={rs(d.average)} icon={ListOrdered} />
        <Tile label="Last message back" value={d.lastUpdateAt ? fmtTime(d.lastUpdateAt) : "None yet"} note="from ConfirmFlow" icon={Inbox} />
      </div>
      <TrendChart title="Orders per day" a="Sent" b="Not sent" days={d.trend.map((t) => ({ day: t.day, a: t.sent, b: t.problem }))} />
      <div className="grid gap-3 @4xl:grid-cols-2">{bars("Top cities", d.cities, "Cities appear after the first order.")}{bars("What ConfirmFlow says", d.answers, "Order answers appear here.")}</div>
      <p className="flex gap-1.5 text-xs text-muted-foreground"><MapPin className="mt-0.5 size-3.5 shrink-0" />Calls, customer answers and courier booking for these orders are done inside ConfirmFlow. What it sends back appears here.</p>
    </div>
  );
}

const DAYS = [{ id: "3", label: "3 days" }, { id: "7", label: "7 days" }, { id: "30", label: "30 days" }] as const;
function Ready({ sender, connected }: { sender: CfSender; connected: boolean }) {
  const list = useServerFn(listConfirmFlowReady);
  const { can } = usePosAccess();
  const [days, setDays] = useState<"3" | "7" | "30">("7");
  const [kind, setKind] = useState<"sale" | "quotation">("sale");
  const [search, setSearch] = useState("");
  const [pick, setPick] = useState<Set<string>>(new Set());
  const q = useQuery({ queryKey: ["confirmflow-crm", "ready", days, kind], queryFn: () => list({ data: { days: Number(days), kind } }), placeholderData: (p) => p });
  const t = search.trim().toLowerCase();
  const rows = (q.data?.invoices ?? []).filter((i) => !t || [i.doc, i.name, i.phone, i.city].some((x) => x.toLowerCase().includes(t))).map((i) => ({ ...i, missing: [["name", i.name], ["phone", i.phone], ["city", i.city], ["address", i.address]].filter(([, v]) => !v!.trim()).map(([k]) => k) }));
  const ready = rows.filter((r) => !r.missing.length), fresh = ready.filter((r) => !r.cameBack), chosen = ready.filter((r) => pick.has(r.id)), all = fresh.length > 0 && fresh.every((r) => pick.has(r.id));
  const allowed = connected && can("create_sale");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Chips label="Type" items={[{ id: "sale", label: "Invoices" }, { id: "quotation", label: "Estimates" }]} value={kind} onChange={(k) => { setKind(k); setPick(new Set()); }} />
        <Chips label="Days" items={DAYS.map((d) => ({ ...d }))} value={days} onChange={setDays} />
        <div className="min-w-48 flex-1"><SearchBox value={search} onChange={setSearch} placeholder="Number, customer, phone or city" /></div>
        <Button disabled={!allowed || !chosen.length || sender.running} onClick={() => void sender.bulk("Sending to ConfirmFlow", chosen, (r) => r.doc, (r) => sender.quiet({ saleId: r.id })).then(() => setPick(new Set()))}><Send className="size-4" /> {chosen.length ? `Send ${chosen.length}` : "Choose orders"}</Button>
      </div>
      {q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : !q.data ? <Loading /> : !rows.length ? <Empty icon={CheckCircle2} title={t ? "Nothing matches" : "Everything is sent"}>{t ? "Try another word." : "New bills that are not in ConfirmFlow yet appear here. Bills that already go with your own courier are not listed."}</Empty> : (
        <section className="rounded-xl border border-border bg-card" aria-label="Ready to send">
          <label className="flex items-center gap-3 border-b border-border px-3 py-2 text-xs text-muted-foreground"><input type="checkbox" className="size-4" checked={all} disabled={!fresh.length} onChange={() => setPick(all ? new Set() : new Set(fresh.map((r) => r.id)))} />{ready.length} ready{rows.length > ready.length ? `, ${rows.length - ready.length} need details` : ""}</label>
          <ul>{rows.map((r) => (
            <li key={r.id} className="flex items-start gap-3 border-b border-border px-3 py-2.5 text-sm last:border-0">
              <input type="checkbox" className="mt-1 size-4" aria-label={`Choose ${r.doc}`} disabled={!!r.missing.length} checked={!r.missing.length && pick.has(r.id)} onChange={() => setPick((p) => { const n = new Set(p); if (!n.delete(r.id)) n.add(r.id); return n; })} />
              <div className="min-w-0 flex-1"><div className="flex flex-wrap items-baseline gap-x-2"><b>{r.doc}</b><span className="truncate">{r.name || "No name"}</span><span className="text-xs text-muted-foreground">{fmtDay(r.createdAt)}</span>{r.cameBack ? <span className="rounded-full bg-warning/35 px-2 py-0.5 text-xs font-semibold">Came back before</span> : null}{r.failed ? <span className="text-xs font-semibold text-destructive">last try failed</span> : null}</div><div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{[r.phone, r.city, r.address].filter(Boolean).join(" · ")}</div>{r.missing.length ? <div className="text-xs text-destructive">Missing: {r.missing.join(", ")}</div> : null}</div>
              <div className="shrink-0 text-right"><div className="font-semibold tabular-nums">{rs(r.cod)}</div><Button size="sm" variant="outline" className="mt-1" disabled={!allowed || !!sender.busy || sender.running} onClick={() => void sender.one({ saleId: r.id }, r.doc)}>{sender.busy === r.id ? "Sending…" : r.missing.length ? "Complete" : "Send"}</Button></div>
            </li>))}</ul>
          {q.data.more ? <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">Only the newest 300 are listed.</p> : null}
        </section>
      )}
    </div>
  );
}

function Updates({ onSetup }: { onSetup: () => void }) {
  const list = useServerFn(listConfirmFlowEvents);
  const q = useQuery({ queryKey: ["confirmflow-crm", "events"], queryFn: () => list() });
  if (!q.data) return q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : <Loading />;
  if (!q.data.length) return <Empty icon={Clock} title="ConfirmFlow has not sent anything yet">It can send order answers, tracking numbers and delivery status to your app. The address for this is in Setup. Sending orders works without it.<div className="mt-2"><Button size="sm" variant="outline" onClick={onSetup}>Open Setup</Button></div></Empty>;
  return (
    <section className="rounded-xl border border-border bg-card" aria-label="Messages from ConfirmFlow">
      <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">{q.data.length === 1 ? "One message" : `The last ${q.data.length} messages`} from ConfirmFlow.</p>
      <ul className="divide-y divide-border">{q.data.map((e) => <li key={e.id} className="px-3 py-2 text-sm"><details><summary className="cursor-pointer"><span className={cn("font-medium", !e.matched && "text-destructive")}>{e.result || "Received"}</span> <span className="text-xs text-muted-foreground">{fmtTime(e.at)}</span></summary><pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-muted p-2 text-[11px]">{e.raw}</pre></details></li>)}</ul>
    </section>
  );
}
