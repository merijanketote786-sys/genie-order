import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { NumberBox, Segment, SettingRow, SettingsCard, inp } from "@/components/settings/ui";
import { INVOICE_FONTS, INVOICE_TEXT_FIELDS, type InvoiceFont, type InvoiceTextField, type PaperFormat, type PosConfig, type TemplateId } from "@/lib/pos-config";
import { Fold } from "@/components/settings/sections";
import { Check, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

type Upd = (path: string, v: unknown) => void;
type Tpl = {
  id: string; name: string; printer: string; size: string; orientation: "Portrait" | "Landscape" | "Roll";
  format: PaperFormat; design: TemplateId; w: number; h: number; apply: Record<string, unknown>;
};

const A4 = (m: number, font: number, head: number) => ({
  "printing.layout.marginTop": m, "printing.layout.marginBottom": m, "printing.layout.marginLeft": m, "printing.layout.marginRight": m,
  "printing.layout.fontPt": font, "printing.layout.tableFontPt": font - 0.5, "printing.layout.headerPt": head,
});
const A5 = (o: "portrait" | "landscape", m: number, font: number) => ({ "printing.a5.orientation": o, "printing.a5.marginMm": m, "printing.a5.fontPt": font });
const TH = (font: number, extra: Record<string, unknown> = {}) => ({ "printing.thermal.fontPt": font, "printing.thermal.marginMm": 2, ...extra });
const CU = (w: number, h: number | null, m: number, font: number) => ({ "printing.custom.widthMm": w, "printing.custom.heightMm": h, ...A4(m, font, font + 6) });

export const PRINT_TEMPLATES: Tpl[] = [
  { id: "a4-modern", name: "A4 Modern", printer: "Laser / Inkjet", size: "A4", orientation: "Portrait", format: "a4", design: "modern", w: 210, h: 297, apply: A4(12, 10, 18) },
  { id: "a4-classic", name: "A4 Classic", printer: "Laser / Inkjet", size: "A4", orientation: "Portrait", format: "a4", design: "classic", w: 210, h: 297, apply: A4(15, 10.5, 20) },
  { id: "a4-compact", name: "A4 Compact (many items)", printer: "Laser / Inkjet", size: "A4", orientation: "Portrait", format: "a4", design: "compact", w: 210, h: 297, apply: A4(8, 8.5, 15) },
  { id: "a4-minimal", name: "A4 Minimal", printer: "Laser / Inkjet", size: "A4", orientation: "Portrait", format: "a4", design: "minimal", w: 210, h: 297, apply: A4(12, 10, 16) },
  { id: "a4-land", name: "A4 Landscape (wide table)", printer: "Laser / Inkjet", size: "297 × 210 mm", orientation: "Landscape", format: "custom", design: "modern", w: 297, h: 210, apply: CU(297, 210, 10, 10) },
  { id: "letter", name: "Letter", printer: "Laser / Inkjet", size: "8.5 × 11 in", orientation: "Portrait", format: "custom", design: "classic", w: 216, h: 279, apply: CU(216, 279, 12, 10) },
  { id: "a5-modern", name: "A5 Modern", printer: "Laser / Inkjet (half page)", size: "A5", orientation: "Portrait", format: "a5", design: "modern", w: 148, h: 210, apply: A5("portrait", 7, 8.5) },
  { id: "a5-compact", name: "A5 Compact", printer: "Laser / Inkjet (half page)", size: "A5", orientation: "Portrait", format: "a5", design: "compact", w: 148, h: 210, apply: A5("portrait", 5, 7.5) },
  { id: "a5-land-classic", name: "A5 Landscape Classic", printer: "Laser / Dot matrix", size: "A5", orientation: "Landscape", format: "a5", design: "classic", w: 210, h: 148, apply: A5("landscape", 7, 8.5) },
  { id: "a5-land-retail", name: "A5 Landscape Retail", printer: "Laser / Dot matrix", size: "A5", orientation: "Landscape", format: "a5", design: "retail", w: 210, h: 148, apply: A5("landscape", 6, 8) },
  { id: "t80-std", name: "Thermal 80mm Standard", printer: "Thermal receipt (80mm)", size: "80 mm roll", orientation: "Roll", format: "t80", design: "thermal", w: 80, h: 150, apply: TH(8.5, { "printing.thermal.showBarcode": false, "printing.thermal.showQr": false, "printing.thermal.showQtyRate": true }) },
  { id: "t80-full", name: "Thermal 80mm Detailed (barcode + QR)", printer: "Thermal receipt (80mm)", size: "80 mm roll", orientation: "Roll", format: "t80", design: "thermal", w: 80, h: 170, apply: TH(9, { "printing.thermal.showBarcode": true, "printing.thermal.showQr": true, "printing.thermal.showQtyRate": true }) },
  { id: "t58-std", name: "Thermal 58mm Standard", printer: "Thermal receipt (58mm)", size: "58 mm roll", orientation: "Roll", format: "t58", design: "thermal", w: 58, h: 140, apply: TH(8, { "printing.thermal.showBarcode": false, "printing.thermal.showQr": false, "printing.thermal.showQtyRate": true }) },
  { id: "t58-compact", name: "Thermal 58mm Compact", printer: "Thermal receipt (58mm)", size: "58 mm roll", orientation: "Roll", format: "t58", design: "thermal", w: 58, h: 120, apply: TH(7, { "printing.thermal.showBarcode": false, "printing.thermal.showQr": false, "printing.thermal.showQtyRate": false }) },
];

const DOCS = ["pos", "sale", "quotation", "return", "purchase", "purchase_return", "receipt"] as const;

const PAPER_TABS = [{ v: "all", l: "All" }, { v: "page", l: "A4" }, { v: "a5", l: "A5" }, { v: "t80", l: "80mm" }, { v: "t58", l: "58mm" }];
const tabOf = (t: Tpl) => (t.format === "a4" || t.format === "custom" ? "page" : t.format);
const SIZE_GROUPS: { title: string; keys: InvoiceTextField[] }[] = [
  { title: "Your shop", keys: ["businessName", "address", "phone", "email", "website", "taxId"] },
  { title: "Bill and customer", keys: ["title", "number", "dateTime", "customer", "customerPhone", "customerAddress", "meta"] },
  { title: "Item table", keys: ["tableHeader", "item", "sku", "barcode", "unit", "qty", "rate", "discount", "tax", "amount"] },
  { title: "Totals and payment", keys: ["subtotal", "totals", "grandTotal", "paid", "balance", "paymentMethod"] },
  { title: "Bottom of the page", keys: ["notes", "terms", "footer", "signature"] },
];

export function PrintTemplatesPicker({ draft, upd, disabled, onOpenContent }: { draft: PosConfig; upd: Upd; disabled: boolean; onOpenContent?: () => void }) {
  const current = draft.printing?.preset;
  const chosen = PRINT_TEMPLATES.find((t) => t.id === current);
  const [tab, setTab] = useState("all");
  const choose = (t: Tpl) => {
    for (const [k, v] of Object.entries(t.apply)) upd(k, v);
    upd(`printing.templates.${t.format}`, t.design);
    for (const d of DOCS) upd(`printing.defaults.${d}`, t.format);
    upd("printing.preset", t.id);
  };
  const custom = draft.printing?.customFields ?? [];
  const sized = Object.values(draft.printing?.fontSizes ?? {}).filter((v) => v != null).length;
  const setField = (i: number, patch: Partial<(typeof custom)[number]>) => upd("printing.customFields", custom.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <div className="space-y-4">
      <SettingsCard title="Paper and design" hint={chosen ? `Selected: ${chosen.name}` : "Pick the one that matches your printer. Every bill, return, purchase and receipt prints this way."}>
        <div className="mb-3 max-w-md"><Segment label="Paper" value={tab} options={PAPER_TABS} onChange={setTab} /></div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" role="radiogroup" aria-label="Print design">
          {PRINT_TEMPLATES.filter((t) => tab === "all" || tabOf(t) === tab).map((t) => {
            const on = current === t.id;
            const s = 64 / Math.max(t.w, t.h);
            return (
              <button key={t.id} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => choose(t)}
                className={`relative flex gap-3 rounded-xl border p-3 text-left transition-colors disabled:opacity-60 ${on ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border bg-background hover:border-primary/60"}`}>
                <div className="grid size-16 shrink-0 place-items-center" aria-hidden="true">
                  <div className="flex flex-col gap-0.5 rounded-sm border border-foreground/40 bg-card p-1" style={{ width: t.w * s, height: t.h * s }}>
                    <div className="h-1 w-2/3 rounded bg-foreground/50" />
                    <div className="h-0.5 w-full rounded bg-foreground/20" />
                    <div className="h-0.5 w-full rounded bg-foreground/20" />
                    <div className="h-0.5 w-4/5 rounded bg-foreground/20" />
                  </div>
                </div>
                <div className="min-w-0 pr-4">
                  <p className="text-sm font-semibold text-foreground">{t.name}</p>
                  <p className="text-xs text-muted-foreground">{t.printer}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{t.size} · {t.orientation}</p>
                </div>
                {on ? <span className="absolute right-2 top-2 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="size-3.5" /></span> : null}
              </button>
            );
          })}
        </div>
      </SettingsCard>

      <SettingsCard flush title="Letters" hint="Font and size of the text on the bill">
        <SettingRow label="Font" help="For the whole bill" htmlFor="print-font">
          <select id="print-font" className={inp} disabled={disabled} value={draft.printing?.fontFamily ?? "default"} onChange={(e) => upd("printing.fontFamily", e.target.value as InvoiceFont)}>
            {(Object.entries(INVOICE_FONTS) as [InvoiceFont, string][]).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </SettingRow>
        <div className="border-t border-border px-4 py-3">
          <Fold label={`Size of each text${sized ? ` (${sized} changed)` : ""}`}>
            <p className="mb-3 text-xs text-muted-foreground">Sizes are in points, 5 to 36. Leave a box empty to use the design's own size.{onOpenContent ? <> To hide something, open <button type="button" className="font-semibold text-foreground underline" onClick={onOpenContent}>Invoice content</button>.</> : null}</p>
            <div className="space-y-4">
              {SIZE_GROUPS.map((g) => (
                <div key={g.title}>
                  <p className="mb-2 text-xs font-semibold text-muted-foreground">{g.title}</p>
                  <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
                    {g.keys.map((key) => (
                      <div key={key} className="flex min-w-0 items-center justify-between gap-2 text-sm text-foreground">
                        <span className="min-w-0">{INVOICE_TEXT_FIELDS[key]}</span>
                        <NumberBox label={`${INVOICE_TEXT_FIELDS[key]} font size (pt)`} className="h-9 w-20 shrink-0 text-center" value={draft.printing?.fontSizes?.[key] ?? null} min={5} max={36} nullable placeholder="Auto" disabled={disabled} onChange={(v) => upd(`printing.fontSizes.${key}`, v ?? undefined)} />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Fold>
        </div>
      </SettingsCard>

      <SettingsCard title="Your own lines and charges" hint="Extra lines on the bill. Turn on “Add to total” for a charge such as delivery."
        action={<Button size="sm" variant="outline" disabled={disabled || custom.length >= 20} onClick={() => upd("printing.customFields", [...custom, { label: "", value: "", show: true, addToTotal: false }])}><Plus /> Add a line</Button>}>
        {!custom.length ? <p className="text-sm text-muted-foreground">None yet.</p> : null}
        <div className="space-y-3">
          {custom.map((c, i) => (
            <div key={i} className="space-y-2 rounded-lg border border-border p-3">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto]">
                <input className={inp} placeholder="Name, such as Delivery" maxLength={40} disabled={disabled} value={c.label} aria-label={`Line ${i + 1} name`} onChange={(e) => setField(i, { label: e.target.value })} />
                <input className={`${inp} col-span-2 row-start-2 sm:col-span-1 sm:row-start-auto`} placeholder="Value" maxLength={200} disabled={disabled} value={c.value} aria-label={`Line ${i + 1} value`} onChange={(e) => setField(i, { value: e.target.value })} />
                <Button size="icon-sm" variant="ghost" disabled={disabled} aria-label={`Remove line ${i + 1}`} onClick={() => upd("printing.customFields", custom.filter((_, j) => j !== i))}><Trash2 /></Button>
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                <label className="flex items-center gap-2"><Switch disabled={disabled} checked={c.show !== false} onCheckedChange={(v) => setField(i, { show: v })} /> Show on the bill</label>
                <label className="flex items-center gap-2"><Switch disabled={disabled} checked={c.addToTotal === true} onCheckedChange={(v) => setField(i, { addToTotal: v })} /> Add to total</label>
                <span className="flex items-center gap-2">Size <NumberBox label={`Line ${i + 1} font size (pt)`} className="h-9 w-20 text-center" value={c.sizePt ?? null} min={5} max={36} nullable placeholder="Auto" disabled={disabled} onChange={(v) => setField(i, { sizePt: v ?? undefined })} /></span>
              </div>
            </div>
          ))}
        </div>
      </SettingsCard>
    </div>
  );
}
