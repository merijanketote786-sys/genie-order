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
import { createShipment, listCourierAccounts, listShipments } from "@/lib/courier.functions";
import { getCourierCities, getCourierRate, getCustomerHistory } from "@/lib/courier-crm.functions";
import { accountForCity, isCrmCourier, localPhone, matchCity, similarCities } from "@/lib/courier-crm";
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

export function CourierBookingDialog({ source, business, onClose, accountId }: { source: BookSource; business: string; onClose: () => void; /** Preselected courier account (the firm's shipping method). */ accountId?: string }) {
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
  const accounts = (accQ.data?.accounts ?? []).filter((a) => a.isActive && isCrmCourier(a.courier));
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
  // City names and codes come from the courier itself, so a parcel is never booked to a city it does not serve.
  const getCities = useServerFn(getCourierCities);
  const hasCities = !!acc && !["manual", "custom"].includes(acc.courier);
  const citiesQ = useQuery({ queryKey: ["courier-cities", acc?.id], queryFn: () => getCities({ data: { accountId: acc!.id } }), enabled: hasCities, staleTime: 3_600_000, retry: false });
  const cities = citiesQ.data?.cities ?? [];
  const hit = matchCity(cities, f.city);
  const close = cities.length && !hit ? similarCities(cities, f.city) : [];
  const phone = localPhone(f.phone);
  const getHistory = useServerFn(getCustomerHistory);
  const histQ = useQuery({ queryKey: ["courier-customer", phone], queryFn: () => getHistory({ data: { phone } }), enabled: phone.length >= 10, staleTime: 60_000 });
  const getRate = useServerFn(getCourierRate);
  const [rateText, setRateText] = useState<string | null>(null);

  // Until the user picks a courier, the city rule decides (Courier CRM > Settings).
  const [picked, setPicked] = useState(!!accountId);
  const choose = (id: string) => { const next = accounts.find((a) => a.id === id); setRateText(null); setF((p) => ({ ...p, accountId: id, cityCode: "", requireConfirmation: next?.settings["requireConfirmation"] !== false })); };
  useEffect(() => {
    if (!accounts.length) return;
    const d = picked && accountId ? accounts.find((a) => a.id === accountId) ?? accountForCity(accounts, f.city) : picked ? null : accountForCity(accounts, f.city);
    if (d && d.id !== f.accountId && (!picked || !f.accountId)) choose(d.id);
  }, [accQ.data, f.city, picked]);

  const num = (v: string) => Number(String(v).replace(/,/g, ""));
  const confirmFirst = f.requireConfirmation;
  const errors = useMemo(() => {
    const e = acc ? shipmentFieldErrors(acc.courier, { name: f.name, phone: f.phone, address: f.address, city: f.city, cityCode: hit?.code ?? "", weightKg: num(f.weightKg), pieces: num(f.pieces), cod: num(f.cod) }) : ["Choose a courier account"];
    if (manual && !f.docNumber.trim()) e.unshift("Order reference is required");
    if (acc && citiesQ.data?.needsCode && cities.length && f.city.trim() && !hit) e.push(`${COURIER_NAMES[acc.courier]} has no city "${f.city}". Choose a city from its list.`);
    const dup = duplicateShipmentError(existing, f.additionalParcel);
    if (dup) e.unshift(dup);
    return e;
  }, [acc, f, existing, manual, citiesQ.data]);

  async function submit() {
    if (!acc) return;
    setBusy(true);
    const opt = (v: string) => (num(v) > 0 ? num(v) : undefined);
    try {
      const r = await create({ data: {
        idempotencyKey: idemKey, saleId: source.saleId, docNumber: f.docNumber.trim(), accountId: acc.id, additionalParcel: f.additionalParcel,
        name: f.name, phone: f.phone, address: f.address, city: hit?.name ?? f.city, cityCode: hit?.code || undefined, postalCode: f.postalCode || undefined,
        cod: num(f.cod) || 0, shippingCharges: num(f.shippingCharges) || 0, weightKg: num(f.weightKg) || 0.5,
        lengthCm: opt(f.lengthCm), widthCm: opt(f.widthCm), heightCm: opt(f.heightCm),
        pieces: Math.max(1, Math.round(num(f.pieces) || 1)), items: f.items, remarks: f.remarks || undefined,
        requireConfirmation: f.requireConfirmation,
      } });
      for (const k of ["shipments", "crm"]) void qc.invalidateQueries({ queryKey: [k] });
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
    <div className="space-y-1"><Label className="text-xs" htmlFor={`book-${k}`}>{label}</Label><Input id={`book-${k}`} value={String(f[k] ?? "")} onChange={(e) => set(k, e.target.value)} {...props} /></div>
  );
  const actionLabel = confirmFirst ? "Save & send confirmation" : acc?.courier === "manual" ? "Save shipment" : "Book now";

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] w-[min(34rem,calc(100%-2rem))] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{manual ? "New manual shipment" : `Create shipment — ${source.docNumber}`}</DialogTitle>
          <DialogDescription>{manual ? "For orders that did not come from a POS invoice." : "Shipment details can be changed here; the invoice itself is not changed."}</DialogDescription>
        </DialogHeader>
        {accQ.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : accounts.length === 0 ? (
          <p className="rounded-lg bg-muted p-3 text-sm">No courier connected yet. Open <b>Shipments → Courier CRM → Couriers</b> and connect one. A courier without an API can be added as “Other courier (by hand)”.</p>
        ) : step === "edit" ? (
          <div className="space-y-3">
            {existing.length ? (
              <div className="rounded-lg border border-border bg-muted p-3 text-xs">
                <div className="mb-1 font-semibold">Existing shipments for this invoice</div>
                {existing.map((s, i) => <div key={i}>{COURIER_NAMES[s.courier] ?? s.courier} · {STATUS_LABEL[s.status] ?? s.status}{s.tracking_number ? ` · #${s.tracking_number}` : ""}{s.additional_parcel ? " · additional parcel" : ""}</div>)}
                <label className="mt-2 flex items-center justify-between gap-2"><span>Additional parcel (send another shipment for this invoice)</span><Switch checked={f.additionalParcel} onCheckedChange={(v) => set("additionalParcel", v)} /></label>
              </div>
            ) : null}
            <div className="space-y-1"><Label className="text-xs" htmlFor="book-courier">Courier</Label>
              <select id="book-courier" className="h-10 w-full rounded-md border border-input bg-background px-3 text-base sm:text-sm" value={f.accountId} onChange={(e) => { setPicked(true); choose(e.target.value); }}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.label} ({COURIER_NAMES[a.courier] ?? a.courier})</option>)}
              </select>
            </div>
            {manual ? field("docNumber", "Order reference") : null}
            <div className="grid grid-cols-2 gap-2">{field("name", "Customer name")}{field("phone", "Phone", { inputMode: "tel" })}</div>
            {field("address", "Address")}
            {histQ.data?.address && !f.address.trim() ? <button type="button" className="w-full rounded-lg border border-border bg-muted p-2 text-left text-xs [overflow-wrap:anywhere]" onClick={() => setF((x) => ({ ...x, address: histQ.data!.address, city: x.city.trim() || histQ.data!.city }))}><b>Use the saved address:</b> {[histQ.data.address, histQ.data.city].filter(Boolean).join(", ")}</button> : null}
            {histQ.data && histQ.data.risk !== "new" ? <p className={`rounded-lg p-2 text-xs ${histQ.data.risk === "good" ? "bg-success/15" : histQ.data.risk === "risky" ? "bg-destructive/10 text-destructive" : "bg-warning/35"}`}><b>{histQ.data.risk === "good" ? "Good customer" : histQ.data.risk === "risky" ? "Returns often: take an advance first" : "Be careful"}</b>: {histQ.data.delivered} delivered, {histQ.data.returned} returned{histQ.data.open ? `, ${histQ.data.open} on the way` : ""}.</p> : null}
            <div className="grid grid-cols-2 gap-2">{field("city", "City", { list: cities.length ? "courier-cities" : undefined, autoComplete: "off" })}{field("postalCode", "Postal code")}</div>
            {cities.length ? <datalist id="courier-cities">{cities.map((c) => <option key={`${c.code}${c.name}`} value={c.name} />)}</datalist> : null}
            {citiesQ.isError ? <p className="text-xs text-destructive">The courier's city list could not be loaded: {citiesQ.error instanceof Error ? citiesQ.error.message : "unknown reason"}</p> : null}
            {cities.length && f.city.trim() && !hit ? <div className="flex flex-wrap items-center gap-1.5 text-xs"><span>“{f.city}” is not in this courier's list.</span>{close.map((c) => <button key={c} type="button" className="cursor-pointer rounded-full border border-primary px-2 py-1 font-semibold" onClick={() => set("city", c)}>{c}</button>)}</div> : null}
            {acc?.capabilities.rates === "available" ? <div className="flex items-center gap-2 text-xs"><Button type="button" size="sm" variant="outline" disabled={!f.city.trim()} onClick={() => { setRateText("Checking…"); getRate({ data: { accountId: acc.id, city: f.city, weightKg: num(f.weightKg) || 0.5, cod: num(f.cod) || 0, pieces: Math.max(1, Math.round(num(f.pieces) || 1)) } }).then((x) => setRateText(`Courier charge: ${rs(Number(x.amount))}`)).catch((e) => setRateText(e instanceof Error ? e.message : "Could not get the rate")); }}>Check courier charge</Button><span>{rateText}</span></div> : null}
            <div className="grid grid-cols-3 gap-2">{field("cod", "COD amount", { inputMode: "decimal" })}{field("shippingCharges", "Shipping charges", { inputMode: "decimal" })}{field("pieces", "Pieces", { inputMode: "numeric" })}</div>
            <div className="grid grid-cols-4 gap-2">{field("weightKg", "Weight kg", { inputMode: "decimal" })}{field("lengthCm", "L cm", { inputMode: "decimal" })}{field("widthCm", "W cm", { inputMode: "decimal" })}{field("heightCm", "H cm", { inputMode: "decimal" })}</div>
            <div className="space-y-1"><Label className="text-xs" htmlFor="book-items">Parcel description</Label><textarea id="book-items" className="min-h-16 w-full rounded-md border border-input bg-background p-2 text-sm" value={f.items} onChange={(e) => set("items", e.target.value)} maxLength={600} /></div>
            {field("remarks", "Remarks (optional)")}
            {acc ? (
              <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm">
                <span><b>Ask customer to confirm first</b><br /><span className="text-muted-foreground">Sends a WhatsApp confirm/cancel link; booking happens after they confirm.</span></span>
                <Switch checked={f.requireConfirmation} onCheckedChange={(v) => set("requireConfirmation", v)} />
              </label>
            ) : null}
            {errors.length ? <ul className="space-y-0.5 rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">{errors.map((e) => <li key={e} className="flex gap-1"><AlertTriangle className="mt-0.5 size-3 shrink-0" />{e}</li>)}</ul> : null}
            <Button className="w-full" disabled={errors.length > 0 || existingQ.isLoading} onClick={() => setStep("preview")}>Review booking</Button>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="rounded-lg border border-border p-3">
              <Row k="Courier" v={`${acc?.label} (${COURIER_NAMES[acc?.courier ?? ""] ?? acc?.courier})`} />
              <Row k="Reference" v={`${f.docNumber}${f.additionalParcel ? " · additional parcel" : ""}`} />
              <Row k="Customer" v={`${f.name} · ${f.phone}`} />
              <Row k="Address" v={`${f.address}, ${f.city}${f.postalCode ? ` ${f.postalCode}` : ""}`} />
              <Row k="COD" v={rs(num(f.cod) || 0)} />
              <Row k="Shipping charges" v={rs(num(f.shippingCharges) || 0)} />
              <Row k="Parcel" v={`${f.pieces} pc · ${f.weightKg} kg${f.lengthCm && f.widthCm && f.heightCm ? ` · ${f.lengthCm}×${f.widthCm}×${f.heightCm} cm` : ""}`} />
              <Row k="Items" v={f.items || "—"} />
              <Row k="Next step" v={confirmFirst ? "Customer confirms first, then booking" : acc?.courier === "manual" ? "Saved only — enter tracking later" : "Booked with the courier now"} />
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
