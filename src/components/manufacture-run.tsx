import { pf } from "@/lib/plan-gate";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Factory } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { posInput, rs } from "@/components/pos-subnav";
import { useActiveStore } from "@/components/store-switcher";
import { manufactureProduct, type Recipe } from "@/lib/manufacturing.functions";
import { batchPlan, batchUnitCost } from "@/lib/manufacturing-batch";

export type MfgItem = { name: string; unit: string; stock: number };
const num = (s: string) => { const n = Number(s); return Number.isFinite(n) ? n : 0; };
const clean = (v: string) => v.replace(/[^0-9.]/g, "");
const show = (n: number) => (Math.round(n * 10000) / 10000).toLocaleString("en-PK", { maximumFractionDigits: 4 });

/** One manufacturing run: batch quantity, loss, and the split into the batch products chosen in the setup. */
export function ManufactureRun({ recipe, items, disabled, autoFocus, onDone }: { recipe: Recipe; items: (id: string) => MfgItem | undefined; disabled?: boolean; autoFocus?: boolean; onDone?: () => void }) {
  const qc = useQueryClient();
  const store = useActiveStore();
  const main = items(recipe.productId);
  const unit = main?.unit ?? "unit";
  const outputs = useMemo(() => recipe.outputs.filter((id) => items(id)), [recipe.outputs, items]);
  const [qty, setQty] = useState("");
  const [loss, setLoss] = useState("");
  const [split, setSplit] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const batch = num(qty);
  const plan = batchPlan(batch, num(loss), outputs.map((id) => ({ productId: id, qty: num(split[id] ?? "") })));
  const factor = recipe.outputQty > 0 ? batch / recipe.outputQty : 0;
  // Staff without manufacturing-settings access get no materials or costs, so no estimate is shown to them.
  const setupCost = recipe.materials.reduce((s, m) => s + m.qty * (m.cost ?? 0), 0) + recipe.expenses.reduce((s, e) => s + e.amount, 0);
  const unitCost = plan.ok && recipe.materials.length ? batchUnitCost(setupCost, recipe.outputQty, batch, plan.yieldQty) : null;

  const run = async () => {
    if (busy || disabled) return;
    if (store.isAllStores) return void toast.error("Select a specific store before manufacturing");
    if (!plan.ok) return void toast.error(plan.error);
    setBusy(true);
    try {
      const r = await manufactureProduct({ data: { productId: recipe.productId, qty: batch, loss: num(loss), outputs: plan.splits, note: "" } });
      const lost = r.loss > 0 ? ` (loss ${show(r.loss)} ${unit})` : "";
      toast.success(r.hidden ? `Manufactured ${show(r.qty)} ${unit}${lost}` : `Manufactured ${show(r.qty)} ${unit}${lost} — unit cost ${rs(r.unitCost)}`);
      ["store-stock", "inventory", "stock-ledger", "products", "pos-products", "products-lite", "pos-dashboard", "items-dialog"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      setQty(""); setLoss(""); setSplit({});
      onDone?.();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Manufacturing failed"); } finally { setBusy(false); }
  };
  const onEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); void run(); } };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs text-muted-foreground">Batch quantity ({unit})
          <input autoFocus={autoFocus} className={posInput} inputMode="decimal" value={qty} onChange={(e) => setQty(clean(e.target.value))} onKeyDown={onEnter} placeholder="As per calculation" aria-label="Batch quantity" />
        </label>
        <label className="block text-xs text-muted-foreground">Loss ({unit})
          <input className={posInput} inputMode="decimal" value={loss} onChange={(e) => setLoss(clean(e.target.value))} onKeyDown={onEnter} placeholder="0" aria-label="Loss quantity" />
        </label>
      </div>

      {outputs.length ? (
        <div className="space-y-2 rounded-lg border border-border p-2">
          <p className="text-xs font-semibold text-foreground">Products made from this batch</p>
          {outputs.map((id) => { const p = items(id)!; return (
            <label key={id} className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-2 text-sm">
              <span className="min-w-0 truncate text-foreground">{p.name}</span>
              <input className={posInput} inputMode="decimal" value={split[id] ?? ""} onChange={(e) => setSplit((x) => ({ ...x, [id]: clean(e.target.value) }))} onKeyDown={onEnter} placeholder={`Qty (${p.unit})`} aria-label={`Quantity of ${p.name}`} />
            </label>
          ); })}
          <p className="text-[11px] text-muted-foreground">Whatever is left over is added to {main?.name ?? "the main product"}.</p>
        </div>
      ) : null}

      {batch > 0 ? (plan.ok ? (
        <ul className="space-y-0.5 rounded-lg bg-muted/40 p-2 text-xs text-muted-foreground" aria-label="Manufacturing summary">
          <li className="font-semibold text-foreground">Actual yield {show(plan.yieldQty)} {unit}{num(loss) > 0 ? ` (loss ${show(num(loss))} ${unit})` : ""}</li>
          {plan.splits.map((s) => <li key={s.productId}>+ {show(s.qty)} {items(s.productId)?.unit} {items(s.productId)?.name}</li>)}
          {plan.mainQty > 0 ? <li>+ {show(plan.mainQty)} {unit} {main?.name}</li> : null}
          {recipe.materials.map((m) => { const p = items(m.product_id); const need = Math.round(m.qty * factor * 10000) / 10000; return (
            <li key={m.product_id} className={p && p.stock < need ? "text-destructive" : ""}>− {show(need)} {p?.unit} {p?.name ?? "?"} (stock {p?.stock ?? 0})</li>
          ); })}
          {unitCost != null ? <li className="font-semibold text-foreground">Cost per {unit} {rs(unitCost)} · total {rs(unitCost * plan.yieldQty)}</li> : null}
        </ul>
      ) : <p className="text-xs text-destructive">{plan.error}</p>) : null}

      <Button data-pf={pf("manufacturing", "Production")} className="w-full sm:w-auto" onClick={() => void run()} disabled={busy || disabled || store.isAllStores}><Factory className="size-4" /> {busy ? "Manufacturing…" : "Manufacture"}</Button>
      {store.isAllStores ? <p className="text-xs text-destructive">Select a specific store before manufacturing.</p> : null}
    </div>
  );
}
