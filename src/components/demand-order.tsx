import { pf } from "@/lib/plan-gate";
import { lazy, Suspense, useMemo, useState } from "react";
import { ClipboardList, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GuardedPopup } from "@/components/side-work";
import { EmbeddedShell } from "@/components/app-shell";
import { posInput, rs } from "@/components/pos-subnav";
import { demandItems, demandQuantityValid, type DemandFilter } from "@/lib/demand-order";
import type { InvProduct } from "@/lib/inventory.functions";
import { toast } from "sonner";

const PurchaseOrder = lazy(() => import("@/routes/_authenticated/purchases").then((module) => ({ default: module.PurchasesPage })));

export function DemandOrder({ products, threshold, storeName, ready, canOrder, refresh }: {
  products: InvProduct[]; threshold: number; storeName: string; ready: boolean; canOrder: boolean; refresh: () => void;
}) {
  const [filter, setFilter] = useState<DemandFilter>("out");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<Array<{ productId: string; name: string; unit: string; qty: string; rate: string; discount: string; tax: string; batch: string; expiry: string }> | null>(null);
  const rows = useMemo(() => demandItems(products, filter, threshold, query), [products, filter, threshold, query]);
  const candidates = demandItems(products, "all", threshold);
  const chosen = candidates.filter((p) => Object.hasOwn(selected, p.id));
  const total = chosen.reduce((sum, p) => sum + (Number(selected[p.id]) || 0) * (p.purchasePrice ?? 0), 0);
  const create = () => {
    if (!chosen.length) return toast.error("Select at least one item");
    if (chosen.some((p) => !demandQuantityValid(selected[p.id] ?? ""))) return toast.error("Enter a positive order quantity for every selected item");
    setDraft(chosen.map((p) => ({ productId: p.id, name: p.name, unit: p.unit, qty: selected[p.id] ?? "", rate: p.purchasePrice == null ? "" : String(p.purchasePrice), discount: "", tax: String(p.taxPercent ?? 0), batch: "", expiry: "" })));
  };
  const toggle = (id: string, checked: boolean) => setSelected((previous) => {
    const next = { ...previous };
    if (checked) next[id] = previous[id] ?? "";
    else delete next[id];
    return next;
  });
  return (
    <section aria-label="Demand Order" className="space-y-3 border-y border-border py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="flex items-center gap-2 text-lg font-bold"><ClipboardList className="size-5 text-primary" /> Demand Order</h2><p className="text-xs text-muted-foreground">{storeName}</p></div>
        <Button variant="outline" size="icon" title="Refresh stock" aria-label="Refresh demand stock" onClick={refresh}><RefreshCw /></Button>
      </div>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Demand stock sections">
        {([["out", "Out of stock"], ["low", "Low stock"], ["all", "All items"]] as const).map(([value, label]) => <Button key={value} role="tab" aria-selected={filter === value} size="sm" variant={filter === value ? "default" : "outline"} onClick={() => setFilter(value)}>{label} ({demandItems(products, value, threshold).length})</Button>)}
      </div>
      <label className="flex h-10 max-w-md items-center gap-2 rounded-md border border-input bg-background px-3"><Search className="size-4 text-muted-foreground" /><input aria-label="Search demand items" className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Search name, item code or barcode" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      {!ready ? <p className="py-4 text-sm text-muted-foreground">Loading store stock…</p> : <div className="max-h-[28rem] overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-card"><tr className="text-left text-xs text-muted-foreground"><th className="w-9 py-2"><input type="checkbox" aria-label="Select all visible demand items" checked={rows.length > 0 && rows.every((p) => Object.hasOwn(selected, p.id))} disabled={!canOrder || !rows.length} onChange={(e) => { const checked = e.target.checked; setSelected((previous) => { const next = { ...previous }; for (const p of rows) { if (checked) next[p.id] = previous[p.id] ?? ""; else delete next[p.id]; } return next; }); }} /></th><th>Item</th><th className="text-right">Stock</th><th className="hidden text-right sm:table-cell">Minimum</th><th className="hidden text-right sm:table-cell">Purchase rate</th><th className="w-24 pl-3">Order qty</th></tr></thead>
          <tbody>{rows.map((p, index) => <tr key={p.id} className="border-t border-border">
            <td><input type="checkbox" aria-label={`Select ${p.name}`} disabled={!canOrder} checked={Object.hasOwn(selected, p.id)} onChange={(e) => toggle(p.id, e.target.checked)} /></td>
            <td className="max-w-64 py-2 pr-2"><span className="mr-2 text-xs tabular-nums text-muted-foreground">{index + 1}.</span>{p.name}<span className="block text-xs text-muted-foreground">{[p.sku, p.category, p.unit].filter(Boolean).join(" · ")}</span><span className="block text-xs text-muted-foreground sm:hidden">Min {p.minStock ?? threshold} · Buy {p.purchasePrice == null ? "—" : rs(p.purchasePrice)}</span></td>
            <td className={`text-right tabular-nums ${p.stock <= 0 ? "text-destructive" : "text-foreground"}`}>{p.stock}<span className="block text-xs text-muted-foreground">{p.unit}</span></td>
            <td className="hidden text-right sm:table-cell">{p.minStock ?? threshold}</td><td className="hidden text-right sm:table-cell">{p.purchasePrice == null ? "—" : rs(p.purchasePrice)}</td>
            <td className="pl-3"><input className={`${posInput} w-24!`} aria-label={`Order quantity for ${p.name}`} inputMode="decimal" disabled={!canOrder || !Object.hasOwn(selected, p.id)} value={selected[p.id] ?? ""} onChange={(e) => setSelected((previous) => ({ ...previous, [p.id]: e.target.value }))} /></td>
          </tr>)}</tbody>
        </table>
        {!rows.length ? <p className="py-6 text-center text-sm text-muted-foreground">No items in this section.</p> : null}
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <p className="text-sm"><b>{chosen.length}</b> selected · Amount <b>{rs(total)}</b></p>
        <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setSelected({})} disabled={!chosen.length}>Clear selection</Button><Button data-pf={pf("products", "Demand purchase-order selection")} onClick={create} disabled={!ready || !canOrder || !chosen.length}><ClipboardList /> Create purchase order</Button></div>
      </div>
      {!canOrder ? <p className="text-xs text-muted-foreground">Purchase access and one selected store are required to create an order.</p> : null}
      {draft ? <GuardedPopup open title="Demand Order — Purchase Order" onClose={() => { setDraft(null); refresh(); }}><EmbeddedShell.Provider value={true}><Suspense fallback={<p className="p-4">Opening purchase order…</p>}><PurchaseOrder embedded startDocType="order" initialLines={draft} initialNotes={`Demand order — ${storeName}`} /></Suspense></EmbeddedShell.Provider></GuardedPopup> : null}
    </section>
  );
}