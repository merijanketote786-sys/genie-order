import { publicOrigin } from "@/lib/test-site";
import { usePlanOn } from "@/components/plan-gate";
import { pf } from "@/lib/plan-gate";
import { createFileRoute } from "@tanstack/react-router";
import { openWhatsApp } from "@/lib/whatsapp-open";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { RefreshCw, Settings2, Send, Search, Copy, MessageCircle, Plus, Download, Columns3, ArrowUp, ArrowDown, ArrowUpDown, ChevronLeft, ChevronRight, ArrowLeft, XCircle, Truck } from "lucide-react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CourierBookingDialog } from "@/components/courier-booking-dialog";
import { CourierSettings } from "@/components/courier-settings";
import { useConfirmFlowPush } from "@/components/confirmflow-push";
import { BOOKING_FILTERS, DELIVERY_FILTERS, PAYMENT_FILTERS, type BookingFilter, type DeliveryFilter } from "@/lib/shipment-rules";
import { csvSafe } from "@/lib/csv-safe";
import { useTxActions } from "@/components/tx-actions";
import { AppShell } from "@/components/app-shell";
import { PosSubnav, rs } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { usePosAccess } from "@/components/pos-access";
import { PostexDashboard } from "@/components/postex-dashboard";
import type { PostexBucket } from "@/lib/postex-dashboard";
import { ShippingMethodPicker } from "@/components/shipping-method-picker";
import {
  bookShipmentNow, getShipmentDetail, listCourierAccounts, listShipments, refreshAllTracking,
  trackShipmentNow, updateShipment, cancelShipmentNow, requestCourierPickup, confirmFlowPushStatus, downloadPostexLabels,
} from "@/lib/courier.functions";
import { COURIER_NAMES, STATUS_LABEL, confirmMessage } from "@/lib/courier-ui";

/** The courier's own status wording (as on its portal) when we have it, otherwise our status name. */
function statusText(r: { status: string; courier_status?: string | null }) {
  return r.courier_status || STATUS_LABEL[r.status] || r.status;
}

function openPdf(base64: string, name: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.target = "_blank"; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const Route = createFileRoute("/_authenticated/shipments")({
  head: () => ({ meta: [
    { title: "Shipments & Courier Booking — HBPOS" },
    { name: "description", content: "Create, book, filter and track courier shipments from POS invoices or manual orders." },
    { property: "og:title", content: "Shipments & Courier Booking — HBPOS" },
    { property: "og:description", content: "Courier booking, order confirmation and tracking inside the POS." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: ShipmentsPage,
});

const PAGE_SIZE = 25;
const COLUMNS = [
  { key: "doc", label: "Invoice / ref", sort: "doc_number" },
  { key: "customer", label: "Customer", sort: "consignee_name" },
  { key: "city", label: "City", sort: "city" },
  { key: "courier", label: "Courier", sort: "courier" },
  { key: "status", label: "Status", sort: "status" },
  { key: "tracking", label: "Tracking / CN", sort: null },
  { key: "cod", label: "COD", sort: "cod_amount" },
  { key: "payment", label: "Payment", sort: null },
  { key: "date", label: "Created", sort: "created_at" },
] as const;
type ColKey = (typeof COLUMNS)[number]["key"];
type SortKey = "created_at" | "doc_number" | "consignee_name" | "city" | "cod_amount" | "status" | "booked_at" | "courier";

function statusTone(s: string) {
  return s === "delivered" ? "bg-primary/15" : ["booking_failed", "returned", "cancelled"].includes(s) ? "bg-destructive/10 text-destructive" : "bg-accent text-accent-foreground";
}

function ShipmentsPage() {
  const { cfg } = usePosAccess();
  const business = cfg.business.name || "HBPOS";
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [courier, setCourier] = useState("all");
  const [provider, setProvider] = useState<"all" | "postex" | "other">("all");
  const [booking, setBooking] = useState<BookingFilter>("all");
  const [delivery, setDelivery] = useState<DeliveryFilter>("all");
  const [payment, setPayment] = useState<(typeof PAYMENT_FILTERS)[number]>("all");
  const [pending, setPending] = useState(false);
  const [bucket, setBucket] = useState<PostexBucket | "all" | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState<SortKey>("created_at");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [hidden, setHidden] = useState<Set<ColKey>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const [tracking, setTracking] = useState<{ id: string; value: string } | null>(null);
  const list = useServerFn(listShipments);
  const refreshAll = useServerFn(refreshAllTracking);
  const update = useServerFn(updateShipment);
  const pickup = useServerFn(requestCourierPickup);
  const labels = useServerFn(downloadPostexLabels);
  const accList = useServerFn(listCourierAccounts);
  const accQ = useQuery({ queryKey: ["courier-accounts"], queryFn: () => accList() });
  const cf = useConfirmFlowPush();
  const pfOn = usePlanOn();
  const [bulkPushing, setBulkPushing] = useState(false);

  useEffect(() => { const t = setTimeout(() => setDebounced(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => { setPage(1); setSelected(new Set()); }, [debounced, courier, booking, delivery, payment, pending, from, to, sort, dir, bucket]);
  useEffect(() => {
    try { const h = JSON.parse(localStorage.getItem("ship-hidden-cols") ?? "[]"); if (Array.isArray(h)) setHidden(new Set(h)); } catch { /* ignore */ }
  }, []);
  const toggleCol = (k: ColKey) => setHidden((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); localStorage.setItem("ship-hidden-cols", JSON.stringify([...n])); return n; });

  const filters = { search: debounced || undefined, courier: provider === "postex" ? "postex" : courier, excludePostex: provider === "other", booking, delivery, payment, pending: pending || undefined, bucket: provider === "postex" && bucket && bucket !== "all" ? bucket : undefined, from: from || undefined, to: to || undefined, sort, dir, page, pageSize: PAGE_SIZE };
  const q = useQuery({ queryKey: ["shipments", filters], queryFn: () => list({ data: filters }), placeholderData: (p) => p });
  const rows = (q.data?.shipments ?? []) as any[];
  const total = q.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const sm = q.data?.summary;
  const refresh = () => qc.invalidateQueries({ queryKey: ["shipments"] });
  // Actions of the invoice behind a parcel; the parcel itself opens with a click on its row.
  const tx = useTxActions();
  const invoiceMenu = (r: any) => (r.sale?.id ? tx.menu({ kind: "sale", id: r.sale.id, number: r.sale.doc_number, docType: r.sale.doc_type, status: r.sale.status, cancelLabel: "Cancel invoice" }) : null);
  const show = (k: ColKey) => !hidden.has(k);

  async function run(p: Promise<unknown>, ok: string) {
    try { await p; toast.success(ok); } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { refresh(); }
  }
  const sortBy = (k: SortKey) => { if (sort === k) setDir(dir === "asc" ? "desc" : "asc"); else { setSort(k); setDir(k === "created_at" || k === "cod_amount" ? "desc" : "asc"); } };
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggleAll = () => setSelected((p) => { const n = new Set(p); if (allOnPage) rows.forEach((r) => n.delete(r.id)); else rows.forEach((r) => n.add(r.id)); return n; });
  const toggleOne = (id: string) => setSelected((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const clearFilters = () => { setSearch(""); setCourier("all"); setBooking("all"); setDelivery("all"); setPayment("all"); setPending(false); setFrom(""); setTo(""); setBucket(null); };

  function exportSelected() {
    const pick = rows.filter((r) => selected.has(r.id));
    if (!pick.length) return;
    const head = ["Reference", "Customer", "Phone", "Address", "City", "Courier", "Status", "Tracking", "Consignment", "COD", "Shipping charges", "Weight kg", "Pieces", "Payment", "Created"];
    const lines = pick.map((r) => [r.doc_number, r.consignee_name, r.consignee_phone, r.consignee_address, r.city, COURIER_NAMES[r.courier] ?? r.courier, STATUS_LABEL[r.status] ?? r.status, r.tracking_number ?? "", r.consignment_number ?? "", Number(r.cod_amount), Number(r.shipping_charges ?? 0), Number(r.weight_kg), Number(r.pieces), r.sale?.payment_status ?? "manual", new Date(r.created_at).toLocaleString("en-GB")]);
    const csv = [head, ...lines].map((l) => l.map((c) => `"${csvSafe(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `shipments-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(url);
    toast.success(`Exported ${pick.length} shipment${pick.length > 1 ? "s" : ""}`);
  }

  const sel = "h-9 rounded-md border border-input bg-background px-2 text-sm";
  const couriers = [...new Set((accQ.data?.accounts ?? []).filter((a) => provider !== "other" || a.courier !== "postex").map((a) => a.courier))];
  const selectedRows = rows.filter((r) => selected.has(r.id));
  const postexSelection = selectedRows.length > 0 && selectedRows.every((r) => r.courier === "postex" && r.tracking_number && r.account_id === selectedRows[0]?.account_id);

  return (
    <AppShell title="Shipments" subtitle="Courier booking, confirmation & tracking" active="/pos" wide>
      <div className="space-y-4">
        <PosSubnav />
        <div className="flex flex-wrap gap-1 border-b border-border pb-2" role="group" aria-label="Shipping provider">
          {([['all', 'All shipments'], ['postex', 'PostEx'], ['other', 'Other couriers']] as const).map(([key, label]) => <Button key={key} data-pf={key === "postex" ? pf("courier", "PostEx dashboard") : undefined} variant={provider === key ? "secondary" : "ghost"} aria-pressed={provider === key} onClick={() => { setProvider(key); setCourier("all"); setBucket(null); setSelected(new Set()); setPage(1); }}>{label}</Button>)}
        </div>
        {provider === "postex" ? <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">PostEx Shipping</h2><span className="text-sm text-muted-foreground">{(accQ.data?.accounts ?? []).filter((a) => a.courier === "postex" && a.isActive).length} active account(s)</span></div> : null}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-52 flex-1"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input className="pl-9" placeholder="Invoice, customer, phone, tracking or CN" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search shipments" /></div>
          <Button data-pf={pf("courier", "Manual shipment orders")} onClick={() => setManualOpen(true)}><Plus className="size-4" /> Manual order</Button>
          <Button data-pf={pf("courier", "Shipment tracking")} variant="outline" onClick={() => void run(refreshAll({ data: { courier: provider } }).then((r) => { if (r.failed) throw new Error(`${r.ok} updated; ${r.failed} could not be refreshed`); }), "Tracking refreshed")}><RefreshCw className="size-4" /> Refresh tracking</Button>
          {accQ.data?.isAdmin ? <Button data-pf={pf("courier", "Courier accounts")} variant="secondary" onClick={() => setSettings(true)}><Settings2 className="size-4" /> {provider === "postex" ? "PostEx Settings" : "Courier Settings"}</Button> : null}
        </div>

        {provider !== "postex" && pfOn("courier", "Default shipping method") ? <ShippingMethodPicker currentId={cf.methodAccountId} canEdit={!!accQ.data?.isAdmin} accounts={(accQ.data?.accounts ?? []).filter((a) => a.isActive && a.courier !== "manual")} /> : null}

        {provider === "postex" && pfOn("courier", "PostEx dashboard") ? <PostexDashboard active={bucket} onPick={(b, since) => { setBooking("all"); setDelivery("all"); setBucket(b); setFrom(since); setTo(""); }} /> : null}
        {provider === "postex" && bucket ? <div className="flex items-center gap-2 text-sm"><span className="rounded-full bg-primary/15 px-3 py-1 font-medium">Showing: {bucket === "all" ? "All orders" : bucket.replace(/_/g, " ")} since {from}</span><Button size="sm" variant="ghost" onClick={() => { setBucket(null); setFrom(""); }}>Clear</Button></div> : null}
        <div className={`grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7 ${provider === "postex" ? "hidden" : ""}`}>
          <Stat label="Total" value={sm?.total} onClick={() => { setBooking("all"); setDelivery("all"); }} />
          <Stat label="Booked" value={sm?.booked} />
          <Stat label="In transit" value={sm?.inTransit} onClick={() => { setBooking("all"); setDelivery("in_transit"); }} />
          <Stat label="Delivered" value={sm?.delivered} onClick={() => { setBooking("all"); setDelivery("delivered"); }} />
          <Stat label="Returned" value={sm?.returned} onClick={() => { setBooking("all"); setDelivery("returned"); }} />
          <Stat label="Cancelled" value={sm?.cancelled} onClick={() => { setDelivery("all"); setBooking("cancelled"); }} />
          <Stat label="Failed bookings" value={sm?.failed} danger onClick={() => { setDelivery("all"); setBooking("failed"); }} />
        </div>

        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-card p-2">
          {provider !== "postex" ? <Filter label="Courier"><select className={sel} value={courier} onChange={(e) => setCourier(e.target.value)}><option value="all">All couriers</option>{couriers.map((c) => <option key={c} value={c}>{COURIER_NAMES[c] ?? c}</option>)}</select></Filter> : null}
          <Filter label="Booking"><select className={sel} value={booking} onChange={(e) => setBooking(e.target.value as BookingFilter)}>{BOOKING_FILTERS.map((b) => <option key={b} value={b}>{({ all: "All", not_booked: "Not booked", booked: "Booked", failed: "Failed", cancelled: "Cancelled" } as const)[b]}</option>)}</select></Filter>
          <Filter label="Delivery"><select className={sel} value={delivery} onChange={(e) => setDelivery(e.target.value as DeliveryFilter)}>{DELIVERY_FILTERS.map((d) => <option key={d} value={d}>{({ all: "All", in_transit: "In transit", delivered: "Delivered", returned: "Returned" } as const)[d]}</option>)}</select></Filter>
          <Filter label="Payment"><select className={sel} value={payment} onChange={(e) => setPayment(e.target.value as typeof payment)}>{PAYMENT_FILTERS.map((p) => <option key={p} value={p}>{p === "all" ? "All" : p[0]!.toUpperCase() + p.slice(1)}</option>)}</select></Filter>
          <Filter label="From"><Input type="date" className="h-9 w-36" value={from} onChange={(e) => setFrom(e.target.value)} /></Filter>
          <Filter label="To"><Input type="date" className="h-9 w-36" value={to} onChange={(e) => setTo(e.target.value)} /></Filter>
          <label className="flex h-9 items-center gap-2 text-sm"><Switch checked={pending} onCheckedChange={setPending} /> Awaiting confirmation</label>
          <Button size="sm" variant="ghost" onClick={clearFilters}>Clear</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="sm" variant="outline" className="ml-auto hidden md:inline-flex"><Columns3 className="size-4" /> Columns</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">{COLUMNS.map((c) => <DropdownMenuCheckboxItem key={c.key} checked={show(c.key)} onCheckedChange={() => toggleCol(c.key)} onSelect={(e) => e.preventDefault()}>{c.label}</DropdownMenuCheckboxItem>)}</DropdownMenuContent>
          </DropdownMenu>
        </div>

        {selected.size ? (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/50 bg-primary/10 p-2 text-sm">
            <b>{selected.size} selected</b>
            <Button size="sm" variant="outline" onClick={exportSelected}><Download className="size-4" /> Export selected</Button>
            {postexSelection ? <><Button data-pf={pf("courier", "PostEx pickup / cancellation")} size="sm" variant="outline" onClick={() => void run(pickup({ data: { ids: [...selected] } }).then((r) => openPdf(r.pdf, `postex-load-sheet-${new Date().toISOString().slice(0, 10)}.pdf`)), "Pickup requested — PostEx load sheet downloaded")}><Truck className="size-4" /> Request PostEx pickup</Button><Button data-pf={pf("courier", "PostEx airway bills")} size="sm" variant="outline" onClick={() => void run(labels({ data: { ids: [...selected] } }).then((r) => openPdf(r.pdf, "postex-airway-bills.pdf")), "Airway bills downloaded")}><Download className="size-4" /> PostEx airway bills</Button></> : null}
            {cf.available && cf.isConfirmFlow ? <Button data-pf={pf("courier", "ConfirmFlow order push")} size="sm" variant="outline" disabled={bulkPushing} onClick={async () => {
              setBulkPushing(true);
              const pick = rows.filter((r) => selected.has(r.id) && r.status !== "cancelled");
              for (const r of pick) await cf.pushAsync({ shipmentId: r.id, label: r.doc_number });
              setBulkPushing(false); refresh();
            }}><Send className="size-4" /> {bulkPushing ? "Pushing…" : cf.label}</Button> : null}
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelected(new Set())}>Clear selection</Button>
          </div>
        ) : null}

        {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : q.isError ? (
          <p className="rounded-xl border border-destructive/40 p-4 text-sm text-destructive">Could not load shipments. {q.error instanceof Error ? q.error.message : ""}</p>
        ) : rows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No shipments match. Use <b>Invoices</b> → ⋮ → <b>Create Shipment</b>, or <b>Manual order</b> above.</p>
        ) : (
          <>
            <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block">
              <table className="w-full text-sm">
                <thead className="bg-muted text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="w-8 p-2"><input type="checkbox" aria-label="Select all on page" checked={allOnPage} onChange={toggleAll} /></th>
                    {COLUMNS.filter((c) => show(c.key)).map((c) => (
                      <th key={c.key} className="whitespace-nowrap p-2 font-medium">
                        {c.sort ? <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => sortBy(c.sort as SortKey)}>{c.label}{sort === c.sort ? (dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : <ArrowUpDown className="size-3 opacity-40" />}</button> : c.label}
                      </th>
                    ))}
                    <th className="w-8 p-2" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="cursor-pointer border-t border-border hover:bg-muted/50" onClick={() => setDetail(r.id)}>
                      <td className="p-2" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${r.doc_number}`} checked={selected.has(r.id)} onChange={() => toggleOne(r.id)} /></td>
                      {show("doc") ? <td className="whitespace-nowrap p-2 font-semibold">{r.doc_number}{r.source === "manual" ? <span className="ml-1 text-xs font-normal text-muted-foreground">manual</span> : null}{r.additional_parcel ? <span className="ml-1 text-xs font-normal text-muted-foreground">+parcel</span> : null}</td> : null}
                      {show("customer") ? <td className="p-2"><div>{r.consignee_name}</div><div className="text-xs text-muted-foreground">{r.consignee_phone}</div></td> : null}
                      {show("city") ? <td className="p-2">{r.city}</td> : null}
                      {show("courier") ? <td className="whitespace-nowrap p-2">{COURIER_NAMES[r.courier] ?? r.courier}</td> : null}
                      {show("status") ? <td className="p-2"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${statusTone(r.status)}`}>{statusText(r)}</span>{r.last_error ? <div className="mt-0.5 max-w-48 truncate text-xs text-destructive" title={r.last_error}>{r.last_error}</div> : null}</td> : null}
                      {show("tracking") ? <td className="p-2 font-mono text-xs">{r.tracking_number ?? "—"}{r.consignment_number && r.consignment_number !== r.tracking_number ? <div>{r.consignment_number}</div> : null}</td> : null}
                      {show("cod") ? <td className="whitespace-nowrap p-2 text-right font-semibold">{rs(Number(r.cod_amount))}</td> : null}
                      {show("payment") ? <td className="p-2 text-xs capitalize">{r.sale?.payment_status ?? "—"}</td> : null}
                      {show("date") ? <td className="whitespace-nowrap p-2 text-xs text-muted-foreground">{new Date(r.created_at).toLocaleDateString("en-GB")}</td> : null}
                      <td className="p-1 text-right" onClick={(e) => e.stopPropagation()}>{invoiceMenu(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-2 md:hidden">
              <label className="flex items-center gap-2 px-1 text-xs text-muted-foreground"><input type="checkbox" checked={allOnPage} onChange={toggleAll} /> Select all on this page</label>
              {rows.map((r) => (
                <div key={r.id} className="rounded-xl border border-border bg-card p-3" onClick={() => setDetail(r.id)}>
                  <div className="flex items-center gap-2">
                    <input type="checkbox" aria-label={`Select ${r.doc_number}`} checked={selected.has(r.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggleOne(r.id)} />
                    <b>{r.doc_number}</b>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusTone(r.status)}`}>{statusText(r)}</span>
                    <span className="ml-auto text-sm font-semibold">{rs(Number(r.cod_amount))}</span>
                    <span onClick={(e) => e.stopPropagation()}>{invoiceMenu(r)}</span>
                  </div>
                  <div className="mt-1 text-sm text-muted-foreground">{r.consignee_name} · {r.consignee_phone} · {r.city}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{COURIER_NAMES[r.courier] ?? r.courier}{r.tracking_number ? ` · #${r.tracking_number}` : ""} · {new Date(r.created_at).toLocaleDateString("en-GB")}</div>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground">{(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}</span>
              <div className="flex items-center gap-1">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft className="size-4" /></Button>
                <span className="px-2">Page {page} / {pages}</span>
                <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight className="size-4" /></Button>
              </div>
            </div>
          </>
        )}
      </div>
      {detail ? <ShipmentDrawer id={detail} business={business} cf={cf} onClose={() => setDetail(null)} onTracking={(id) => setTracking({ id, value: "" })} run={run} /> : null}
      {cf.node}
      {tx.node}
      {tracking ? (
        <Dialog open onOpenChange={(o) => !o && setTracking(null)}>
          <DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Enter tracking number</DialogTitle><DialogDescription>For parcels booked on the courier's own portal.</DialogDescription></DialogHeader>
            <Input autoFocus value={tracking.value} onChange={(e) => setTracking({ ...tracking, value: e.target.value })} />
            <Button disabled={!tracking.value.trim()} onClick={() => { const t = tracking; setTracking(null); void run(update({ data: { id: t.id, action: "set_tracking", tracking: t.value } }), "Tracking saved").then(() => qc.invalidateQueries({ queryKey: ["shipment-detail"] })); }}>Save</Button>
          </DialogContent>
        </Dialog>
      ) : null}
      {manualOpen ? <CourierBookingDialog provider={provider === "all" ? undefined : provider} source={{ saleId: null, docNumber: "", name: "", phone: "", address: "", city: "", cod: 0, items: "" }} business={business} onClose={() => setManualOpen(false)} /> : null}
      {settings ? <CourierSettings provider={provider === "all" ? undefined : provider} onClose={() => setSettings(false)} /> : null}
    </AppShell>
  );
}

function Filter({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-0.5"><div className="text-[11px] text-muted-foreground">{label}</div>{children}</div>;
}

function ShipmentDrawer({ id, business, cf, onClose, onTracking, run }: { id: string; business: string; cf: ReturnType<typeof useConfirmFlowPush>; onClose: () => void; onTracking: (id: string) => void; run: (p: Promise<unknown>, ok: string) => Promise<void> }) {
  const qc = useQueryClient();
  const get = useServerFn(getShipmentDetail);
  const book = useServerFn(bookShipmentNow);
  const track = useServerFn(trackShipmentNow);
  const update = useServerFn(updateShipment);
  const cancel = useServerFn(cancelShipmentNow);
  const pickup = useServerFn(requestCourierPickup);
  const labels = useServerFn(downloadPostexLabels);
  const q = useQuery({ queryKey: ["shipment-detail", id], queryFn: () => get({ data: { id } }) });
  const cfStatus = useServerFn(confirmFlowPushStatus);
  const cfQ = useQuery({ queryKey: ["confirmflow-status", "shipment", id], queryFn: () => cfStatus({ data: { shipmentId: id } }), enabled: cf.available });
  const cfPush = (cfQ.data ?? [])[0];
  const r = q.data?.shipment;
  const events = q.data?.events ?? [];
  const act = (p: Promise<unknown>, ok: string) => run(p, ok).then(() => qc.invalidateQueries({ queryKey: ["shipment-detail", id] }));
  const link = r ? `${typeof window !== "undefined" ? publicOrigin() : ""}/confirm/${r.confirm_token}` : "";
  const canBook = r && !r.tracking_number && !["manual", "confirmflow", "custom"].includes(r.courier) && r.confirmation !== "cancelled" && r.confirmation !== "pending";

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="ship-drawer">
        <div className="ship-drawer-head">
          <Button size="sm" variant="outline" onClick={onClose} aria-label="Back to shipments"><ArrowLeft className="size-4" /> Back</Button>
          <DialogHeader className="min-w-0 flex-1 text-left"><DialogTitle className="truncate">{r ? r.doc_number : "Shipment"}</DialogTitle><DialogDescription>{r ? `${COURIER_NAMES[r.courier] ?? r.courier} · ${statusText(r)}` : "Loading…"}</DialogDescription></DialogHeader>
        </div>
        {!r ? <p className="text-sm text-muted-foreground">{q.isError ? "Could not load this shipment." : "Loading…"}</p> : (
          <div className="space-y-4 text-sm">
            <div className="rounded-lg border border-border p-3">
              <DRow k="Customer" v={`${r.consignee_name} · ${r.consignee_phone}`} />
              <DRow k="Address" v={`${r.consignee_address}, ${r.city}${r.postal_code ? ` ${r.postal_code}` : ""}`} />
              <DRow k="COD" v={rs(Number(r.cod_amount))} />
              <DRow k="Shipping charges" v={rs(Number(r.shipping_charges ?? 0))} />
              <DRow k="Parcel" v={`${r.pieces} pc · ${r.weight_kg} kg${r.length_cm ? ` · ${r.length_cm}×${r.width_cm}×${r.height_cm} cm` : ""}`} />
              <DRow k="Items" v={r.item_summary || "—"} />
              <DRow k="Tracking" v={r.tracking_number ?? "Not booked"} />
              {r.courier_status ? <DRow k={`${COURIER_NAMES[r.courier] ?? "Courier"} status`} v={r.courier_status} /> : null}
              {r.pickup_requested_at ? <DRow k="Pickup requested" v={new Date(r.pickup_requested_at).toLocaleString("en-GB")} /> : null}
              {r.consignment_number ? <DRow k="Consignment" v={r.consignment_number} /> : null}
              {r.tracking_url ? <DRow k="Tracking link" v={r.tracking_url} /> : null}
              <DRow k="Source" v={r.sale ? `Invoice ${r.sale.doc_number} · ${r.sale.payment_status} · balance ${rs(Number(r.sale.balance))}` : "Manual order"} />
              {r.last_error ? <DRow k="Last error" v={r.last_error} /> : null}
              {cfPush ? <DRow k="ConfirmFlow" v={cfPush.status === "created" || cfPush.status === "duplicate" ? `In ConfirmFlow${cfPush.confirmflow_order_id ? ` · order #${cfPush.confirmflow_order_id}` : ""} · ${cfPush.external_id}` : `Not pushed — ${cfPush.message ?? cfPush.status}`} /> : null}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {r.confirmation === "pending" ? <>
                <Button data-pf={pf("courier", "Customer order confirmation")} size="sm" variant="outline" onClick={() => openWhatsApp(r.consignee_phone, confirmMessage(business, r.doc_number, r.consignee_name, Number(r.cod_amount), link))}><MessageCircle className="size-4" /> Resend confirm</Button>
                <Button data-pf={pf("courier", "Customer order confirmation")} size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(link); toast.success("Link copied"); }}><Copy className="size-4" /> Copy link</Button>
                <Button size="sm" onClick={() => void act(update({ data: { id: r.id, action: "confirm" } }), "Marked confirmed")}>Mark confirmed</Button>
                <Button size="sm" variant="outline" onClick={() => void act(update({ data: { id: r.id, action: "cancel" } }), "Marked cancelled")}>Mark cancelled</Button>
              </> : null}
              {cf.available && cf.isConfirmFlow && r.status !== "cancelled" && !(cfPush && (cfPush.status === "created" || cfPush.status === "duplicate")) ? (
                <Button data-pf={pf("courier", "ConfirmFlow order push")} size="sm" variant="outline" disabled={cf.busy === r.id} onClick={() => void cf.pushAsync({ shipmentId: r.id, label: r.doc_number }).then(() => { void cfQ.refetch(); qc.invalidateQueries({ queryKey: ["shipment-detail", id] }); })}><Send className="size-4" /> {cf.busy === r.id ? "Pushing…" : cf.label}</Button>
              ) : null}
              {canBook ? <Button data-pf={pf("courier", "Shipment booking")} size="sm" onClick={() => void act(book({ data: { id: r.id } }), "Booked")}><Send className="size-4" /> Book now</Button> : null}
              {!r.tracking_number && r.confirmation !== "cancelled" ? <Button data-pf={pf("courier", "Shipment tracking")} size="sm" variant="outline" onClick={() => onTracking(r.id)}>Enter tracking no.</Button> : null}
              {r.tracking_number && ["postex", "trax", "leopards"].includes(r.courier) ? <Button data-pf={pf("courier", "Shipment tracking")} size="sm" variant="outline" onClick={() => void act(track({ data: { id: r.id } }), "Status updated")}><RefreshCw className="size-4" /> Track</Button> : null}
              {r.tracking_number && r.courier === "postex" ? <Button data-pf={pf("courier", "PostEx airway bills")} size="sm" variant="outline" onClick={() => void act(labels({ data: { ids: [r.id] } }).then((x) => openPdf(x.pdf, `postex-airway-bill-${r.tracking_number}.pdf`)), "Airway bill downloaded")}><Download className="size-4" /> Airway bill</Button> : null}
              {r.tracking_number && r.courier === "postex" && r.status !== "cancelled" && (!r.pickup_requested_at || /un-?booked/i.test(r.courier_status ?? "")) ? (
                <Button data-pf={pf("courier", "PostEx pickup / cancellation")} size="sm" variant="outline" onClick={() => void act(pickup({ data: { ids: [r.id] } }).then((x) => openPdf(x.pdf, `postex-load-sheet-${r.tracking_number}.pdf`)), "Pickup requested — load sheet downloaded")}><Truck className="size-4" /> Request pickup</Button>
              ) : null}
              {!["cancelled", "delivered", "returned"].includes(r.status) && r.confirmation !== "pending" ? (
                <Button data-pf={pf("courier", "PostEx pickup / cancellation")} size="sm" variant="outline" className="text-destructive" onClick={() => {
                  const msg = r.tracking_number && r.courier === "postex" ? `Cancel ${r.doc_number} at PostEx? PostEx allows this only before pickup.` : r.tracking_number ? `Mark ${r.doc_number} cancelled? Also cancel it on the courier's portal.` : `Cancel ${r.doc_number}?`;
                  if (window.confirm(msg)) void act(cancel({ data: { id: r.id } }), "Shipment cancelled");
                }}><XCircle className="size-4" /> Cancel shipment</Button>
              ) : null}
              {r.tracking_number ? (
                <select className="h-8 rounded-md border border-input bg-background px-2 text-xs" value="" onChange={(e) => e.target.value && void act(update({ data: { id: r.id, action: "set_status", status: e.target.value as any } }), "Status updated")}>
                  <option value="">Set status…</option>
                  {["in_transit", "out_for_delivery", "delivered", "returned", "attempted", "cancelled"].map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </select>
              ) : null}
            </div>
            <div data-pf={pf("courier", "Shipment activity history")} >
              <div className="mb-2 font-semibold">Activity history</div>
              {events.length === 0 && !(Array.isArray(r.history) && r.history.length) ? <p className="text-xs text-muted-foreground">No activity yet.</p> : (
                <ol className="space-y-2 border-l border-border pl-3">
                  {(events.length ? events.map((e: any) => ({ at: e.created_at, status: e.status, note: e.note, by: e.actor })) : [...r.history].reverse()).map((h: any, i: number) => (
                    <li key={i} className="text-xs"><div className="font-medium">{STATUS_LABEL[h.status] ?? h.status}{h.by ? <span className="font-normal text-muted-foreground"> · {h.by}</span> : null}</div><div className="text-muted-foreground">{new Date(h.at).toLocaleString("en-GB")}{h.note ? ` — ${h.note}` : ""}</div></li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DRow({ k, v }: { k: string; v: string }) {
  return <div className="flex gap-3 border-b border-border py-1 last:border-0"><span className="w-28 shrink-0 text-muted-foreground">{k}</span><span className="min-w-0 break-words">{v}</span></div>;
}

function Stat({ label, value, onClick, danger }: { label: string; value: number | undefined; onClick?: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick} className="rounded-xl border border-border bg-card p-3 text-left enabled:hover:border-primary">
      <div className="text-xs text-muted-foreground">{label}</div><div className={`text-lg font-bold ${danger && value ? "text-destructive" : ""}`}>{value ?? "—"}</div>
    </button>
  );
}
