import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlarmClock, Banknote, CheckCircle2, CircleAlert, Hourglass, PackageCheck, PackageX, Percent, PlugZap, Plus, Truck, Undo2, Wallet } from "lucide-react";
import { usePlanOn } from "@/components/plan-gate";
import { rs } from "@/components/pos-subnav";
import { PostexDashboard } from "@/components/postex-dashboard";
import { Button } from "@/components/ui/button";
import { getCrmDashboard } from "@/lib/courier-crm.functions";
import { CRM_VIEW_LABEL, STUCK_DAYS, type CrmView } from "@/lib/courier-crm";
import { pf } from "@/lib/plan-gate";
import { cn } from "@/lib/utils";
import { useCrm } from "./crm-context";
import { accountName, card, Chips, Empty, Failed, Loading, RANGES, Tile, TrendChart } from "./parts";

const FLOW: CrmView[] = ["to_book", "waiting", "booked", "moving", "problem", "returning", "delivered", "returned", "cancelled"];

export function CrmDashboard({ loadingAccounts }: { loadingAccounts: boolean }) {
  const crm = useCrm();
  const on = usePlanOn();
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const fn = useServerFn(getCrmDashboard);
  const q = useQuery({ queryKey: ["crm", "dashboard", days], queryFn: () => fn({ data: { days: Number(days) } }), placeholderData: (p) => p });
  const d = q.data;
  if (!d) return q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : <Loading />;
  const a = d.attention;
  const list = (view: CrmView) => crm.go("parcels", { view, from: d.sinceDay });
  const todo = ([
    ["uncertain", "Booking not sure: check the courier's portal", a.uncertain, () => crm.go("problems")],
    ["failed", "Booking failed", a.failed, () => crm.go("problems")],
    ["decision", "Courier is waiting for your answer", a.decision, () => crm.go("problems")],
    ["attempted", "Delivery tried, not delivered", a.attempted, () => crm.go("problems")],
    ["stuck", `No news for more than ${STUCK_DAYS} days`, a.stuck, () => crm.go("problems")],
    ["followUps", "Reminders for today", a.followUps, () => crm.go("problems")],
    ["returnsToReceive", "Returned parcels to receive in the shop", a.returnsToReceive, () => crm.go("returns")],
  ] as [string, string, number, () => void][]).filter((x) => x[2] > 0);

  return (
    <div className={cn("space-y-3", q.isFetching && q.isPlaceholderData && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-2">
        <Chips label="Days" items={RANGES.map((r) => ({ ...r }))} value={days} onChange={setDays} />
        <Button data-pf={pf("courier", "Manual shipment orders")} size="sm" className="ml-auto" onClick={() => crm.book({ saleId: null, docNumber: "", name: "", phone: "", address: "", city: "", cod: 0, items: "" })}><Plus className="size-4" /> New parcel</Button>
      </div>

      {!loadingAccounts && !crm.accounts.length ? <Empty icon={PlugZap} title="Connect your first courier">Use your own PostEx, TCS, Leopards, Trax or M&P account. {crm.isAdmin ? <div className="mt-2"><Button size="sm" onClick={() => crm.go("couriers")}>Connect a courier</Button></div> : "Ask your admin to connect one."}</Empty> : null}

      <section className={card} aria-label="Needs attention">
        <h3 className="text-sm font-bold text-foreground">Needs attention</h3>
        {todo.length ? <ul className="mt-2 grid gap-1.5 @2xl:grid-cols-2">{todo.map(([k, label, n, run]) => <li key={k}><button type="button" onClick={run} className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border border-border px-3 py-2 text-left text-sm hover:border-primary focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30"><CircleAlert className="size-4 shrink-0 text-destructive" /><span className="min-w-0 flex-1">{label}</span><b className="tabular-nums">{n}</b></button></li>)}</ul>
          : <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle2 className="size-4 text-success" /> Nothing is waiting for you.</p>}
      </section>

      <div className="grid grid-cols-2 gap-2 @3xl:grid-cols-4">
        <Tile label="Booked today" value={d.bookedToday} icon={Truck} />
        <Tile label="Delivered today" value={d.deliveredToday} icon={PackageCheck} tone="good" />
        <Tile label="Delivered" value={d.deliveryRate === null ? "—" : `${d.deliveryRate}%`} note="of finished parcels" icon={Percent} />
        <Tile label="COD booked" value={rs(d.money.codBooked)} note={`last ${d.days} days`} icon={Banknote} />
        <Tile label="COD on the way" value={rs(d.money.codOnTheWay)} note="not delivered yet" icon={Hourglass} />
        <Tile label="Courier owes you" value={rs(d.money.codDue)} note={d.money.codDueOld ? `${rs(d.money.codDueOld)} older than 7 days` : "delivered, not paid yet"} icon={Wallet} tone={d.money.codDueOld ? "bad" : "plain"} onClick={on("courier", "COD payouts") ? () => crm.go("money") : undefined} />
        <Tile label="COD received" value={rs(d.money.codReceived)} note={`last ${d.days} days`} icon={CheckCircle2} tone="good" />
        <Tile label="Courier charges" value={rs(d.money.charges)} note="from payouts, with tax" icon={Undo2} />
      </div>

      <section className={card} aria-label="Parcels by status">
        <div className="flex items-baseline gap-2"><h3 className="text-sm font-bold text-foreground">Where the parcels are</h3><span className="text-xs text-muted-foreground">{d.counts.all} made in the last {d.days} days</span></div>
        <div className="mt-2 grid grid-cols-3 gap-1.5 @2xl:grid-cols-5 @5xl:grid-cols-9">{FLOW.map((v) => <button key={v} type="button" onClick={() => list(v)} className="cursor-pointer rounded-lg border border-border p-2 text-left hover:border-primary focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30"><span className="block text-lg font-bold tabular-nums leading-tight">{d.counts[v]}</span><span className="block text-[11px] leading-4 text-muted-foreground">{CRM_VIEW_LABEL[v]}</span></button>)}</div>
      </section>

      <div className="grid gap-3 @4xl:grid-cols-2">
        <TrendChart title="Booked and delivered per day" a="Booked" b="Delivered" days={d.trend.map((t) => ({ day: t.day, a: t.booked, b: t.delivered }))} />
        <section className={card} aria-label="Cities with most returns">
          <h3 className="text-sm font-bold text-foreground">Cities with most returns</h3>
          {d.returnCities.length ? <ul className="mt-2 space-y-2">{d.returnCities.map((c) => <li key={c.city} className="text-sm"><div className="flex justify-between gap-2"><span className="truncate">{c.city}</span><span className="tabular-nums text-muted-foreground"><b className="text-foreground">{c.returned}</b> of {c.finished} came back</span></div><div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${(c.returned / c.finished) * 100}%`, background: "var(--trend-b)" }} /></div></li>)}</ul> : <p className="py-10 text-center text-sm text-muted-foreground"><PackageX className="mx-auto mb-1 size-5" />No returns in these days.</p>}
        </section>
      </div>

      <section className={card} aria-label="Couriers compared">
        <h3 className="text-sm font-bold text-foreground">Couriers compared</h3>
        {d.couriers.length ? <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[34rem] text-sm"><thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1 font-medium">Courier</th>{["Parcels", "Delivered", "Returned", "Delivered %", "Average days", "Owes you"].map((h) => <th key={h} className="text-right font-medium">{h}</th>)}</tr></thead>
          <tbody>{d.couriers.map((c) => <tr key={c.accountId ?? c.courier} className="border-t border-border tabular-nums"><td className="py-2 font-semibold"><button type="button" className="cursor-pointer hover:underline" onClick={() => crm.go("parcels", { accountId: c.accountId ?? undefined, from: d.sinceDay })}>{accountName(crm.accounts.find((x) => x.id === c.accountId), c.courier)}</button></td><td className="text-right">{c.parcels}</td><td className="text-right">{c.delivered}</td><td className="text-right">{c.returned}</td><td className="text-right">{c.rate === null ? "—" : `${c.rate}%`}</td><td className="text-right">{c.avgDays ?? "—"}</td><td className="text-right">{rs(c.due)}</td></tr>)}</tbody></table></div> : <p className="py-6 text-center text-sm text-muted-foreground">Book the first parcel to see this.</p>}
      </section>

      {crm.accounts.some((x) => x.courier === "postex") && on("courier", "PostEx dashboard") ? <PostexDashboard active={null} onPick={(b, since) => crm.go("parcels", { from: since, accountId: undefined, bucket: b === "all" ? undefined : b, courier: "postex" })} /> : null}
    </div>
  );
}
