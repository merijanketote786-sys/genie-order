import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Save, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { saveShippingMethod } from "@/lib/courier.functions";
import { COURIER_NAMES } from "@/lib/courier-ui";

type Acc = { id: string; courier: string; label: string };

/** Firm-wide shipping method: ConfirmFlow or any courier with an API key. Every Push button in POS uses it. */
export function ShippingMethodPicker({ currentId, canEdit, accounts }: { currentId: string | null; canEdit: boolean; accounts: Acc[] }) {
  const qc = useQueryClient();
  const save = useServerFn(saveShippingMethod);
  const [pick, setPick] = useState(currentId ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => setPick(currentId ?? ""), [currentId]);
  const name = (a: Acc) => (a.label && a.label !== COURIER_NAMES[a.courier] ? `${a.label} (${COURIER_NAMES[a.courier] ?? a.courier})` : COURIER_NAMES[a.courier] ?? a.label);
  const current = accounts.find((a) => a.id === currentId);

  async function onSave() {
    if (!pick) return;
    setBusy(true);
    try {
      await save({ data: { accountId: pick } });
      await qc.invalidateQueries({ queryKey: ["courier-accounts"] });
      const a = accounts.find((x) => x.id === pick);
      toast.success(`Push buttons now send to: ${a ? name(a) : ""}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the shipping method");
    } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3">
      <Truck className="size-4 text-muted-foreground" />
      <span className="text-sm font-medium">“Push” buttons send to</span>
      {accounts.length === 0 ? (
        <span className="text-sm text-muted-foreground">Connect ConfirmFlow or a courier with an API key first.</span>
      ) : canEdit ? (
        <>
          <select aria-label="Shipping method" className="h-9 min-w-48 rounded-md border border-input bg-background px-2 text-sm" value={pick} onChange={(e) => setPick(e.target.value)}>
            {!currentId ? <option value="">Choose…</option> : null}
            {accounts.map((a) => <option key={a.id} value={a.id}>{name(a)}</option>)}
          </select>
          <Button size="sm" disabled={!pick || pick === currentId || busy} onClick={() => void onSave()}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save</Button>
          <span className="text-xs text-muted-foreground">Used by the Push button in Billing and Invoices.</span>
        </>
      ) : (
        <span className="text-sm text-muted-foreground">{current ? name(current) : "Not set"}</span>
      )}
    </div>
  );
}
