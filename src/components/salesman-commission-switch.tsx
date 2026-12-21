import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { listSalesmen, setSalesmanCommissionOn } from "@/lib/pos-access.functions";

/** On/off switch for salesman commission: decides whether the Salesman box shows on the billing screen. */
export function SalesmanCommissionSwitch() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["pos-salesmen"], queryFn: () => listSalesmen(), staleTime: 5 * 60_000 });
  const save = useServerFn(setSalesmanCommissionOn);
  const [busy, setBusy] = useState(false);
  if (!data?.canSwitch) return null;
  const on = data.enabled;
  const change = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await save({ data: { on: next } });
      await qc.invalidateQueries({ queryKey: ["pos-salesmen"] });
      toast.success(next ? "Salesman commission is ON" : "Salesman commission is OFF");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not change salesman commission");
    } finally { setBusy(false); }
  };
  return (
    <label className={`grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg border p-3 ${on ? "border-primary bg-primary/10" : "border-border bg-card"}`}>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">Salesman commission <span className={on ? "text-success" : "text-muted-foreground"}>{on ? "ON" : "OFF"}</span></span>
        <span className="block text-xs text-muted-foreground">
          {on
            ? "The Salesman box shows on the billing screen with all your staff. An admin or manager can also type a custom % for one bill."
            : "The Salesman box is hidden on the billing screen and new bills earn no commission."}
        </span>
      </span>
      <Switch className="shrink-0" checked={on} disabled={busy} onCheckedChange={change} aria-label="Salesman commission" />
    </label>
  );
}
