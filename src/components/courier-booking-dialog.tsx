import { publicOrigin } from "@/lib/test-site";
import { useEffect, useMemo, useState } from "react";
import { openWhatsApp } from "@/lib/whatsapp-open";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { createShipment, listCourierAccounts, listShipments, fetchPostexOptions } from "@/lib/courier.functions";
import { confirmMessage, COURIER_NAMES, STATUS_LABEL } from "@/lib/courier-ui";
import { duplicateShipmentError, shipmentFieldErrors } from "@/lib/shipment-rules";
import { rs } from "@/components/pos-subnav";

export interface BookSource {
  /** null = manual order that does not come from a POS invoice. */
  saleId: string | null;
  docNumber: string;
  name: string;
  phone: string;
  address: string;
  city: string;
  cod: number;
  items: string;
  postalCode?: string;
  weightKg?: number;
  pieces?: number;
  shippingCharges?: number;
}

export function CourierBookingDialog({ source, business, onClose, accountId, provider }: { source: BookSource; business: string; onClose: () => void; /** Preselected courier account (the firm's shipping method). */ accountId?: string; provider?: "postex" | "other" }) {
  const qc = useQueryClient();
  const list = useServerFn(listCourierAccounts);
  const listShip = useServerFn(listShipments);
  const create = useServerFn(createShipment);
  const accQ = useQuery({ queryKey: ["courier-accounts"], queryFn: () => list() });
  const existingQ = useQuery({
    queryKey: ["shipments", "for-sale", source.saleId],
    queryFn: () => listShip({ data: { saleId: source.saleId!, pageSize: 50 } }),
    enabled: !!source.saleId,
  });
  const existing = (existingQ.data?.shipments ?? []) as { status: string; doc_number: string; tracking_number: string | null; additional_parcel: boolean; courier: string }[];
  const accounts = (accQ.data?.accounts ?? []).filter((a) => a.isActive && (!provider || (provider === "postex" ? a.courier === "postex" : a.courier !== "postex")));
  const manual = !source.saleId;
  // One key per dialog: repeated clicks or a retry after a slow network can never create two shipments.
  const [idemKey] = useState(() => crypto.randomUUID());
  const [f, setF] = useState({
    docNumber: source.docNumber, name: source.name, phone: source.phone, address: source.address, city: source.city,
    cod: String(source.cod), items: source.items, cityCode: "", postalCode: source.postalCode ?? "",
    weightKg: String(source.weightKg ?? 0.5), pieces: String(source.pieces ?? 1), shippingCharges: String(source.shippingCharges ?? 0),
    lengthCm: "", widthCm: "", heightCm: "", remarks: "", accountId: "", requireConfirmation: true, additionalParcel: false,
  });
  const set = (k: keyof typeof f, v: unknown) => setF((p) => ({ ...p, [k]: v }));
  const [step, setStep] = useState<"edit" | "preview">("edit");
  const [busy, setBusy] = useState(false);
  const acc = accounts.find((a) => a.id === f.accountId);
  const getOptions = useServerFn(fetchPostexOptions);
  const optionsQ = useQuery({ queryKey: ["postex-options", acc?.id], queryFn: () => acc ? getOptions({ data: { id: acc.id } }) : Promise.reject(new Error("Select PostEx")), enabled: acc?.courier === "postex", staleTime: 300000 });

  useEffect(() => {
    if (!f.accountId && accounts.length) {
      const d = accounts.find((a) => a.id === accountId) ?? accounts.find((a) => a.isDefault) ?? accounts[0];
      if (!d) return;
      setF((p) => ({ ...p, accountId: d.id, requireConfirmation: d.courier === "confirmflow" ? false : d.settings["requireConfirmation"] !== false }));
    }
  }, [accounts, f.accountId]);

  const num = (v: string) => Number(String(v).replace(/,/g, ""));
  const confirmFirst = acc?.courier !== "confirmflow" && f.requireConfirmation;
  const errors = useMemo(() => {
    const e = acc ? shipmentFieldErrors(acc.courier, { name: f.name, phone: f.phone, address: f.address, city: f.city, cityCode: f.cityCode, weightKg: num(f.weightKg), pieces: num(f.pieces), cod: num(f.cod) }) : ["Choose a courier account"];
    if (manual && !f.docNumber.trim()) e.unshift("Order reference is required");
    const dup = duplicateShipmentError(existing, f.additionalParcel);
    if (dup) e.unshift(dup);
    return e;
  }, [acc, f, existing, manual]);

  async function submit() {
    if (!acc) return;
    setBusy(true);
    const opt = (v: string) => (num(v) > 0 ? num(v) : undefined);
    try {
      const r = await create({ data: {
        idempotencyKey: idemKey, saleId: source.saleId, docNumber: f.docNumber.trim(), accountId: acc.id, additionalParcel: f.additionalParcel,
        name: f.name, phone: f.phone, address: f.address, city: f.city, cityCode: f.cityCode || undefined, postalCode: f.postalCode || undefined,
        cod: num(f.cod) || 0, shippingCharges: num(f.shippingCharges) || 0, weightKg: num(f.weightKg) || 0.5,
        lengthCm: opt(f.lengthCm), widthCm: opt(f.widthCm), heightCm: opt(f.heightCm),
        pieces: Math.max(1, Math.round(num(f.pieces) || 1)), items: f.items, remarks: f.remarks || undefined,
        requireConfirmation: acc.courier === "confirmflow" ? false : f.requireConfirmation,
      } });
      qc.invalidateQueries({ queryKey: ["shipments"] });
      const s: any = r.shipment;
      if (r.duplicate) toast.info("This shipment was already saved");
      else if (r.bookError) toast.error(`Saved, but booking failed: ${r.bookError}`);
      else if (s?.tracking_number) toast.success(`Booked — tracking ${s.tracking_number}`);
      else toast.success("Shipment saved");
      if (s?.confirmation === "pending" && !r.duplicate) {
        const link = `${publicOrigin()}/confirm/${s.confirm_token}`;
        const msg = confirmMessage(business, s.doc_number, f.name, num(f.cod) || 0, link);
        // Booking finished after a wait, so WhatsApp opens from a fresh tap (browsers block app launch without one).
        toast("Send the confirmation link on WhatsApp", { duration: 20000, action: { label: "Open WhatsApp", onClick: () => openWhatsApp(f.phone, msg) } });
      }
      onClose();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save"); setStep("edit"); } finally { setBusy(false); }
  }

  const field = (k: keyof typeof f, label: string, props: Record<string, unknown> = {}) => (
    <div className="space-y-1"><Label className="text-xs">{label}</Label><Input value={String(f[k] ?? "")} onChange={(e) => set(k, e.target.value)} {...props} /></div>
  );
  const actionLabel = confirmFirst ? "Save & send confirmation" : acc?.courier === "manual" ? "Save shipment" : acc?.courier === "confirmflow" ? "Send to ConfirmFlow" : "Book now";

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{manual ? "New manual shipment" : `Create shipment — ${source.docNumber}`}</DialogTitle>
          <DialogDescription>{manual ? "For orders that did not come from a POS invoice." : "Shipment details can be changed here; the invoice itself is not changed."}</DialogDescription>
        </DialogHeader>
        {accQ.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : accounts.length === 0 ? (
          <p className="rounded-lg bg-muted p-3 text-sm">No courier account yet. Open <b>Shipments → Courier Settings</b> and add PostEx, Trax, Leopards, Manual or ConfirmFlow.</p>
        ) : step === "edit" ? (
          <div className="space-y-3">
            {existing.length ? (
              <div className="rounded-lg border border-border bg-muted p-3 text-xs">
                <div className="mb-1 font-semibold">Existing shipments for this invoice</div>
                {existing.map((s, i) => <div key={i}>{COURIER_NAMES[s.courier] ?? s.courier} · {STATUS_LABEL[s.status] ?? s.status}{s.tracking_number ? ` · #${s.tracking_number}` : ""}{s.additional_parcel ? " · additional parcel" : ""}</div>)}
                <label className="mt-2 flex items-center justify-between gap-2"><span>Additional parcel (send another shipment for this invoice)</span><Switch checked={f.additionalParcel} onCheckedChange={(v) => set("additionalParcel", v)} /></label>
              </div>
            ) : null}
            <div className="space-y-1"><Label className="text-xs">Courier account</Label>
              <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={f.accountId} onChange={(e) => { const next = accounts.find((a) => a.id === e.target.value); setF((p) => ({ ...p, accountId: e.target.value, requireConfirmation: next?.courier === "confirmflow" ? false : next?.settings["requireConfirmation"] !== false })); }}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.label} ({COURIER_NAMES[a.courier] ?? a.courier}){a.isDefault ? " — default" : ""}</option>)}
              </select>
            </div>
            {manual ? field("docNumber", "Order reference") : null}
            <div className="grid grid-cols-2 gap-2">{field("name", "Customer name")}{field("phone", "Phone", { inputMode: "tel" })}</div>
            {field("address", "Address")}
            <div className="grid grid-cols-2 gap-2">{field("city", "City", { list: acc?.courier === "postex" ? "postex-delivery-cities" : undefined })}{field("postalCode", "Postal code")}{acc && (acc.courier === "trax" || acc.courier === "leopards") ? field("cityCode", "City ID") : null}</div>
            {acc?.courier === "postex" ? <><datalist id="postex-delivery-cities">{(optionsQ.data?.cities ?? []).map((city) => <option key={city} value={city} />)}</datalist>{optionsQ.isError ? <p className="text-xs text-destructive">PostEx cities could not be loaded. Check the connection in PostEx Settings.</p> : null}<div className="text-xs text-muted-foreground">PostEx order type: {acc.credentialSettings["orderType"] || "Account default"}</div></> : null}
            <div className="grid grid-cols-3 gap-2">{field("cod", "COD amount", { inputMode: "decimal" })}{field("shippingCharges", "Shipping charges", { inputMode: "decimal" })}{field("pieces", "Pieces", { inputMode: "numeric" })}</div>
            <div className="grid grid-cols-4 gap-2">{field("weightKg", "Weight kg", { inputMode: "decimal" })}{field("lengthCm", "L cm", { inputMode: "decimal" })}{field("widthCm", "W cm", { inputMode: "decimal" })}{field("heightCm", "H cm", { inputMode: "decimal" })}</div>
            <div className="space-y-1"><Label className="text-xs">Parcel description</Label><textarea className="min-h-16 w-full rounded-md border border-input bg-background p-2 text-sm" value={f.items} onChange={(e) => set("items", e.target.value)} maxLength={600} /></div>
            {field("remarks", "Remarks (optional)")}
            {acc && acc.courier !== "confirmflow" ? (
              <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm">
                <span><b>Ask customer to confirm first</b><br /><span className="text-muted-foreground">Sends a WhatsApp confirm/cancel link; booking happens after they confirm.</span></span>
                <Switch checked={f.requireConfirmation} onCheckedChange={(v) => set("requireConfirmation", v)} />
              </label>
            ) : acc ? <p className="rounded-lg bg-muted p-3 text-xs">ConfirmFlow will confirm with the customer and send back status and tracking automatically.</p> : null}
            {errors.length ? <ul className="space-y-0.5 rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">{errors.map((e) => <li key={e} className="flex gap-1"><AlertTriangle className="mt-0.5 size-3 shrink-0" />{e}</li>)}</ul> : null}
            <Button className="w-full" disabled={errors.length > 0 || existingQ.isLoading} onClick={() => setStep("preview")}>Review booking</Button>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="rounded-lg border border-border p-3">
              <Row k="Courier" v={`${acc?.label} (${COURIER_NAMES[acc?.courier ?? ""] ?? acc?.courier})`} />
              <Row k="Reference" v={`${f.docNumber}${f.additionalParcel ? " · additional parcel" : ""}`} />
              <Row k="Customer" v={`${f.name} · ${f.phone}`} />
              <Row k="Address" v={`${f.address}, ${f.city}${f.postalCode ? ` ${f.postalCode}` : ""}${f.cityCode ? ` (city ID ${f.cityCode})` : ""}`} />
              <Row k="COD" v={rs(num(f.cod) || 0)} />
              <Row k="Shipping charges" v={rs(num(f.shippingCharges) || 0)} />
              <Row k="Parcel" v={`${f.pieces} pc · ${f.weightKg} kg${f.lengthCm && f.widthCm && f.heightCm ? ` · ${f.lengthCm}×${f.widthCm}×${f.heightCm} cm` : ""}`} />
              <Row k="Items" v={f.items || "—"} />
              <Row k="Next step" v={confirmFirst ? "Customer confirms first, then booking" : acc?.courier === "manual" ? "Saved only — enter tracking later" : acc?.courier === "confirmflow" ? "Sent to ConfirmFlow" : "Booked with the courier now"} />
            </div>
            <div className="flex gap-2"><Button variant="outline" disabled={busy} onClick={() => setStep("edit")}>Back</Button><Button className="flex-1" disabled={busy} onClick={() => void submit()}>{busy ? "Saving…" : actionLabel}</Button></div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex gap-3 border-b border-border py-1 last:border-0"><span className="w-28 shrink-0 text-muted-foreground">{k}</span><span className="min-w-0 whitespace-pre-wrap break-words font-medium">{v}</span></div>;
}
