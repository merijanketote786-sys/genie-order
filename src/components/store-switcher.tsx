import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRightLeft, Plus, Settings2, Store, Warehouse } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { getAllStoresStock, getStoreStock, listStores, saveStore, setCommonProducts, type PosStore } from "@/lib/stores.functions";
import { ALL_STORES_ID, setSelectedStoreId, useSelectedStoreId } from "@/lib/pos-store-client";
import { StockTransferOrders } from "@/components/stock-transfer-orders";

const inp = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground";

export function useStores() {
  return useQuery({ queryKey: ["pos-stores"], queryFn: () => listStores(), staleTime: 60_000 });
}

/** Selected store (falls back to default) + its stock, for the sale/estimate/inventory screens. */
export function useActiveStore() {
  const queryClient = useQueryClient();
  const { data } = useStores();
  const sel = useSelectedStoreId();
  const stores = data?.stores ?? [];
  const isAllStores = sel === ALL_STORES_ID;
  const store = stores.find((s) => s.id === sel && s.isActive)
    ?? stores.find((s) => s.id === data?.myDefault && s.isActive)
    ?? stores.find((s) => s.isDefault && s.isActive)
    ?? stores.find((s) => s.isActive) ?? null;
  // Admin-chosen default store: selected once each time the POS is opened; the user can still switch after that.
  useEffect(() => {
    const def = data?.myDefault;
    if (!def || !stores.some((s) => s.id === def && s.isActive)) return;
    try {
      const k = "pos-store-default-applied";
      if (sessionStorage.getItem(k) === def) return;
      sessionStorage.setItem(k, def);
    } catch { /* ignore */ }
    if (sel !== def) { setSelectedStoreId(def); queryClient.invalidateQueries({ queryKey: ["store-stock"] }); }
  }, [data?.myDefault, stores, sel, queryClient]);
  const stock = useQuery({
    queryKey: ["store-stock", isAllStores ? ALL_STORES_ID : store?.id],
    queryFn: () => isAllStores ? getAllStoresStock() : getStoreStock({ data: { storeId: store?.id ?? "" } }),
    enabled: isAllStores || !!store,
  });
  return { store, stores, isAllStores, commonProducts: data?.commonProducts ?? true, stock: stock.data ?? null };
}

export function StoreSwitcher() {
  const { store, stores } = useActiveStore();
  const sel = useSelectedStoreId();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  // keep saved selection valid
  useEffect(() => { if (store && sel !== ALL_STORES_ID && sel !== store.id) setSelectedStoreId(store.id); }, [store, sel]);
  const change = (id: string) => {
    setSelectedStoreId(id);
    qc.invalidateQueries({ queryKey: ["store-stock"] });
  };
  return (
    <div className="flex items-center gap-1.5">
      <label className="sr-only" htmlFor="pos-store-select">Store</label>
      <div className="flex items-center gap-1 rounded-md border border-border bg-card px-2">
        {sel === ALL_STORES_ID ? <Warehouse className="size-4 text-muted-foreground" /> : store?.kind === "godown" ? <Warehouse className="size-4 text-muted-foreground" /> : <Store className="size-4 text-muted-foreground" />}
        <select id="pos-store-select" aria-label="Store" className="h-9 max-w-48 bg-transparent text-sm font-semibold text-foreground outline-none" value={sel === ALL_STORES_ID ? ALL_STORES_ID : store?.id ?? ""} onChange={(e) => change(e.target.value)}>
          <option value={ALL_STORES_ID}>All stores</option>
          {stores.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}{s.kind === "godown" ? " (Godown)" : ""}</option>)}
        </select>
      </div>
      <Button size="icon-sm" variant="outline" aria-label="Stores & transfer" title="Stores, godowns & stock transfer" onClick={() => setOpen(true)}><Settings2 /></Button>
      <StoresDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}

function StoresDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (b: boolean) => void }) {
  const [tab, setTab] = useState<"stores" | "transfer">("stores");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>Stores & godowns</DialogTitle></DialogHeader>
        <div className="flex gap-2">
          <Button size="sm" variant={tab === "stores" ? "default" : "outline"} onClick={() => setTab("stores")}><Store /> Stores</Button>
          <Button size="sm" variant={tab === "transfer" ? "default" : "outline"} onClick={() => setTab("transfer")}><ArrowRightLeft /> Stock transfer</Button>
        </div>
        {tab === "stores" ? <StoresTab /> : <StockTransferOrders />}
      </DialogContent>
    </Dialog>
  );
}

/** Stock transfer on its own (side menu / Quick actions). */
export function StockTransferDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (b: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle className="flex items-center gap-2"><ArrowRightLeft className="size-4" /> Stock transfer</DialogTitle></DialogHeader>
        {open ? <StockTransferOrders /> : null}
      </DialogContent>
    </Dialog>
  );
}

function StoresTab() {
  const qc = useQueryClient();
  const { data } = useStores();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"store" | "godown">("store");
  const [busy, setBusy] = useState(false);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["pos-stores"] }); qc.invalidateQueries({ queryKey: ["store-stock"] }); };
  const add = async () => {
    if (!name.trim()) return toast.error("Store name likhein");
    setBusy(true);
    try { await saveStore({ data: { id: null, name, kind, active: true } }); setName(""); toast.success("Saved"); refresh(); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const update = async (s: PosStore, patch: Partial<PosStore>) => {
    try { await saveStore({ data: { id: s.id, name: patch.name ?? s.name, kind: patch.kind ?? s.kind, active: patch.isActive ?? s.isActive } }); refresh(); }
    catch (e) { toast.error((e as Error).message); }
  };
  const toggleCommon = async (on: boolean) => {
    try { await setCommonProducts({ data: { on } }); toast.success(on ? "Products common in all stores" : "Each store has its own products"); refresh(); qc.invalidateQueries({ queryKey: ["pos-settings"] }); }
    catch (e) { toast.error((e as Error).message); }
  };
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
        <div>
          <p className="text-sm font-semibold text-foreground">Common products between stores</p>
          <p className="text-xs text-muted-foreground">ON: every store shows the same product list. OFF: each store shows only its own products (new items belong to the selected store). Stock is always separate per store.</p>
        </div>
        <Switch checked={data?.commonProducts ?? true} onCheckedChange={toggleCommon} aria-label="Common products" />
      </div>
      <div className="flex flex-wrap gap-2">
        <input className={`${inp} flex-1`} placeholder="New store / godown name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} aria-label="New store name" />
        <select className={`${inp} w-32`} value={kind} onChange={(e) => setKind(e.target.value as "store")} aria-label="Type"><option value="store">Store</option><option value="godown">Godown</option></select>
        <Button onClick={add} disabled={busy}><Plus /> Add</Button>
      </div>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {(data?.stores ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 p-2">
            <input className={`${inp} flex-1`} defaultValue={s.name} aria-label="Store name" onBlur={(e) => e.target.value.trim() && e.target.value !== s.name && update(s, { name: e.target.value })} />
            <select className={`${inp} w-28`} value={s.kind} onChange={(e) => update(s, { kind: e.target.value as "store" })} aria-label="Type"><option value="store">Store</option><option value="godown">Godown</option></select>
            {s.isDefault ? <span className="rounded bg-muted px-2 py-1 text-xs text-muted-foreground">Main</span> : (
              <label className="flex items-center gap-1 text-xs text-muted-foreground"><Switch checked={s.isActive} onCheckedChange={(b) => update(s, { isActive: b })} aria-label="Active" /> Active</label>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
