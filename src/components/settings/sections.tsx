import { Button } from "@/components/ui/button";
import { csvSafe } from "@/lib/csv-safe";
import { usePinPrompt, usePosAccess } from "@/components/pos-access";
import { usePrintCenter } from "@/components/print-center";
import { DriveBackup } from "@/components/settings/drive-backup";
import { SalesmanCommissionSwitch } from "@/components/salesman-commission-switch";
import { POS_ROLES, exportPosBackup, restorePosBackup, listPosMembers, savePosSettings, setManagerPin, setPosMemberCommission, setPosMemberRole } from "@/lib/pos-access.functions";
import { pf } from "@/lib/plan-gate";
import { BASE_PAY_METHODS, DEFAULT_TAX_RATES, FORMAT_LABEL, resolveCfg, ROLE_LABEL, type ColKey, type FieldKey, type PaperFormat, type PosConfig, type PrinterCfg, type PrinterRole, type ResolvedCfg } from "@/lib/pos-config";
import { devicePrinter, readDevicePrinters, withDevicePrinter, writeDevicePrinters, type DevicePrinters, type DeviceRole } from "@/lib/print/device-printers";
import { exportData, getSyncOverview, listAuditLog, savePrinters } from "@/lib/print-admin.functions";
import { printBridge, type BridgePrinter } from "@/lib/print/dispatch";
import { SettingsCard, SettingRow, NumberBox, ToggleTile, inp } from "@/components/settings/ui";
import type { PrintDoc } from "@/lib/print/render";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, ChevronDown, Download, ImageIcon, KeyRound, Minus, Plus, Printer, RefreshCw, Trash2, Upload } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { permissionAwareError } from "@/lib/pos-errors";

type Upd = (path: string, v: unknown) => void;

/* ------------------------------ Business logo ------------------------------ */
export function LogoField({ draft, upd, disabled }: { draft: PosConfig; upd: Upd; disabled: boolean }) {
  const logo = draft.business?.logo;
  const onFile = (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpe?g|webp|svg\+xml)$/.test(f.type)) return toast.error("Choose a PNG/JPG/WebP/SVG logo");
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 400 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      const url = c.toDataURL("image/png");
      if (url.length > 350_000) return toast.error("Logo is too large — choose a smaller file");
      upd("business.logo", url);
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(f);
  };
  const b = resolveCfg(draft).business;
  const contact = [b.phone, b.email, b.website].filter(Boolean).join(" · ");
  return (
    <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <div className="flex min-w-0 items-start gap-3 rounded-lg border border-border bg-white p-4 text-neutral-900 shadow-sm">
        <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-md border border-dashed border-neutral-300">
          {logo ? <img src={logo} alt="Shop logo" className="max-h-full max-w-full object-contain" /> : <ImageIcon className="size-6 text-neutral-400" aria-hidden="true" />}
        </div>
        <div className="min-w-0 text-xs text-neutral-600">
          <p className="break-words text-lg font-bold leading-tight text-neutral-900">{b.name || "Your shop name"}</p>
          <p className="whitespace-pre-line break-words">{b.address || "Shop address"}</p>
          <p className="break-words">{contact || "Phone · Email"}</p>
          {b.taxId ? <p>{draft.tax?.registrationLabel?.trim() || "NTN/GST"}: {b.taxId}</p> : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 sm:flex-col">
        <label className={`inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg border border-input bg-background px-4 text-sm font-semibold ${disabled ? "pointer-events-none opacity-50" : "hover:bg-accent"}`}><Upload className="size-4" /> {logo ? "Change logo" : "Add logo"}<input type="file" accept="image/*" className="sr-only" disabled={disabled} onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
        {logo ? <Button size="sm" variant="ghost" disabled={disabled} onClick={() => upd("business.logo", "")}><Trash2 /> Remove</Button> : null}
      </div>
    </div>
  );
}

/* -------------------------------- Payments -------------------------------- */
export function PaymentsEditor({ draft, upd, disabled }: { draft: PosConfig; upd: Upd; disabled: boolean }) {
  const enabled = draft.payments?.enabled ?? [...BASE_PAY_METHODS];
  const custom = draft.payments?.custom ?? [];
  const [nm, setNm] = useState("");
  const all = [...BASE_PAY_METHODS, ...custom];
  const active = all.filter((m) => enabled.includes(m) || custom.includes(m));
  const def = draft.payments?.default || draft.defaultPayMethod || "Cash";
  const addNew = () => { const n = nm.trim(); if (!n || all.some((m) => m.toLowerCase() === n.toLowerCase())) return; upd("payments.custom", [...custom, n]); setNm(""); };
  return (
    <div className="divide-y divide-border">
      {BASE_PAY_METHODS.map((m) => (
        <SettingRow key={m} inline htmlFor={`pay-${m}`} label={m} help={m === "Cash" ? "Always on" : m === "Credit" ? "Udhaar, added to the customer's balance" : m === def ? "Selected first on a new bill" : undefined}>
          <Switch id={`pay-${m}`} disabled={disabled || m === "Cash" || m === def} checked={enabled.includes(m)} onCheckedChange={(v) => upd("payments.enabled", v ? [...enabled, m] : enabled.filter((x) => x !== m))} />
        </SettingRow>
      ))}
      {custom.map((m) => (
        <SettingRow key={m} inline label={m} help={m === def ? "Your own method · selected first on a new bill" : "Your own method"}>
          <Button size="icon-sm" variant="ghost" disabled={disabled || m === def} aria-label={`Remove ${m}`} onClick={() => upd("payments.custom", custom.filter((x) => x !== m))}><Trash2 /></Button>
        </SettingRow>
      ))}
      <SettingRow label="Add your own method" help="A bank or wallet you use" htmlFor="pay-new">
        <div className="flex gap-2">
          <input id="pay-new" className={inp} value={nm} maxLength={30} onChange={(e) => setNm(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addNew(); }} placeholder="Meezan Bank" disabled={disabled} />
          <Button size="sm" variant="outline" disabled={disabled || !nm.trim()} onClick={addNew}><Plus /> Add</Button>
        </div>
      </SettingRow>
      <SettingRow label="Selected first on a new bill" htmlFor="pay-def">
        <select id="pay-def" className={inp} value={def} disabled={disabled} onChange={(e) => upd("payments.default", e.target.value)}>{active.map((m) => <option key={m}>{m}</option>)}</select>
      </SettingRow>
    </div>
  );
}

/* -------------------------------- Tax rates -------------------------------- */
export function TaxRatesEditor({ draft, upd, disabled }: { draft: PosConfig; upd: Upd; disabled: boolean }) {
  const rates = draft.tax?.rates?.length ? draft.tax.rates : DEFAULT_TAX_RATES;
  const set = (i: number, patch: Partial<(typeof rates)[number]>) => upd("tax.rates", rates.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2">
      {rates.map((r, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_5.5rem_auto_auto] items-center gap-2">
          <input className={inp} value={r.name} maxLength={30} onChange={(e) => set(i, { name: e.target.value })} aria-label="Tax name" disabled={disabled} />
          <NumberBox label={`${r.name} percent`} className="text-right" value={r.pct} min={0} max={100} disabled={disabled} onChange={(v) => set(i, { pct: v ?? 0 })} />
          <span className="text-sm text-muted-foreground">%</span>
          <Button size="icon-sm" variant="ghost" disabled={disabled || rates.length <= 1} aria-label={`Remove ${r.name}`} onClick={() => upd("tax.rates", rates.filter((_, j) => j !== i))}><Trash2 /></Button>
        </div>
      ))}
      <Button size="sm" variant="outline" disabled={disabled || rates.length >= 12} onClick={() => upd("tax.rates", [...rates, { name: "New tax", pct: 0 }])}><Plus /> Add a rate</Button>
    </div>
  );
}

/** Rs 1,000 worked out with the current tax settings. */
export function TaxExample({ draft }: { draft: PosConfig }) {
  const t = resolveCfg(draft).tax;
  if (!t.enabled) return null;
  const pct = t.defaultPct || t.rates.find((r) => r.pct > 0)?.pct || 0;
  if (!pct) return null;
  const n = (v: number) => `Rs ${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  const tax = t.inclusive ? 1000 - 1000 / (1 + pct / 100) : 10 * pct;
  return <p className="px-4 py-3 text-xs text-muted-foreground"><b className="text-foreground">Example at {pct}%:</b> an item of {n(1000)} has {n(tax)} tax, and the customer pays <b className="text-foreground">{n(t.inclusive ? 1000 : 1000 + tax)}</b>.</p>;
}

/* ------------------------------ Invoice fields ------------------------------ */
const FIELD_LABEL: Record<FieldKey, string> = {
  logo: "Logo", businessName: "Business name", address: "Business address", phone: "Phone", email: "Email", website: "Website", taxId: "NTN/GST",
  title: "Invoice title", number: "Invoice number", dateTime: "Time (with date)", customer: "Customer name", customerPhone: "Customer phone", customerAddress: "Customer address",
  subtotal: "Subtotal", totals: "Tax, discount and other totals", grandTotal: "Grand total", paid: "Paid", balance: "Balance", paymentMethod: "Payment method", notes: "Notes", terms: "Terms", footer: "Last line", signature: "Signature",
};
const COL_LABEL: Record<ColKey, string> = { sku: "SKU", barcode: "Barcode", unit: "Unit", qty: "Quantity", rate: "Rate", discount: "Discount", tax: "Tax" };
const FIELD_GROUPS: { title: string; keys: FieldKey[] }[] = [
  { title: "Your shop", keys: ["logo", "businessName", "address", "phone", "email", "website", "taxId"] },
  { title: "Bill and customer", keys: ["title", "number", "dateTime", "customer", "customerPhone", "customerAddress"] },
  { title: "Totals and payment", keys: ["subtotal", "totals", "grandTotal", "paid", "balance", "paymentMethod"] },
  { title: "Bottom of the page", keys: ["notes", "terms", "footer", "signature"] },
];
export const invoiceFieldCount = (cfg: PosConfig) => { const keys = FIELD_GROUPS.flatMap((g) => g.keys); return `${keys.filter((k) => cfg.printing?.fields?.[k] ?? true).length} of ${keys.length}`; };

export function InvoiceFieldsEditor({ draft, upd, disabled }: { draft: PosConfig; upd: Upd; disabled: boolean }) {
  const f = draft.printing?.fields ?? {};
  return (
    <div className="space-y-4">
      {FIELD_GROUPS.map((g) => (
        <div key={g.title}>
          <p className="mb-2 text-xs font-semibold text-muted-foreground">{g.title}</p>
          <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
            {g.keys.map((k) => <ToggleTile key={k} label={FIELD_LABEL[k]} checked={f[k] ?? true} disabled={disabled} onChange={(v) => upd(`printing.fields.${k}`, v)} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

export function InvoiceColumnsEditor({ draft, upd, disabled }: { draft: PosConfig; upd: Upd; disabled: boolean }) {
  const cfg = resolveCfg(draft).printing;
  const w = draft.printing?.colWidths ?? {};
  const width = (k: "item" | ColKey, label: string, min: number, max: number) => <NumberBox label={`${label} width %`} className="h-9 text-center" value={w[k] ?? null} min={min} max={max} whole nullable placeholder="Auto" disabled={disabled} onChange={(v) => upd(`printing.colWidths.${k}`, v ?? undefined)} />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr><th className="px-4 py-2 text-left">Column</th><th className="px-2 py-2 text-center">A4</th><th className="px-2 py-2 text-center">A5</th><th className="w-28 px-4 py-2 text-center">Width %</th></tr></thead>
        <tbody className="divide-y divide-border">
          <tr><td className="px-4 py-2 font-medium">Product name</td><td className="px-2 py-2 text-center text-xs text-muted-foreground" colSpan={2}>Always shown</td><td className="px-4 py-1.5">{width("item", "Product name", 10, 80)}</td></tr>
          {(Object.keys(COL_LABEL) as ColKey[]).map((k) => (
            <tr key={k}>
              <td className="px-4 py-2 font-medium">{COL_LABEL[k]}</td>
              <td className="px-2 py-2 text-center"><Switch aria-label={`${COL_LABEL[k]} on A4`} className="align-middle" disabled={disabled} checked={cfg.columns[k]} onCheckedChange={(v) => upd(`printing.columns.${k}`, v)} /></td>
              <td className="px-2 py-2 text-center"><Switch aria-label={`${COL_LABEL[k]} on A5`} className="align-middle" disabled={disabled} checked={cfg.a5.columns[k]} onCheckedChange={(v) => upd(`printing.a5.columns.${k}`, v)} /></td>
              <td className="px-4 py-1.5">{width(k, COL_LABEL[k], 3, 60)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">Width is for A4 and custom paper. Leave it empty to let the page decide.</p>
    </div>
  );
}

/* ------------------------------- Print test -------------------------------- */
export function sampleDoc(): PrintDoc {
  return {
    kind: "sale", title: "Test Invoice", number: "TEST-0001", date: new Date(),
    party: { label: "Customer", name: "Ali Traders", phone: "03001234567", address: "Shop 12, Main Market, Lahore" },
    lines: [
      { name: "Acetanilide", sku: "ACT-01", barcode: "100001", unit: "kg", qty: 2, rate: 920, total: 1840 },
      { name: "Citric Acid Monohydrate (food grade, long name wrap test)", sku: "CIT-02", unit: "100gram", qty: 5, rate: 85, discount: 25, total: 400 },
      { name: "Glycerine", unit: "ltr", qty: 1.5, rate: 640, taxPct: 18, total: 1132.8 },
    ],
    totals: [{ label: "Subtotal", value: 3200 }, { label: "Tax", value: 172.8 }, { label: "Grand Total", value: 3372.8, bold: true }],
    payments: [{ method: "Cash", amount: 3000 }], paid: 3000, balance: 372.8, notes: "Sample print — no record created",
  };
}

/* -------------------------------- Printers -------------------------------- */
const PRINTER_TYPES: { v: PrinterCfg["type"]; l: string; paper: PaperFormat; hint: string }[] = [
  { v: "thermal", l: "Thermal receipt printer", paper: "t80", hint: "58mm / 80mm roll — POS receipts" },
  { v: "a4", l: "A4 laser / inkjet", paper: "a4", hint: "Full-page invoices & reports" },
  { v: "a5", l: "A5 printer", paper: "a5", hint: "Half-page invoices" },
  { v: "label", l: "Label / barcode printer", paper: "custom", hint: "TSC 244 Pro etc." },
  { v: "other", l: "Other printer", paper: "a4", hint: "Any other printer" },
];

const DEVICE_ROLES: { r: DeviceRole; l: string; h: string }[] = [
  { r: "pos", l: "Bills and receipts", h: "Counter bills, payment receipts, vouchers" },
  { r: "sales", l: "Estimates, returns and purchases", h: "Full-page documents" },
  { r: "report", l: "Reports and statements", h: "Ledgers, day book, reports" },
];

/** Saved on this device only, so every counter can print on its own printer. */
function ThisComputer({ cfg }: { cfg: ResolvedCfg }) {
  const [dev, setDev] = useState(readDevicePrinters);
  const set = (next: DevicePrinters) => { if (writeDevicePrinters(next)) { setDev(next); toast.success("Saved on this computer"); } else toast.error("This browser did not allow saving"); };
  return (
    <SettingsCard flush title="This computer" hint="For a shop with more than one counter. Saved on this computer only; other counters do not change.">
      {DEVICE_ROLES.map(({ r, l, h }) => (
        <SettingRow key={r} label={l} help={h}>
          <select className={inp} aria-label={`${l} on this computer`} value={devicePrinter(cfg, r, dev)?.id ?? ""} onChange={(e) => set(withDevicePrinter(cfg, dev, r, e.target.value || null))}>
            <option value="">Same as the shop</option>
            {cfg.printers.map((p) => <option key={p.id} value={p.id}>{p.name} ({FORMAT_LABEL[p.paper]})</option>)}
          </select></SettingRow>
      ))}
      <SettingRow label="Receipt length" help="Change this only if receipts come out cut, sideways or with extra blank paper">
        <select className={inp} aria-label="Receipt length on this computer" value={dev.rollLength ?? "fit"} onChange={(e) => set({ ...dev, rollLength: e.target.value as "fit" | "printer" })}>
          <option value="fit">Fit the bill</option>
          <option value="printer">Use the printer&rsquo;s own setting</option>
        </select></SettingRow>
    </SettingsCard>
  );
}

export function PrintersManager({ onDirty }: { onDirty?: (dirty: boolean) => void }) {
  const qc = useQueryClient();
  const { cfg, can } = usePosAccess();
  const pc = usePrintCenter();
  const allowed = can("manage_printers") || can("settings");
  const [list, setList] = useState<PrinterCfg[]>(cfg.printers);
  const [defs, setDefs] = useState<Partial<Record<PrinterRole, string>>>(cfg.printerDefaults);
  const [sys, setSys] = useState<BridgePrinter[] | null>(null);
  const [newType, setNewType] = useState<PrinterCfg["type"]>("thermal");
  const [newPaper, setNewPaper] = useState<PaperFormat>("t80");
  const [saving, setSaving] = useState(false);
  const bridge = printBridge();
  // By content: a background refresh of the same settings must not wipe a printer that is being added.
  const savedKey = JSON.stringify([cfg.printers, cfg.printerDefaults]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setList(cfg.printers); setDefs(cfg.printerDefaults); }, [savedKey]);
  const refresh = async () => { if (!bridge) return; try { setSys(await bridge.getPrinters()); } catch { toast.error("Could not fetch printers list"); } };
  useEffect(() => { void refresh(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const dirty = JSON.stringify([list, defs]) !== savedKey;
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);

  const save = async () => {
    setSaving(true);
    try {
      const clean = Object.fromEntries(Object.entries(defs).filter(([, v]) => v && list.some((p) => p.id === v))) as Record<string, string>;
      await savePrinters({ data: { printers: list, defaults: clean } });
      toast.success("Printer settings saved");
      qc.invalidateQueries({ queryKey: ["pos-access"] });
    } catch (e) { const r = permissionAwareError(e, "Could not save printers"); toast.error(r.message); if (r.denied) qc.invalidateQueries({ queryKey: ["pos-access"] }); } finally { setSaving(false); }
  };
  const add = (p?: Partial<PrinterCfg>) => {
    const np: PrinterCfg = { id: `p${Date.now().toString(36)}`, name: p?.name ?? "New printer", type: p?.type ?? "thermal", paper: p?.paper ?? "t80", deviceName: p?.deviceName, copies: 1 };
    setList([...list, np]);
  };
  const upd = (id: string, patch: Partial<PrinterCfg>) => setList(list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const remove = (id: string) => { setList(list.filter((x) => x.id !== id)); setDefs(Object.fromEntries(Object.entries(defs).filter(([, v]) => v !== id))); };
  const statusText = (s: number) => (s === 0 ? "Ready" : `Status code ${s}`);
  const guessPaper = (name: string): PaperFormat => (/58/.test(name) ? "t58" : /80|pos|thermal|receipt/i.test(name) ? "t80" : "a4");

  return (
    <div className="space-y-4">
      {/* How it works */}
      <div className="rounded-xl border border-border bg-card p-4 text-xs text-muted-foreground">
        {bridge ? (
          <p><b className="text-foreground">Desktop app:</b> your Windows printers are listed below — pick one in a printer card to print directly (no dialog).</p>
        ) : (
          <p><b className="text-foreground">Browser:</b> for security, a website cannot see or auto-pick Windows printers. Add each printer here with its paper size — a print window opens with the correct size; pick the printer there once and Chrome remembers it. The Windows desktop app prints directly.</p>
        )}
      </div>

      {/* Step 1 — add a printer */}
      {allowed ? (
        <div className="space-y-2 rounded-xl border border-border bg-card p-4">
          <p className="text-sm font-bold text-foreground">Add a printer</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <label className="text-xs text-muted-foreground">Printer type
              <select className={inp} value={newType} onChange={(e) => { const t = e.target.value as PrinterCfg["type"]; setNewType(t); setNewPaper(PRINTER_TYPES.find((x) => x.v === t)!.paper); }}>
                {PRINTER_TYPES.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
              </select>
            </label>
            <label className="text-xs text-muted-foreground">Paper size
              <select className={inp} value={newPaper} onChange={(e) => setNewPaper(e.target.value as PaperFormat)}>
                {(Object.keys(FORMAT_LABEL) as PaperFormat[]).map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
              </select>
            </label>
            <div className="flex items-end"><Button disabled={list.length >= 30} onClick={() => add({ type: newType, paper: newPaper, name: PRINTER_TYPES.find((t) => t.v === newType)!.l })}><Plus /> Add printer</Button></div>
          </div>
          <p className="text-[11px] text-muted-foreground">{PRINTER_TYPES.find((t) => t.v === newType)!.hint}</p>
        </div>
      ) : null}

      {/* Windows printers (desktop app) */}
      {bridge ? (
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="mb-2 flex items-center justify-between"><p className="text-sm font-bold text-foreground">Printers installed on this computer</p><Button size="sm" variant="ghost" onClick={refresh}><RefreshCw /> Refresh</Button></div>
          {sys?.length ? sys.map((s) => (
            <div key={s.name} className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-1.5 text-sm">
              <span>{s.displayName || s.name}{s.isDefault ? <span className="ml-1 text-xs text-primary">(Windows default)</span> : null} <span className="text-xs text-muted-foreground">· {statusText(s.status)}</span></span>
              <Button size="sm" variant="outline" disabled={!allowed} onClick={() => add({ name: s.displayName || s.name, deviceName: s.name, type: /80|58|pos|thermal|receipt/i.test(s.name) ? "thermal" : "a4", paper: guessPaper(s.name) })}><Plus /> Add</Button>
            </div>
          )) : <p className="text-xs text-muted-foreground">No printer found.</p>}
        </div>
      ) : null}

      {/* Step 2 — one card per printer */}
      <div className="space-y-3">
        <p className="text-sm font-semibold text-foreground">Your printers <span className="text-xs font-normal text-muted-foreground">({list.length} configured)</span></p>
        {list.length === 0 ? <p className="rounded-xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">No printer yet. Add one above.</p> : null}
        {list.map((p, idx) => {
          const roles = (Object.keys(ROLE_LABEL) as PrinterRole[]).filter((r) => defs[r] === p.id);
          const win = p.deviceName && bridge ? sys?.find((s) => s.name === p.deviceName) : undefined;
          return (
            <div key={p.id} className="overflow-hidden rounded-xl border border-border bg-card">
              {/* Card header */}
              <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-3 py-2">
                <Printer className="size-4 text-muted-foreground" />
                <span className="text-sm font-bold text-foreground">{p.name || `Printer ${idx + 1}`}</span>
                <span className="rounded-full bg-background px-2 py-0.5 text-[11px] text-muted-foreground">{FORMAT_LABEL[p.paper]}</span>
                {roles.length ? <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">Default: {roles.map((r) => ROLE_LABEL[r]).join(", ")}</span> : null}
                {p.deviceName && bridge ? <span className={`rounded-full px-2 py-0.5 text-[11px] ${win ? "text-primary" : "text-destructive"}`}>{win ? statusText(win.status) : "Not found on this computer"}</span> : null}
                <span className="ml-auto" />
                <Button size="sm" variant="outline" onClick={() => pc.print({ ...sampleDoc(), kind: p.paper.startsWith("t") ? "pos" : "sale" }, { format: p.paper, copies: 1 })}><Printer /> Test print</Button>
                <Button size="sm" variant="ghost" disabled={!allowed} aria-label="Remove printer" onClick={() => remove(p.id)}><Trash2 className="size-4" /></Button>
              </div>
              {/* Card body */}
              <div className="space-y-3 p-3">
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="text-xs text-muted-foreground">Printer name (your choice)
                    <input className={inp} value={p.name} disabled={!allowed} maxLength={60} placeholder="e.g. Counter thermal" onChange={(e) => upd(p.id, { name: e.target.value })} />
                  </label>
                  <label className="text-xs text-muted-foreground">Printer type
                    <select className={inp} value={p.type} disabled={!allowed} onChange={(e) => upd(p.id, { type: e.target.value as PrinterCfg["type"] })}>
                      {PRINTER_TYPES.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-muted-foreground">Paper size
                    <select className={inp} value={p.paper} disabled={!allowed} onChange={(e) => upd(p.id, { paper: e.target.value as PaperFormat })}>
                      {(Object.keys(FORMAT_LABEL) as PaperFormat[]).map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-muted-foreground">Copies per print
                    <input className={inp} inputMode="numeric" value={p.copies ?? 1} disabled={!allowed} onChange={(e) => upd(p.id, { copies: Math.min(10, Math.max(1, Number(e.target.value) || 1)) })} />
                  </label>
                  <label className="text-xs text-muted-foreground sm:col-span-2">Windows printer {bridge ? "" : "(choose in the desktop app)"}
                    {bridge ? (
                      <select className={inp} value={p.deviceName ?? ""} disabled={!allowed} onChange={(e) => upd(p.id, { deviceName: e.target.value || undefined })}>
                        <option value="">— open print window instead —</option>
                        {(sys ?? []).map((s) => <option key={s.name} value={s.name}>{s.displayName || s.name}</option>)}
                      </select>
                    ) : (
                      <input className={inp} value={p.deviceName ?? ""} disabled={!allowed} placeholder="Choose in desktop app" onChange={(e) => upd(p.id, { deviceName: e.target.value || undefined })} />
                    )}
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-medium text-muted-foreground">Use this printer for:</span>
                  {(Object.keys(ROLE_LABEL) as PrinterRole[]).map((r) => (
                    <label key={r} className={`flex items-center gap-1 rounded-full border px-2 py-0.5 ${defs[r] === p.id ? "border-primary text-primary" : "border-border text-muted-foreground"}`}>
                      <input type="checkbox" className="size-3" disabled={!allowed} checked={defs[r] === p.id} onChange={(e) => setDefs({ ...defs, [r]: e.target.checked ? p.id : undefined })} />{ROLE_LABEL[r]}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {cfg.printers.length ? <ThisComputer cfg={cfg} /> : null}

      {/* Save */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3">
        <Button disabled={!allowed || !dirty || saving} onClick={save}>{saving ? "Saving…" : "Save printers"}</Button>
        {dirty ? <span className="text-xs text-destructive">Unsaved changes — press Save printers</span> : <span className="text-xs text-muted-foreground">All changes saved</span>}
      </div>
      <p className="text-xs text-muted-foreground">Test print prints a sample invoice — no sale/record is created. Test print uses the currently-saved settings; save new changes first.</p>
      {pc.node}
    </div>
  );
}

/* ------------------------------ Users & PIN ------------------------------ */
export const PERM_LABEL: Record<string, string> = {
  view_pos: "View POS", create_sale: "Create sale", quick_pos: "Quick POS screen", edit_sale: "Edit sale (held/quotation)", return_sale: "Return sale", edit_price: "Edit price", apply_discount: "Apply discount",
  cancel_invoice: "Cancel sale", view_reports: "View reports", view_profit: "View profit", edit_stock: "Edit stock", edit_products: "Edit products", view_balances: "Customer balances",
   manage_customers: "Manage parties (sales)", manage_suppliers: "Manage parties (purchases)", manage_expenses: "Manage expenses", manage_purchases: "Manage purchases", manage_printers: "Manage printers",
  manage_users: "Manage users", settings: "Manage settings",
  view_accounting: "View accounting", create_journal: "Create journal", post_journal: "Post journal", view_ledger: "View general ledger",
  view_trial_balance: "View trial balance", view_pnl: "View P&L", view_balance_sheet: "View balance sheet", view_ar_ap: "View AR/AP",
  manage_accounts: "Manage chart of accounts", close_period: "Close accounting period",
};
const ROLE_PERMS: Record<string, string[]> = {
  admin: Object.keys(PERM_LABEL),
  manager: Object.keys(PERM_LABEL).filter((p) => !["manage_users", "settings", "post_journal", "manage_accounts", "close_period"].includes(p)),
  salesman: ["view_pos", "create_sale", "quick_pos", "return_sale", "apply_discount", "view_balances", "manage_customers"],
  cashier: ["view_pos", "create_sale", "quick_pos", "return_sale", "view_balances", "manage_expenses", "manage_customers"],
  staff: ["view_pos", "create_sale", "quick_pos"],
};
const ALL_PERMS = Object.keys(PERM_LABEL);
const ROLE_ORDER = ["admin", "manager", "cashier", "salesman", "staff"];
const ROLE_NAME: Record<string, string> = { admin: "Admin", manager: "Manager", cashier: "Cashier", salesman: "Salesman", staff: "Staff" };

/** Commission % box for one staff member: saves when the user leaves the box or presses Enter. */
function CommissionBox({ userId, name, value, onSaved }: { userId: string; name: string; value: number; onSaved: () => void }) {
  const [text, setText] = useState(value ? String(value) : "");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setText(value ? String(value) : ""); }, [value]);
  const save = async () => {
    const pct = text.trim() === "" ? 0 : Number(text);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) { toast.error("Commission must be between 0 and 100"); setText(value ? String(value) : ""); return; }
    if (Math.round(pct * 100) === Math.round(value * 100)) return;
    setBusy(true);
    try { await setPosMemberCommission({ data: { userId, pct: Math.round(pct * 100) / 100 } }); toast.success(pct ? `${name}: ${Math.round(pct * 100) / 100}% commission saved` : `${name}: commission removed`); onSaved(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not save commission"); setText(value ? String(value) : ""); }
    finally { setBusy(false); }
  };
  return (
    <span className="inline-flex items-center gap-1">
      <input className={`${inp} w-20 text-right tabular-nums`} inputMode="decimal" maxLength={6} placeholder="0" disabled={busy} value={text} aria-label={`${name} commission percent`}
        onChange={(e) => setText(e.target.value.replace(/[^\d.]/g, ""))} onBlur={() => void save()} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
      <span className="text-xs text-muted-foreground">%</span>
    </span>
  );
}

export function UsersSection() {
  const qc = useQueryClient();
  const { access, can } = usePosAccess();
  const { data: mem } = useQuery({ queryKey: ["pos-members"], queryFn: () => listPosMembers(), enabled: can("manage_users") });
  const [pin, setPin] = useState("");
  const [currentPin, setCurrentPin] = useState("");
  const isOwner = access?.role === "admin";
  const savePin = async (v: string) => {
    try { await setManagerPin({ data: { pin: v, ...(currentPin ? { currentPin } : {}) } }); toast.success(v ? "PIN set" : "PIN removed"); setPin(""); setCurrentPin(""); qc.invalidateQueries({ queryKey: ["pos-access"] }); }
    catch (e) { const r = permissionAwareError(e, "Could not save PIN"); toast.error(r.message); if (r.denied) qc.invalidateQueries({ queryKey: ["pos-access"] }); }
  };
  const members = mem?.members ?? [];
  return (
    <div className="space-y-4">
      {can("manage_users") ? (
        <>
          <SettingsCard flush title="Staff" hint={`Your role: ${ROLE_NAME[access?.role ?? "staff"]}. Commission is the share of a bill's profit a person earns as salesman.`}
            action={isOwner ? <Button asChild size="sm" variant="outline"><Link to="/admin">Add staff and set permissions</Link></Button> : undefined}>
            {!mem ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> : null}
            <ul className="divide-y divide-border">
              {members.map((m) => {
                const perms = m.perms ?? ROLE_PERMS[m.role] ?? [];
                return (
                  <li key={m.id} className="space-y-2 px-4 py-3">
                    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 md:grid-cols-[auto_minmax(0,1fr)_11rem_auto]">
                      <span className="grid size-10 place-items-center rounded-full bg-sidebar text-sm font-bold text-sidebar-foreground" aria-hidden="true">{m.name.trim().charAt(0).toUpperCase() || "?"}</span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">{m.name}</p>
                        <p className="text-xs text-muted-foreground">{m.role === "admin" ? "Owner · can do everything" : `${perms.length} of ${ALL_PERMS.length} permissions${m.perms ? " · set by hand" : ""}`}{!m.active ? <span className="text-destructive"> · inactive</span> : null}</p>
                      </div>
                      <div className="col-span-2 md:col-span-1">{m.role === "admin" ? <span className="text-sm font-semibold text-foreground">Admin</span> : (
                        <select className={inp} value={m.role} aria-label={`${m.name} role`} onChange={async (e) => {
                          try { await setPosMemberRole({ data: { userId: m.id, role: e.target.value as (typeof POS_ROLES)[number] } }); toast.success("Role saved"); qc.invalidateQueries({ queryKey: ["pos-members"] }); } catch (er) { const r = permissionAwareError(er, "Could not save role"); toast.error(r.message); if (r.denied) qc.invalidateQueries({ queryKey: ["pos-access"] }); }
                        }}>{POS_ROLES.map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}</select>
                      )}</div>
                      <div className="col-span-2 flex items-center justify-between gap-2 md:col-span-1" data-pf={pf("access", "Salesman commission")}><span className="text-xs text-muted-foreground">Commission</span><CommissionBox userId={m.id} name={m.name} value={m.commissionPct ?? 0} onSaved={() => { qc.invalidateQueries({ queryKey: ["pos-members"] }); qc.invalidateQueries({ queryKey: ["pos-salesmen"] }); }} /></div>
                    </div>
                    {m.role !== "admin" ? (
                      <Fold label="See permissions"><ul className="flex flex-wrap gap-1.5">{perms.map((p) => <li key={p} className="rounded-full bg-muted px-2.5 py-1 text-xs text-foreground">{PERM_LABEL[p] ?? p}</li>)}</ul></Fold>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </SettingsCard>
          <SettingsCard flush title="What each role can do" hint="The starting permissions of a role. You can change them for one person in the Admin panel.">
            <div className="px-4 py-3"><Fold label="Compare roles">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead><tr><th className="p-2 text-left">Permission</th>{ROLE_ORDER.map((r) => <th key={r} className="p-2 text-center">{ROLE_NAME[r]}</th>)}</tr></thead>
                  <tbody className="divide-y divide-border">{ALL_PERMS.map((p) => <tr key={p}><td className="p-2">{PERM_LABEL[p]}</td>{ROLE_ORDER.map((r) => <td key={r} className="p-2 text-center">{ROLE_PERMS[r]!.includes(p) ? <Check className="mx-auto size-4 text-success" aria-label="Yes" /> : <Minus className="mx-auto size-4 text-muted-foreground/50" aria-label="No" />}</td>)}</tr>)}</tbody>
                </table>
              </div>
            </Fold></div>
          </SettingsCard>
          <div data-pf={pf("access", "Salesman commission")}><SalesmanCommissionSwitch /></div>
        </>
      ) : (
        <SettingsCard title="What you can do" hint={`Your role: ${ROLE_NAME[access?.role ?? "staff"]}`}>
          <ul className="flex flex-wrap gap-1.5">{ALL_PERMS.filter((p) => can(p as never)).map((p) => <li key={p} className="rounded-full bg-muted px-2.5 py-1 text-xs text-foreground">{PERM_LABEL[p]}</li>)}</ul>
          <p className="mt-3 text-xs text-muted-foreground">Only Admin can change roles and permissions. If you need more access, ask your Admin.</p>
        </SettingsCard>
      )}
      {can("settings") ? (
        <SettingsCard title="Manager PIN" hint="Staff without permission can change a rate, give a discount or cancel a bill when a manager types this PIN. Every use is recorded."
          action={<span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${access?.hasPin ? "bg-success/15 text-foreground" : "bg-muted text-muted-foreground"}`}><KeyRound className="size-3.5" />{access?.hasPin ? "PIN is set" : "No PIN yet"}</span>}>
          <div className="flex flex-wrap gap-2">
            {!isOwner && access?.hasPin ? <input className={`${inp} max-w-44`} type="password" autoComplete="off" inputMode="numeric" maxLength={8} value={currentPin} onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ""))} placeholder="Current PIN" aria-label="Current PIN" /> : null}
            <input className={`${inp} max-w-44`} type="password" autoComplete="new-password" inputMode="numeric" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} placeholder="New PIN (4-8 digits)" aria-label="New PIN" />
            <Button size="sm" disabled={pin.length < 4 || (!isOwner && !currentPin)} onClick={() => savePin(pin)}>{access?.hasPin ? "Change PIN" : "Set PIN"}</Button>
            {access?.hasPin ? <Button size="sm" variant="ghost" disabled={!isOwner && !currentPin} onClick={() => savePin("")}>Remove PIN</Button> : null}
          </div>
          {!isOwner && !access?.hasPin ? <p className="mt-2 text-xs text-muted-foreground">Only the owner can set the first PIN.</p> : null}
        </SettingsCard>
      ) : <p className="rounded-xl border border-border bg-card p-4 text-xs text-muted-foreground"><b className="text-foreground">Manager PIN:</b> changing a rate, giving a discount or cancelling a bill may ask for a PIN. Get it from your manager or Admin. Every use is recorded.</p>}
    </div>
  );
}

/** Opens and closes a longer part of a card. */
export function Fold({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1 text-xs font-semibold text-foreground [&::-webkit-details-marker]:hidden"><ChevronDown className="size-4 transition-transform group-open:rotate-180" />{label}</summary>
      <div className="pt-2">{children}</div>
    </details>
  );
}

/* ------------------------------ Backup & data ------------------------------ */
function csvDownload(name: string, columns: string[], rows: Record<string, string>[]) {
  const q = (raw: string) => { const v = csvSafe(raw); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const body = [columns.join(","), ...rows.map((r) => columns.map((c) => q(r[c] ?? "")).join(","))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + body], { type: "text/csv;charset=utf-8" }));
  a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}
async function xlsxDownload(name: string, columns: string[], rows: Record<string, string>[]) {
  const XLSX = await import("xlsx");
  const ws = XLSX.utils.json_to_sheet(rows, { header: columns });
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 30));
  XLSX.writeFile(wb, `${name}-${new Date().toISOString().slice(0, 10)}.xlsx`);
}
 const EXPORT_ITEMS = [["products", "Products"], ["customers", "Parties (sales records)"], ["suppliers", "Parties (purchase records)"], ["sales", "Sales / returns / quotations"], ["purchases", "Purchases"], ["payments", "Payments (transactions)"], ["expenses", "Expenses"], ["stock", "Stock movements"]] as const;
export function BackupSection() {
  const { can } = usePosAccess();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["sync-overview"], queryFn: () => getSyncOverview(), staleTime: 30_000 });
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (what: (typeof EXPORT_ITEMS)[number][0], kind: "csv" | "xlsx") => {
    setBusy(what + kind);
    try { const r = await exportData({ data: { what } }); if (kind === "csv") csvDownload(what, r.columns, r.rows); else await xlsxDownload(what, r.columns, r.rows); toast.success(`${r.rows.length} rows export`); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Export failed"); } finally { setBusy(null); }
  };
  const backup = async (toFolder: boolean) => {
    const name = `pos-backup-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`;
    const download = (json: string) => {
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const a = document.createElement("a"); a.href = url; a.download = name; a.style.display = "none";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };
    // Folder picker must open right on click (before any await), else the browser blocks it.
    let dir: any = null;
    const picker = (window as any).showDirectoryPicker;
    if (toFolder) {
      if (!picker || window.self !== window.top) {
        toast.info("Folder picking isn't available here — the backup will be downloaded instead. Open the app in its own tab/computer browser to pick a folder.");
      } else {
        try { dir = await picker({ mode: "readwrite" }); }
        catch (e) { if ((e as Error)?.name === "AbortError") return; toast.info("Folder access not allowed — downloading instead."); }
      }
    }
    setBusy("backup");
    try {
      const { json } = await exportPosBackup();
      if (dir) {
        try {
          const fh = await dir.getFileHandle(name, { create: true });
          const w = await fh.createWritable(); await w.write(json); await w.close();
          toast.success(`Backup saved in folder: ${name}`);
        } catch { download(json); toast.success("Backup downloaded"); }
      } else { download(json); toast.success("Backup downloaded"); }
      qc.invalidateQueries({ queryKey: ["sync-overview"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Backup failed"); } finally { setBusy(null); }
  };
  const importRef = useRef<HTMLInputElement>(null);
  const importAll = async (f: File) => {
    setBusy("import");
    try {
      const { counts } = await restorePosBackup({ data: { mode: "merge", json: await f.text() } });
      const total = Object.values(counts).reduce((s, n) => s + Number(n || 0), 0);
      toast.success(`Backup imported — ${total} records added`);
      qc.invalidateQueries();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Import failed"); } finally { setBusy(null); }
  };
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [confirmText, setConfirmText] = useState("");
  const restore = async () => {
    if (!restoreFile) return;
    setBusy("restore");
    try {
      const json = await restoreFile.text();
      const { counts } = await restorePosBackup({ data: { mode, json } });
      const total = Object.values(counts).reduce((s, n) => s + Number(n || 0), 0);
      toast.success(`Restore complete — ${total} records restored`);
      setRestoreFile(null); setConfirmText("");
      qc.invalidateQueries();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Restore failed"); } finally { setBusy(null); }
  };
  return (
    <div className="space-y-4">
      {!can("settings") ? <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">Backup and restore are for Admin only. You can still export the lists below.</p> : <>
      <DriveBackup />
      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div><p className="text-sm font-bold">Full backup, now</p><p className="text-xs text-muted-foreground">Last backup: {data?.lastBackup ? new Date(data.lastBackup).toLocaleString("en-PK") : "never"} · Includes items, stock per store, parties, sales, purchases, payments, expenses, accounting, attendance and POS settings. No password/PIN included.</p></div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!can("settings") || busy === "backup"} onClick={() => backup(true)}><Download /> Save to computer folder</Button>
          <Button variant="outline" disabled={!can("settings") || busy === "backup"} onClick={() => backup(false)}><Download /> Download backup</Button>
          <Button variant="outline" disabled={!can("settings") || busy === "import"} onClick={() => importRef.current?.click()}>
            <Upload /> {busy === "import" ? "Importing…" : "Import full backup"}
          </Button>
          <input ref={importRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importAll(f); }} />
        </div>
        <p className="text-xs text-muted-foreground">Import full backup: choose a POS backup file — all items, parties, sales, purchases, payments, expenses, stock, accounting, attendance and settings are added back. Existing records stay unchanged.</p>
      </div>
      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div><p className="text-sm font-bold">Restore from a backup</p><p className="text-xs text-muted-foreground">Take a fresh backup first.</p></div>
        <Input type="file" accept=".json,application/json" disabled={!can("settings")} onChange={(e) => { setRestoreFile(e.target.files?.[0] ?? null); setConfirmText(""); }} />
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={`cursor-pointer rounded-lg border p-2 text-xs ${mode === "merge" ? "border-primary bg-primary/5" : "border-border"}`}>
            <input type="radio" className="mr-2" checked={mode === "merge"} onChange={() => setMode("merge")} /><b>Add missing records</b><br />Existing records stay unchanged; only records missing from POS are added back.
          </label>
          <label className={`cursor-pointer rounded-lg border p-2 text-xs ${mode === "replace" ? "border-destructive bg-destructive/5" : "border-border"}`}>
            <input type="radio" className="mr-2" checked={mode === "replace"} onChange={() => setMode("replace")} /><b>Replace all POS data</b><br />Current sales, purchases, payments, expenses, stock and accounting are removed and replaced with the backup.
          </label>
        </div>
        {mode === "replace" ? <Input placeholder='Type REPLACE to confirm' value={confirmText} onChange={(e) => setConfirmText(e.target.value)} /> : null}
        <Button variant={mode === "replace" ? "destructive" : "default"} disabled={!can("settings") || !restoreFile || busy === "restore" || (mode === "replace" && confirmText !== "REPLACE")} onClick={restore}>
          {busy === "restore" ? "Restoring…" : "Restore backup"}
        </Button>
      </div>
      </>}
      <SettingsCard title="Download lists" hint="Open them in Excel or keep them for your records">
      <div className="grid gap-2 sm:grid-cols-2">
        {EXPORT_ITEMS.map(([k, l]) => (
          <div key={k} className="flex items-center justify-between gap-2 rounded-lg border border-border p-2 text-sm">
            <span>{l}</span>
            <span className="flex gap-1"><Button size="sm" variant="outline" disabled={!!busy} onClick={() => run(k, "csv")}>CSV</Button><Button size="sm" variant="outline" disabled={!!busy} onClick={() => run(k, "xlsx")}>Excel</Button></span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Import: products/rates from the inventory and bulk item update pages. Importing sales/payments is deliberately disabled to keep the books accurate.</p>
      </SettingsCard>
    </div>
  );
}

/* -------------------------------- Audit log -------------------------------- */
const AUDIT_ACTIONS: Record<string, string> = {
  create: "Created", update: "Changed", cancel: "Cancelled", settings_change: "Settings changed", printer_change: "Printers changed", reprint: "Reprinted", pin_override: "Manager PIN used",
  adjust_in: "Stock added", adjust_out: "Stock removed", damage: "Damaged stock", backup: "Backup", export: "List downloaded", print_error: "Print problem",
};
/** {"total": 500, "paid": 100} → "total: 500 · paid: 100"; anything else is shown as it is. */
function auditDetails(raw: string): string {
  if (!raw || raw === "{}") return "";
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || typeof o !== "object" || Array.isArray(o)) return raw;
    return Object.entries(o).filter(([, v]) => v !== null && v !== "").map(([k, v]) => `${k.replace(/_/g, " ")}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · ");
  } catch { return raw; }
}
export function AuditSection() {
  const [action, setAction] = useState("");
  const [entity, setEntity] = useState("");
  const { data, isFetching, error, refetch } = useQuery({ queryKey: ["audit", action, entity], queryFn: () => listAuditLog({ data: { action: action || undefined, entity: entity || undefined, limit: 300 } }) });
  return (
    <SettingsCard flush title="History of changes" hint="Always on. Nobody can edit or delete these records.">
      <div className="flex flex-wrap gap-2 border-b border-border p-4">
        <select className={`${inp} sm:max-w-52`} value={action} onChange={(e) => setAction(e.target.value)} aria-label="Action filter"><option value="">Everything</option>{Object.entries(AUDIT_ACTIONS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <input className={`${inp} sm:max-w-52`} value={entity} onChange={(e) => setEntity(e.target.value)} placeholder="Record type: sale, stock…" aria-label="Record type filter" />
        <Button size="sm" variant="outline" onClick={() => refetch()} disabled={isFetching}><RefreshCw className={isFetching ? "animate-spin" : ""} /> Refresh</Button>
      </div>
      {error ? <p className="p-4 text-sm text-destructive">{error.message}</p> : !data ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> : !data.rows.length ? <p className="p-6 text-center text-sm text-muted-foreground">Nothing found</p> : (
        <ul className="max-h-[60dvh] divide-y divide-border overflow-auto">{data.rows.map((r) => (
          <li key={r.id} className="grid gap-x-4 gap-y-0.5 px-4 py-2.5 text-sm md:grid-cols-[11rem_minmax(0,1fr)]">
            <span className="text-xs tabular-nums text-muted-foreground">{new Date(r.at).toLocaleString("en-PK")}</span>
            <span className="min-w-0"><b className="font-semibold text-foreground">{AUDIT_ACTIONS[r.action] ?? r.action}</b> <span className="text-muted-foreground">· {r.entity.replace(/^pos_/, "").replace(/_/g, " ")} · {r.user}</span>
              {auditDetails(r.details) ? <span className="block break-words text-xs text-muted-foreground">{auditDetails(r.details)}</span> : null}</span>
          </li>
        ))}</ul>
      )}
    </SettingsCard>
  );
}

/* --------------------------- Suppliers / Advanced --------------------------- */
export function AdvancedStatus() {
  const bridge = printBridge();
  return (
    <div>
      <ul className="space-y-2 text-xs text-muted-foreground">
        <li>Backend: connected (records and settings on the server, consistent across every device)</li>
        <li>Printing: {bridge ? "Desktop bridge active — silent print available" : "Browser print window (silent print only in desktop app)"}</li>
        <li>Transaction safety: every bill/payment happens in one database transaction, duplicate-submit protection on</li>
        <li>Numbering: automatic, sequence on the server — duplicate numbers not possible; reset not allowed (to protect the books)</li>
        <li>Cache: settings cached for 1 minute — the Refresh button reloads instantly</li>
        <li>Session timeout / single sign-in: not controlled from this app (a login-system setting) — so no switch is given here</li>
        <li>API keys / secrets: never shown in the browser</li>
      </ul>
    </div>
  );
}

export { usePinPrompt };
