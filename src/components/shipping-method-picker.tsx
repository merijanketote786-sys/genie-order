import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Save, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveConfirmFlowShippingMethod } from "@/lib/courier.functions";

const COMMON = ["PostEx", "Leopards", "Trax", "TCS", "M&P", "Call Courier", "BlueEx", "Daewoo", "Rider", "Self pickup"];
const OTHER = "__other__";

/** Firm-wide shipping method for ConfirmFlow pushes: shown on every Push to ConfirmFlow button and sent in the order note. */
export function ShippingMethodPicker({ current, canEdit, couriers }: { current: string; canEdit: boolean; couriers: string[] }) {
  const qc = useQueryClient();
  const save = useServerFn(saveConfirmFlowShippingMethod);
  const options = [...new Set([...couriers, ...COMMON].map((x) => x.trim()).filter(Boolean))];
  const [pick, setPick] = useState("");
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!current) { setPick(""); setOther(""); }
    else if (options.includes(current)) { setPick(current); setOther(""); }
    else { setPick(OTHER); setOther(current); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  const value = pick === OTHER ? other.trim() : pick;
  const dirty = value !== current;

  async function onSave() {
    if (pick === OTHER && !value) return toast.error("Type the shipping method name");
    setBusy(true);
    try {
      await save({ data: { method: value } });
      await qc.invalidateQueries({ queryKey: ["courier-accounts"] });
      toast.success(value ? `Shipping method saved: ${value}` : "Shipping method cleared");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the shipping method");
    } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3">
      <Truck className="size-4 text-muted-foreground" />
      <span className="text-sm font-medium">ConfirmFlow shipping method</span>
      {canEdit ? (
        <>
          <select
            aria-label="Shipping method"
            className="h-9 min-w-40 rounded-md border border-input bg-background px-2 text-sm"
            value={pick}
            onChange={(e) => setPick(e.target.value)}
          >
            <option value="">Not set</option>
            {options.map((o) => <option key={o} value={o}>{o}</option>)}
            <option value={OTHER}>Other…</option>
          </select>
          {pick === OTHER ? <Input className="h-9 w-44" maxLength={60} placeholder="Method name" value={other} onChange={(e) => setOther(e.target.value)} aria-label="Other shipping method" /> : null}
          <Button size="sm" disabled={!dirty || busy} onClick={() => void onSave()}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save</Button>
        </>
      ) : (
        <span className="text-sm text-muted-foreground">{current || "Not set"}</span>
      )}
    </div>
  );
}
