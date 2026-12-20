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
import { ArrowDown, ArrowLeft, ArrowUp, ClipboardList, Download, Factory, PackageSearch, Plus, Search, Table2, X } from "lucide-react";
import { listRecipes, manufactureProduct } from "@/lib/manufacturing.functions";
import { Link } from "@tanstack/react-router";
import { BulkUpdateProducts } from "@/components/bulk-update-products";
import { DemandOrder } from "@/components/demand-order";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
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
type SortKey = "name" | "stock" | "cost" | "value";
const PAGE = 200;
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
  const [tab, setTab] = useState<"details" | "stock">("details");
  const [sort, setSort] = useState<{ k: SortKey; d: 1 | -1 }>({ k: "name", d: 1 });
  const [limit, setLimit] = useState(PAGE);
  const [hi, setHi] = useState(-1);
  const searchRef = useRef<HTMLInputElement>(null);
  const dq = useDeferredValue(q);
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
    const t = dq.trim().toLowerCase();
    const rows = all.filter((p) => (filter === "all" || (filter === "low" ? isLow(p) : p.stock <= 0)) && (!cat || p.category === cat) && (!t || productHas(p, t)));
    if (sort.k === "name") return sort.d === 1 ? rows : [...rows].reverse();
    const val = (p: InvProduct) => (sort.k === "stock" ? p.stock : sort.k === "cost" ? p.purchasePrice ?? -1 : Math.max(0, p.stock) * (p.purchasePrice ?? 0));
    return [...rows].sort((a, b) => (val(a) - val(b)) * sort.d);
  }, [all, dq, filter, cat, sort, cfg.inventory.lowStockThreshold]);
  const cur = all.find((p) => p.id === sel);
  const stats = useMemo(() => ({
    value: all.reduce((s, p) => s + Math.max(0, p.stock) * (p.purchasePrice ?? 0), 0),
    noCost: all.filter((p) => p.purchasePrice == null).length,
    low: all.filter(isLow).length,
    out: all.filter((p) => p.stock <= 0).length,
  }), [all, cfg.inventory.lowStockThreshold]);
  // "/" jumps to the search box from anywhere on the screen; Esc there closes the open product.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
      if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); }
      else if (e.key === "Escape" && !typing && !document.querySelector("[role=dialog]")) { setSel(null); setEdit(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
    if (p) { setQ(code); setFilter("all"); setCat(""); setBulk(false); openProduct(p); toast.success(p.name); return; }
    if (activeStore.isAllStores) { setQ(code); return toast.error(`No item with code ${code}`); }
    setNewCode(code); setAdding(true); toast.message(`No item with code ${code} — add it as a new item`);
  };
  // Phones show one thing at a time: the list, or the chosen product.
  const showDetail = () => { if (typeof window !== "undefined") window.setTimeout(() => document.getElementById("inv-detail")?.scrollIntoView({ block: window.matchMedia("(max-width: 1023px)").matches ? "start" : "nearest" }), 60); };
  const openProduct = (p: InvProduct, to?: "details" | "stock") => { setSel(p.id); setEdit(toEdit(p)); if (to) setTab(to); showDetail(); };
  const closeProduct = () => { setSel(null); setEdit(null); };
  const field = (k: keyof Edit, label: string, dec?: boolean) => (
    <label key={k} className="text-xs text-muted-foreground">{label}<input className={posInput} value={edit?.[k] ?? ""} inputMode={dec ? "decimal" : undefined} onChange={(e) => { const v = e.target.value; setEdit((x) => (x ? setWithCodes(x, k, v) : x)); }} /></label>
  );
  const sortBy = (k: SortKey) => setSort((s) => (s.k === k ? { k, d: s.d === 1 ? -1 : 1 } : { k, d: k === "name" ? 1 : -1 }));
  const Th = (k: SortKey, label: string, cls = "") => (
    <th className={cls} aria-sort={sort.k === k ? (sort.d === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" onClick={() => sortBy(k)} className={`inline-flex items-center gap-0.5 py-2 uppercase tracking-wide hover:text-foreground ${sort.k === k ? "font-semibold text-foreground" : ""}`} title={`Sort by ${label.toLowerCase()}`}>{label}{sort.k === k ? (sort.d === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : null}</button>
    </th>
  );
  const pick = (f: "all" | "low" | "out") => { setFilter(f); setSection("inventory"); setBulk(false); setLimit(PAGE); };
  const filtered = !!q.trim() || filter !== "all" || !!cat;
  const stockTone = (p: InvProduct) => (p.stock <= 0 ? "bg-destructive/10 text-destructive" : isLow(p) ? "bg-warning/25 text-foreground" : "bg-success/10 text-success");
  const shown = list.slice(0, limit);
  const moveHi = (d: number) => { const i = Math.max(0, Math.min(shown.length - 1, hi + d)); setHi(i); document.getElementById(`inv-row-${i}`)?.scrollIntoView({ block: "nearest" }); };
  const ADJ: [string, string][] = [["adjust_in", "Stock in (+)"], ["adjust_out", "Stock out (−)"], ["damage", "Damage (−)"], ["opening", "Opening (+)"]];
  const chip = (id: "all" | "low" | "out", label: string, count: number, tone: string, gate?: string) => (
    <button key={id} type="button" data-pf={gate} aria-pressed={section === "inventory" && filter === id} onClick={() => pick(id)}
      className={`rounded-lg border bg-card px-3 py-2 text-left transition-colors hover:border-primary ${section === "inventory" && filter === id ? "border-primary ring-1 ring-primary" : "border-border"}`}>
      <span className="block text-xs text-muted-foreground">{label}</span><span className={`text-lg font-bold leading-tight tabular-nums ${count ? tone : "text-foreground"}`}>{count}</span>
    </button>
  );

  return (
    <AppShell title="Inventory" subtitle="Stock and products" active="/pos" wide>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-8 pt-3">
        <PosSubnav />
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded-lg border border-border bg-card p-1" role="tablist" aria-label="Inventory sections">
            <Button size="sm" role="tab" aria-selected={section === "inventory"} variant={section === "inventory" ? "default" : "ghost"} onClick={() => setSection("inventory")}><Table2 /> Inventory</Button>
            <Button size="sm" data-pf={pf("products", "Demand order")} role="tab" aria-selected={section === "demand"} variant={section === "demand" ? "default" : "ghost"} onClick={() => setSection("demand")}><ClipboardList /> Demand Order</Button>
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            <StoreSwitcher />
            {section === "inventory" ? <>
              <Button variant={bulk ? "secondary" : "outline"} data-pf={pf("products", "Bulk item update")} disabled={activeStore.isAllStores} onClick={() => setBulk((b) => !b)}><Table2 /> {bulk ? "Close bulk update" : "Bulk update items"}</Button>
              <Button variant={adding ? "secondary" : "default"} disabled={activeStore.isAllStores} onClick={() => setAdding((b) => !b)}><Plus /> New item</Button>
            </> : null}
          </div>
        </div>
        {activeStore.isAllStores ? <p className="rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground">Combined stock of all stores — select one store to add items or change stock.</p> : null}
        <div className={`grid grid-cols-2 gap-2 lg:grid-cols-4 ${bulk && section === "inventory" ? "hidden" : ""}`}>
          {chip("all", "All items", all.length, "text-foreground")}
          {chip("low", "Low stock", stats.low, "text-foreground", pf("products", "Low-stock / out-of-stock lists"))}
          {chip("out", "Out of stock", stats.out, "text-destructive", pf("products", "Low-stock / out-of-stock lists"))}
          <div className="rounded-lg border border-border bg-card px-3 py-2"><p className="text-xs text-muted-foreground">Stock value (purchase)</p><p className="truncate text-lg font-bold leading-tight tabular-nums text-foreground">{rs(stats.value)}</p></div>
        </div>
        {stats.noCost && !(bulk && section === "inventory") ? <p className="text-xs text-muted-foreground">{stats.noCost} products have no purchase price — open a product and enter it for an accurate stock value and profit (it also fills in automatically on purchase).</p> : null}
        <div className={section === "demand" ? "" : "hidden"}>
          <DemandOrder key={activeStore.isAllStores ? "all" : activeStore.store?.id ?? "loading"} products={all} threshold={cfg.inventory.lowStockThreshold} storeName={activeStore.isAllStores ? "All stores" : activeStore.store?.name ?? ""} ready={!!data && !!activeStore.stock} canOrder={can("manage_purchases") && !activeStore.isAllStores} refresh={refresh} />
        </div>
        <div className={section === "inventory" ? "space-y-3" : "hidden"}>
        {adding ? <NewPosProduct key={newCode} initialCode={newCode} onClose={() => { setAdding(false); setNewCode(""); }} onSaved={() => { setAdding(false); setNewCode(""); refresh(); }} /> : null}
        {bulk ? <BulkUpdateProducts products={all} inactiveProducts={(data?.inactive ?? []).map((p) => (activeStore.stock ? { ...p, stock: activeStore.stock.byId[p.id] ?? 0 } : p))} onClose={() => setBulk(false)} onSaved={refresh} /> : null}
        <div className={`grid min-w-0 grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] ${bulk ? "hidden" : ""}`}>
          <section className={`min-w-0 rounded-xl border border-border bg-card ${cur ? "hidden lg:block" : ""}`} aria-label="Product list">
            <div className="space-y-2 border-b border-border p-3">
              <div className="flex gap-2">
                <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-background px-3 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary">
                  <Search className="size-4 shrink-0 text-primary" />
                  <input ref={searchRef} className="min-w-0 flex-1 bg-transparent text-sm outline-none" value={q} placeholder="Search name, item code, barcode, category or tag" aria-label="Search products"
                    onChange={(e) => { setQ(e.target.value); setHi(-1); setLimit(PAGE); }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown") { e.preventDefault(); moveHi(1); }
                      else if (e.key === "ArrowUp") { e.preventDefault(); moveHi(-1); }
                      else if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); setHi(-1); }
                      else if (e.key === "Enter") { const p = (q.trim() ? findByCode(all, q) : null) ?? shown[hi] ?? (q.trim() ? shown[0] : undefined); if (p) { e.preventDefault(); openProduct(p); } }
                    }} />
                  {q ? <button type="button" aria-label="Clear search" className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground" onClick={() => { setQ(""); setHi(-1); searchRef.current?.focus(); }}><X className="size-4" /></button>
                    : <kbd className="hidden shrink-0 rounded border border-border px-1.5 text-[10px] text-muted-foreground lg:inline">/</kbd>}
                </label>
                <ScanButton label="Scan item barcode" size="icon-sm" className="size-11 shrink-0" onCode={scanFind} />
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <select className={`${posInput} h-9! w-auto! min-w-0 max-w-full`} value={cat} onChange={(e) => { setCat(e.target.value); setLimit(PAGE); }} aria-label="Category" data-pf={pf("products", "Item categories")}><option value="">Every category</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>
                  <span className="shrink-0 text-xs text-muted-foreground" aria-live="polite">{list.length} {list.length === 1 ? "item" : "items"}</span>
                  {filtered ? <button type="button" className="shrink-0 text-xs font-medium text-primary underline" onClick={() => { setQ(""); setCat(""); setFilter("all"); setHi(-1); }}>Clear</button> : null}
                </div>
                <Button variant="outline" size="sm" onClick={exportCsv} title="Download this list as CSV"><Download /> CSV</Button>
              </div>
            </div>
            <div className="max-h-[max(22rem,calc(100dvh-21rem))] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)]"><tr className="text-left text-xs text-muted-foreground"><th className="w-8 pl-3 pr-1 text-left" title="Row number">#</th>{Th("name", "Product", "pl-1")}<th className="hidden md:table-cell">Category</th>{Th("stock", "Stock", "text-right")}{Th("cost", "Cost", "hidden pl-3 text-right sm:table-cell")}<th className="hidden pl-3 text-right sm:table-cell">Sale</th>{Th("value", "Value", "hidden pl-3 text-right xl:table-cell")}<th className="w-10"></th></tr></thead>
                <tbody>
                  {shown.map((p, i) => (
                    <tr key={p.id} id={`inv-row-${i}`} onClick={() => openProduct(p)} className={`cursor-pointer border-t border-border hover:bg-accent ${sel === p.id ? "bg-accent" : i === hi ? "bg-accent/60" : ""}`}>
                      <td className="pl-3 pr-1 text-left text-xs tabular-nums text-muted-foreground">{i + 1}</td>
                      <td className="py-2 pl-1"><span className="font-medium text-foreground">{p.name}</span><span className="block text-xs text-muted-foreground">{[p.sku || p.barcode, p.brand].filter(Boolean).join(" · ")}</span></td>
                      <td className="hidden text-xs text-muted-foreground md:table-cell">{p.category}</td>
                      <td className="whitespace-nowrap text-right"><span className={`inline-block rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums ${stockTone(p)}`}>{p.stock} {p.unit}</span></td>
                      <td className="hidden pl-3 text-right tabular-nums sm:table-cell">{p.purchasePrice ?? "—"}</td>
                      <td className="hidden pl-3 text-right tabular-nums sm:table-cell">{p.salePrice}</td>
                      <td className="hidden whitespace-nowrap pl-3 text-right tabular-nums xl:table-cell">{rs(Math.max(0, p.stock) * (p.purchasePrice ?? 0))}</td>
                      <td className="pl-1 pr-2 text-right">{mfgAdmin ? <Button size="sm" variant={hasRecipe.has(p.id) ? "outline" : "ghost"} className="h-7 px-2" title="Manufacture" aria-label={`Manufacture ${p.name}`} onClick={(e) => { e.stopPropagation(); setMfgQty(""); openProduct(p, "stock"); }}><Factory className="size-3.5" /></Button> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data ? <p className="py-8 text-center text-xs text-muted-foreground">Loading items…</p> : null}
              {data && !list.length ? <p className="py-8 text-center text-sm text-muted-foreground">No products found.{filtered ? " Try a different search or press Clear." : ""}</p> : null}
              {list.length > shown.length ? <div className="border-t border-border p-2 text-center"><Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE)}>Show {Math.min(PAGE, list.length - shown.length)} more ({shown.length} of {list.length})</Button></div> : null}
            </div>
          </section>

          <section id="inv-detail" aria-label="Product details" className={`min-w-0 scroll-mt-20 rounded-xl border border-border bg-card lg:sticky lg:top-0 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto ${cur ? "" : "hidden lg:block"}`}>
            {!cur || !edit ? (
              <div className="flex flex-col items-center gap-2 px-4 py-16 text-center text-muted-foreground"><PackageSearch className="size-10 text-primary/60" /><p className="text-sm font-medium text-foreground">Select a product</p><p className="text-xs">Its prices, stock in / out and stock history open here.<span className="hidden lg:inline"> Press / to search, ↑ ↓ to move and Enter to open.</span></p></div>
            ) : (
              <>
                <div className="sticky top-0 z-10 space-y-2 border-b border-border bg-card p-3">
                  <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2">
                    <Button variant="ghost" size="sm" className="-ml-1 h-8 px-2 lg:hidden" onClick={closeProduct}><ArrowLeft /> List</Button>
                    <div className="col-start-2 min-w-0"><p className="truncate font-bold text-foreground" title={cur.name}>{cur.name}</p><p className="truncate text-xs text-muted-foreground">{[cur.sku || cur.barcode, cur.category, cur.brand].filter(Boolean).join(" · ") || "No item code"}</p></div>
                    <Button variant="ghost" size="sm" className="hidden h-8 px-2 lg:inline-flex" aria-label="Close product" onClick={closeProduct}><X /></Button>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className={`rounded-lg px-2 py-1.5 ${stockTone(cur)}`}><p className="text-[11px] opacity-80">Stock</p><p className="truncate text-sm font-bold tabular-nums">{cur.stock} {cur.unit}</p></div>
                    <div className="rounded-lg bg-muted px-2 py-1.5"><p className="text-[11px] text-muted-foreground">Sale price</p><p className="truncate text-sm font-bold tabular-nums text-foreground">{rs(cur.salePrice)}</p></div>
                    <div className="rounded-lg bg-muted px-2 py-1.5"><p className="text-[11px] text-muted-foreground">Stock value</p><p className="truncate text-sm font-bold tabular-nums text-foreground">{cur.purchasePrice == null ? "—" : rs(Math.max(0, cur.stock) * cur.purchasePrice)}</p></div>
                  </div>
                  <div className="grid grid-cols-2 gap-1 rounded-lg border border-border p-1" role="tablist" aria-label="Product sections">
                    <Button size="sm" role="tab" aria-selected={tab === "details"} variant={tab === "details" ? "default" : "ghost"} onClick={() => setTab("details")}>Details & prices</Button>
                    <Button size="sm" role="tab" aria-selected={tab === "stock"} variant={tab === "stock" ? "default" : "ghost"} onClick={() => setTab("stock")}>Stock & history</Button>
                  </div>
                </div>

                <div className={tab === "details" ? "space-y-4 p-3" : "hidden"}>
                  <fieldset className="space-y-2"><legend className="text-xs font-semibold uppercase tracking-wide text-foreground">Item</legend>
                    <div className="grid grid-cols-2 gap-2">
                      {field("sku", "Item code")}
                      <label className="text-xs text-muted-foreground">Barcode<span className="flex gap-1"><ProductBarcodeInput value={edit.barcode} onChange={(code) => setEdit((x) => x ? setWithCodes(x, "barcode", code) : x)} /><ScanButton label="Scan barcode for this item" size="icon-sm" className="shrink-0" onCode={(code) => setEdit((x) => (x ? setWithCodes(x, "barcode", code) : x))} /></span></label>
                      <label className="text-xs text-muted-foreground">Category<CategoryInput className={posInput} value={edit?.category ?? ""} onChange={(v) => setEdit((x) => (x ? { ...x, category: v } : x))} /></label>
                      {field("brand", "Brand")}
                      <label className="col-span-2 text-xs text-muted-foreground">Search tags (other names, separated by commas — add as many as you like)<input className={posInput} value={edit.tags} maxLength={500} placeholder="e.g. glycerol,glycerine,vegetable glycerine" onChange={(e) => { const v = e.target.value; setEdit((x) => (x ? { ...x, tags: v } : x)); }} aria-label="Search tags" /></label>
                    </div>
                  </fieldset>
                  <fieldset className="space-y-2"><legend className="text-xs font-semibold uppercase tracking-wide text-foreground">Prices</legend>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
                      {field("salePrice", "Sale price (POS rate)", true)}{field("purchasePrice", "Purchase price", true)}{field("minSalePrice", "Min sale price", true)}
                      {field("wholesalePrice", "Wholesale price", true)}{field("wholesaleMinQty", "Min wholesale qty", true)}{field("taxPercent", "Tax %", true)}
                      {field("onlineSalePrice", "Online sale price", true)}{field("onlineWholesalePrice", "Online wholesale price", true)}
                    </div>
                  </fieldset>
                  <fieldset className="space-y-2"><legend className="text-xs font-semibold uppercase tracking-wide text-foreground">Stock alert</legend>
                    <div className="grid grid-cols-2 gap-2">{field("minStock", "Min stock (alert)", true)}</div>
                  </fieldset>
                  <div className="sticky bottom-0 -mx-3 -mb-3 border-t border-border bg-card p-3"><Button className="w-full" onClick={saveEdit}>Save details</Button></div>
                </div>

                <div className={tab === "stock" ? "space-y-4 p-3" : "hidden"}>
                  <div data-pf={pf("products", "Stock adjustment")} className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-foreground">Change stock</p>
                    <div className="grid grid-cols-2 gap-1 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4" role="radiogroup" aria-label="Adjustment type">
                      {ADJ.map(([k, l]) => <Button key={k} type="button" size="sm" role="radio" aria-checked={adj.kind === k} variant={adj.kind === k ? "secondary" : "outline"} onClick={() => setAdj({ ...adj, kind: k })}>{l}</Button>)}
                    </div>
                    <div className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_auto] gap-2">
                      <input className={posInput} value={adj.qty} inputMode="decimal" onChange={(e) => setAdj({ ...adj, qty: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") void doAdjust(); }} placeholder={`Qty (${cur.unit})`} aria-label="Adjust qty" />
                      <input className={posInput} value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") void doAdjust(); }} placeholder="Reason" aria-label="Reason" />
                      <Button onClick={doAdjust}>Update</Button>
                    </div>
                  </div>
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
                  <div data-pf={pf("products", "Product history")} className="space-y-1">
                    <p className="text-xs font-semibold uppercase tracking-wide text-foreground">Stock history</p>
                    <div className="max-h-80 overflow-auto rounded-lg border border-border">
                      <table className="w-full text-sm">
                        <thead className="sticky top-0 bg-card"><tr className="text-left text-xs text-muted-foreground"><th className="py-1.5 pl-2">Date</th><th>Type</th><th className="text-right">Qty</th><th className="pr-2 text-right">Balance</th></tr></thead>
                        <tbody>
                          {(led?.rows ?? []).map((r, i) => (
                            <tr key={i} className="border-t border-border align-top"><td className="py-1.5 pl-2 text-xs text-muted-foreground">{new Date(r.date).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" })}</td><td>{KIND[r.kind] ?? r.kind}{r.note ? <span className="block text-xs text-muted-foreground">{r.note}</span> : null}</td><td className={`text-right tabular-nums ${r.qty < 0 ? "text-destructive" : "text-success"}`}>{r.qty > 0 ? "+" : ""}{r.qty}</td><td className="pr-2 text-right font-semibold tabular-nums">{r.balance}</td></tr>
                          ))}
                        </tbody>
                      </table>
                      {!led ? <p className="py-3 text-center text-xs text-muted-foreground">Loading…</p> : !led.rows.length ? <p className="py-3 text-center text-xs text-muted-foreground">No movement yet.</p> : null}
                    </div>
                  </div>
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
