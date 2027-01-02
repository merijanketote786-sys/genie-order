// Invoices that still need a courier parcel. One by one with the full form, or many at once.
import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PackageCheck, Send, TriangleAlert } from "lucide-react";
import { rs } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import { createShipment } from "@/lib/courier.functions";
import { listReadyInvoices } from "@/lib/courier-crm.functions";
import { accountForCity } from "@/lib/courier-crm";
import { pf } from "@/lib/plan-gate";
import { shipmentFieldErrors } from "@/lib/shipment-rules";
import { cn } from "@/lib/utils";
import { useCrm } from "./crm-context";
import { accountName, card, Chips, Empty, Failed, field, fmtDay, Loading, SearchBox } from "./parts";

type Invoice = Awaited<ReturnType<typeof listReadyInvoices>>["invoices"][number];
const DAYS = [{ id: "3", label: "3 days" }, { id: "14", label: "14 days" }, { id: "60", label: "60 days" }] as const;

export function CrmReady() {
  const crm = useCrm();
  const list = useServerFn(listReadyInvoices);
  const create = useServerFn(createShipment);
  const [days, setDays] = useState<"3" | "14" | "60">("14");
  const [search, setSearch] = useState("");
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [courier, setCourier] = useState("");
  const [weight, setWeight] = useState("0.5");
  const [ask, setAsk] = useState<"account" | "yes" | "no">("account");
  // One key per invoice while this screen is open: pressing twice, or again after a slow answer, never books twice.
  const keys = useRef(new Map<string, string>());
  const q = useQuery({ queryKey: ["crm", "ready", days], queryFn: () => list({ data: { days: Number(days) } }), placeholderData: (p) => p });
  const active = crm.accounts.filter((a) => a.isActive);
  const kg = Number(weight);
  const t = search.trim().toLowerCase();
  const rows = useMemo(() => (q.data?.invoices ?? []).filter((i) => !t || [i.doc, i.name, i.phone, i.city].some((x) => x.toLowerCase().includes(t))).map((i) => {
    const acc = active.find((a) => a.id === courier) ?? accountForCity(active, i.city);
    const problems = acc ? shipmentFieldErrors(acc.courier, { name: i.name, phone: i.phone, address: i.address, city: i.city, weightKg: kg, pieces: 1, cod: i.cod }) : ["No courier is connected"];
    return { ...i, acc, problems };
  }), [q.data, t, courier, crm.accounts, kg]);
  const ready = rows.filter((r) => !r.problems.length);
  const chosen = ready.filter((r) => pick.has(r.id));
  // A parcel that came back is listed so it can go again, but "choose all" never sends it again by itself.
  const fresh = ready.filter((r) => !r.cameBack);
  const all = fresh.length > 0 && fresh.every((r) => pick.has(r.id));
  const source = (i: Invoice) => ({ saleId: i.id, docNumber: i.doc, name: i.name, phone: i.phone, address: i.address, city: i.city, cod: i.cod, items: i.items, shippingCharges: i.delivery, weightKg: kg > 0 ? kg : 0.5 });

  async function bookAll() {
    await crm.bulk("Booking parcels", chosen, (r) => r.doc, async (r) => {
      const key = keys.current.get(r.id) ?? crypto.randomUUID();
      keys.current.set(r.id, key);
      const out = await create({ data: {
        idempotencyKey: key, saleId: r.id, docNumber: r.doc, accountId: r.acc!.id, name: r.name, phone: r.phone, address: r.address, city: r.city, cod: r.cod, shippingCharges: r.delivery, weightKg: kg, pieces: 1, items: r.items,
        requireConfirmation: ask === "account" ? r.acc!.settings["requireConfirmation"] !== false : ask === "yes",
      } });
      if (out.bookError) throw new Error(`Saved, but not booked: ${out.bookError}`);
    });
    setPick(new Set());
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Chips label="Days" items={DAYS.map((d) => ({ ...d }))} value={days} onChange={setDays} />
        <div className="min-w-48 flex-1"><SearchBox value={search} onChange={setSearch} placeholder="Invoice, customer, phone or city" /></div>
      </div>
      <div className={cn(card, "grid grid-cols-2 items-end gap-2 @3xl:grid-cols-[1fr_7rem_1fr_auto]")}>
        <label className="col-span-2 min-w-0 text-xs text-muted-foreground @3xl:col-span-1">Courier<select className={field} value={courier} onChange={(e) => setCourier(e.target.value)}><option value="">By city rules (Settings)</option>{active.map((a) => <option key={a.id} value={a.id}>{accountName(a)}</option>)}</select></label>
        <label className="text-xs text-muted-foreground">Weight (kg)<input className={field} inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} /></label>
        <label className="min-w-0 text-xs text-muted-foreground">Ask customer first<select className={field} value={ask} onChange={(e) => setAsk(e.target.value as typeof ask)}><option value="account">As set for the courier</option><option value="no">No, book now</option><option value="yes">Yes, wait for the customer</option></select></label>
        <Button data-pf={pf("courier", "Shipment booking")} className="col-span-2 @3xl:col-span-1" disabled={!chosen.length || crm.busy} onClick={() => void bookAll()}><Send className="size-4" /> {chosen.length ? `Book ${chosen.length} parcel${chosen.length > 1 ? "s" : ""}` : "Choose invoices"}</Button>
      </div>
      {q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : !q.data ? <Loading /> : !rows.length ? <Empty icon={PackageCheck} title={t ? "Nothing matches" : "Every invoice has a parcel"}>{t ? "Try another word." : "New invoices appear here. Invoices already sent to ConfirmFlow are not listed."}</Empty> : (
        <section className="rounded-xl border border-border bg-card" aria-label="Invoices ready to book">
          <label className="flex items-center gap-3 border-b border-border px-3 py-2 text-xs text-muted-foreground"><input type="checkbox" className="size-4" checked={all} disabled={!fresh.length} onChange={() => setPick(all ? new Set() : new Set(fresh.map((r) => r.id)))} />{ready.length} ready{rows.length > ready.length ? `, ${rows.length - ready.length} need details` : ""}</label>
          <ul>{rows.map((r) => (
            <li key={r.id} className="flex items-start gap-3 border-b border-border px-3 py-2.5 last:border-0">
              <input type="checkbox" className="mt-1 size-4" aria-label={`Choose ${r.doc}`} disabled={!!r.problems.length} checked={!r.problems.length && pick.has(r.id)} onChange={() => setPick((p) => { const n = new Set(p); if (!n.delete(r.id)) n.add(r.id); return n; })} />
              <div className="min-w-0 flex-1 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-2"><b>{r.doc}</b><span className="min-w-0 truncate">{r.name || "No name"}</span><span className="text-xs text-muted-foreground">{fmtDay(r.createdAt)}</span>{r.cameBack ? <span className="rounded-full bg-warning/35 px-2 py-0.5 text-xs font-semibold">Came back before</span> : null}</div>
                <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{[r.phone, r.city, r.address].filter(Boolean).join(" · ") || "No address"}</div>
                {r.problems.length ? <div className="mt-0.5 flex items-start gap-1 text-xs text-destructive"><TriangleAlert className="mt-0.5 size-3 shrink-0" />{r.problems.join(", ")}</div> : <div className="text-xs text-muted-foreground">Goes with {accountName(r.acc)}</div>}
              </div>
              <div className="shrink-0 text-right"><div className="text-sm font-semibold tabular-nums">{rs(r.cod)}</div><Button data-pf={pf("courier", "Shipment booking")} size="sm" variant="outline" className="mt-1" onClick={() => crm.book(source(r), courier || undefined)}>{r.problems.length ? "Complete" : "Open"}</Button></div>
            </li>
          ))}</ul>
          {q.data.more ? <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">Only the newest 300 are listed. Book these first, or choose fewer days.</p> : null}
        </section>
      )}
    </div>
  );
}
