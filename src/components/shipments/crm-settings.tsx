// Which courier a parcel goes with, and automatic tracking. Separate from the "Push" button that ConfirmFlow uses.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Save, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { saveCrmSettings } from "@/lib/courier-crm.functions";
import { useCrm } from "./crm-context";
import { accountName, card, Empty, errText, field } from "./parts";

const listOf = (s: string) => [...new Set(s.split(/[,\n]/).map((x) => x.trim()).filter((x) => x.length > 1))];

export function CrmSettings() {
  const crm = useCrm();
  const qc = useQueryClient();
  const save = useServerFn(saveCrmSettings);
  const [main, setMain] = useState(() => crm.accounts.find((a) => a.settings["crmDefault"] === true)?.id ?? "");
  const [rows, setRows] = useState(() => crm.accounts.map((a) => ({ id: a.id, cities: (Array.isArray(a.settings["cities"]) ? a.settings["cities"] : []).join(", "), autoTrack: a.settings["autoTrack"] !== false })));
  const [busy, setBusy] = useState(false);
  const set = (id: string, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  if (!crm.accounts.length) return <Empty icon={Settings2} title="Connect a courier first">Then choose here which courier each city goes with. <div className="mt-2"><Button size="sm" onClick={() => crm.go("couriers")}>Connect a courier</Button></div></Empty>;
  return (
    <form className="max-w-3xl space-y-3" onSubmit={(e) => {
      e.preventDefault(); setBusy(true);
      save({ data: { mainAccountId: main || null, accounts: rows.map((r) => ({ id: r.id, autoTrack: r.autoTrack, cities: listOf(r.cities) })) } })
        .then(() => { toast.success("Settings saved"); return qc.invalidateQueries({ queryKey: ["courier-accounts"] }); }).catch((x) => toast.error(errText(x))).finally(() => setBusy(false));
    }}>
      <section className={card}>
        <label className="block text-sm font-bold text-foreground">Main courier<select className={`${field} mt-1 font-normal`} value={main} onChange={(e) => setMain(e.target.value)}><option value="">First one that is switched on</option>{crm.accounts.filter((a) => a.isActive).map((a) => <option key={a.id} value={a.id}>{accountName(a)}</option>)}</select></label>
        <p className="mt-1 text-xs text-muted-foreground">New parcels go with this courier, unless the city is written under another one below. You can always change it while booking.</p>
      </section>
      {crm.accounts.map((a) => { const r = rows.find((x) => x.id === a.id); if (!r) return null; const tracks = a.capabilities.track === "available"; return (
        <section key={a.id} className={card}>
          <h3 className="text-sm font-bold text-foreground">{accountName(a)}{a.isActive ? "" : " (off)"}</h3>
          <label className="mt-2 block text-xs text-muted-foreground">Always use for these cities (separate with a comma)<textarea className={`${field} h-auto min-h-16 py-2 sm:h-auto`} value={r.cities} onChange={(e) => set(a.id, { cities: e.target.value })} placeholder="e.g. Lahore, Kasur, Sheikhupura" /></label>
          {tracks ? <label className="mt-2 flex items-center justify-between gap-3 text-sm"><span>Update tracking by itself<span className="block text-xs text-muted-foreground">Every parcel on the way is checked a few times a day.</span></span><Switch checked={r.autoTrack} onCheckedChange={(v) => set(a.id, { autoTrack: v })} /></label> : null}
        </section>); })}
      <Button type="submit" disabled={busy}><Save className="size-4" /> {busy ? "Saving…" : "Save settings"}</Button>
    </form>
  );
}
