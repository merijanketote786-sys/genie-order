import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Loader2, Plus, Search, Truck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Segment, inp } from "@/components/settings/ui";
import { getPurchaseItems, listPurchases } from "@/lib/business.functions";
import { productCode } from "@/lib/product-codes";
import { productHas } from "@/lib/product-search";
import { cn } from "@/lib/utils";
import type { LabelItem } from "./item-search";

export type Picked = { item: LabelItem; qty: number };
const frame = "flex h-[88dvh] w-[min(42rem,calc(100%-2rem))] max-w-none flex-col gap-3 p-4 sm:p-6";
/** One label for each whole piece; a purchase of 2.5 needs 3. */
export const labelsFor = (n: number) => Math.min(999, Math.max(1, Math.ceil(n || 0)));

export function PickManyDialog({ open, onOpenChange, items, loading, onAdd }: { open: boolean; onOpenChange: (v: boolean) => void; items: LabelItem[]; loading: boolean; onAdd: (p: Picked[]) => void }) {
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [by, setBy] = useState<"each" | "stock">("each");
  const [each, setEach] = useState("1");
  useEffect(() => { if (open) { setQ(""); setCategory(""); setPicked(new Set()); setBy("each"); setEach("1"); } }, [open]);
  const categories = useMemo(() => [...new Set(items.map((p) => p.category?.trim()).filter((c): c is string => !!c))].sort(), [items]);
  const term = q.trim().toLowerCase();
  const shown = useMemo(() => items.filter((p) => (!category || p.category?.trim() === category) && productHas(p, term)), [items, category, term]);
  const all = shown.length > 0 && shown.every((p) => picked.has(p.id));
  const toggle = (ids: string[], on: boolean) => setPicked((s) => { const n = new Set(s); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; });
  const add = () => {
    const list = items.filter((p) => picked.has(p.id)).map((item) => ({ item, qty: by === "stock" ? Math.floor(item.stock) : labelsFor(Number(each)) }));
    const ok = list.filter((x) => x.qty > 0).map((x) => ({ ...x, qty: labelsFor(x.qty) }));
    if (!ok.length) { toast.error("These items have no stock"); return; }
    if (ok.length < list.length) toast.info(`${list.length - ok.length} without stock left out`);
    onAdd(ok);
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={frame} onEscapeKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader><DialogTitle>Choose many items</DialogTitle><DialogDescription>Tick the items that need labels</DialogDescription></DialogHeader>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><input className={cn(inp, "pl-9")} placeholder="Search name or code" aria-label="Search items" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          {categories.length ? <select className={cn(inp, "sm:w-52")} aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{categories.map((c) => <option key={c}>{c}</option>)}</select> : null}
        </div>
        <label className="flex min-h-10 cursor-pointer items-center gap-3 border-b border-border px-3 text-sm font-semibold text-foreground"><input type="checkbox" className="size-4 accent-primary" checked={all} disabled={!shown.length} onChange={() => toggle(shown.map((p) => p.id), !all)} />All {shown.length} shown<span className="ml-auto font-normal text-muted-foreground">{picked.size} chosen</span></label>
        <ul className="-mt-2 min-h-0 flex-1 divide-y divide-border overflow-y-auto" aria-label="Items">
          {loading ? <li className="p-4 text-sm text-muted-foreground">Loading items…</li> : !shown.length ? <li className="p-4 text-sm text-muted-foreground">No item found</li> : null}
          {shown.slice(0, 300).map((p) => (
            <li key={p.id}><label className={cn("flex min-h-12 cursor-pointer items-center gap-3 px-3 py-1.5", picked.has(p.id) ? "bg-accent" : "hover:bg-muted")}>
              <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={picked.has(p.id)} onChange={(e) => toggle([p.id], e.target.checked)} />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-foreground">{p.name}</span><span className="block truncate text-xs text-muted-foreground">{productCode(p) || "No code"}</span></span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{p.stock} in stock</span>
            </label></li>
          ))}
          {shown.length > 300 ? <li className="p-3 text-xs text-muted-foreground">Showing the first 300. Search to see others.</li> : null}
        </ul>
        <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="w-64 max-w-full"><Segment label="How many labels" value={by} options={[{ v: "each", l: "Same for each" }, { v: "stock", l: "As in stock" }]} onChange={(v) => setBy(v as "each" | "stock")} /></div>
            {by === "each" ? <input className={cn(inp, "w-20 shrink-0 text-center")} inputMode="numeric" aria-label="Labels for each item" value={each} onChange={(e) => setEach(e.target.value.replace(/\D/g, "").slice(0, 3))} /> : null}
          </div>
          <Button disabled={!picked.size} onClick={add}><Plus /> Add {picked.size || ""} item{picked.size === 1 ? "" : "s"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** New stock has just come in: labels for everything on a purchase bill, one per piece. */
export function PurchaseDialog({ open, onOpenChange, items, onAdd }: { open: boolean; onOpenChange: (v: boolean) => void; items: LabelItem[]; onAdd: (p: Picked[]) => void }) {
  const loadList = useServerFn(listPurchases);
  const loadItems = useServerFn(getPurchaseItems);
  const [id, setId] = useState<string | null>(null);
  useEffect(() => { if (open) setId(null); }, [open]);
  const list = useQuery({ queryKey: ["label-purchases"], queryFn: () => loadList({ data: { limit: 50 } }), enabled: open, staleTime: 30_000 });
  const bill = useQuery({ queryKey: ["label-purchase-items", id], queryFn: () => loadItems({ data: { id: id! } }), enabled: open && !!id });
  const bills = (list.data?.purchases ?? []).filter((p) => p.doc_type === "purchase");
  const lines = useMemo(() => (bill.data?.items ?? []).map((l) => {
    const item = items.find((p) => p.id === l.productId);
    return { qty: l.qty, unit: l.unit, item: item ?? { id: "", name: l.name, sku: null, barcode: null, category: null, tags: null, salePrice: 0, stock: 0 } };
  }), [bill.data, items]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={frame} onEscapeKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader><DialogTitle>Labels for a purchase</DialogTitle><DialogDescription>{id ? "One label for each piece. You can change the numbers in the list." : "Choose the purchase bill of the new stock"}</DialogDescription></DialogHeader>
        <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto border-t border-border">
          {list.isLoading || bill.isLoading ? <li className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading…</li> : null}
          {list.isError || bill.isError ? <li className="p-4 text-sm text-destructive">Could not load purchases. Check your internet and open this again.</li> : null}
          {!id ? bills.map((p) => (
            <li key={p.id}><button type="button" onClick={() => setId(p.id)} className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted">
              <Truck className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-foreground">{p.supplier_name || "No supplier name"}</span><span className="block text-xs text-muted-foreground">{p.doc_number} · {new Date(p.created_at).toLocaleDateString("en-GB")}</span></span>
              <span className="shrink-0 text-sm tabular-nums text-foreground">{p.grand_total.toLocaleString("en-PK")}</span>
            </button></li>
          )) : lines.map((l, i) => (
            <li key={i} className="flex min-h-12 items-center gap-3 px-3 py-1.5"><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-foreground">{l.item.name}</span><span className="block text-xs text-muted-foreground">Bought {l.qty} {l.unit}</span></span><span className="text-sm font-semibold tabular-nums text-foreground">{labelsFor(l.qty)} label{labelsFor(l.qty) === 1 ? "" : "s"}</span></li>
          ))}
          {!id && list.data && !bills.length ? <li className="p-4 text-sm text-muted-foreground">No purchase yet</li> : null}
        </ul>
        {id ? <div className="flex justify-between gap-2 border-t border-border pt-3"><Button variant="ghost" onClick={() => setId(null)}><ArrowLeft /> Other bills</Button><Button disabled={!lines.length} onClick={() => { onAdd(lines.map((l) => ({ item: l.item, qty: labelsFor(l.qty) }))); onOpenChange(false); }}><Plus /> Add {lines.length || ""} item{lines.length === 1 ? "" : "s"}</Button></div> : null}
      </DialogContent>
    </Dialog>
  );
}
