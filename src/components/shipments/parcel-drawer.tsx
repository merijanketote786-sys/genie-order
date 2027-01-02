// One parcel: its details, what can be done now, notes, and its full history.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Copy, FileText, MessageCircle, Pencil, Phone, Printer, RefreshCw, Send, Truck, XCircle } from "lucide-react";
import { toast } from "sonner";
import { rs } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { bookShipmentNow, cancelShipmentNow, getShipmentDetail, requestCourierPickup, trackShipmentNow, updateShipment } from "@/lib/courier.functions";
import { getCourierLabels, receiveReturn } from "@/lib/courier-crm.functions";
import { confirmMessage, STATUS_LABEL } from "@/lib/courier-ui";
import { pf } from "@/lib/plan-gate";
import { publicOrigin } from "@/lib/test-site";
import { openWhatsApp } from "@/lib/whatsapp-open";
import { useCrm } from "./crm-context";
import { EditParcel } from "./edit-parcel";
import { FollowUpForm } from "./follow-up-form";
import { accountName, errText, Failed, field, fmtTime, Loading, openLabel, Row, savePdf, statusText } from "./parts";

export const trackingMessage = (business: string, r: { doc_number: string; consignee_name: string; tracking_number?: string | null; confirm_token: string }, courier: string) =>
  `Assalam o Alaikum ${r.consignee_name},\nYour order ${r.doc_number} from ${business} has been sent with ${courier}.${r.tracking_number ? `\nTracking number: ${r.tracking_number}` : ""}\n\nSee where your parcel is:\n${publicOrigin()}/track/${r.confirm_token}`;
const copy = (t: string) => void navigator.clipboard?.writeText(t).then(() => toast.success("Copied"), () => toast.error("Copy failed"));

export function ParcelDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const crm = useCrm();
  const get = useServerFn(getShipmentDetail), book = useServerFn(bookShipmentNow), track = useServerFn(trackShipmentNow), update = useServerFn(updateShipment), cancel = useServerFn(cancelShipmentNow);
  const pickup = useServerFn(requestCourierPickup), labels = useServerFn(getCourierLabels), receive = useServerFn(receiveReturn);
  const q = useQuery({ queryKey: ["shipment-detail", id], queryFn: () => get({ data: { id } }) });
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const r = q.data?.shipment;
  const acc = crm.accounts.find((a) => a.id === r?.account_id);
  const who = r ? accountName(acc, r.courier) : "";
  const cap = acc?.capabilities;

  async function act(ok: string | ((x: any) => string), f: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    try { const x = await f(); toast.success(typeof ok === "string" ? ok : ok(x)); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); crm.refresh(); }
  }
  const history = (q.data?.events.length ? q.data.events.map((e: any) => ({ at: e.created_at, status: e.status, note: e.note, by: e.actor })) : [...(Array.isArray(r?.history) ? r.history : [])].reverse()) as { at: string; status: string; note?: string; by?: string }[];
  const open = r && !["cancelled", "delivered", "returned"].includes(r.status);
  const canBook = r && !r.tracking_number && r.courier !== "manual" && r.confirmation !== "pending" && r.status !== "cancelled" && (!cap || cap.book === "available");

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="ship-drawer">
        <div className="ship-drawer-head">
          <Button size="sm" variant="outline" onClick={onClose} aria-label="Back to the list"><ArrowLeft className="size-4" /> Back</Button>
          <DialogHeader className="min-w-0 flex-1 text-left"><DialogTitle className="truncate">{r ? r.doc_number : "Parcel"}</DialogTitle><DialogDescription className="truncate">{r ? `${who} · ${statusText(r)}` : "Loading…"}</DialogDescription></DialogHeader>
        </div>
        {!r ? q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : <Loading /> : (
          <div className="space-y-4 text-sm">
            {r.booking_uncertain && !r.tracking_number ? (
              <div role="alert" className="space-y-2 rounded-xl border border-destructive/50 bg-destructive/5 p-3">
                <p><b>This parcel may already be booked.</b> The courier did not answer clearly. Look for {r.doc_number} on the {who} portal first, so the customer does not get two parcels.</p>
                <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => setTyped("")}>It is there: enter tracking no.</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => void act("Booked", () => book({ data: { id: r.id, checkedPortal: true } }))}>Not there, book again</Button></div>
              </div>
            ) : r.last_error && !r.tracking_number ? <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-destructive"><b>Not booked:</b> {r.last_error}</p> : null}

            <div className="flex flex-wrap gap-1.5">
              {r.confirmation === "pending" ? <>
                <Button data-pf={pf("courier", "Customer order confirmation")} size="sm" onClick={() => openWhatsApp(r.consignee_phone, confirmMessage(crm.business, r.doc_number, r.consignee_name, Number(r.cod_amount), `${publicOrigin()}/confirm/${r.confirm_token}`))}><MessageCircle className="size-4" /> Ask on WhatsApp</Button>
                <Button data-pf={pf("courier", "Customer order confirmation")} size="sm" variant="outline" onClick={() => copy(`${publicOrigin()}/confirm/${r.confirm_token}`)}><Copy className="size-4" /> Copy link</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void act("Marked confirmed", () => update({ data: { id: r.id, action: "confirm" } }))}>Customer said yes</Button>
                <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={() => void act("Order cancelled", () => update({ data: { id: r.id, action: "cancel" } }))}>Customer said no</Button>
              </> : null}
              {canBook && !r.booking_uncertain ? <Button data-pf={pf("courier", "Shipment booking")} size="sm" disabled={busy} onClick={() => void act((x) => `Booked. Tracking ${x?.shipment?.tracking_number ?? ""}`, () => book({ data: { id: r.id } }))}><Send className="size-4" /> {busy ? "Please wait…" : "Book now"}</Button> : null}
              {r.tracking_number && open && cap?.track === "available" ? <Button data-pf={pf("courier", "Shipment tracking")} size="sm" variant="outline" disabled={busy} onClick={() => void act("Status updated", () => track({ data: { id: r.id } }))}><RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} /> Track</Button> : null}
              {r.tracking_number && (cap?.label === "available" || r.label_url) ? <Button data-pf={r.courier === "postex" ? pf("courier", "PostEx airway bills") : undefined} size="sm" variant="outline" disabled={busy} onClick={() => void act("Label ready", async () => openLabel(await labels({ data: { ids: [r.id] } }), `label-${r.tracking_number}.pdf`))}><FileText className="size-4" /> Courier label</Button> : null}
              <Button size="sm" variant="outline" onClick={() => void crm.shopLabels([r.id])}><Printer className="size-4" /> Shop label</Button>
              {r.tracking_number && r.courier === "postex" && open && (!r.pickup_requested_at || /un-?booked/i.test(r.courier_status ?? "")) ? <Button data-pf={pf("courier", "PostEx pickup / cancellation")} size="sm" variant="outline" disabled={busy} onClick={() => void act("Pickup requested. Load sheet downloaded.", async () => savePdf((await pickup({ data: { ids: [r.id] } })).pdf, `postex-load-sheet-${r.tracking_number}.pdf`))}><Truck className="size-4" /> Request pickup</Button> : null}
              {r.tracking_number && r.status !== "cancelled" ? <Button data-pf={pf("courier", "Shipment tracking")} size="sm" variant="outline" onClick={() => openWhatsApp(r.consignee_phone, trackingMessage(crm.business, r, who))}><MessageCircle className="size-4" /> Send tracking</Button> : null}
              <Button size="sm" variant="outline" asChild><a href={`tel:${r.consignee_phone}`}><Phone className="size-4" /> Call</a></Button>
              {!r.tracking_number && r.status !== "cancelled" && !r.booking_uncertain ? <Button data-pf={pf("courier", "Shipment tracking")} size="sm" variant="outline" onClick={() => setTyped(typed === null ? "" : null)}>Enter tracking no.</Button> : null}
              {!r.tracking_number && r.status !== "cancelled" && !r.booking_uncertain ? <Button data-pf={pf("courier", "Shipment booking")} size="sm" variant="outline" aria-expanded={edit} onClick={() => setEdit(!edit)}><Pencil className="size-4" /> Change details</Button> : null}
              {["returning", "returned"].includes(r.status) && !r.return_received_at ? <Button data-pf={pf("courier", "Courier returns")} size="sm" disabled={busy} onClick={() => void act("Return received", () => receive({ data: { id: r.id } }))}>Received back in shop</Button> : null}
              {open && r.confirmation !== "pending" ? <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={() => {
                const msg = !r.tracking_number ? `Cancel ${r.doc_number}?` : cap?.cancel === "available" ? `Cancel ${r.doc_number} at ${who}? Couriers allow this only before pickup.` : `Mark ${r.doc_number} cancelled? Also cancel it on the courier's portal.`;
                if (window.confirm(msg)) void act((x) => x?.note ?? "Cancelled", () => cancel({ data: { id: r.id } }));
              }}><XCircle className="size-4" /> Cancel parcel</Button> : null}
            </div>

            {edit && !r.tracking_number ? <EditParcel key={r.updated_at} r={r} onCancel={() => setEdit(false)} onDone={() => { setEdit(false); crm.refresh(); }} /> : null}
            {typed !== null ? <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) void act("Tracking saved", async () => { await update({ data: { id: r.id, action: "set_tracking", tracking: typed.trim() } }); setTyped(null); }); }}><input autoFocus className={field} aria-label="Tracking number" placeholder="Tracking number from the courier" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={60} /><Button type="submit" disabled={busy || !typed.trim()}>Save</Button></form> : null}

            <div className="rounded-xl border border-border bg-card px-3 py-1">
              <Row k="Customer" v={`${r.consignee_name}\n${r.consignee_phone}`} />
              <Row k="Address" v={`${r.consignee_address}, ${r.city}${r.postal_code ? ` ${r.postal_code}` : ""}`} />
              <Row k="COD" v={<b>{rs(Number(r.cod_amount))}</b>} />
              <Row k="Tracking" v={r.tracking_number ? <span className="inline-flex items-center gap-1 font-mono">{r.tracking_number}<button type="button" aria-label="Copy tracking number" className="cursor-pointer p-1 text-muted-foreground hover:text-foreground" onClick={() => copy(r.tracking_number)}><Copy className="size-3.5" /></button></span> : "Not booked"} />
              {r.consignment_number && r.consignment_number !== r.tracking_number ? <Row k="Consignment" v={r.consignment_number} /> : null}
              {r.tracking_url && /^https:\/\//i.test(r.tracking_url) ? <Row k="Courier page" v={<a className="underline" href={r.tracking_url} target="_blank" rel="noopener noreferrer">Open tracking page</a>} /> : null}
              <Row k="Status" v={`${STATUS_LABEL[r.status] ?? r.status}${r.courier_status ? `\nCourier says: ${r.courier_status}` : ""}${r.attempt_count ? `\nDelivery tried ${r.attempt_count} time${r.attempt_count > 1 ? "s" : ""}` : ""}`} />
              <Row k="Parcel" v={`${r.pieces} pc · ${Number(r.weight_kg)} kg${r.length_cm ? ` · ${r.length_cm}×${r.width_cm}×${r.height_cm} cm` : ""}`} />
              <Row k="Items" v={r.item_summary || "—"} />
              {r.remarks ? <Row k="Remarks" v={r.remarks} /> : null}
              <Row k="Invoice" v={r.sale ? `${r.sale.doc_number} · ${r.sale.payment_status} · balance ${rs(Number(r.sale.balance))}` : "No invoice"} />
              {r.booked_at ? <Row k="Booked" v={fmtTime(r.booked_at)} /> : null}
              {r.pickup_requested_at ? <Row k="Pickup asked" v={fmtTime(r.pickup_requested_at)} /> : null}
              {r.delivered_at ? <Row k="Delivered" v={fmtTime(r.delivered_at)} /> : null}
              {r.return_received_at ? <Row k="Back in shop" v={`${fmtTime(r.return_received_at)}${r.return_note ? `\n${r.return_note}` : ""}`} /> : null}
              {r.settlement_id ? <Row k="Courier paid" v={`${rs(Number(r.cod_received))} COD, ${rs(Number(r.courier_charge ?? 0) + Number(r.courier_tax ?? 0))} charges`} /> : null}
              {r.last_tracked_at ? <Row k="Last checked" v={fmtTime(r.last_tracked_at)} /> : null}
            </div>

            <div data-pf={pf("courier", "Delivery follow-up")}><FollowUpForm key={`${r.staff_note}${r.follow_up_on}`} row={r} onSaved={crm.refresh} /></div>

            {(r.tracking_number || r.courier === "manual") && !r.settlement_id && r.status !== "cancelled" ? (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">Change the status by hand
                <select className={`${field} max-w-48`} value="" disabled={busy} onChange={(e) => { const status = e.target.value as "delivered"; if (status) void act("Status changed", () => update({ data: { id: r.id, action: "set_status", status } })); }}><option value="">Choose…</option>{["booked", "in_transit", "out_for_delivery", "attempted", "delivered", "returning", "returned"].filter((s) => s !== r.status).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
              </label>
            ) : null}

            <section data-pf={pf("courier", "Shipment activity history")} aria-label="History">
              <h3 className="mb-2 font-semibold">History</h3>
              {history.length ? <ol className="space-y-2 border-l border-border pl-3">{history.map((h, i) => <li key={i} className="text-xs"><div className="font-medium">{STATUS_LABEL[h.status] ?? h.status}{h.by ? <span className="font-normal text-muted-foreground"> · {h.by}</span> : null}</div><div className="text-muted-foreground [overflow-wrap:anywhere]">{fmtTime(h.at)}{h.note ? ` · ${h.note}` : ""}</div></li>)}</ol> : <p className="text-xs text-muted-foreground">Nothing yet.</p>}
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
