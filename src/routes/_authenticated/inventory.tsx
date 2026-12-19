import { productHas } from "@/lib/product-search";
import { pf } from "@/lib/plan-gate";
import { usePosAccess } from "@/components/pos-access";
import { isLowStock } from "@/lib/low-stock";
import { findByCode, setWithCodes } from "@/lib/product-codes";
import { ProductBarcodeInput } from "@/components/product-barcode-input";
import { ScanButton } from "@/components/barcode-scanner";
import { AppShell } from "@/components/app-shell";
import { csvSafe } from "@/lib/csv-safe";
import { MfgGate, useMfgStatus } from "@/components/mfg-gate";
import { PosSubnav, posInput, rs } from "@/components/pos-subnav";
import { StoreSwitcher, useActiveStore } from "@/components/store-switcher";
import { Button } from "@/components/ui/button";
import { adjustStock, getStockLedger, listInventory, updateProductDetails, type InvProduct } from "@/lib/inventory.functions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CategoryInput } from "@/components/category-input";
import { createFileRoute } from "@tanstack/react-router";
import { NewPosProduct } from "@/components/new-pos-product";
import { AlertTriangle, Download, Factory, Plus, Search, Table2 } from "lucide-react";
import { listRecipes, manufactureProduct } from "@/lib/manufacturing.functions";
import { Link } from "@tanstack/react-router";
import { BulkUpdateProducts } from "@/components/bulk-update-products";
import { DemandOrder } from "@/components/demand-order";
import { useMemo, useState } from "react";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/inventory")({
  head: () => ({
    meta: [
      { title: "Inventory — HBPOS" },
      { name: "description", content: "Stock, low-stock alerts, stock valuation, adjustments, stock ledger and product details." },
      { property: "og:title", content: "Inventory — HB POS" },
      { property: "og:description", content: "Stock and product management." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: InventoryPage,
});

const KIND: Record<string, string> = { opening: "Opening", sale: "Sale", sale_return: "Sale return", purchase: "Purchase", purchase_return: "Purchase return", adjust_in: "Stock in", adjust_out: "Stock out", damage: "Damage", transfer_in: "Transfer in", transfer_out: "Transfer out", cancel: "Cancel", manufacture_in: "Manufactured", manufacture_out: "Used in manufacturing" };
type Edit = Record<"salePrice" | "sku" | "barcode" | "category" | "brand" | "tags" | "purchasePrice" | "wholesalePrice" | "wholesaleMinQty" | "minSalePrice" | "minStock" | "taxPercent" | "onlineSalePrice" | "onlineWholesalePrice", string>;
const toEdit = (p: InvProduct): Edit => ({ salePrice: String(p.salePrice ?? 0), sku: p.sku, barcode: p.barcode, category: p.category, brand: p.brand, tags: p.tags ?? "", purchasePrice: p.purchasePrice?.toString() ?? "", wholesalePrice: p.wholesalePrice?.toString() ?? "", wholesaleMinQty: p.wholesaleMinQty?.toString() ?? "", minSalePrice: p.minSalePrice?.toString() ?? "", minStock: p.minStock?.toString() ?? "", taxPercent: p.taxPercent?.toString() ?? "", onlineSalePrice: p.onlineSalePrice?.toString() ?? "", onlineWholesalePrice: p.onlineWholesalePrice?.toString() ?? "" });
const n = (s: string) => (s.trim() === "" ? null : Number(s) || 0);

function InventoryPage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["inventory"], queryFn: () => listInventory() });
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "low" | "out">("all");
  const [cat, setCat] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [adj, setAdj] = useState({ qty: "", kind: "adjust_in", note: "" });
  const [adding, setAdding] = useState(false);
  const [newCode, setNewCode] = useState("");
  const [bulk, setBulk] = useState(false);
  const [mfgQty, setMfgQty] = useState("");
  const { data: mfg } = useMfgStatus();
  const mfgAdmin = !!mfg?.canManufacture;
  const mfgSetup = !!mfg?.canSettings;
  const { data: rec } = useQuery({ queryKey: ["recipes"], queryFn: () => listRecipes() });
  const hasRecipe = useMemo(() => new Set((rec?.recipes ?? []).map((r) => r.productId)), [rec]);
  const { data: led } = useQuery({ queryKey: ["stock-ledger", sel], queryFn: () => getStockLedger({ data: { id: sel! } }), enabled: !!sel });

  const activeStore = useActiveStore();
  const all = useMemo(() => {
    const list = data?.products ?? [];
    const st = activeStore.stock;
    if (!st) return list;
    const vis = activeStore.commonProducts ? null : new Set(st.visibleIds);
    return list.filter((p) => !vis || vis.has(p.id)).map((p) => ({ ...p, stock: st.byId[p.id] ?? 0 }));
  }, [data, activeStore.stock, activeStore.commonProducts]);
  const cats = useMemo(() => [...new Set(all.map((p) => p.category).filter(Boolean))].sort(), [all]);
  const { cfg, can } = usePosAccess();
  const [section, setSection] = useState<"inventory" | "demand">("inventory");
  const isLow = (p: InvProduct) => isLowStock(p.stock, p.minStock, cfg.inventory.lowStockThreshold);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return all.filter((p) => (filter === "all" || (filter === "low" ? isLow(p) : p.stock <= 0)) && (!cat || p.category === cat) && (!t || productHas(p, t)));
  }, [all, q, filter, cat]);
  const cur = all.find((p) => p.id === sel);
  const value = all.reduce((s, p) => s + Math.max(0, p.stock) * (p.purchasePrice ?? 0), 0);
  const noCost = all.filter((p) => p.purchasePrice == null).length;

  const refresh = () => ["store-stock", "inventory", "stock-ledger", "products", "pos-products", "products-lite"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const saveEdit = async () => {
    if (!cur || !edit) return;
    try {
      await updateProductDetails({ data: { id: cur.id, salePrice: n(edit.salePrice), sku: edit.sku, barcode: edit.barcode, category: edit.category, brand: edit.brand, tags: edit.tags, purchasePrice: n(edit.purchasePrice), wholesalePrice: n(edit.wholesalePrice), wholesaleMinQty: n(edit.wholesaleMinQty), minSalePrice: n(edit.minSalePrice), minStock: n(edit.minStock), taxPercent: n(edit.taxPercent), onlineSalePrice: n(edit.onlineSalePrice), onlineWholesalePrice: n(edit.onlineWholesalePrice) } });
      toast.success("Product saved"); refresh();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not complete"); }
  };
  const doAdjust = async () => {
    if (activeStore.isAllStores) return toast.error("Select a specific store before adjusting stock");
    const qty = Number(adj.qty);
    if (!cur || !(qty > 0)) return toast.error("Enter a quantity");
    try {
      await adjustStock({ data: { id: cur.id, qty, kind: adj.kind as "adjust_in", note: adj.note } });
      toast.success("Stock updated"); setAdj({ qty: "", kind: adj.kind, note: "" }); refresh();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not complete"); }
  };
  const doManufacture = async () => {
    if (activeStore.isAllStores) return toast.error("Select a specific store before manufacturing");
    const qty = Number(mfgQty);
    if (!cur || !(qty > 0)) return toast.error("Enter quantity to manufacture");
    try {
      const r = await manufactureProduct({ data: { productId: cur.id, qty, note: "" } });
      toast.success(r.hidden ? `Manufactured ${r.qty}` : `Manufactured ${r.qty} — unit cost ${rs(r.unitCost)}`); setMfgQty(""); refresh();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Manufacturing failed"); }
  };
  const exportCsv = () => {
    const head = ["Name", "SKU", "Barcode", "Category", "Unit", "Stock", "Min stock", "Purchase price", "Sale price", "Stock value"];
    const rows = list.map((p) => [p.name, p.sku, p.barcode, p.category, p.unit, p.stock, p.minStock ?? "", p.purchasePrice ?? "", p.salePrice, (Math.max(0, p.stock) * (p.purchasePrice ?? 0)).toFixed(2)]);
    const csv = [head, ...rows].map((r) => r.map((c) => `"${csvSafe(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = "stock-report.csv"; a.click();
  };

  // Camera / USB scanner: a known code opens the item (details, stock in/out, ledger); an unknown one starts a new item with it.
  const scanFind = (code: string) => {
    const off = findByCode(data?.inactive ?? [], code);
    if (off && !findByCode(all, code)) { setQ(code); return toast.error(`${off.name} is inactive — turn it on again in Bulk update items`); }
    const p = findByCode(all, code);
    if (p) { setQ(code); setFilter("all"); setCat(""); setSel(p.id); setEdit(toEdit(p)); setBulk(false); showDetail(); toast.success(p.name); return; }
    if (activeStore.isAllStores) { setQ(code); return toast.error(`No item with code ${code}`); }
    setNewCode(code); setAdding(true); toast.message(`No item with code ${code} — add it as a new item`);
  };
  // Phones stack the list above the details: jump to the details after choosing a product.
  const showDetail = () => { if (typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches) window.setTimeout(() => document.getElementById("inv-detail")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60); };
  const F = ({ k, label, dec }: { k: keyof Edit; label: string; dec?: boolean }) => (
    <label className="text-xs text-muted-foreground">{label}<input className={posInput} value={edit?.[k] ?? ""} inputMode={dec ? "decimal" : undefined} onChange={(e) => { const v = e.target.value; setEdit((x) => (x ? setWithCodes(x, k, v) : x)); }} /></label>
  );

  return (
    <AppShell title="Inventory" subtitle="Stock and products" active="/pos" wide>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-8 pt-3">
        <PosSubnav />
        <div className="flex gap-2" role="tablist" aria-label="Inventory sections">
          <Button role="tab" aria-selected={section === "inventory"} variant={section === "inventory" ? "default" : "outline"} onClick={() => setSection("inventory")}><Table2 /> Inventory</Button>
          <Button data-pf={pf("products", "Demand order")} role="tab" aria-selected={section === "demand"} variant={section === "demand" ? "default" : "outline"} onClick={() => setSection("demand")}><Plus /> Demand Order</Button>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {[["Products", String(all.length)], ["Stock value (purchase)", rs(value)], ["Low stock", String(all.filter(isLow).length)], ["Out of stock", String(all.filter((p) => p.stock <= 0).length)]].map(([l, v]) => (
            <div key={l} className="rounded-lg border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{l}</p><p className="text-lg font-bold text-foreground">{v}</p></div>
          ))}
        </div>
        {noCost ? <p className="text-xs text-muted-foreground">{noCost} products have no purchase price set — select a product and enter the purchase price to show accurate stock value and profit (or it fills in automatically on purchase).</p> : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {activeStore.isAllStores ? <span className="text-xs text-muted-foreground">Combined stock · select a store to make stock changes</span> : null}
          <StoreSwitcher />
          {section === "inventory" ? <><Button variant={adding ? "secondary" : "outline"} disabled={activeStore.isAllStores} onClick={() => setAdding((b) => !b)}><Plus /> New item</Button>
          <Button data-pf={pf("products", "Bulk item update")} variant={bulk ? "secondary" : "default"} disabled={activeStore.isAllStores} onClick={() => setBulk((b) => !b)}><Table2 /> {bulk ? "Close bulk update" : "Bulk update items"}</Button></> : null}
        </div>
        <div className={section === "demand" ? "" : "hidden"}>
          <DemandOrder key={activeStore.isAllStores ? "all" : activeStore.store?.id ?? "loading"} products={all} threshold={cfg.inventory.lowStockThreshold} storeName={activeStore.isAllStores ? "All stores" : activeStore.store?.name ?? ""} ready={!!data && !!activeStore.stock} canOrder={can("manage_purchases") && !activeStore.isAllStores} refresh={refresh} />
        </div>
        <div className={section === "inventory" ? "space-y-3" : "hidden"}>
        {adding ? <NewPosProduct key={newCode} initialCode={newCode} onClose={() => { setAdding(false); setNewCode(""); }} onSaved={() => { setAdding(false); setNewCode(""); refresh(); }} /> : null}
        {bulk ? <BulkUpdateProducts products={all} inactiveProducts={(data?.inactive ?? []).map((p) => (activeStore.stock ? { ...p, stock: activeStore.stock.byId[p.id] ?? 0 } : p))} onClose={() => setBulk(false)} onSaved={refresh} /> : null}
        <div className={`grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] ${bulk ? "hidden" : ""}`}>
          <section className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-3">
            <div className="flex flex-wrap gap-2">
              <label className="flex h-10 min-w-0 basis-48 flex-1 items-center gap-2 rounded-lg border border-border px-3 focus-within:border-primary">
                <Search className="size-4 text-primary" /><input className="min-w-0 flex-1 bg-transparent text-sm outline-none" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && q.trim()) { const p = findByCode(all, q); if (p) { e.preventDefault(); setSel(p.id); setEdit(toEdit(p)); } } }} placeholder="Name, item code, barcode, category" aria-label="Search products" />
              </label>
              <ScanButton label="Scan item barcode" size="icon-sm" onCode={scanFind} />
              <select className={`${posInput} w-[calc(50%-0.25rem)]! sm:w-36!`} value={filter} onChange={(e) => setFilter(e.target.value as "all")} aria-label="Filter" data-pf={pf("products", "Low-stock / out-of-stock lists")}><option value="all">All</option><option value="low">Low stock</option><option value="out">Out of stock</option></select>
              <select className={`${posInput} w-[calc(50%-0.25rem)]! sm:w-40!`} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category" data-pf={pf("products", "Item categories")}><option value="">Every category</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>
              <Button variant="outline" onClick={exportCsv}><Download /> CSV</Button>
            </div>
            <div className="max-h-[32rem] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-card"><tr className="text-left text-xs text-muted-foreground"><th className="w-8 pl-2 pr-1 text-left" title="Row number">#</th><th className="pl-1">Product</th><th className="hidden sm:table-cell">Category</th><th className="text-right">Stock</th><th className="text-right">Cost</th><th className="hidden text-right sm:table-cell">Value</th><th></th></tr></thead>
                <tbody>
                  {list.slice(0, 500).map((p, i) => (
                    <tr key={p.id} onClick={() => { setSel(p.id); setEdit(toEdit(p)); showDetail(); }} className={`cursor-pointer border-t border-border hover:bg-accent ${sel === p.id ? "bg-accent" : ""}`}>
                      <td className="pl-2 pr-1 text-left text-xs tabular-nums text-muted-foreground">{i + 1}</td>
                      <td className="py-1.5 pl-1">{isLow(p) || p.stock <= 0 ? <AlertTriangle className="mr-1 inline size-3.5 text-destructive" /> : null}{p.name}<span className="block text-xs text-muted-foreground">{[p.sku, p.barcode].filter(Boolean).join(" · ")}</span></td>
                      <td className="hidden text-xs sm:table-cell">{p.category}</td>
                      <td className={`text-right ${p.stock <= 0 ? "text-destructive" : ""}`}>{p.stock} <span className="text-xs text-muted-foreground">{p.unit}</span></td>
                      <td className="text-right">{p.purchasePrice ?? "—"}</td>
                      <td className="hidden text-right sm:table-cell">{rs(Math.max(0, p.stock) * (p.purchasePrice ?? 0))}</td>
                      <td className="pl-1 text-right">{mfgAdmin ? <Button size="sm" variant={hasRecipe.has(p.id) ? "outline" : "ghost"} className="h-7 px-2" title="Manufacture" aria-label={`Manufacture ${p.name}`} onClick={(e) => { e.stopPropagation(); setSel(p.id); setEdit(toEdit(p)); setMfgQty(""); setTimeout(() => document.getElementById("mfg-box")?.scrollIntoView({ block: "center" }), 50); }}><Factory className="size-3.5" /></Button> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data && !list.length ? <p className="py-4 text-center text-xs text-muted-foreground">No products found.</p> : null}
            </div>
          </section>

          <section id="inv-detail" className="min-w-0 scroll-mt-20 space-y-3 rounded-xl border border-border bg-card p-3">
            {!cur || !edit ? <p className="py-10 text-center text-sm text-muted-foreground">Select a product — details, stock adjustment and stock ledger here.</p> : (
              <>
                <div><p className="font-bold text-foreground">{cur.name}</p><p className="text-xs text-muted-foreground">Stock {cur.stock} {cur.unit} · Sale price {rs(cur.salePrice)}</p></div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <F k="sku" label="Item code" /><label className="text-xs text-muted-foreground">Barcode<span className="flex gap-1"><ProductBarcodeInput value={edit.barcode} onChange={(code) => setEdit((x) => x ? setWithCodes(x, "barcode", code) : x)} /><ScanButton label="Scan barcode for this item" size="icon-sm" className="shrink-0" onCode={(code) => setEdit((x) => (x ? setWithCodes(x, "barcode", code) : x))} /></span></label><label className="text-xs text-muted-foreground">Category<CategoryInput className={posInput} value={edit?.category ?? ""} onChange={(v) => setEdit((x) => (x ? { ...x, category: v } : x))} /></label><F k="brand" label="Brand" />
                  <F k="salePrice" label="Sale price (POS rate)" dec /><F k="purchasePrice" label="Purchase price" dec /><F k="wholesalePrice" label="Wholesale price" dec /><F k="wholesaleMinQty" label="Min wholesale qty" dec /><F k="onlineSalePrice" label="Online sale price" dec /><F k="onlineWholesalePrice" label="Online wholesale price" dec /><F k="minSalePrice" label="Min sale price" dec />
                  <F k="minStock" label="Min stock (alert)" dec /><F k="taxPercent" label="Tax %" dec />
                  <label className="col-span-2 text-xs text-muted-foreground sm:col-span-3">Search tags (other names, separated by commas — add as many as you like)<input className={posInput} value={edit.tags} maxLength={500} placeholder="e.g. glycerol,glycerine,vegetable glycerine" onChange={(e) => { const v = e.target.value; setEdit((x) => (x ? { ...x, tags: v } : x)); }} aria-label="Search tags" /></label>
                </div>
                <Button onClick={saveEdit}>Details save</Button>
                {mfgAdmin ? <MfgGate mode="use"><div data-pf={pf("manufacturing", "Production")} id="mfg-box" className="space-y-2 rounded-lg border border-primary/40 p-2">
                  <p className="flex items-center gap-2 text-sm font-semibold text-foreground"><Factory className="size-4 text-primary" /> Manufacture</p>
                  {hasRecipe.has(cur.id) ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <input className={`${posInput} w-36`} inputMode="decimal" placeholder={`Qty (${cur.unit})`} value={mfgQty} onChange={(e) => setMfgQty(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void doManufacture(); }} aria-label="Quantity to manufacture" />
                      <Button onClick={doManufacture}><Factory /> Manufacture</Button>
                      {mfgSetup ? <Link to="/item-manufacturing" search={{ product: cur.id }} className="text-xs text-primary underline">Edit setup</Link> : null}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">No manufacturing setup for this item yet.{mfgSetup ? <> <Link to="/item-manufacturing" search={{ product: cur.id }} className="text-primary underline">Set up in Item Manufacturing</Link></> : " Ask the admin to set it up."}</p>
                  )}
                </div></MfgGate> : null}
                <div data-pf={pf("products", "Stock adjustment")} className="grid gap-2 rounded-lg border border-border p-2 sm:grid-cols-[auto_1fr_1fr_auto]">
                  <select className={posInput} value={adj.kind} onChange={(e) => setAdj({ ...adj, kind: e.target.value })} aria-label="Adjustment type"><option value="adjust_in">Stock in (+)</option><option value="adjust_out">Stock out (−)</option><option value="damage">Damage (−)</option><option value="opening">Opening (+)</option></select>
                  <input className={posInput} value={adj.qty} inputMode="decimal" onChange={(e) => setAdj({ ...adj, qty: e.target.value })} placeholder={`Qty (${cur.unit})`} aria-label="Adjust qty" />
                  <input className={posInput} value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} placeholder="Reason" />
                  <Button onClick={doAdjust}>Update</Button>
                </div>
                <p data-pf={pf("products", "Product history")} className="text-sm font-bold text-foreground">Stock ledger</p>
                <div data-pf={pf("products", "Product history")} className="max-h-72 overflow-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-xs text-muted-foreground"><th>Date</th><th>Type</th><th>Note</th><th className="text-right">Qty</th><th className="text-right">Balance</th></tr></thead>
                    <tbody>
                      {(led?.rows ?? []).map((r, i) => (
                        <tr key={i} className="border-t border-border"><td className="py-1 text-xs">{new Date(r.date).toLocaleString("en-PK")}</td><td>{KIND[r.kind] ?? r.kind}</td><td className="text-xs">{r.note}</td><td className={`text-right ${r.qty < 0 ? "text-destructive" : ""}`}>{r.qty > 0 ? "+" : ""}{r.qty}</td><td className="text-right font-semibold">{r.balance}</td></tr>
                      ))}
                    </tbody>
                  </table>
                  {led && !led.rows.length ? <p className="py-3 text-center text-xs text-muted-foreground">No movement yet.</p> : null}
                </div>
              </>
            )}
          </section>
        </div>
        </div>
      </div>
    </AppShell>
  );
}
