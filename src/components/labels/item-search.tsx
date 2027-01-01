import { useMemo, useRef, useState } from "react";
import { Camera, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { BarcodeScannerDialog } from "@/components/barcode-scanner";
import { Button } from "@/components/ui/button";
import { allByCode, productCode } from "@/lib/product-codes";
import { productHas } from "@/lib/product-search";
import { cn } from "@/lib/utils";

export type LabelItem = { id: string; name: string; sku: string | null; barcode: string | null; category: string | null; tags: string | null; salePrice: number; stock: number };

/** Type a name or scan a code. A scanner types the code and presses Enter, so the item is added without a click. */
export function ItemSearch({ items, loading, currency, onAdd, onOwn }: { items: LabelItem[]; loading: boolean; currency: string; onAdd: (p: LabelItem) => void; onOwn: (name: string) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [camera, setCamera] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const term = q.trim().toLowerCase();
  const hits = useMemo(() => (term ? items.filter((p) => productHas(p, term)) : items).slice(0, 40), [items, term]);

  const add = (p: LabelItem) => { onAdd(p); setQ(""); setHi(0); setOpen(false); input.current?.focus(); };
  const code = (text: string) => {
    const found = allByCode(items, text);
    if (found.length === 1) { add(found[0]!); return true; }
    if (found.length > 1) { toast.error("More than one item has this code. Choose it from the list."); setQ(text); setOpen(true); return true; }
    return false;
  };
  const enter = () => {
    if (!term) return;
    if (code(q)) return;
    const hit = hits[hi];
    if (hit) add(hit);
    else if (!loading) { onOwn(q.trim()); setQ(""); setOpen(false); }
  };

  return (
    <div className="relative" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
          <input ref={input} value={q} role="combobox" aria-expanded={open} aria-controls="label-items" aria-label="Search an item or scan its barcode" autoComplete="off"
            placeholder="Search an item or scan its barcode"
            className="h-12 w-full rounded-lg border border-input bg-background pl-11 pr-3 text-base text-foreground outline-none focus:border-primary focus:ring-3 focus:ring-ring/20"
            onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
            onChange={(e) => { setQ(e.target.value); setHi(0); setOpen(true); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setHi((h) => Math.min(hits.length - 1, h + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); enter(); }
              else if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); }
            }} />
        </div>
        <Button type="button" variant="outline" size="icon" className="size-12 shrink-0" aria-label="Scan with the camera" title="Scan with the camera" onClick={() => setCamera(true)}><Camera /></Button>
      </div>
      {open && (term || hits.length) ? (
        <div id="label-items" role="listbox" aria-label="Items" className="absolute inset-x-0 top-full z-30 mt-1 max-h-80 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-xl">
          {loading ? <p className="p-3 text-sm text-muted-foreground">Loading items…</p> : null}
          {hits.map((p, i) => (
            <button key={p.id} type="button" role="option" aria-selected={i === hi} ref={(el) => { if (i === hi && el && open) el.scrollIntoView({ block: "nearest" }); }}
              onMouseDown={(e) => e.preventDefault()} onClick={() => add(p)}
              className={cn("flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left", i === hi ? "bg-accent" : "hover:bg-muted")}>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-foreground">{p.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{productCode(p) || "No code"} · {p.stock} in stock</span></span>
              {p.salePrice ? <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{currency} {p.salePrice}</span> : null}
              <Plus className="size-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
          {term && !hits.length && !loading ? (
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={enter} className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-foreground hover:bg-muted">
              <Plus className="size-4" /><span className="min-w-0"><span className="block font-semibold">Make a label for &ldquo;{q.trim()}&rdquo;</span><span className="block text-xs text-muted-foreground">No item has this name or code</span></span>
            </button>
          ) : null}
        </div>
      ) : null}
      <BarcodeScannerDialog open={camera} onOpenChange={setCamera} onCode={(c) => { setCamera(false); if (!code(c)) toast.error(`No item has the code ${c}`); }} />
    </div>
  );
}
