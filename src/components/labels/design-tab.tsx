import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlignCenter, AlignLeft, AlignRight, Bold, CaseUpper, CheckCircle2, ChevronDown, CircleAlert, Copy, Italic, Loader2, MoveHorizontal, Plus, QrCode, Ruler, Trash2, Type, Underline, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { toast } from "sonner";
import { LabelCanvas, type CanvasSelection } from "@/components/label-canvas";
import { Fold } from "@/components/settings/sections";
import { NumberBox, SettingsCard, inp } from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import {
  BARCODE_FORMATS, DEFAULT_FONT_FAMILY, FIELD_VARIABLES, FONT_FAMILIES, ITEM_CODE_FIELD_ID, MAX_LAYOUTS, VARIABLE_LABEL, addLayout, fitDesign, itemCodeField, outsideParts, removeLayout, renderTemplate,
  type BarcodeBlock, type BarcodeFormat, type LabelConfig, type LabelField, type LabelValues, type PrinterProfile,
} from "@/lib/label-settings";
import { textCut } from "@/lib/label-text";
import { friendlyTemplate, rawTemplate } from "@/lib/label-words";
import { cn } from "@/lib/utils";
import type { SaveState } from "./use-label-config";

type Change = (fn: (c: LabelConfig) => LabelConfig) => void;
const FORMAT_NAME: Partial<Record<BarcodeFormat, string>> = { CODE128: "Normal barcode (Code 128)", QR: "QR code", EAN13: "EAN-13 (13 digits)", EAN8: "EAN-8 (8 digits)", UPC: "UPC (12 digits)", CODE39: "Code 39", ITF14: "ITF-14 (cartons)", codabar: "Codabar", pharmacode: "Pharmacode" };
const QUICK = ["{{name}}", "{{price}}", "{{pack}}", "{{itemcode}}", "{{business}}", "{{batch}}", "{{mfg}}", "{{expiry}}", "{{date}}"] as const;
const QUICK_TEXT: Partial<Record<(typeof QUICK)[number], string>> = { "{{price}}": "{{currency}} {{price}}", "{{batch}}": "Batch: {{batch}}", "{{mfg}}": "Mfg: {{mfg}}", "{{expiry}}": "Exp: {{expiry}}" };

function Toggle({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" aria-pressed={on} aria-label={label} title={label} onClick={onClick} className={cn("grid size-10 flex-1 place-items-center rounded-md [&_svg]:size-4", on ? "bg-card text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>{children}</button>;
}
const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="space-y-1"><p className="text-xs font-semibold text-muted-foreground">{label}</p>{children}</div>;
const Num = ({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) => (
  <label className="block text-xs font-semibold text-muted-foreground">{label}<NumberBox label={label} className="mt-1" value={value} min={min} max={max} onChange={(v) => { if (v != null) onChange(v); }} /></label>
);
function SizeSlider({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return <label className="block text-xs font-semibold text-muted-foreground"><span className="flex justify-between">{label}<span className="tabular-nums text-foreground">{value}</span></span><input type="range" className="h-9 w-full accent-primary" aria-label={label} min={min} max={max} step={step} value={Math.min(max, value)} onChange={(e) => onChange(Number(e.target.value))} /></label>;
}

export function DesignTab({ config, change, size, values, state, undo, canUndo, onSticker, onNew }: {
  config: LabelConfig; change: Change; size: PrinterProfile; values: LabelValues; state: SaveState; undo: () => void; canUndo: boolean; onSticker: () => void; onNew: () => void;
}) {
  const [sel, setSel] = useState<CanvasSelection>(null);
  const [zoom, setZoom] = useState(1);
  const [room, setRoom] = useState(600);
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRoom(el.clientWidth - 48));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { setSel(null); }, [config.activeLayoutId]);
  const scale = Math.max(1.5, Math.min(room / size.widthMm, 360 / size.heightMm, 14)) * zoom;

  const layout = config.layouts.find((l) => l.id === config.activeLayoutId) ?? config.layouts[0]!;
  const field = sel?.kind === "field" ? config.fields.find((f) => f.id === sel.id) ?? null : null;
  const b = config.barcode;
  const patch = (id: string, d: Partial<LabelField>) => change((c) => ({ ...c, fields: c.fields.map((f) => (f.id === id ? { ...f, ...d } : f)) }));
  const bar = (d: Partial<BarcodeBlock>) => change((c) => ({ ...c, barcode: { ...c.barcode, ...d } }));
  const outside = outsideParts(config, size);
  const cut = config.fields.filter((f) => f.enabled && textCut(renderTemplate(f.template, values), f));

  const addText = (template: string, label: string) => {
    if (config.fields.length >= 40) { toast.error("A label can hold up to 40 texts"); return; }
    const id = template === "{{itemcode}}" && !config.fields.some((f) => f.id === ITEM_CODE_FIELD_ID) ? ITEM_CODE_FIELD_ID : crypto.randomUUID();
    const fontPt = Math.max(5, Math.min(10, Math.round(size.heightMm * 0.32)));
    const used = config.fields.filter((f) => f.enabled).map((f) => f.yMm + f.fontPt * 0.39);
    const yMm = Math.max(0, Math.min(size.heightMm - fontPt * 0.39 - 0.3, Math.max(0.5, ...used) + 0.3));
    const made: LabelField = id === ITEM_CODE_FIELD_ID ? { ...itemCodeField(size), fit: true }
      : { id, label, template, enabled: true, xMm: 1, yMm: Math.round(yMm * 10) / 10, widthMm: Math.max(10, size.widthMm - 2), fontPt, fontFamily: DEFAULT_FONT_FAMILY, bold: true, italic: false, uppercase: false, underline: false, align: "center", fit: true };
    change((c) => ({ ...c, fields: [...c.fields, made] }));
    setSel({ kind: "field", id });
    if (!template.includes("{{")) setTimeout(() => text.current?.select(), 60);
  };
  const removeField = (f: LabelField) => { change((c) => ({ ...c, fields: c.fields.filter((x) => x.id !== f.id) })); setSel(null); toast(`${f.label} removed`, { action: { label: "Undo", onClick: undo } }); };
  const copy = () => {
    if (config.layouts.length >= MAX_LAYOUTS) { toast.error(`You can keep up to ${MAX_LAYOUTS} designs`); return; }
    change((c) => addLayout(c, { id: crypto.randomUUID(), name: `${layout.name} copy`.slice(0, 60), fields: c.fields, barcode: c.barcode, printerId: c.activePrinterId }));
  };
  const insert = (v: string) => {
    if (!field) return;
    const el = text.current, shown = friendlyTemplate(field.template), at = el?.selectionStart ?? shown.length, end = el?.selectionEnd ?? at;
    const word = (at && shown[at - 1] !== " " ? " " : "") + friendlyTemplate(v);
    patch(field.id, { template: rawTemplate(shown.slice(0, at) + word + shown.slice(end)) });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + word.length, at + word.length); });
  };

  const parts = [
    ...config.fields.map((f) => ({ key: f.id, label: f.label, on: f.enabled, active: field?.id === f.id, pick: () => setSel({ kind: "field", id: f.id }), toggle: (v: boolean) => patch(f.id, { enabled: v }) })),
    { key: "barcode", label: b.format === "QR" ? "QR code" : "Barcode", on: b.enabled, active: sel?.kind === "barcode", pick: () => setSel({ kind: "barcode" }), toggle: (v: boolean) => { bar({ enabled: v }); if (v) setSel({ kind: "barcode" }); } },
  ];

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-4 max-lg:contents">
        <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-card" aria-label="Label design">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="sm"><Plus /> Add <ChevronDown /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-[70dvh] w-56 overflow-y-auto">
                {QUICK.map((v) => <DropdownMenuItem key={v} className="min-h-10" onSelect={() => addText(QUICK_TEXT[v] ?? v, VARIABLE_LABEL[v])}>{VARIABLE_LABEL[v]}</DropdownMenuItem>)}
                <DropdownMenuItem className="min-h-10" onSelect={() => { bar({ enabled: true, format: b.format === "QR" ? "CODE128" : b.format }); setSel({ kind: "barcode" }); }}>Barcode</DropdownMenuItem>
                <DropdownMenuItem className="min-h-10" onSelect={() => { bar({ enabled: true, format: "QR", heightMm: Math.max(b.heightMm, Math.min(12, size.heightMm - b.yMm)) }); setSel({ kind: "barcode" }); }}>QR code</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" variant="outline" onClick={() => addText("My text", "My text")}><Type /> My own text</Button>
            <Button size="sm" variant="ghost" disabled={!canUndo} onClick={undo}><Undo2 /> Undo</Button>
            <div className="ml-auto flex items-center">
              <Button size="icon-sm" variant="ghost" aria-label="Smaller view" disabled={zoom <= 0.5} onClick={() => setZoom((z) => z - 0.25)}><ZoomOut /></Button>
              <Button size="icon-sm" variant="ghost" aria-label="Bigger view" disabled={zoom >= 2.5} onClick={() => setZoom((z) => z + 0.25)}><ZoomIn /></Button>
              <span role="status" className={cn("ml-1 inline-flex w-24 items-center gap-1 text-xs font-semibold", state === "failed" ? "text-destructive" : "text-muted-foreground")}>
                {state === "saving" ? <><Loader2 className="size-3.5 animate-spin" /> Saving…</> : state === "failed" ? <><CircleAlert className="size-3.5" /> Not saved</> : <><CheckCircle2 className="size-3.5 text-success" /> Saved</>}
              </span>
            </div>
          </div>
          <div ref={box} className="overflow-auto bg-muted p-6" onPointerDown={() => setSel(null)}>
            <div className="mx-auto w-fit"><LabelCanvas config={config} printer={size} values={values} scale={scale} selection={sel} onSelect={setSel} onPatchField={patch} onPatchBarcode={bar} onEditText={() => text.current?.select()} /></div>
          </div>
          {outside.length ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-border bg-warning/20 px-4 py-2 text-sm text-foreground"><CircleAlert className="size-4 shrink-0" /><span className="min-w-0 flex-1">{outside.slice(0, 3).join(", ")} {outside.length === 1 ? "goes" : "go"} outside the sticker</span>
              <Button size="sm" variant="outline" onClick={() => change((c) => ({ ...c, ...fitDesign(c, size) }))}>Fit to the sticker</Button></div>
          ) : cut.length ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-border bg-warning/20 px-4 py-2 text-sm text-foreground"><CircleAlert className="size-4 shrink-0" /><span className="min-w-0 flex-1">{cut.map((f) => f.label).join(", ")}: the end is cut</span>
              <Button size="sm" variant="outline" onClick={() => change((c) => ({ ...c, fields: c.fields.map((f) => (cut.some((x) => x.id === f.id) ? { ...f, fit: true } : f)) }))}>Make it fit</Button></div>
          ) : <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">Drag a part to move it. Drag its corner to change the size. Changes save by themselves.</p>}
        </section>

        <div className="min-w-0 max-lg:order-3"><SettingsCard flush title="What is on the label" hint="Tap one to change it">
          <ul className="divide-y divide-border">
            {parts.map((p) => (
              <li key={p.key} className={cn("flex min-h-12 items-center gap-3 px-4", p.active && "bg-primary/10")}>
                <button type="button" aria-pressed={p.active} onClick={p.pick} className="flex min-h-12 min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium text-foreground">{p.key === "barcode" ? <QrCode className="size-4 shrink-0 text-muted-foreground" /> : <Type className="size-4 shrink-0 text-muted-foreground" />}<span className="truncate">{p.label}</span></button>
                <Switch checked={p.on} aria-label={`Show ${p.label}`} onCheckedChange={p.toggle} />
              </li>
            ))}
          </ul>
        </SettingsCard></div>
      </div>

      <div className="min-w-0 space-y-4 max-lg:order-2 lg:sticky lg:top-3">
        {field ? (
          <SettingsCard title={field.label} action={<Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => removeField(field)}><Trash2 /> Remove</Button>}>
            <div className="space-y-4">
              <Row label="Text">
                <input ref={text} className={inp} aria-label="Text" value={friendlyTemplate(field.template)} maxLength={300} onChange={(e) => patch(field.id, { template: rawTemplate(e.target.value) })} />
                <div className="flex flex-wrap gap-1 pt-1">{FIELD_VARIABLES.map((v) => <button key={v} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(v)} className="min-h-8 rounded-md border border-border px-2 text-xs text-foreground hover:bg-muted">+ {VARIABLE_LABEL[v]}</button>)}</div>
              </Row>
              <SizeSlider label="Letter size" value={field.fontPt} min={4} max={Math.max(30, Math.round(size.heightMm))} step={0.5} onChange={(fontPt) => patch(field.id, { fontPt })} />
              <div className="flex gap-1 rounded-lg bg-muted p-1" role="group" aria-label="Letter style">
                <Toggle on={field.bold} label="Bold" onClick={() => patch(field.id, { bold: !field.bold })}><Bold /></Toggle>
                <Toggle on={field.italic} label="Slanted" onClick={() => patch(field.id, { italic: !field.italic })}><Italic /></Toggle>
                <Toggle on={field.underline} label="Underline" onClick={() => patch(field.id, { underline: !field.underline })}><Underline /></Toggle>
                <Toggle on={field.uppercase} label="Capital letters" onClick={() => patch(field.id, { uppercase: !field.uppercase })}><CaseUpper /></Toggle>
              </div>
              <div className="flex gap-1 rounded-lg bg-muted p-1" role="group" aria-label="Side">
                <Toggle on={field.align === "left"} label="Left" onClick={() => patch(field.id, { align: "left" })}><AlignLeft /></Toggle>
                <Toggle on={field.align === "center"} label="Middle" onClick={() => patch(field.id, { align: "center" })}><AlignCenter /></Toggle>
                <Toggle on={field.align === "right"} label="Right" onClick={() => patch(field.id, { align: "right" })}><AlignRight /></Toggle>
              </div>
              <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-medium text-foreground"><span>Shrink long text to fit<span className="block text-xs font-normal text-muted-foreground">Long names get smaller instead of being cut</span></span><Switch checked={!!field.fit} onCheckedChange={(fit) => patch(field.id, { fit })} /></label>
              <Button size="sm" variant="outline" className="w-full" onClick={() => patch(field.id, { xMm: 1, widthMm: Math.max(5, size.widthMm - 2) })}><MoveHorizontal /> Use the full width</Button>
              <Fold label="Font, name and exact place">
                <div className="space-y-3">
                  <Row label="Font"><select className={inp} aria-label="Font" value={field.fontFamily || DEFAULT_FONT_FAMILY} onChange={(e) => patch(field.id, { fontFamily: e.target.value })}>{FONT_FAMILIES.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}</select></Row>
                  <Row label="Name in the list"><input className={inp} aria-label="Name in the list" maxLength={60} value={field.label} onChange={(e) => patch(field.id, { label: e.target.value })} /></Row>
                  <div className="grid grid-cols-3 gap-2"><Num label="From left" value={field.xMm} min={-50} max={300} onChange={(xMm) => patch(field.id, { xMm })} /><Num label="From top" value={field.yMm} min={-50} max={300} onChange={(yMm) => patch(field.id, { yMm })} /><Num label="Width" value={field.widthMm} min={2} max={300} onChange={(widthMm) => patch(field.id, { widthMm })} /></div>
                </div>
              </Fold>
            </div>
          </SettingsCard>
        ) : sel?.kind === "barcode" ? (
          <SettingsCard title={b.format === "QR" ? "QR code" : "Barcode"} action={<Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => { bar({ enabled: false }); setSel(null); }}><Trash2 /> Remove</Button>}>
            <div className="space-y-4">
              <Row label="Kind"><select className={inp} aria-label="Kind of barcode" value={b.format} onChange={(e) => bar({ format: e.target.value as BarcodeFormat })}>{[...BARCODE_FORMATS].sort((x, y) => Number(y === "QR") - Number(x === "QR")).sort((x, y) => Number(y === "CODE128") - Number(x === "CODE128")).map((f) => <option key={f} value={f}>{FORMAT_NAME[f] ?? f}</option>)}</select></Row>
              <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-medium text-foreground">Show the number under it<Switch checked={b.showText} onCheckedChange={(showText) => bar({ showText })} /></label>
              {b.showText ? <SizeSlider label="Number size" value={b.textPt} min={3} max={20} step={0.5} onChange={(textPt) => bar({ textPt })} /> : null}
              <SizeSlider label="Width (mm)" value={b.widthMm} min={5} max={Math.round(size.widthMm)} step={0.5} onChange={(widthMm) => bar({ widthMm })} />
              <SizeSlider label="Height (mm)" value={b.heightMm} min={3} max={Math.round(size.heightMm)} step={0.5} onChange={(heightMm) => bar({ heightMm })} />
              <Button size="sm" variant="outline" className="w-full" onClick={() => bar({ xMm: Math.round(((size.widthMm - b.widthMm) / 2) * 10) / 10 })}><MoveHorizontal /> Put in the middle</Button>
              <Fold label="Exact place"><div className="grid grid-cols-2 gap-2"><Num label="From left" value={b.xMm} min={-50} max={300} onChange={(xMm) => bar({ xMm })} /><Num label="From top" value={b.yMm} min={-50} max={300} onChange={(yMm) => bar({ yMm })} />{b.format !== "QR" ? <Num label="Bar width" value={b.moduleWidth} min={0.6} max={6} onChange={(moduleWidth) => bar({ moduleWidth })} /> : null}</div></Fold>
            </div>
          </SettingsCard>
        ) : (
          <SettingsCard title="This design">
            <div className="space-y-3">
              <Row label="Name"><input className={inp} aria-label="Design name" maxLength={60} value={layout.name} onChange={(e) => change((c) => ({ ...c, layouts: c.layouts.map((l) => (l.id === c.activeLayoutId ? { ...l, name: e.target.value } : l)) }))} /></Row>
              <Button variant="outline" className="w-full justify-start" onClick={onSticker}><Ruler /> <span className="truncate">{size.name}</span></Button>
              <Button variant="outline" className="w-full justify-start" onClick={onNew}><Plus /> New design</Button>
              <Button variant="outline" className="w-full justify-start" onClick={copy}><Copy /> Make a copy</Button>
              <Button variant="ghost" className="w-full justify-start text-destructive hover:text-destructive" disabled={config.layouts.length <= 1} onClick={() => { change((c) => removeLayout(c, c.activeLayoutId)); toast(`${layout.name} deleted`, { action: { label: "Undo", onClick: undo } }); }}><Trash2 /> Delete this design</Button>
            </div>
          </SettingsCard>
        )}
      </div>
    </div>
  );
}
