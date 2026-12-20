import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Factory, Search } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { StoreSwitcher, useActiveStore } from "@/components/store-switcher";
import { listInventory } from "@/lib/inventory.functions";
import { listRecipes } from "@/lib/manufacturing.functions";
import { ManufactureRun, type MfgItem } from "@/components/manufacture-run";
import { productHas } from "@/lib/product-search";
import { MfgGate } from "@/components/mfg-gate";

export function ManufactureDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const activeStore = useActiveStore();
  const { data: inv } = useQuery({ queryKey: ["inventory"], queryFn: () => listInventory(), enabled: open });
  const { data: rec } = useQuery({ queryKey: ["recipes"], queryFn: () => listRecipes(), enabled: open });
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [pid, setPid] = useState<string | null>(null);

  const items = useMemo(() => {
    const ids = new Set((rec?.recipes ?? []).map((r) => r.productId));
    return ((inv as any)?.products ?? (inv as any) ?? []).filter?.((p: any) => ids.has(p.id)) ?? [];
  }, [inv, rec]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items.filter((p: any) => productHas(p, s)).slice(0, 50);
  }, [items, q]);
  const sel = items.find((p: any) => p.id === pid);
  const recipe = rec?.recipes.find((r) => r.productId === pid);
  const storeStock = (id: string) => {
    const s: any = activeStore.stock;
    return s?.byId?.[id] ?? null;
  };

  const lookup = useMemo(() => {
    const all: any[] = (inv as any)?.products ?? [];
    const map = new Map<string, MfgItem>(all.map((p) => [p.id, { name: p.name, unit: p.unit, stock: storeStock(p.id) ?? p.stock }]));
    return (id: string) => map.get(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inv, activeStore.stock]);

  const searchAll = useMemo(() => {
    const all: any[] = (inv as any)?.products ?? [];
    return (term: string) => { const t = term.trim().toLowerCase(); return all.filter((p) => productHas(p, t)).slice(0, 30).map((p) => ({ id: p.id as string, name: p.name as string, unit: p.unit as string })); };
  }, [inv]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Factory className="size-5" /> Manufacture product</DialogTitle>
          <DialogDescription>Only products with a manufacturing setup are listed. Stock is added to the selected store.</DialogDescription>
        </DialogHeader>
        <MfgGate mode="use">
        <div className="flex items-center justify-between gap-2 text-sm"><span className="text-muted-foreground">Store</span><StoreSwitcher /></div>
        {!sel ? (
          <div className="space-y-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setHi(0); }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, shown.length - 1)); }
                  else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
                  else if (e.key === "Enter" && shown[hi]) { e.preventDefault(); setPid(shown[hi].id); }
                }}
                placeholder="Search product · ↑↓ select · Enter pick" className="h-10 w-full rounded-md border border-input bg-background pl-8 pr-3 text-sm" />
            </div>
            <div role="listbox" className="max-h-72 overflow-y-auto rounded-md border border-border">
              {shown.length === 0 ? <p className="p-3 text-sm text-muted-foreground">{items.length ? "No match" : "No product has a manufacturing setup yet. Create one in POS Settings → Item Manufacturing."}</p> :
                shown.map((p: any, i: number) => (
                  <button key={p.id} role="option" aria-selected={i === hi} ref={i === hi ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                    onClick={() => setPid(p.id)} onMouseEnter={() => setHi(i)}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm ${i === hi ? "bg-accent" : ""}`}>
                    <span className="font-medium">{p.name}</span>
                    <span className="text-xs text-muted-foreground">Stock {storeStock(p.id) ?? p.stock} {p.unit}</span>
                  </button>
                ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-md border border-border p-3">
              <div>
                <p className="font-semibold">{sel.name}</p>
                <p className="text-xs text-muted-foreground">Setup makes {recipe?.outputQty} {sel.unit}{recipe?.materials.length ? ` · ${recipe.materials.length} raw materials` : ""}{recipe?.outputs.length ? ` · ${recipe.outputs.length} batch products` : ""} · Stock {storeStock(sel.id) ?? sel.stock}</p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setPid(null)}>Change</Button>
            </div>
            {recipe ? <ManufactureRun key={recipe.productId} recipe={recipe} items={lookup} search={searchAll} autoFocus onDone={() => { setPid(null); setQ(""); onOpenChange(false); }} /> : null}
          </div>
        )}
        </MfgGate>
      </DialogContent>
    </Dialog>
  );
}
