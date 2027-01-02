// Every courier parcel: status views, search and filters, and work on many parcels at once.
import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDown, ArrowUp, ArrowUpDown, Download, FileText, Filter, Package2, Plus, Printer, RefreshCw, Send, Truck, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import { usePlanOn } from "@/components/plan-gate";
import { rs } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import { bookShipmentNow, cancelShipmentNow, listShipments, requestCourierPickup, trackableShipments, trackShipmentNow } from "@/lib/courier.functions";
import { getCourierLabels } from "@/lib/courier-crm.functions";
import { CRM_VIEW_KEYS, CRM_VIEW_LABEL, CRM_VIEWS, OPEN_STATUSES, TO_BOOK_STATUSES, type CrmView } from "@/lib/courier-crm";
import { POSTEX_BUCKETS } from "@/lib/postex-dashboard";
import { STATUS_LABEL } from "@/lib/courier-ui";
import { pf } from "@/lib/plan-gate";
import { PAYMENT_FILTERS } from "@/lib/shipment-rules";
import { EMPTY_ORDER, useCrm, type ListPreset } from "./crm-context";
import { accountName, Chips, downloadCsv, Empty, errText, Failed, field, fmtDay, fmtTime, Loading, openLabel, Pager, savePdf, SearchBox, StatusPill } from "./parts";

const SIZE = 25;
type Sort = "created_at" | "doc_number" | "consignee_name" | "city" | "cod_amount" | "status" | "courier";
const COLS: { label: string; sort: Sort | null; right?: boolean }[] = [
  { label: "Order", sort: "doc_number" }, { label: "Customer", sort: "consignee_name" }, { label: "City", sort: "city" }, { label: "Courier / tracking", sort: "courier" }, { label: "Status", sort: "status" }, { label: "COD", sort: "cod_amount", right: true }, { label: "Made", sort: "created_at", right: true },
];

export function CrmParcels({ preset }: { preset: ListPreset }) {
  const crm = useCrm();
  const on = usePlanOn();
  const list = useServerFn(listShipments), book = useServerFn(bookShipmentNow), track = useServerFn(trackShipmentNow), cancel = useServerFn(cancelShipmentNow);
  const pickup = useServerFn(requestCourierPickup), labels = useServerFn(getCourierLabels), due = useServerFn(trackableShipments);
  const [view, setView] = useState<CrmView>(preset.view ?? "all");
  const [search, setSearch] = useState(preset.search ?? "");
  const [term, setTerm] = useState(search.trim());
  const [more, setMore] = useState(!!(preset.accountId || preset.from || preset.to));
  const [accountId, setAccountId] = useState(preset.accountId ?? "");
  const [bucket, setBucket] = useState(preset.bucket);
  const [courier, setCourier] = useState(preset.courier);
  const [payment, setPayment] = useState<(typeof PAYMENT_FILTERS)[number]>("all");
  const [from, setFrom] = useState(preset.from ?? "");
  const [to, setTo] = useState(preset.to ?? "");
  const [sort, setSort] = useState<{ by: Sort; dir: "asc" | "desc" }>({ by: "created_at", dir: "desc" });
  const [page, setPage] = useState(1);
  // Whole rows are kept, so a choice made on page 1 still works from page 2.
  const [pick, setPick] = useState<Map<string, any>>(new Map());
  const [working, setWorking] = useState(false);

  useEffect(() => { const t = setTimeout(() => setTerm(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => { setPage(1); setPick(new Map()); }, [view, term, accountId, bucket, courier, payment, from, to]);
  const filters = { area: "crm" as const, view, search: term || undefined, accountId: accountId || undefined, courier: courier && !accountId ? courier : undefined, bucket, payment, from: from || undefined, to: to || undefined, sort: sort.by, dir: sort.dir, page, pageSize: SIZE };
  const q = useQuery({ queryKey: ["shipments", "crm", filters], queryFn: () => list({ data: filters }), placeholderData: keepPreviousData });
  const rows = q.data?.shipments ?? [];
  const by = q.data?.byStatus ?? {};
  const count = (v: CrmView) => { const s = CRM_VIEWS[v] as readonly string[] | null; return Object.entries(by).reduce((n, [k, x]) => n + (!s || s.includes(k) ? x : 0), 0); };
  useEffect(() => { if (q.data && !q.isPlaceholderData && page > 1 && !rows.length) setPage(Math.max(1, Math.ceil(q.data.total / SIZE))); }, [q.data, q.isPlaceholderData]);

  const chosen = [...pick.values()];
  const allHere = rows.length > 0 && rows.every((r) => pick.has(r.id));
  const toggle = (r: any) => setPick((p) => { const n = new Map(p); if (!n.delete(r.id)) n.set(r.id, r); return n; });
  const toggleAll = () => setPick((p) => { const n = new Map(p); rows.forEach((r) => (allHere ? n.delete(r.id) : n.set(r.id, r))); return n; });
  const canBook = chosen.filter((r) => !r.tracking_number && TO_BOOK_STATUSES.includes(r.status) && !r.booking_uncertain && r.courier !== "manual");
  const canTrack = chosen.filter((r) => r.tracking_number && OPEN_STATUSES.includes(r.status) && r.courier !== "manual");
  const canCancel = chosen.filter((r) => !["cancelled", "delivered", "returned"].includes(r.status));
  const booked = chosen.filter((r) => r.tracking_number && r.status !== "cancelled");
  const oneAccount = booked.length > 0 && booked.every((r) => r.account_id === booked[0].account_id) ? booked[0] : null;
  const account = (r: any) => crm.accounts.find((a) => a.id === r.account_id);
  const name = (r: any) => r.doc_number as string;
  const filtered = !!(term || accountId || bucket || courier || from || to || payment !== "all" || view !== "all");

  async function once(ok: string, f: () => Promise<unknown>) {
    if (working) return;
    setWorking(true);
    try { await f(); toast.success(ok); } catch (e) { toast.error(errText(e)); } finally { setWorking(false); crm.refresh(); }
  }
  async function refreshAll() {
    try {
      const { ids } = await due();
      if (!ids.length) { toast.info("No parcel is on the way with a courier that can be tracked"); return; }
      await crm.bulk("Updating tracking", ids, (id) => rows.find((r) => r.id === id)?.doc_number ?? "Parcel", (id) => track({ data: { id } }));
    } catch (e) { toast.error(errText(e)); }
  }
  async function courierLabels() {
    // PostEx puts all labels in one file; the others give one file per parcel.
    if (oneAccount?.courier === "postex") return once("Labels ready", async () => openLabel(await labels({ data: { ids: booked.map((r) => r.id) } }), "postex-labels.pdf"));
    await crm.bulk("Getting labels", booked, name, async (r) => openLabel(await labels({ data: { ids: [r.id] } }), `label-${r.tracking_number}.pdf`));
  }
  const exportCsv = (list: any[]) => downloadCsv("parcels", ["Order", "Customer", "Phone", "Address", "City", "Courier", "Tracking", "Status", "Courier says", "COD", "Shipping charges", "Weight kg", "Pieces", "Invoice payment", "Made", "Booked", "Delivered", "COD received", "Courier charge", "Courier tax"],
    list.map((r) => [r.doc_number, r.consignee_name, r.consignee_phone, r.consignee_address, r.city, accountName(account(r), r.courier), r.tracking_number ?? "", STATUS_LABEL[r.status] ?? r.status, r.courier_status ?? "", Number(r.cod_amount), Number(r.shipping_charges ?? 0), Number(r.weight_kg), Number(r.pieces), r.sale?.payment_status ?? "", fmtTime(r.created_at), fmtTime(r.booked_at), fmtTime(r.delivered_at), r.cod_received === null ? "" : Number(r.cod_received), r.courier_charge === null ? "" : Number(r.courier_charge), r.courier_tax === null ? "" : Number(r.courier_tax)]));
  async function exportAll() {
    await once("File downloaded", async () => {
      const out: any[] = [];
      for (let p = 1; p <= 50; p++) { const r = await list({ data: { ...filters, page: p, pageSize: 100 } }); out.push(...r.shipments); if (out.length >= r.total || !r.shipments.length) break; }
      exportCsv(out);
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-48 flex-1"><SearchBox value={search} onChange={setSearch} placeholder="Order, customer, phone or tracking" /></div>
        <Button variant="outline" aria-expanded={more} onClick={() => setMore(!more)}><Filter className="size-4" /> Filters</Button>
        <Button data-pf={pf("courier", "Shipment tracking")} variant="outline" disabled={crm.busy} onClick={() => void refreshAll()}><RefreshCw className="size-4" /> Update tracking</Button>
        <Button data-pf={pf("courier", "Manual shipment orders")} onClick={() => crm.book(EMPTY_ORDER)}><Plus className="size-4" /> New parcel</Button>
      </div>
      {more ? (
        <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-card p-3 text-xs text-muted-foreground @3xl:grid-cols-5">
          <label className="min-w-0">Courier<select className={field} value={accountId} onChange={(e) => { setBucket(undefined); setCourier(undefined); setAccountId(e.target.value); }}><option value="">All couriers</option>{crm.accounts.map((a) => <option key={a.id} value={a.id}>{accountName(a)}</option>)}</select></label>
          <label className="min-w-0">Invoice payment<select className={field} value={payment} onChange={(e) => setPayment(e.target.value as typeof payment)}>{PAYMENT_FILTERS.map((p) => <option key={p} value={p}>{p === "all" ? "All" : p[0]!.toUpperCase() + p.slice(1)}</option>)}</select></label>
          <label className="min-w-0">From<input type="date" className={field} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="min-w-0">To<input type="date" className={field} value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <div className="col-span-2 flex items-end gap-2 @3xl:col-span-1"><Button variant="outline" className="flex-1" disabled={working || !q.data?.total} onClick={() => void exportAll()}><Download className="size-4" /> Excel file</Button></div>
        </div>
      ) : null}
      <Chips label="Status" items={CRM_VIEW_KEYS.filter((v) => v === "all" || v === view || count(v)).map((v) => ({ id: v, label: CRM_VIEW_LABEL[v], count: q.data ? count(v) : undefined }))} value={view} onChange={setView} />
      {bucket || courier ? <p className="flex items-center gap-2 text-sm"><span className="rounded-full bg-primary/15 px-3 py-1 font-medium">PostEx: {POSTEX_BUCKETS.find((b) => b.key === bucket)?.label ?? "all orders"}</span><Button size="sm" variant="ghost" onClick={() => { setBucket(undefined); setCourier(undefined); }}><X className="size-4" /> Clear</Button></p> : null}

      {pick.size ? (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-1.5 rounded-xl border border-primary/60 bg-card p-2 text-sm shadow-sm">
          <b className="px-1">{pick.size} chosen</b>
          {canBook.length ? <Button data-pf={pf("courier", "Shipment booking")} size="sm" disabled={crm.busy} onClick={() => void crm.bulk("Booking parcels", canBook, name, (r) => book({ data: { id: r.id } })).then(() => setPick(new Map()))}><Send className="size-4" /> Book {canBook.length}</Button> : null}
          {canTrack.length ? <Button data-pf={pf("courier", "Shipment tracking")} size="sm" variant="outline" disabled={crm.busy} onClick={() => void crm.bulk("Updating tracking", canTrack, name, (r) => track({ data: { id: r.id } }))}><RefreshCw className="size-4" /> Track {canTrack.length}</Button> : null}
          <Button size="sm" variant="outline" onClick={() => void crm.shopLabels(chosen.map((r) => r.id))}><Printer className="size-4" /> Shop labels</Button>
          {oneAccount && account(oneAccount)?.capabilities.label === "available" ? <Button data-pf={oneAccount.courier === "postex" ? pf("courier", "PostEx airway bills") : undefined} size="sm" variant="outline" disabled={working || crm.busy} onClick={() => void courierLabels()}><FileText className="size-4" /> Courier labels</Button> : null}
          {booked.length ? <Button size="sm" variant="outline" onClick={() => void crm.handover(booked.map((r) => r.id))}><Truck className="size-4" /> Handover list</Button> : null}
          {oneAccount?.courier === "postex" ? <Button data-pf={pf("courier", "PostEx pickup / cancellation")} size="sm" variant="outline" disabled={working} onClick={() => void once("Pickup requested. Load sheet downloaded.", async () => savePdf((await pickup({ data: { ids: booked.slice(0, 100).map((r) => r.id) } })).pdf, "postex-load-sheet.pdf"))}><Truck className="size-4" /> PostEx pickup</Button> : null}
          <Button size="sm" variant="outline" onClick={() => exportCsv(chosen)}><Download className="size-4" /> Excel file</Button>
          {canCancel.length ? <Button size="sm" variant="outline" className="text-destructive" disabled={crm.busy} onClick={() => { if (window.confirm(`Cancel ${canCancel.length} parcel(s)? Booked parcels are also cancelled at the courier where it allows this.`)) void crm.bulk("Cancelling", canCancel, name, (r) => cancel({ data: { id: r.id } })).then(() => setPick(new Map())); }}><XCircle className="size-4" /> Cancel {canCancel.length}</Button> : null}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setPick(new Map())}>Clear</Button>
        </div>
      ) : null}

      {q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : !q.data ? <Loading /> : !rows.length ? (
        <Empty icon={Package2} title={filtered ? "No parcel matches" : "No parcels yet"}>{filtered ? <Button size="sm" variant="outline" className="mt-1" onClick={() => { setView("all"); setSearch(""); setAccountId(""); setBucket(undefined); setCourier(undefined); setPayment("all"); setFrom(""); setTo(""); }}>Show all parcels</Button> : <>Book an invoice in <b>Ready to book</b>, or press <b>New parcel</b> for an order without an invoice.{on("courier", "Shipment booking") ? <span className="mt-2 block"><Button size="sm" onClick={() => crm.go("ready")}>Ready to book</Button></span> : null}</>}</Empty>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-border bg-card @3xl:block">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-xs text-muted-foreground"><tr><th className="w-9 p-2"><input type="checkbox" className="size-4" aria-label="Choose all on this page" checked={allHere} onChange={toggleAll} /></th>
                {COLS.map((c) => <th key={c.label} className={`whitespace-nowrap p-2 font-medium ${c.right ? "text-right" : ""}`}>{c.sort ? <button type="button" className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground" onClick={() => setSort((s) => (s.by === c.sort ? { ...s, dir: s.dir === "asc" ? "desc" : "asc" } : { by: c.sort!, dir: c.right ? "desc" : "asc" }))}>{c.label}{sort.by !== c.sort ? <ArrowUpDown className="size-3 opacity-40" /> : sort.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}</button> : c.label}</th>)}<th className="w-9" /></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id} className="cursor-pointer border-t border-border hover:bg-muted/50" onClick={() => crm.open(r.id)}>
                  <td className="p-2" onClick={(e) => e.stopPropagation()}><input type="checkbox" className="size-4" aria-label={`Choose ${r.doc_number}`} checked={pick.has(r.id)} onChange={() => toggle(r)} /></td>
                  <td className="whitespace-nowrap p-2"><button type="button" className="cursor-pointer font-semibold hover:underline" onClick={(e) => { e.stopPropagation(); crm.open(r.id); }}>{r.doc_number}</button><div className="text-xs text-muted-foreground">{r.source === "manual" ? "no invoice" : r.additional_parcel ? "extra parcel" : r.sale?.payment_status ?? ""}</div></td>
                  <td className="p-2"><div>{r.consignee_name}</div><div className="text-xs text-muted-foreground">{r.consignee_phone}</div></td>
                  <td className="p-2">{r.city}</td>
                  <td className="p-2"><div>{accountName(account(r), r.courier)}</div><div className="font-mono text-xs text-muted-foreground">{r.tracking_number ?? "not booked"}</div></td>
                  <td className="max-w-56 p-2"><StatusPill r={r} />{r.last_error ? <div className="mt-0.5 truncate text-xs text-destructive" title={r.last_error}>{r.last_error}</div> : null}</td>
                  <td className="whitespace-nowrap p-2 text-right font-semibold tabular-nums">{rs(Number(r.cod_amount))}</td>
                  <td className="whitespace-nowrap p-2 text-right text-xs text-muted-foreground">{fmtDay(r.created_at)}</td>
                  <td className="p-1 text-right" onClick={(e) => e.stopPropagation()}>{crm.invoiceMenu(r)}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <div className="space-y-2 @3xl:hidden">
            <label className="flex items-center gap-2 px-1 text-xs text-muted-foreground"><input type="checkbox" className="size-4" checked={allHere} onChange={toggleAll} /> Choose all on this page</label>
            {rows.map((r) => (
              <div key={r.id} className="rounded-xl border border-border bg-card p-3">
                <div className="flex items-center gap-2"><input type="checkbox" className="size-5" aria-label={`Choose ${r.doc_number}`} checked={pick.has(r.id)} onChange={() => toggle(r)} /><button type="button" className="min-w-0 cursor-pointer truncate font-bold" onClick={() => crm.open(r.id)}>{r.doc_number}</button><span className="ml-auto shrink-0 text-sm font-semibold tabular-nums">{rs(Number(r.cod_amount))}</span>{crm.invoiceMenu(r)}</div>
                <button type="button" className="mt-1 block w-full cursor-pointer text-left" onClick={() => crm.open(r.id)}>
                  <StatusPill r={r} />
                  <span className="mt-1 block text-sm [overflow-wrap:anywhere]">{r.consignee_name} · {r.city}</span>
                  <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{accountName(account(r), r.courier)}{r.tracking_number ? ` · ${r.tracking_number}` : ""} · {fmtDay(r.created_at)}</span>
                  {r.last_error ? <span className="block text-xs text-destructive [overflow-wrap:anywhere]">{r.last_error}</span> : null}
                </button>
              </div>))}
          </div>
          <Pager page={page} pageSize={SIZE} total={q.data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}
