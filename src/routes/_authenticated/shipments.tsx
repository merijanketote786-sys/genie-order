import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { RefreshCw, Settings2, Send, Search, Copy, Trash2, KeyRound, MessageCircle, Plus, Download, Columns3, ArrowUp, ArrowDown, ArrowUpDown, ChevronLeft, ChevronRight } from "lucide-react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CourierBookingDialog } from "@/components/courier-booking-dialog";
import { BOOKING_FILTERS, DELIVERY_FILTERS, PAYMENT_FILTERS, type BookingFilter, type DeliveryFilter } from "@/lib/shipment-rules";
import { csvSafe } from "@/lib/csv-safe";
import { AppShell } from "@/components/app-shell";
import { PosSubnav, rs } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { usePosAccess } from "@/components/pos-access";
import {
  bookShipmentNow, deleteCourierAccount, getShipmentDetail, listCourierAccounts, listShipments, refreshAllTracking,
  rotateWebhookToken, saveCourierAccount, trackShipmentNow, updateShipment,
} from "@/lib/courier.functions";
import { COURIER_FIELDS, COURIER_NAMES, STATUS_LABEL, confirmMessage } from "@/lib/courier-ui";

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
  const [booking, setBooking] = useState<BookingFilter>("all");
  const [delivery, setDelivery] = useState<DeliveryFilter>("all");
  const [payment, setPayment] = useState<(typeof PAYMENT_FILTERS)[number]>("all");
  const [pending, setPending] = useState(false);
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
  const accList = useServerFn(listCourierAccounts);
  const accQ = useQuery({ queryKey: ["courier-accounts"], queryFn: () => accList() });

  useEffect(() => { const t = setTimeout(() => setDebounced(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => { setPage(1); setSelected(new Set()); }, [debounced, courier, booking, delivery, payment, pending, from, to, sort, dir]);
  useEffect(() => {
    try { const h = JSON.parse(localStorage.getItem("ship-hidden-cols") ?? "[]"); if (Array.isArray(h)) setHidden(new Set(h)); } catch { /* ignore */ }
  }, []);
  const toggleCol = (k: ColKey) => setHidden((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); localStorage.setItem("ship-hidden-cols", JSON.stringify([...n])); return n; });

  const filters = { search: debounced || undefined, courier, booking, delivery, payment, pending: pending || undefined, from: from || undefined, to: to || undefined, sort, dir, page, pageSize: PAGE_SIZE };
  const q = useQuery({ queryKey: ["shipments", filters], queryFn: () => list({ data: filters }), placeholderData: (p) => p });
  const rows = (q.data?.shipments ?? []) as any[];
  const total = q.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const sm = q.data?.summary;
  const refresh = () => qc.invalidateQueries({ queryKey: ["shipments"] });
  const show = (k: ColKey) => !hidden.has(k);

  async function run(p: Promise<unknown>, ok: string) {
    try { await p; toast.success(ok); } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { refresh(); }
  }
  const sortBy = (k: SortKey) => { if (sort === k) setDir(dir === "asc" ? "desc" : "asc"); else { setSort(k); setDir(k === "created_at" || k === "cod_amount" ? "desc" : "asc"); } };
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggleAll = () => setSelected((p) => { const n = new Set(p); if (allOnPage) rows.forEach((r) => n.delete(r.id)); else rows.forEach((r) => n.add(r.id)); return n; });
  const toggleOne = (id: string) => setSelected((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const clearFilters = () => { setSearch(""); setCourier("all"); setBooking("all"); setDelivery("all"); setPayment("all"); setPending(false); setFrom(""); setTo(""); };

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
  const couriers = [...new Set((accQ.data?.accounts ?? []).map((a) => a.courier))];

  return (
    <AppShell title="Shipments" subtitle="Courier booking, confirmation & tracking" active="/pos" wide>
      <div className="space-y-4">
        <PosSubnav />
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-52 flex-1"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input className="pl-9" placeholder="Invoice, customer, phone, tracking or CN" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search shipments" /></div>
          <Button onClick={() => setManualOpen(true)}><Plus className="size-4" /> Manual order</Button>
          <Button variant="outline" onClick={() => void run(refreshAll(), "Tracking refreshed")}><RefreshCw className="size-4" /> Refresh tracking</Button>
          {accQ.data?.isAdmin ? <Button variant="secondary" onClick={() => setSettings(true)}><Settings2 className="size-4" /> Courier Settings</Button> : null}
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          <Stat label="Total" value={sm?.total} onClick={() => { setBooking("all"); setDelivery("all"); }} />
          <Stat label="Booked" value={sm?.booked} />
          <Stat label="In transit" value={sm?.inTransit} onClick={() => { setBooking("all"); setDelivery("in_transit"); }} />
          <Stat label="Delivered" value={sm?.delivered} onClick={() => { setBooking("all"); setDelivery("delivered"); }} />
          <Stat label="Returned" value={sm?.returned} onClick={() => { setBooking("all"); setDelivery("returned"); }} />
          <Stat label="Cancelled" value={sm?.cancelled} onClick={() => { setDelivery("all"); setBooking("cancelled"); }} />
          <Stat label="Failed bookings" value={sm?.failed} danger onClick={() => { setDelivery("all"); setBooking("failed"); }} />
        </div>

        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-card p-2">
          <Filter label="Courier"><select className={sel} value={courier} onChange={(e) => setCourier(e.target.value)}><option value="all">All couriers</option>{couriers.map((c) => <option key={c} value={c}>{COURIER_NAMES[c] ?? c}</option>)}</select></Filter>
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
            <span className="text-xs text-muted-foreground">Bulk book, tracking, labels and cancel arrive in the next phase.</span>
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
                      {show("status") ? <td className="p-2"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${statusTone(r.status)}`}>{STATUS_LABEL[r.status] ?? r.status}</span>{r.last_error ? <div className="mt-0.5 max-w-48 truncate text-xs text-destructive" title={r.last_error}>{r.last_error}</div> : null}</td> : null}
                      {show("tracking") ? <td className="p-2 font-mono text-xs">{r.tracking_number ?? "—"}{r.consignment_number && r.consignment_number !== r.tracking_number ? <div>{r.consignment_number}</div> : null}</td> : null}
                      {show("cod") ? <td className="whitespace-nowrap p-2 text-right font-semibold">{rs(Number(r.cod_amount))}</td> : null}
                      {show("payment") ? <td className="p-2 text-xs capitalize">{r.sale?.payment_status ?? "—"}</td> : null}
                      {show("date") ? <td className="whitespace-nowrap p-2 text-xs text-muted-foreground">{new Date(r.created_at).toLocaleDateString("en-GB")}</td> : null}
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
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusTone(r.status)}`}>{STATUS_LABEL[r.status] ?? r.status}</span>
                    <span className="ml-auto text-sm font-semibold">{rs(Number(r.cod_amount))}</span>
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
      {detail ? <ShipmentDrawer id={detail} business={business} onClose={() => setDetail(null)} onTracking={(id) => setTracking({ id, value: "" })} run={run} /> : null}
      {tracking ? (
        <Dialog open onOpenChange={(o) => !o && setTracking(null)}>
          <DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Enter tracking number</DialogTitle><DialogDescription>For parcels booked on the courier's own portal.</DialogDescription></DialogHeader>
            <Input autoFocus value={tracking.value} onChange={(e) => setTracking({ ...tracking, value: e.target.value })} />
            <Button disabled={!tracking.value.trim()} onClick={() => { const t = tracking; setTracking(null); void run(update({ data: { id: t.id, action: "set_tracking", tracking: t.value } }), "Tracking saved").then(() => qc.invalidateQueries({ queryKey: ["shipment-detail"] })); }}>Save</Button>
          </DialogContent>
        </Dialog>
      ) : null}
      {manualOpen ? <CourierBookingDialog source={{ saleId: null, docNumber: "", name: "", phone: "", address: "", city: "", cod: 0, items: "" }} business={business} onClose={() => setManualOpen(false)} /> : null}
      {settings ? <CourierSettings onClose={() => setSettings(false)} /> : null}
    </AppShell>
  );
}

function Filter({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-0.5"><div className="text-[11px] text-muted-foreground">{label}</div>{children}</div>;
}

function ShipmentDrawer({ id, business, onClose, onTracking, run }: { id: string; business: string; onClose: () => void; onTracking: (id: string) => void; run: (p: Promise<unknown>, ok: string) => Promise<void> }) {
  const qc = useQueryClient();
  const get = useServerFn(getShipmentDetail);
  const book = useServerFn(bookShipmentNow);
  const track = useServerFn(trackShipmentNow);
  const update = useServerFn(updateShipment);
  const q = useQuery({ queryKey: ["shipment-detail", id], queryFn: () => get({ data: { id } }) });
  const r = q.data?.shipment;
  const events = q.data?.events ?? [];
  const act = (p: Promise<unknown>, ok: string) => run(p, ok).then(() => qc.invalidateQueries({ queryKey: ["shipment-detail", id] }));
  const link = r ? `${typeof window !== "undefined" ? window.location.origin : ""}/confirm/${r.confirm_token}` : "";
  const canBook = r && !r.tracking_number && !["manual", "confirmflow"].includes(r.courier) && r.confirmation !== "cancelled" && r.confirmation !== "pending";

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="left-auto right-0 top-0 h-dvh max-h-dvh w-full max-w-md translate-x-0 translate-y-0 overflow-y-auto rounded-none sm:rounded-none">
        <DialogHeader><DialogTitle>{r ? r.doc_number : "Shipment"}</DialogTitle><DialogDescription>{r ? `${COURIER_NAMES[r.courier] ?? r.courier} · ${STATUS_LABEL[r.status] ?? r.status}` : "Loading…"}</DialogDescription></DialogHeader>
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
              {r.consignment_number ? <DRow k="Consignment" v={r.consignment_number} /> : null}
              {r.tracking_url ? <DRow k="Tracking link" v={r.tracking_url} /> : null}
              <DRow k="Source" v={r.sale ? `Invoice ${r.sale.doc_number} · ${r.sale.payment_status} · balance ${rs(Number(r.sale.balance))}` : "Manual order"} />
              {r.last_error ? <DRow k="Last error" v={r.last_error} /> : null}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {r.confirmation === "pending" ? <>
                <Button size="sm" variant="outline" onClick={() => { const d = r.consignee_phone.replace(/\D/g, "").replace(/^0/, "92"); window.open(`https://wa.me/${d}?text=${encodeURIComponent(confirmMessage(business, r.doc_number, r.consignee_name, Number(r.cod_amount), link))}`, "_blank"); }}><MessageCircle className="size-4" /> Resend confirm</Button>
                <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(link); toast.success("Link copied"); }}><Copy className="size-4" /> Copy link</Button>
                <Button size="sm" onClick={() => void act(update({ data: { id: r.id, action: "confirm" } }), "Marked confirmed")}>Mark confirmed</Button>
                <Button size="sm" variant="outline" onClick={() => void act(update({ data: { id: r.id, action: "cancel" } }), "Marked cancelled")}>Mark cancelled</Button>
              </> : null}
              {canBook ? <Button size="sm" onClick={() => void act(book({ data: { id: r.id } }), "Booked")}><Send className="size-4" /> Book now</Button> : null}
              {!r.tracking_number && r.confirmation !== "cancelled" ? <Button size="sm" variant="outline" onClick={() => onTracking(r.id)}>Enter tracking no.</Button> : null}
              {r.tracking_number && ["postex", "trax", "leopards"].includes(r.courier) ? <Button size="sm" variant="outline" onClick={() => void act(track({ data: { id: r.id } }), "Status updated")}><RefreshCw className="size-4" /> Track</Button> : null}
              {r.tracking_number ? (
                <select className="h-8 rounded-md border border-input bg-background px-2 text-xs" value="" onChange={(e) => e.target.value && void act(update({ data: { id: r.id, action: "set_status", status: e.target.value as any } }), "Status updated")}>
                  <option value="">Set status…</option>
                  {["in_transit", "out_for_delivery", "delivered", "returned", "attempted", "cancelled"].map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </select>
              ) : null}
            </div>
            <div>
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

type Acc = Awaited<ReturnType<typeof listCourierAccounts>>["accounts"][number];

function CourierSettings({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const list = useServerFn(listCourierAccounts);
  const save = useServerFn(saveCourierAccount);
  const del = useServerFn(deleteCourierAccount);
  const rotate = useServerFn(rotateWebhookToken);
  const q = useQuery({ queryKey: ["courier-accounts"], queryFn: () => list() });
  const [edit, setEdit] = useState<Partial<Acc> & { courier: string } | null>(null);
  const reload = () => qc.invalidateQueries({ queryKey: ["courier-accounts"] });
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  async function submit() {
    if (!edit) return;
    try {
      await save({ data: {
        id: edit.id, courier: edit.courier as any, label: edit.label || COURIER_NAMES[edit.courier] || edit.courier,
        credentials: (edit.credentials ?? {}) as Record<string, string>,
        settings: { autoBookOnConfirm: !!edit.settings?.["autoBookOnConfirm"], requireConfirmation: edit.settings?.["requireConfirmation"] !== false },
        isActive: edit.isActive ?? true, isDefault: !!edit.isDefault,
      } });
      toast.success("Courier account saved"); setEdit(null); reload();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Save failed"); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader><DialogTitle>Courier Settings</DialogTitle><DialogDescription>Connect your courier accounts. Keys are stored securely and only admins can see this.</DialogDescription></DialogHeader>
        {!edit ? (
          <div className="space-y-2">
            {(q.data?.accounts ?? []).map((a) => (
              <div key={a.id} className="rounded-lg border border-border p-3 text-sm">
                <div className="flex items-center gap-2"><b>{a.label}</b><span className="text-xs text-muted-foreground">{COURIER_NAMES[a.courier]}</span>{a.isDefault ? <span className="rounded bg-primary/15 px-1.5 text-xs">Default</span> : null}{!a.isActive ? <span className="text-xs text-destructive">Off</span> : null}
                  <div className="ml-auto flex gap-1"><Button size="sm" variant="outline" onClick={() => setEdit({ ...a })}>Edit</Button><Button size="sm" variant="outline" aria-label="Delete" onClick={() => void del({ data: { id: a.id } }).then(reload)}><Trash2 className="size-4" /></Button></div>
                </div>
                {a.courier === "confirmflow" && a.webhookToken ? (
                  <div className="mt-2 space-y-1 rounded bg-muted p-2 text-xs">
                    <div>Webhook URL — give this to the ConfirmFlow developer:</div>
                    <div className="flex items-center gap-1"><code className="flex-1 break-all">{origin}/api/public/confirmflow/{a.webhookToken}</code>
                      <Button size="sm" variant="outline" aria-label="Copy webhook URL" onClick={() => { void navigator.clipboard.writeText(`${origin}/api/public/confirmflow/${a.webhookToken}`); toast.success("Copied"); }}><Copy className="size-3" /></Button>
                      <Button size="sm" variant="outline" aria-label="New webhook URL" title="Generate new URL" onClick={() => void rotate({ data: { id: a.id } }).then(reload)}><KeyRound className="size-3" /></Button></div>
                  </div>
                ) : null}
              </div>
            ))}
            <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-3">
              {Object.keys(COURIER_NAMES).map((c) => <Button key={c} variant="outline" size="sm" onClick={() => setEdit({ courier: c, label: COURIER_NAMES[c], credentials: {}, settings: { requireConfirmation: true }, isActive: true })}>+ {COURIER_NAMES[c]}</Button>)}
            </div>
            <ConfirmFlowDocs />
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1"><Label className="text-xs">Name</Label><Input value={edit.label ?? ""} onChange={(e) => setEdit({ ...edit, label: e.target.value })} /></div>
            {(COURIER_FIELDS[edit.courier] ?? []).map((fd) => (
              <div key={fd.key} className="space-y-1"><Label className="text-xs">{fd.label}</Label>
                <Input type={fd.secret ? "password" : "text"} value={(edit.credentials as any)?.[fd.key] ?? ""} onChange={(e) => setEdit({ ...edit, credentials: { ...(edit.credentials ?? {}), [fd.key]: e.target.value } })} />
                {fd.help ? <p className="text-xs text-muted-foreground">{fd.help}</p> : null}
              </div>
            ))}
            {edit.courier !== "confirmflow" ? <>
              <Toggle label="Ask customer to confirm before booking (default)" checked={edit.settings?.["requireConfirmation"] !== false} onChange={(v) => setEdit({ ...edit, settings: { ...(edit.settings ?? {}), requireConfirmation: v } })} />
              {edit.courier !== "manual" ? <Toggle label="Book automatically when customer confirms" checked={!!edit.settings?.["autoBookOnConfirm"]} onChange={(v) => setEdit({ ...edit, settings: { ...(edit.settings ?? {}), autoBookOnConfirm: v } })} /> : null}
            </> : null}
            <Toggle label="Default courier" checked={!!edit.isDefault} onChange={(v) => setEdit({ ...edit, isDefault: v })} />
            <Toggle label="Active" checked={edit.isActive ?? true} onChange={(v) => setEdit({ ...edit, isActive: v })} />
            <div className="flex gap-2"><Button variant="outline" onClick={() => setEdit(null)}>Back</Button><Button className="flex-1" onClick={() => void submit()}>Save</Button></div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-2.5 text-sm"><span>{label}</span><Switch checked={checked} onCheckedChange={onChange} /></label>;
}

function ConfirmFlowDocs() {
  return (
    <details className="rounded-lg border border-border p-3 text-xs">
      <summary className="cursor-pointer font-medium">ConfirmFlow developer documentation</summary>
      <div className="mt-2 space-y-2">
        <p><b>1. Webhook (ConfirmFlow → HB POS):</b> POST JSON to the Webhook URL above. Fields (any of these names work):</p>
        <pre className="overflow-x-auto rounded bg-muted p-2">{`{
  "order_ref": "INV-00054",        // HB POS invoice number (required)
  "status": "confirmed",           // confirmed | cancelled | booked | in_transit | delivered | returned
  "tracking_number": "CN123456",   // optional
  "courier": "PostEx"              // optional
}`}</pre>
        <p>Optional security: if a Webhook secret is saved, send header <code>X-Signature</code> = hex HMAC-SHA256(secret, raw body). Reply is <code>{`{"ok":true}`}</code>.</p>
        <p><b>2. Order push (HB POS → ConfirmFlow):</b> if an "order API URL" is saved, every new ConfirmFlow shipment is POSTed there with header <code>Authorization: Bearer &lt;API key&gt;</code>:</p>
        <pre className="overflow-x-auto rounded bg-muted p-2">{`{ "order_ref", "customer_name", "customer_phone", "address",
  "city", "cod_amount", "weight_kg", "pieces", "items", "remarks" }`}</pre>
      </div>
    </details>
  );
}
