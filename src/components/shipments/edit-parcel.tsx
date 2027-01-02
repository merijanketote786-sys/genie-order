import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { editParcel, getCourierCities } from "@/lib/courier-crm.functions";
import { matchCity, similarCities } from "@/lib/courier-crm";
import { shipmentFieldErrors } from "@/lib/shipment-rules";
import { useCrm } from "./crm-context";
import { accountName, errText, field } from "./parts";

/** Corrects a parcel that is not booked yet. */
export function EditParcel({ r, onDone, onCancel }: { r: any; onDone: () => void; onCancel: () => void }) {
  const crm = useCrm();
  const save = useServerFn(editParcel), getCities = useServerFn(getCourierCities);
  const [f, setF] = useState({ accountId: String(r.account_id ?? ""), name: r.consignee_name as string, phone: r.consignee_phone as string, address: r.consignee_address as string, city: r.city as string, cod: String(Number(r.cod_amount)), weightKg: String(Number(r.weight_kg)), pieces: String(r.pieces), items: String(r.item_summary ?? ""), remarks: String(r.remarks ?? "") });
  const [busy, setBusy] = useState(false);
  const acc = crm.accounts.find((a) => a.id === f.accountId);
  const q = useQuery({ queryKey: ["courier-cities", f.accountId], queryFn: () => getCities({ data: { accountId: f.accountId } }), enabled: !!acc?.isActive && !["manual", "custom"].includes(acc.courier), staleTime: 3_600_000, retry: false });
  const cities = q.data?.cities ?? [], hit = matchCity(cities, f.city);
  const n = (v: string) => Number(v.replace(/,/g, ""));
  const errors = [...(acc ? shipmentFieldErrors(acc.courier, { name: f.name, phone: f.phone, address: f.address, city: f.city, weightKg: n(f.weightKg), pieces: n(f.pieces), cod: n(f.cod) }) : ["Choose a courier"]), ...(cities.length && !hit && f.city.trim() ? [`${accountName(acc)} has no city "${f.city}"`] : [])];
  const input = (k: keyof typeof f, label: string, more: Record<string, unknown> = {}) => <label className="block min-w-0 text-xs text-muted-foreground">{label}<input className={field} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...more} /></label>;
  return (
    <form className="space-y-2 rounded-xl border border-primary/50 bg-card p-3" onSubmit={(e) => {
      e.preventDefault(); setBusy(true);
      save({ data: { id: r.id, accountId: f.accountId, name: f.name, phone: f.phone, address: f.address, city: hit?.name ?? f.city, cod: n(f.cod), weightKg: n(f.weightKg), pieces: n(f.pieces), items: f.items, remarks: f.remarks } }).then(() => { toast.success("Parcel changed"); onDone(); }).catch((x) => { toast.error(errText(x)); setBusy(false); });
    }}>
      <label className="block text-xs text-muted-foreground">Courier<select className={field} value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}>{acc ? null : <option value="">Choose…</option>}{crm.accounts.filter((a) => a.isActive || a.id === r.account_id).map((a) => <option key={a.id} value={a.id}>{accountName(a)}</option>)}</select></label>
      <div className="grid grid-cols-2 gap-2">{input("name", "Customer", { maxLength: 120 })}{input("phone", "Phone", { inputMode: "tel", maxLength: 20 })}</div>
      {input("address", "Address", { maxLength: 400 })}
      {input("city", "City", { maxLength: 60, list: cities.length ? "edit-cities" : undefined, autoComplete: "off" })}
      {cities.length ? <datalist id="edit-cities">{cities.map((c) => <option key={`${c.code}${c.name}`} value={c.name} />)}</datalist> : null}
      {cities.length && !hit ? <div className="flex flex-wrap gap-1.5 text-xs">{similarCities(cities, f.city).map((c) => <button key={c} type="button" className="cursor-pointer rounded-full border border-primary px-2 py-1 font-semibold" onClick={() => setF({ ...f, city: c })}>{c}</button>)}</div> : null}
      <div className="grid grid-cols-3 gap-2">{input("cod", "COD", { inputMode: "decimal" })}{input("weightKg", "Weight kg", { inputMode: "decimal" })}{input("pieces", "Pieces", { inputMode: "numeric" })}</div>
      {input("items", "Items", { maxLength: 600 })}
      {input("remarks", "Remarks for the courier", { maxLength: 300 })}
      {errors.length ? <p className="text-xs text-destructive">{errors.join(", ")}</p> : null}
      <p className="text-xs text-muted-foreground">Only this parcel changes. The invoice stays as it is.</p>
      <div className="flex gap-2"><Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button><Button type="submit" className="flex-1" disabled={busy || errors.length > 0}>{busy ? "Saving…" : "Save changes"}</Button></div>
    </form>
  );
}
