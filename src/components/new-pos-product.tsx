import { Button } from "@/components/ui/button";
import { posInput } from "@/components/pos-subnav";
import { UnitSelect } from "@/components/unit-select";
import { CategoryInput } from "@/components/category-input";
import { createPosProduct } from "@/lib/inventory.functions";
import { UNIT_GROUPS } from "@/lib/units";
import { setWithCodes } from "@/lib/product-codes";
import { ScanButton } from "@/components/barcode-scanner";
import { X } from "lucide-react";
import { ProductBarcodeInput } from "@/components/product-barcode-input";
import { useState } from "react";
import { toast } from "sonner";

const EMPTY = { name: "", sku: "", barcode: "", category: "", brand: "", tags: "", sale_price: "", purchase_price: "", wholesale_price: "", wholesale_min_qty: "", stock: "", min_stock: "", tax_percent: "", online_sale_price: "", online_wholesale_price: "" };
type K = keyof typeof EMPTY;

export function NewPosProduct({ onClose, onSaved, initialCode = "" }: { onClose: () => void; onSaved: () => void; initialCode?: string }) {
  const [f, setF] = useState(initialCode ? { ...EMPTY, sku: initialCode, barcode: initialCode } : EMPTY);
  const [group, setGroup] = useState(UNIT_GROUPS[0].group);
  const [unit, setUnit] = useState("piece");
  const [saving, setSaving] = useState(false);
  const I = ({ k, label, dec }: { k: K; label: string; dec?: boolean }) => (
    <label className="text-xs text-muted-foreground">{label}<input className={posInput} value={f[k]} inputMode={dec ? "decimal" : undefined} onChange={(e) => { const v = e.target.value; setF((x) => setWithCodes(x, k, v)); }} /></label>
  );
  const save = async () => {
    if (!f.name.trim()) return toast.error("Enter product name");
    for (const k of ["sale_price", "purchase_price", "wholesale_price", "wholesale_min_qty", "stock", "min_stock", "tax_percent", "online_sale_price", "online_wholesale_price"] as K[]) if (f[k] !== "" && !isFinite(Number(f[k]))) return toast.error("Invalid number");
    setSaving(true);
    try { await createPosProduct({ data: { ...f, unit } }); toast.success("New item added"); setF(EMPTY); onSaved(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Add failed"); } finally { setSaving(false); }
  };
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-3">
      <div className="flex items-center"><p className="mr-auto font-bold text-foreground">New item</p><Button variant="ghost" size="icon" onClick={onClose} aria-label="Close"><X /></Button></div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="col-span-2">{I({ k: "name", label: "Product name" })}</div>
        <label className="text-xs text-muted-foreground">Unit category
          <select className={posInput} value={group} onChange={(e) => { const g = e.target.value; setGroup(g); const nextUnit = UNIT_GROUPS.find((x) => x.group === g)?.units[0]; if (nextUnit) setUnit(nextUnit); }} aria-label="Unit category">
            {UNIT_GROUPS.map((g) => <option key={g.group}>{g.group}</option>)}
          </select>
        </label>
        <label className="text-xs text-muted-foreground">Unit<UnitSelect className={posInput} value={unit} onChange={setUnit} group={group} /></label>
        {I({ k: "sku", label: "Item code" })}<label className="text-xs text-muted-foreground">Barcode<span className="flex gap-1"><ProductBarcodeInput value={f.barcode} disabled={saving} onChange={(code) => setF((x) => setWithCodes(x, "barcode", code))} /><ScanButton label="Scan barcode for this item" size="icon-sm" className="shrink-0" onCode={(code) => setF((x) => setWithCodes(x, "barcode", code))} /></span></label><label className="text-xs text-muted-foreground">Category<CategoryInput className={posInput} value={f.category} onChange={(v) => setF((x) => ({ ...x, category: v }))} /></label>{I({ k: "brand", label: "Brand" })}
        {I({ k: "sale_price", label: "Sale price", dec: true })}{I({ k: "purchase_price", label: "Purchase price", dec: true })}{I({ k: "wholesale_price", label: "Wholesale price", dec: true })}{I({ k: "wholesale_min_qty", label: "Min wholesale qty", dec: true })}{I({ k: "online_sale_price", label: "Online sale price", dec: true })}{I({ k: "online_wholesale_price", label: "Online wholesale price", dec: true })}{I({ k: "stock", label: "Opening stock", dec: true })}
        {I({ k: "min_stock", label: "Min stock", dec: true })}{I({ k: "tax_percent", label: "Tax %", dec: true })}
        <label className="col-span-2 text-xs text-muted-foreground sm:col-span-4">Search tags (other names, separated by commas — add as many as you like)<input className={posInput} value={f.tags} maxLength={500} placeholder="e.g. glycerol,glycerine,vegetable glycerine" onChange={(e) => { const v = e.target.value; setF((x) => ({ ...x, tags: v })); }} /></label>
      </div>
      <Button onClick={save} disabled={saving}>{saving ? "Saving..." : "Save item"}</Button>
    </section>
  );
}
