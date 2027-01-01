import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, CircleAlert, FileText, Monitor, Plus, Printer, ReceiptText, RefreshCw, Save, Store, Tag, Trash2, X, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { WindowsDownloadButton } from "@/components/windows-download";
import { usePosAccess } from "@/components/pos-access";
import { usePrintCenter } from "@/components/print-center";
import { Fold, sampleDoc } from "@/components/settings/sections";
import { Segment, SettingRow, SettingsCard, inp } from "@/components/settings/ui";
import { FORMAT_LABEL, type PaperFormat, type PrinterCfg, type PrinterRole } from "@/lib/pos-config";
import { permissionAwareError } from "@/lib/pos-errors";
import { savePrinters } from "@/lib/print-admin.functions";
import { devicePrinter, readDevicePrinters, withDevicePrinter, writeDevicePrinters, type DevicePrinters } from "@/lib/print/device-printers";
import { printBridge, shopPrinter, type BridgePrinter } from "@/lib/print/dispatch";
import { labelOutput, shopLabelPrinter } from "@/lib/print/label-output";
import { JOBS, PRESETS, claimJobs, guessPreset, isRoll, printerChanges, printerStatus, takesPaper, uniqueName } from "@/lib/print/printer-setup";
import { cn } from "@/lib/utils";

const ICON: Record<PrinterCfg["type"], LucideIcon> = { thermal: ReceiptText, a4: FileText, a5: FileText, label: Tag, other: Printer };
const TYPE_LABEL: Record<PrinterCfg["type"], string> = { thermal: "Receipt printer", a4: "A4 printer", a5: "A5 printer", label: "Label printer", other: "Other printer" };
const PAPER_ROLES: { role: PrinterRole; label: string }[] = [{ role: "thermal", label: "Any receipt roll" }, { role: "a4", label: "Any A4 page" }, { role: "a5", label: "Any A5 page" }];
const JOB_ICON = { pos: ReceiptText, sales: FileText, report: FileText } as const;

function Status({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <span className={cn("inline-flex items-center gap-1 text-xs font-semibold", ok ? "text-foreground" : "text-destructive")}>{ok ? <CheckCircle2 className="size-3.5 text-success" /> : <CircleAlert className="size-3.5" />}{children}</span>;
}

function PresetTiles({ onPick }: { onPick: (key: string) => void }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {PRESETS.map((p) => { const Icon = ICON[p.type]; return (
        <button key={p.key} type="button" onClick={() => onPick(p.key)} className="flex min-h-16 items-center gap-3 rounded-lg border border-border bg-background px-3 py-2 text-left outline-none hover:border-primary focus-visible:ring-3 focus-visible:ring-ring/30">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/15"><Icon className="size-5 text-foreground" /></span>
          <span className="min-w-0"><span className="block text-sm font-semibold text-foreground">{p.label}</span><span className="block text-xs text-muted-foreground">{p.hint}</span></span>
        </button>); })}
    </div>
  );
}

type Trouble = "ask" | "cut" | "paper" | "none";
/** After a test print: a fix for what went wrong, right where it is needed. */
function TestResult({ roll, desktop, dev, setDev, onAgain, onClose }: { roll: boolean; desktop: boolean; dev: DevicePrinters; setDev: (d: DevicePrinters) => void; onAgain: () => void; onClose: () => void }) {
  const [t, setT] = useState<Trouble>("ask");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: "center" }); }, [t]);
  const other = dev.rollLength === "printer" ? "fit" : "printer";
  return (
    <div ref={box} className="space-y-2 border-t border-border bg-muted/50 px-4 py-3" role="status">
      <div className="flex items-start gap-2"><p className="min-w-0 flex-1 text-sm font-semibold text-foreground">{t === "ask" ? "Did the test come out right?" : t === "cut" ? "Cut, sideways or too much blank paper" : t === "paper" ? "Wrong printer or paper" : "Nothing came out"}</p>
        <Button size="icon-sm" variant="ghost" aria-label="Close test result" onClick={onClose}><X /></Button></div>
      {t === "ask" ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => { toast.success("Printer is ready"); onClose(); }}>Yes, it is right</Button>
          <Button size="sm" variant="outline" onClick={() => setT("cut")}>Cut or sideways</Button>
          <Button size="sm" variant="outline" onClick={() => setT("paper")}>Wrong printer or paper</Button>
          <Button size="sm" variant="outline" onClick={() => setT("none")}>Nothing came out</Button>
        </div>
      ) : (
        <>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {t === "cut" && roll ? <li>{other === "printer" ? "Let the printer decide the receipt length, then test again." : "Go back to a length that fits the bill, then test again."}</li> : null}
            {t === "cut" && !roll ? <li>Check that the paper size of this printer is the paper inside it.</li> : null}
            {t === "cut" && !desktop ? <li>In the print window, set Margins to None and Scale to 100.</li> : null}
            {t === "paper" ? (desktop ? <li>Open Edit and choose the right Windows printer.</li> : <li>In the print window, choose this printer under Destination. Chrome remembers it for next time.</li>) : null}
            {t === "paper" ? <li>Open Edit and check the paper size.</li> : null}
            {t === "none" ? <><li>Check that the printer is on, connected and has paper.</li><li>Print a test page from Windows or from the phone&rsquo;s printer settings. If that fails too, the printer itself needs fixing.</li></> : null}
          </ul>
          <div className="flex flex-wrap gap-2">
            {t === "cut" && roll ? <Button size="sm" onClick={() => { setDev({ ...dev, rollLength: other }); setT("ask"); onAgain(); }}>Change it and test again</Button> : <Button size="sm" onClick={() => { setT("ask"); onAgain(); }}>Test again</Button>}
            <Button size="sm" variant="ghost" onClick={() => setT("ask")}>Back</Button>
          </div>
        </>
      )}
    </div>
  );
}

export function PrintersManager({ onDirty, onOpenDesign }: { onDirty?: (dirty: boolean) => void; onOpenDesign?: () => void }) {
  const qc = useQueryClient();
  const { cfg, can } = usePosAccess();
  const pc = usePrintCenter();
  const allowed = can("manage_printers") || can("settings");
  const bridge = printBridge();
  const [list, setList] = useState<PrinterCfg[]>(cfg.printers);
  const [defs, setDefs] = useState<Partial<Record<PrinterRole, string>>>(cfg.printerDefaults);
  const [sys, setSys] = useState<BridgePrinter[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [tested, setTested] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [scope, setScope] = useState<"shop" | "device">("shop");
  const [dev, setDevState] = useState(readDevicePrinters);
  const nameRef = useRef<HTMLInputElement>(null);

  // By content: a background refresh of the same settings must not wipe a printer that is being added.
  const savedKey = JSON.stringify([cfg.printers, cfg.printerDefaults]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reset = useCallback(() => { setList(cfg.printers); setDefs(cfg.printerDefaults); }, [savedKey]);
  useEffect(reset, [reset]);
  const refresh = useCallback(async () => { const b = printBridge(); if (!b) return; try { setSys(await b.getPrinters()); } catch { toast.error("Could not read the printers of this computer"); } }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const changes = useMemo(() => printerChanges({ list: cfg.printers, defs: cfg.printerDefaults }, { list, defs }), [cfg.printers, cfg.printerDefaults, list, defs]);
  const dirty = changes.length > 0;
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);
  const unnamed = list.find((p) => !p.name.trim());
  const draftCfg = useMemo(() => ({ ...cfg, printers: list, printerDefaults: defs }), [cfg, list, defs]);
  const paperOf = (k: (typeof JOBS)[number]["kind"]) => cfg.printing.defaults[k];

  const setDev = (next: DevicePrinters) => { if (writeDevicePrinters(next)) { setDevState(next); toast.success("Saved on this device"); } else toast.error("This browser did not allow saving"); };
  const save = async () => {
    if (unnamed) { setEditing(unnamed.id); toast.error("Give every printer a name"); return; }
    setSaving(true);
    try {
      const clean = Object.fromEntries(Object.entries(defs).filter(([, v]) => v && list.some((p) => p.id === v))) as Record<string, string>;
      await savePrinters({ data: { printers: list, defaults: clean } });
      toast.success("Printers saved");
      setEditing(null);
      await qc.invalidateQueries({ queryKey: ["pos-access"] });
    } catch (e) { const r = permissionAwareError(e, "Could not save printers"); toast.error(r.message); if (r.denied) void qc.invalidateQueries({ queryKey: ["pos-access"] }); } finally { setSaving(false); }
  };

  const add = (key: string, found?: BridgePrinter) => {
    if (list.length >= 30) { toast.error("You can keep up to 30 printers"); return; }
    const preset = PRESETS.find((p) => p.key === key)!;
    const base = found ? (found.displayName || found.name).slice(0, 55) : TYPE_LABEL[preset.type];
    const p: PrinterCfg = { id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: uniqueName(base, list), type: preset.type, paper: preset.paper, copies: 1, ...(found ? { deviceName: found.name } : {}) };
    setDefs(claimJobs(defs, list, p, paperOf));
    setList([...list, p]);
    setAdding(false);
    if (found) toast.success(`${p.name} added`);
    else { setEditing(p.id); setTimeout(() => { nameRef.current?.focus({ preventScroll: true }); nameRef.current?.select(); nameRef.current?.scrollIntoView({ block: "center" }); }, 60); }
  };
  const upd = (id: string, patch: Partial<PrinterCfg>) => setList(list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const remove = (p: PrinterCfg) => {
    const before = { list, defs };
    setList(list.filter((x) => x.id !== p.id));
    setDefs(Object.fromEntries(Object.entries(defs).filter(([, v]) => v !== p.id)));
    if (editing === p.id) setEditing(null);
    toast(`${p.name || "Printer"} removed`, { action: { label: "Undo", onClick: () => { setList(before.list); setDefs(before.defs); } } });
  };
  const test = async (p: PrinterCfg) => {
    setTested(null);
    await pc.print({ ...sampleDoc(), kind: isRoll(p.paper) ? "pos" : "sale" }, { format: p.paper, copies: 1, printer: p });
    setTested(p.id);
  };

  const labelPrinters = list.filter((p) => p.type === "label");
  const labelOut = labelOutput(cfg, dev, !!bridge);
  const labelHere = labelOut.via !== "window" ? `Now: ${labelOut.name}` : labelOut.hint ? `Now: ${labelOut.hint}, chosen in the print window` : "Now: chosen in the print window";
  const options = (paper?: PaperFormat) => list.map((p) => <option key={p.id} value={p.id}>{p.name || "Printer"} · {FORMAT_LABEL[p.paper]}{paper && !takesPaper(p.paper, paper) ? " (other paper)" : ""}</option>);
  const found = sys?.filter((s) => !list.some((p) => p.deviceName === s.name)) ?? [];

  return (
    <div className="space-y-4">
      {list.length === 0 ? (
        <section className="rounded-xl border border-border bg-card p-4 sm:p-6" aria-label="Add your first printer">
          <h3 className="text-base font-bold text-foreground">Which printer do you have?</h3>
          <p className="mb-4 text-sm text-muted-foreground">{allowed ? "Choose one to start. You can change everything later." : "No printer is added yet. An Admin can add one."}</p>
          {allowed ? <PresetTiles onPick={(k) => add(k)} /> : null}
        </section>
      ) : (
        <SettingsCard flush title="What prints where" hint={scope === "shop" ? "For every counter in the shop" : "Only on this device. Saved at once; other counters do not change."}
          action={<div className="w-full sm:w-72"><Segment label="Whose choice" value={scope} options={[{ v: "shop", l: "Whole shop" }, { v: "device", l: "This device only" }]} onChange={(v) => setScope(v as "shop" | "device")} /></div>}>
          <div className="divide-y divide-border">
            {JOBS.map((j) => {
              const Icon = JOB_ICON[j.role];
              const paper = paperOf(j.kind);
              const shop = shopPrinter(draftCfg, j.kind, paper);
              const mine = devicePrinter(cfg, j.role, dev);
              const now = scope === "device" ? mine ?? shop : shop;
              const id = `job-${scope}-${j.role}`;
              const wrong = now && !takesPaper(now.paper, paper) && !(scope === "device" && mine && (isRoll(mine.paper) || isRoll(paper)));
              return (
                <SettingRow key={id} htmlFor={id} label={<span className="inline-flex items-center gap-2"><Icon className="size-4 text-muted-foreground" />{j.label}</span>}
                  help={<>{j.help}. Paper: {FORMAT_LABEL[scope === "device" && mine && (isRoll(mine.paper) || isRoll(paper)) ? mine.paper : paper]}
                    {wrong ? <span className="mt-1 block font-semibold text-destructive">{now.name} has {FORMAT_LABEL[now.paper]} paper, but these print on {FORMAT_LABEL[paper]}. Choose another printer{onOpenDesign ? <> or <button type="button" className="underline underline-offset-2" onClick={onOpenDesign}>change the paper</button></> : null}.</span> : null}</>}>
                  {scope === "shop" ? (
                    <select id={id} className={inp} disabled={!allowed} value={list.some((p) => p.id === defs[j.role]) ? defs[j.role] : ""} onChange={(e) => setDefs({ ...defs, [j.role]: e.target.value || undefined })}>
                      <option value="">{shop && !defs[j.role] ? `Automatic (${shop.name})` : "Automatic"}</option>{options(paper)}
                    </select>
                  ) : (
                    <select id={id} className={inp} value={mine?.id ?? ""} onChange={(e) => setDev(withDevicePrinter(cfg, dev, j.role, e.target.value || null))}>
                      <option value="">{shop ? `Same as the shop (${shop.name})` : "Same as the shop"}</option>
                      {cfg.printers.map((p) => <option key={p.id} value={p.id}>{p.name} · {FORMAT_LABEL[p.paper]}</option>)}
                    </select>
                  )}
                </SettingRow>
              );
            })}
            <SettingRow htmlFor={scope === "shop" ? "job-shop-label" : undefined} label={<span className="inline-flex items-center gap-2"><Tag className="size-4 text-muted-foreground" />Barcode labels</span>} help={scope === "shop" ? "Stickers from the Labels page" : labelHere}>
              {scope === "shop" ? (
                <select id="job-shop-label" className={inp} disabled={!allowed || !labelPrinters.length} value={labelPrinters.some((p) => p.id === defs.label) ? defs.label : ""} onChange={(e) => setDefs({ ...defs, label: e.target.value || undefined })}>
                  <option value="">{labelPrinters.length ? `Automatic (${labelPrinters[0]!.name || "Label printer"})` : "Add a label printer first"}</option>
                  {labelPrinters.map((p) => <option key={p.id} value={p.id}>{p.name || "Label printer"}</option>)}
                </select>
              ) : <Link to="/pos-labels" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-full")}>Choose on the Labels page</Link>}
            </SettingRow>
            {scope === "device" ? (
              <SettingRow htmlFor="roll-length" label="Receipt length" help="Change this only if receipts come out cut, sideways or with extra blank paper">
                <select id="roll-length" className={inp} value={dev.rollLength ?? "fit"} onChange={(e) => setDev({ ...dev, rollLength: e.target.value as "fit" | "printer" })}>
                  <option value="fit">Fit the bill</option><option value="printer">Use the printer&rsquo;s own setting</option>
                </select>
              </SettingRow>
            ) : (
              <div className="px-4 py-2"><Fold label="Choose by paper size instead">
                <p className="pb-1 text-xs text-muted-foreground">Used when the printer chosen above has different paper.</p>
                {PAPER_ROLES.map(({ role, label }) => (
                  <label key={role} className="flex flex-col gap-1 py-1.5 text-sm text-foreground sm:flex-row sm:items-center sm:justify-between">{label}
                    <select className={cn(inp, "sm:w-64")} disabled={!allowed} value={list.some((p) => p.id === defs[role]) ? defs[role] : ""} onChange={(e) => setDefs({ ...defs, [role]: e.target.value || undefined })}><option value="">Automatic</option>{options()}</select>
                  </label>
                ))}
              </Fold></div>
            )}
          </div>
        </SettingsCard>
      )}

      {bridge && allowed && found.length ? (
        <SettingsCard flush title="Found on this computer" hint="Add one and it prints directly, without a print window" action={<Button size="sm" variant="ghost" onClick={() => void refresh()}><RefreshCw /> Look again</Button>}>
          <ul className="divide-y divide-border">
            {found.map((s) => { const st = printerStatus(s.status); return (
              <li key={s.name} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-foreground">{s.displayName || s.name}</p><p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground"><Status ok={st.ok}>{st.text}</Status>{s.isDefault ? "Windows default" : null}</p></div>
                <Button size="sm" variant="outline" onClick={() => add(guessPreset(s.displayName || s.name).key, s)}><Plus /> Add</Button>
              </li>); })}
          </ul>
        </SettingsCard>
      ) : null}

      {list.length ? (
        <section className="space-y-3" aria-label="Your printers">
          <div className="flex items-center gap-2">
            <h3 className="mr-auto text-sm font-bold text-foreground">Your printers <span className="font-normal text-muted-foreground">({list.length})</span></h3>
            {allowed ? <Button size="sm" variant={adding ? "ghost" : "outline"} aria-expanded={adding} onClick={() => setAdding(!adding)}>{adding ? <><X /> Close</> : <><Plus /> Add printer</>}</Button> : null}
          </div>
          {adding ? <div className="rounded-xl border border-border bg-card p-4"><p className="mb-3 text-sm font-semibold text-foreground">Which kind?</p><PresetTiles onPick={(k) => add(k)} /></div> : null}
          {list.map((p) => {
            const Icon = ICON[p.type];
            const open = editing === p.id;
            const win = p.deviceName && sys ? sys.find((s) => s.name === p.deviceName) : undefined;
            const st = win ? printerStatus(win.status) : null;
            const jobs = JOBS.filter((j) => shopPrinter(draftCfg, j.kind, paperOf(j.kind))?.id === p.id).map((j) => j.label);
            const here = cfg.printers.some((x) => x.id === p.id) && JOBS.some((j) => devicePrinter(cfg, j.role, dev)?.id === p.id);
            const isNew = !cfg.printers.some((x) => x.id === p.id);
            return (
              <article key={p.id} className={cn("overflow-hidden rounded-xl border bg-card", open ? "border-primary" : "border-border")} aria-label={p.name || "Printer"}>
                <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary/15"><Icon className="size-5 text-foreground" /></span>
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="flex flex-wrap items-center gap-x-2 text-sm font-bold text-foreground"><span className="min-w-0 break-words">{p.name || "Printer without a name"}</span>{isNew ? <span className="rounded-full bg-primary/20 px-2 text-xs font-semibold">Not saved yet</span> : null}</p>
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"><span>{FORMAT_LABEL[p.paper]}</span>{(p.copies ?? 1) > 1 ? <span>· {p.copies} copies</span> : null}
                      {bridge && p.deviceName && sys ? <Status ok={!!st?.ok}>{st ? st.text : "Not on this computer"}</Status> : null}</p>
                    <p className="text-xs text-muted-foreground">{p.type === "label" ? (shopLabelPrinter(draftCfg)?.id === p.id ? "Barcode labels (default)" : "For barcode labels") : jobs.length ? jobs.join(", ") : "Not used for anything yet"}{here ? " · chosen on this device" : ""}</p>
                  </div>
                  <div className="flex w-full gap-2 sm:w-auto">
                    <Button size="sm" variant="outline" className="flex-1 sm:flex-none" onClick={() => void test(p)}><Printer /> Test print</Button>
                    {allowed ? <Button size="sm" variant="ghost" className="flex-1 sm:flex-none" aria-expanded={open} aria-label={`Edit ${p.name || "printer"}`} onClick={() => setEditing(open ? null : p.id)}>{open ? "Done" : "Edit"} <ChevronDown className={cn("transition-transform", open && "rotate-180")} /></Button> : null}
                  </div>
                </div>
                {tested === p.id ? <TestResult roll={isRoll(p.paper)} desktop={!!bridge && !!p.deviceName} dev={dev} setDev={setDev} onAgain={() => void pc.print({ ...sampleDoc(), kind: isRoll(p.paper) ? "pos" : "sale" }, { format: p.paper, copies: 1, printer: p })} onClose={() => setTested(null)} /> : null}
                {open && allowed ? (
                  <div className="space-y-4 border-t border-border p-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="text-sm font-medium text-foreground">Name
                        <input ref={nameRef} className={cn(inp, "mt-1")} value={p.name} maxLength={60} placeholder="Such as Counter 1" onChange={(e) => upd(p.id, { name: e.target.value })} />
                      </label>
                      <label className="text-sm font-medium text-foreground">Kind of printer
                        <select className={cn(inp, "mt-1")} value={p.type} onChange={(e) => { const type = e.target.value as PrinterCfg["type"]; upd(p.id, { type, paper: type === "other" ? p.paper : type === "thermal" ? (isRoll(p.paper) ? p.paper : "t80") : PRESETS.find((x) => x.type === type)!.paper }); }}>
                          {(Object.keys(TYPE_LABEL) as PrinterCfg["type"][]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
                        </select>
                      </label>
                      <div className="text-sm font-medium text-foreground">Paper inside it
                        {p.type === "thermal" ? <div className="mt-1"><Segment label="Paper inside it" value={p.paper} options={[{ v: "t80", l: "80mm (wide)" }, { v: "t58", l: "58mm (narrow)" }]} onChange={(v) => upd(p.id, { paper: v as PaperFormat })} /></div> : (
                          <select aria-label="Paper inside it" className={cn(inp, "mt-1")} value={p.paper} onChange={(e) => upd(p.id, { paper: e.target.value as PaperFormat })}>{(Object.keys(FORMAT_LABEL) as PaperFormat[]).map((f) => <option key={f} value={f}>{f === "custom" ? `Custom (${cfg.printing.custom.widthMm} mm wide)` : FORMAT_LABEL[f]}</option>)}</select>
                        )}
                        {p.paper === "custom" && onOpenDesign ? <button type="button" className="mt-1 text-xs font-semibold underline underline-offset-2" onClick={onOpenDesign}>Change the custom size</button> : null}
                      </div>
                      <div className="text-sm font-medium text-foreground">Copies each time
                        <div className="mt-1 flex w-36 items-center rounded-md border border-border bg-background">
                          <button type="button" aria-label="Fewer copies" className="grid size-10 place-items-center text-lg disabled:opacity-40" disabled={(p.copies ?? 1) <= 1} onClick={() => upd(p.id, { copies: (p.copies ?? 1) - 1 })}>&minus;</button>
                          <span className="flex-1 text-center tabular-nums" aria-live="polite">{p.copies ?? 1}</span>
                          <button type="button" aria-label="More copies" className="grid size-10 place-items-center text-lg disabled:opacity-40" disabled={(p.copies ?? 1) >= 10} onClick={() => upd(p.id, { copies: (p.copies ?? 1) + 1 })}>+</button>
                        </div>
                      </div>
                      <label className="text-sm font-medium text-foreground sm:col-span-2">Windows printer
                        {bridge ? (
                          <select className={cn(inp, "mt-1")} value={p.deviceName ?? ""} onChange={(e) => upd(p.id, { deviceName: e.target.value || undefined })}>
                            <option value="">Not chosen: open the print window</option>
                            {p.deviceName && sys && !sys.some((s) => s.name === p.deviceName) ? <option value={p.deviceName}>{p.deviceName} (not on this computer)</option> : null}
                            {(sys ?? []).map((s) => <option key={s.name} value={s.name}>{s.displayName || s.name}</option>)}
                          </select>
                        ) : <input className={cn(inp, "mt-1")} value={p.deviceName ?? ""} maxLength={200} placeholder="Chosen in the Windows app" onChange={(e) => upd(p.id, { deviceName: e.target.value || undefined })} />}
                        <span className="mt-1 block text-xs font-normal text-muted-foreground">{bridge ? "Bills go straight to it, without a print window." : "Only the HB POS Windows app uses this. A browser always opens the print window."}</span>
                      </label>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
                      {p.type === "label" ? <Link to="/pos-labels" className="text-sm font-semibold text-foreground underline underline-offset-2">Design and print labels</Link> : null}
                      <Button size="sm" variant="ghost" className="ml-auto text-destructive hover:text-destructive" onClick={() => remove(p)}><Trash2 /> Remove printer</Button>
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </section>
      ) : null}

      {!bridge ? (
        <div className="flex gap-3 rounded-xl border border-border bg-card p-4">
          <Monitor className="size-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 text-sm text-muted-foreground"><p className="font-semibold text-foreground">Printing from a browser</p>
            <p>A print window opens for each bill. Choose your printer there once and Chrome remembers it. To print without that window, and send each kind of bill to its own printer, use the HB POS Windows app on the shop computer.</p>
            <WindowsDownloadButton hideInApp wrapClassName="mt-3 hidden items-center gap-2 sm:flex" className={buttonVariants({ variant: "outline", size: "sm" })} infoClassName="grid size-9 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-muted" /></div>
        </div>
      ) : list.length ? <p className="flex items-center gap-2 text-xs text-muted-foreground"><Store className="size-4" /> You are in the Windows app. Printers with a Windows printer chosen print directly.</p> : null}

      {allowed && dirty ? (
        <div className="sticky -bottom-7 z-10 flex items-center justify-end gap-2 rounded-xl border border-border bg-card px-3 py-3 shadow-lg sm:px-4" role="region" aria-label="Unsaved printer changes">
          <div className="mr-auto min-w-0 flex-1"><p className="text-sm font-semibold text-foreground">{changes.length} unsaved change{changes.length === 1 ? "" : "s"}</p><p className="truncate text-xs text-muted-foreground" title={changes.join(", ")}>{changes.join(", ")}</p></div>
          <Button size="sm" variant="ghost" disabled={saving} onClick={reset}>Undo all</Button>
          <Button size="sm" disabled={saving} aria-label="Save printers" onClick={() => void save()}><Save /> {saving ? "Saving…" : <>Save<span className="-ml-1 hidden sm:inline"> printers</span></>}</Button>
        </div>
      ) : null}
      {pc.node}
    </div>
  );
}
