import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, CircleAlert, History, ListChecks, Loader2, Minus, PackageCheck, PencilRuler, Plus, Printer, Ruler, Trash2, Truck, Type } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { usePosAccess } from "@/components/pos-access";
import { Segment, SettingsCard, inp } from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { listProductsLite } from "@/lib/business.functions";
import { MAX_LABELS, countLabels, jobPages, perPage, rowFilled, type LabelRow } from "@/lib/label-job";
import { readMemory, rememberJob, writeMemory, type PastJob } from "@/lib/label-memory";
import { LAYOUT_PRESETS, MAX_LAYOUTS, addLayout, barsTooThin, codeProblem, fitDesign, outsideParts, presetLayout, renderTemplate, sizeText, switchLayout, type LabelValues, type LayoutPresetKey } from "@/lib/label-settings";
import { textCut } from "@/lib/label-text";
import { deviceScope, refreshIdentity } from "@/lib/offline-sync";
import { pf } from "@/lib/plan-gate";
import { productCode } from "@/lib/product-codes";
import { readDevicePrinters, writeDevicePrinters, type LabelChoice } from "@/lib/print/device-printers";
import { printBridge } from "@/lib/print/dispatch";
import { labelOutput } from "@/lib/print/label-output";
import { printToUsb, printToWindow, printToWindows } from "@/lib/print/print-labels";
import { getMySettings } from "@/lib/settings.functions";
import { chromeIntentUrl, pickUsbPrinter, usbBlocker, type UsbPrinter } from "@/lib/usb-label-printer";
import { cn } from "@/lib/utils";
import { DesignTab } from "./design-tab";
import { ItemSearch, type LabelItem } from "./item-search";
import { LabelCard, type LabelDesign } from "./label-card";
import { PickManyDialog, PurchaseDialog, type Picked } from "./pick-dialogs";
import { PrintSheet, type SheetJob } from "./print-sheet";
import { LabelPrinterDialog } from "./printer-dialog";
import { StickerDialog } from "./sticker-dialog";
import { useLabelConfig } from "./use-label-config";

const blank = (d: Partial<LabelRow> = {}): LabelRow => ({ id: crypto.randomUUID(), name: "", code: "", price: "", pack: "", qty: 1, ...d });
const SAMPLE: LabelRow = { id: "sample", name: "Sample item", code: "10012345", price: "920", pack: "250 gram", qty: 1, batch: "B-102", mfg: "01/2027", expiry: "12/2028" };
const cellInput = "h-10 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none focus:border-primary sm:border-transparent sm:bg-transparent sm:hover:border-border sm:focus:bg-background";
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** A label without its own code gets one from its name, so its barcode can still print. */
function autoCode(name: string, pack: string) {
  const base = name.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
  const end = pack.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 4);
  return base || end ? (base || "ITEM") + (end ? `-${end}` : "") : "";
}

/** A sticker drawn as large as its place allows. */
function MiniLabel({ design, size, values, w, h }: { design: LabelDesign; size: { widthMm: number; heightMm: number }; values: LabelValues; w: number; h: number }) {
  return <LabelCard design={design} size={size} values={values} scale={Math.min(w / size.widthMm, h / size.heightMm)} className="rounded-[3px] shadow-sm ring-1 ring-border" />;
}

function QtyBox({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="flex h-10 w-32 items-center rounded-md border border-border bg-background">
      <button type="button" aria-label="One label less" className="grid h-full w-9 place-items-center disabled:opacity-40" disabled={value <= 1} onClick={() => onChange(value - 1)}><Minus className="size-4" /></button>
      <input aria-label="How many labels" inputMode="numeric" className="h-full min-w-0 flex-1 bg-transparent text-center text-sm font-semibold tabular-nums outline-none" value={text ?? value} onFocus={(e) => { setText(String(value)); e.currentTarget.select(); }}
        onChange={(e) => { const t = e.target.value.replace(/\D/g, "").slice(0, 4); setText(t); if (Number(t) > 0) onChange(Number(t)); }} onBlur={() => setText(null)} />
      <button type="button" aria-label="One label more" className="grid h-full w-9 place-items-center" onClick={() => onChange(Math.min(9999, value + 1))}><Plus className="size-4" /></button>
    </div>
  );
}

export function LabelStudio() {
  const { config, change, undo, canUndo, state, ready, error, retry } = useLabelConfig();
  const { cfg, can } = usePosAccess();
  const settings = useQuery({ queryKey: ["my-settings"], queryFn: () => getMySettings(), staleTime: 5 * 60_000 });
  const products = useQuery({ queryKey: ["products-lite"], queryFn: () => listProductsLite(), staleTime: 60_000 });
  const items: LabelItem[] = useMemo(() => products.data?.products ?? [], [products.data]);
  const business = settings.data?.workspace.businessName?.trim() || "";
  const currency = settings.data?.workspace.currency?.trim() || "Rs";

  const [tab, setTab] = useState<"print" | "design">("print");
  const [rows, setRows] = useState<LabelRow[]>([]);
  const [past, setPast] = useState<PastJob[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [skip, setSkip] = useState(0);
  const [dialog, setDialog] = useState<"many" | "purchase" | "printer" | "sticker" | "new" | null>(null);
  const [dev, setDevState] = useState(readDevicePrinters);
  const [job, setJob] = useState<SheetJob | null>(null);
  const busy = useRef(false);
  const [working, setWorking] = useState(false);

  // The unfinished list and the last prints belong to one user of one firm on this device.
  const [owner, setOwner] = useState("");
  useEffect(() => {
    let gone = false;
    void refreshIdentity().then((r) => {
      const id = r ? `${r.userId}|${r.workspaceId}` : deviceScope();
      if (gone || !id) return;
      const m = readMemory(id);
      setRows((now) => (now.length ? now : m.rows));
      setPast(m.past);
      setOwner(id);
    });
    return () => { gone = true; };
  }, []);
  useEffect(() => { if (owner) writeMemory(owner, { rows, past }); }, [owner, rows, past]);

  const size = config.printers.find((p) => p.id === config.activePrinterId) ?? config.printers[0]!;
  const layout = config.layouts.find((l) => l.id === config.activeLayoutId) ?? config.layouts[0]!;
  const bridge = !!printBridge();
  const output = labelOutput(cfg, dev, bridge);
  const setLabelPrinter = (label: LabelChoice | undefined) => {
    const next = { ...readDevicePrinters(), label };
    if (!writeDevicePrinters(next)) { toast.error("This browser did not allow saving"); return; }
    setDevState(next);
    toast.success("Saved on this device");
  };

  const valuesFor = useCallback((r: LabelRow): LabelValues => ({
    business, currency, name: r.name.trim(), price: r.price.trim(), pack: r.pack.trim(), code: r.code.trim() || autoCode(r.name, r.pack), itemcode: r.code.trim(), qty: String(Math.max(1, r.qty)),
    date: new Date().toLocaleDateString("en-GB"), batch: r.batch?.trim() ?? "", mfg: r.mfg?.trim() ?? "", expiry: r.expiry?.trim() ?? "",
  }), [business, currency]);
  // A design without a shop name set yet would look empty here.
  const sampleValues = useMemo(() => ({ ...valuesFor(SAMPLE), business: business || "Shop name" }), [valuesFor, business]);

  const filled = rows.filter(rowFilled);
  const total = countLabels(rows);
  const current = rows.find((r) => r.id === chosen && rowFilled(r)) ?? filled[0] ?? null;
  const asks = (v: string) => config.fields.some((f) => f.enabled && f.template.includes(v));
  const extra = asks("{{batch}}") || asks("{{mfg}}") || asks("{{expiry}}");

  /** What will come out wrong for one item, in plain words. */
  const trouble = (r: LabelRow): string => {
    const v = valuesFor(r);
    if (config.barcode.enabled) {
      const bad = codeProblem(config.barcode.format, v.code);
      if (bad) return `Barcode will not print: this kind ${bad}`;
      if (barsTooThin(config.barcode, v.code)) return "The code is long for this sticker, so the barcode may not scan";
    }
    if (config.barcode.enabled && !r.code.trim()) return "This label has no saved code, so scanning it will not find an item. Type one under Barcode.";
    const cut = config.fields.find((f) => f.enabled && textCut(renderTemplate(f.template, v), f));
    return cut ? (cut.fit ? `${cut.label} is too long for this sticker, even in the smallest letters` : `${cut.label} is too long and will be cut`) : "";
  };
  const troubles = new Map(filled.slice(0, 300).map((r) => [r.id, trouble(r)] as const).filter(([, t]) => t));
  const cutSome = [...troubles.values()].some((t) => t.endsWith("will be cut"));
  const outside = outsideParts(config, size);

  const addItems = (list: Picked[], more: "set" | "sum" | "scan") => {
    const fresh = [...rows];
    let last = "";
    for (const { item, qty } of list) {
      const code = productCode(item), price = item.salePrice ? String(item.salePrice) : "";
      const same = fresh.findIndex((r) => r.name === item.name && r.code === code && r.price === price);
      if (same >= 0) { fresh[same] = { ...fresh[same]!, qty: Math.min(9999, more === "set" ? qty : fresh[same]!.qty + qty) }; last = fresh[same]!.id; }
      else { const r = blank({ name: item.name, code, price, qty }); fresh.push(r); last = r.id; }
    }
    setRows(fresh);
    setChosen(last);
    if (more !== "scan") toast.success(`${plural(list.length, "item")} added`);
  };
  const addOwn = (name = "") => {
    const r = blank({ name });
    setRows((l) => [...l, r]);
    setChosen(r.id);
    setTimeout(() => document.getElementById(`label-name-${r.id}`)?.focus(), 60);
  };
  const update = (id: string, d: Partial<LabelRow>) => setRows((l) => l.map((r) => (r.id === id ? { ...r, ...d } : r)));
  const drop = (next: LabelRow[], what: string) => { const before = rows; setRows(next); toast(what, { action: { label: "Undo", onClick: () => setRows(before) } }); };
  const byStock = () => {
    const stock = new Map(items.map((p) => [`${p.name}|${productCode(p)}`, p.stock]));
    let n = 0;
    const next = rows.map((r) => { const s = stock.get(`${r.name}|${r.code}`); if (s == null || s < 1) return r; n++; return { ...r, qty: Math.min(9999, Math.floor(s)) }; });
    if (!n) { toast.error("None of these items has stock"); return; }
    drop(next, `Labels now match the stock for ${plural(n, "item")}`);
  };

  const print = async (list: LabelRow[], test = false) => {
    const ok = list.filter(rowFilled);
    const count = countLabels(ok);
    if (busy.current) return;
    if (!count) { toast.error("Add an item first"); return; }
    if (count > MAX_LABELS) { toast.error(`At most ${MAX_LABELS} labels in one print`); return; }
    const out = output;
    if (out.via === "usb") {
      const why = usbBlocker();
      if (why === "ios") { toast.error("An iPhone cannot use USB printers. Use an Android phone or a computer."); return; }
      if (why !== "ok") { toast.error("USB printers work only in Google Chrome", why === "android-other-browser" ? { action: { label: "Open in Chrome", onClick: () => { window.location.href = chromeIntentUrl(window.location.href); } } } : undefined); return; }
    }
    if (out.via !== "window" && count > 300 && !window.confirm(`Print ${count} labels on ${out.name}?`)) return;
    busy.current = true;
    setWorking(true);
    try {
      // The browser shows its list of USB devices only right after a tap, so this comes before the drawing.
      let usb: UsbPrinter | null = null;
      if (out.via === "usb") {
        if (size.media === "a4") throw new Error("A USB label printer needs stickers on a roll. Change the sticker size.");
        usb = await pickUsbPrinter(false, out);
      }
      const root = await new Promise<HTMLElement>((done, failed) => setJob({ pages: jobPages(ok, size, test ? 0 : skip), done, failed }));
      if (usb && out.via === "usb") await printToUsb(root, size, usb, out.lang);
      else if (out.via === "windows") {
        const r = await printToWindows(root, size, out.deviceName);
        if (!r.ok) { toast.error(`${out.name}: ${r.error}. Some labels may already be out.`, { duration: 12000, action: { label: "Printer", onClick: () => setDialog("printer") } }); return; }
      } else await printToWindow(root, size);
      if (out.via !== "window") toast.success(`${plural(count, "label")} sent to ${out.name}`);
      if (!test) setPast((p) => rememberJob(p, ok, count));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Labels could not be printed", { duration: 10000, action: { label: "Printer", onClick: () => setDialog("printer") } });
    } finally { setJob(null); setWorking(false); busy.current = false; }
  };
  const printRef = useRef(print);
  printRef.current = print;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") { e.preventDefault(); void printRef.current(rowsRef.current); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const printTest = () => void print([{ ...(current ?? SAMPLE), qty: 1 }], true);

  const newDesign = (key: LayoutPresetKey) => {
    if (config.layouts.length >= MAX_LAYOUTS) { toast.error(`You can keep up to ${MAX_LAYOUTS} designs`); return; }
    change((c) => addLayout(c, presetLayout(key, size, crypto.randomUUID())));
    setDialog(null);
    toast.success("Design added");
  };

  const printerLine = output.via === "window" ? (output.hint ? `Choose ${output.hint} in the print window` : "You choose the printer in the print window") : `Prints directly${output.from === "shop" ? " (shop's printer)" : ""}`;
  const printerButton = (
    <button type="button" onClick={() => setDialog("printer")} className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 text-left outline-none hover:border-primary focus-visible:ring-3 focus-visible:ring-ring/30">
      <Printer className="size-5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-foreground">{output.via === "window" ? output.hint ?? "Set the label printer" : output.name}</span><span className="block text-xs text-muted-foreground">{printerLine}</span></span>
      {output.via !== "window" ? <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden="true" /> : null}
      <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
  const printButton = (className?: string) => (
    <Button data-pf={pf("labels", "Barcode label printing")} size="lg" className={className} disabled={!total || working || !ready} onClick={() => void print(rows)}>{working ? <Loader2 className="animate-spin" /> : <Printer />} {working ? "Printing…" : total ? `Print ${plural(total, "label")}` : "Print labels"}</Button>
  );
  const across = perPage(size);

  return (
    <AppShell title="Labels" subtitle="Barcode stickers for your items" active="/pos" wide>
      <div className="shrink-0 grow space-y-4 pb-6 pt-3">
        <div data-pf={pf("labels", "Custom label design")} className="sm:w-72"><Segment label="Labels page" value={tab} options={[{ v: "print", l: "Print labels" }, { v: "design", l: "Design" }]} onChange={(v) => setTab(v as "print" | "design")} /></div>

        {error ? <div className="flex items-center gap-3 rounded-xl border border-destructive/40 bg-card p-4 text-sm text-foreground"><CircleAlert className="size-5 shrink-0 text-destructive" /><span className="flex-1">Your label designs could not be loaded.</span><Button size="sm" variant="outline" onClick={retry}>Try again</Button></div> : null}

        {tab === "design" ? <DesignTab config={config} change={change} size={size} values={current ? { ...valuesFor(current), business: business || "Shop name" } : sampleValues} state={state} undo={undo} canUndo={canUndo} onSticker={() => setDialog("sticker")} onNew={() => setDialog("new")} /> : (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="min-w-0 space-y-4">
              <section className="space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4" aria-label="Add items">
                <ItemSearch items={items} loading={products.isLoading} currency={currency} onAdd={(item) => addItems([{ item, qty: 1 }], "scan")} onOwn={addOwn} />
                <div className="flex gap-2 overflow-x-auto pb-0.5">
                  <Button data-pf={pf("labels", "Bulk item labels")} size="sm" variant="outline" className="shrink-0" onClick={() => setDialog("many")}><ListChecks /> Many items</Button>
                  {can("manage_purchases") ? <Button data-pf={pf("labels", "Bulk item labels")} size="sm" variant="outline" className="shrink-0" onClick={() => setDialog("purchase")}><Truck /> From a purchase</Button> : null}
                  <Button size="sm" variant="outline" className="shrink-0" onClick={() => addOwn()}><Type /> Write my own</Button>
                  {past.length ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button size="sm" variant="outline" className="shrink-0"><History /> Print again <ChevronDown /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-72 max-w-[90vw]">
                        {past.map((p) => <DropdownMenuItem key={p.at} className="min-h-12" onSelect={() => drop(p.rows.map((r) => ({ ...r, id: crypto.randomUUID() })), "The earlier list is back")}><span className="min-w-0"><span className="block truncate font-semibold">{p.title}</span><span className="block text-xs text-muted-foreground">{plural(p.total, "label")} · {new Date(p.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })}</span></span></DropdownMenuItem>)}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </div>
              </section>

              {rows.length ? (
                <section className="overflow-hidden rounded-xl border border-border bg-card" aria-label="Print list">
                  <div className="flex flex-wrap items-center gap-1 border-b border-border px-4 py-2">
                    <h2 className="mr-auto text-sm font-bold text-foreground">Print list <span className="font-normal text-muted-foreground">({plural(filled.length, "item")}, {plural(total, "label")})</span></h2>
                    <Button size="sm" variant="ghost" onClick={byStock}><PackageCheck /> Same as stock</Button>
                    <Button size="sm" variant="ghost" aria-label="Clear the list" onClick={() => drop([], "List cleared")}><Trash2 /><span className="hidden sm:inline">Clear</span></Button>
                  </div>
                  <div className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1.3fr)_5.5rem_minmax(0,1fr)_8rem_2.5rem] gap-2 border-b border-border bg-muted/60 px-4 py-2 text-xs font-semibold text-muted-foreground sm:grid" aria-hidden="true"><span className="pl-2">Item</span><span className="pl-2">Barcode</span><span className="pl-2">Price</span><span className="pl-2">Pack</span><span className="text-center">Labels</span><span /></div>
                  <ul className="divide-y divide-border">
                    {rows.map((r) => {
                      const warn = troubles.get(r.id);
                      return (
                        <li key={r.id} onFocus={() => setChosen(r.id)} onClick={() => setChosen(r.id)} className={cn("border-l-4 px-3 py-2", current?.id === r.id ? "border-l-primary bg-primary/5" : "border-l-transparent")}>
                          <div className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[minmax(0,2.2fr)_minmax(0,1.3fr)_5.5rem_minmax(0,1fr)_8rem_2.5rem]">
                            <input id={`label-name-${r.id}`} className={cn(cellInput, "col-span-2 font-semibold sm:col-span-1")} aria-label="Item name" placeholder="Name on the label" maxLength={200} value={r.name} title={r.name} onChange={(e) => update(r.id, { name: e.target.value })} />
                            <input className={cellInput} aria-label="Barcode" placeholder={autoCode(r.name, r.pack) || "Barcode"} maxLength={80} value={r.code} onChange={(e) => update(r.id, { code: e.target.value })} />
                            <input className={cellInput} aria-label="Price" placeholder="Price" inputMode="decimal" maxLength={20} value={r.price} onChange={(e) => update(r.id, { price: e.target.value })} />
                            <input className={cn(cellInput, "col-span-2 sm:col-span-1")} aria-label="Pack" placeholder="250 gram" maxLength={60} value={r.pack} onChange={(e) => update(r.id, { pack: e.target.value })} />
                            <QtyBox value={Math.max(1, r.qty)} onChange={(qty) => update(r.id, { qty })} />
                            <Button size="icon-sm" variant="ghost" className="justify-self-end text-muted-foreground" aria-label={`Remove ${r.name || "label"}`} onClick={(e) => { e.stopPropagation(); drop(rows.filter((x) => x.id !== r.id), `${r.name || "Label"} removed`); }}><Trash2 /></Button>
                          </div>
                          {extra ? (
                            <div className="mt-2 grid grid-cols-3 gap-2 sm:max-w-lg">
                              {([["batch", "Batch no.", "{{batch}}"], ["mfg", "Mfg date", "{{mfg}}"], ["expiry", "Expiry date", "{{expiry}}"]] as const).filter(([, , v]) => asks(v)).map(([k, l]) => <label key={k} className="text-xs font-semibold text-muted-foreground">{l}<input className={cn(inp, "mt-0.5 px-2")} maxLength={40} value={r[k] ?? ""} onChange={(e) => update(r.id, { [k]: e.target.value })} /></label>)}
                            </div>
                          ) : null}
                          {warn ? <p className="mt-1 flex items-start gap-1.5 pl-2 text-xs font-medium text-destructive"><CircleAlert className="mt-px size-3.5 shrink-0" />{warn}</p> : null}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : (
                <section className="rounded-xl border border-dashed border-border bg-card px-4 py-10 text-center"><p className="text-base font-bold text-foreground">No labels yet</p><p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">Search an item above, or scan its barcode. New stock came in? Use From a purchase and every item is added at once.</p></section>
              )}
            </div>

            <div className="min-w-0 space-y-4 lg:sticky lg:top-3">
              <SettingsCard title={current ? current.name || current.code : "Example label"} hint={sizeText(size)}>
                <div className="space-y-3">
                  <div className="grid min-h-40 place-items-center overflow-hidden rounded-lg bg-muted p-4"><MiniLabel design={config} size={size} values={current ? valuesFor(current) : sampleValues} w={280} h={190} /></div>
                  {cutSome ? <Button size="sm" variant="outline" className="w-full" onClick={() => { change((c) => ({ ...c, fields: c.fields.map((f) => ({ ...f, fit: true })) })); toast.success("Long names now get smaller to fit", { action: { label: "Undo", onClick: undo } }); }}>Make long names fit</Button> : null}
                  {outside.length ? <p className="flex items-start gap-1.5 text-xs font-medium text-destructive"><CircleAlert className="mt-px size-3.5 shrink-0" />{outside[0]} goes outside the sticker, so it will be cut.</p> : null}
                  {outside.length ? <Button size="sm" variant="outline" className="w-full" onClick={() => { change((c) => ({ ...c, ...fitDesign(c, size) })); toast.success("The design now fits the sticker", { action: { label: "Undo", onClick: undo } }); }}>Fit the design to the sticker</Button> : null}
                </div>
              </SettingsCard>

              <section className="space-y-2" aria-label="Printer and stickers">
                {printerButton}
                <button type="button" onClick={() => setDialog("sticker")} className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 text-left outline-none hover:border-primary focus-visible:ring-3 focus-visible:ring-ring/30">
                  <Ruler className="size-5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-foreground">{size.name}</span><span className="block text-xs text-muted-foreground">Sticker size{size.name.includes(sizeText(size)) ? "" : `: ${sizeText(size)}`}</span></span>
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                </button>
                {size.media === "a4" ? <label className="flex items-center justify-between gap-3 px-1 text-sm text-foreground"><span>Stickers already used on the first page</span><input className={cn(inp, "w-20 text-center")} inputMode="numeric" value={skip} onChange={(e) => setSkip(Math.min(across - 1, Number(e.target.value.replace(/\D/g, "")) || 0))} /></label>
                  : across > 1 && total % across ? <p className="px-1 text-xs text-muted-foreground">{across} stickers print side by side, so {across - (total % across)} will stay empty in the last row.</p> : null}
              </section>
              <div data-pf={pf("labels", "Saved label profiles")}>
                <SettingsCard title="Design" action={<Button data-pf={pf("labels", "Custom label design")} size="sm" variant="ghost" onClick={() => setTab("design")}><PencilRuler /> Change</Button>}>
                  <div role="radiogroup" aria-label="Design" className="grid grid-cols-2 gap-2">
                    {config.layouts.map((l) => { const on = l.id === layout.id; return (
                      <button key={l.id} type="button" role="radio" aria-checked={on} onClick={() => change((c) => (c.activeLayoutId === l.id ? c : switchLayout(c, l.id)))} className={cn("min-w-0 rounded-lg border p-2 text-center outline-none focus-visible:ring-3 focus-visible:ring-ring/30", on ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border hover:bg-muted")}>
                        <span className="grid h-16 place-items-center overflow-hidden" aria-hidden="true"><MiniLabel design={on ? config : l} size={on ? size : config.printers.find((p) => p.id === l.printerId) ?? size} values={sampleValues} w={118} h={62} /></span>
                        <span className="mt-1 block truncate text-xs font-semibold text-foreground">{l.name}</span>
                      </button>); })}
                    <button type="button" onClick={() => setDialog("new")} className="grid min-h-24 place-items-center rounded-lg border border-dashed border-border text-xs font-semibold text-foreground hover:bg-muted"><span><Plus className="mx-auto mb-1 size-5" />New design</span></button>
                  </div>
                </SettingsCard>
              </div>

            </div>
          </div>
        )}
      </div>

      {tab === "print" ? (
        <div className="sticky bottom-0 z-20 -mx-3 flex items-center gap-2 border-t border-border bg-card px-3 py-3 sm:-mx-5 sm:px-5 xl:-mx-8 xl:px-8" role="region" aria-label="Print">
          <p className="mr-auto hidden min-w-0 sm:block"><span className="block truncate text-sm font-semibold text-foreground">{total ? `${plural(total, "label")} of ${sizeText(size)}` : "Nothing to print yet"}</span><span className="block truncate text-xs text-muted-foreground">{output.via === "window" ? printerLine : `To ${output.name}`}</span></p>
          <Button data-pf={pf("labels", "Barcode label printing")} variant="outline" size="lg" className="shrink-0 px-4" disabled={working || !ready} onClick={printTest}>Print 1 test</Button>
          {printButton("flex-1 sm:flex-none")}
        </div>
      ) : null}

      <PickManyDialog open={dialog === "many"} onOpenChange={(v) => setDialog(v ? "many" : null)} items={items} loading={products.isLoading} onAdd={(l) => addItems(l, "set")} />
      <PurchaseDialog open={dialog === "purchase"} onOpenChange={(v) => setDialog(v ? "purchase" : null)} items={items} onAdd={(l) => addItems(l, "sum")} />
      <LabelPrinterDialog open={dialog === "printer"} onOpenChange={(v) => setDialog(v ? "printer" : null)} output={output} dev={dev} setDev={setLabelPrinter} onTest={printTest} testing={working} />
      <StickerDialog open={dialog === "sticker"} onOpenChange={(v) => setDialog(v ? "sticker" : null)} config={config} change={change} />
      <Dialog open={dialog === "new"} onOpenChange={(v) => setDialog(v ? "new" : null)}>
        <DialogContent className="w-[min(42rem,calc(100%-2rem))] max-w-none p-4 sm:p-6" onEscapeKeyDown={(e) => e.stopPropagation()}>
          <DialogHeader><DialogTitle>New design</DialogTitle><DialogDescription>Start from a ready one. You can change everything after.</DialogDescription></DialogHeader>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {LAYOUT_PRESETS.map((p) => <button key={p.key} type="button" onClick={() => newDesign(p.key)} className="min-w-0 rounded-xl border border-border p-3 text-center outline-none hover:border-primary focus-visible:ring-3 focus-visible:ring-ring/30"><span className="grid h-24 place-items-center overflow-hidden rounded-lg bg-muted" aria-hidden="true"><MiniLabel design={p.build(size)} size={size} values={sampleValues} w={130} h={76} /></span><span className="mt-2 block text-sm font-semibold text-foreground">{p.name}</span></button>)}
          </div>
        </DialogContent>
      </Dialog>
      {job ? <PrintSheet job={job} design={config} size={size} valuesFor={valuesFor} /> : null}
    </AppShell>
  );
}
