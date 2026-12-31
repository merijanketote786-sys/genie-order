import { DevicesManager, LabourManager } from "@/components/attendance";
import { WeightBarcodeEditor } from "@/components/settings/weight-barcode-editor";
import { PrintTemplatesPicker } from "@/components/settings/print-templates";
import { PartyImport } from "@/components/settings/party-import";
import { NumberingEditor } from "@/components/settings/numbering-editor";
import { AppShell } from "@/components/app-shell";
import { usePosAccess } from "@/components/pos-access";
import { useMfgStatus } from "@/components/mfg-gate";
import { useMySubscription } from "@/components/subscription";
import { navAllowed } from "@/lib/plan-features";
import { SETTINGS_GATES, pf, planAnyOn } from "@/lib/plan-gate";
import { usePrintCenter } from "@/components/print-center";
import { PosSubnav } from "@/components/pos-subnav";
import { FIELDS, SECTIONS, type Field, type SectionId } from "@/components/settings/schema";
import { AdvancedStatus, AuditSection, BackupSection, InvoiceFieldsEditor, LogoField, PaymentsEditor, PrintersManager, TaxRatesEditor, UsersSection, inp, sampleDoc } from "@/components/settings/sections";
import { Button } from "@/components/ui/button";
import { savePosSettings } from "@/lib/pos-access.functions";
import { getPath, resolveCfg, setPath, type PaperFormat, type PosConfig } from "@/lib/pos-config";
import { useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, Eye, Save, Search } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { permissionAwareError } from "@/lib/pos-errors";

export const Route = createFileRoute("/_authenticated/pos-settings")({
  head: () => ({
    meta: [
      { title: "POS Business Settings & Printing — HBPOS" },
      { name: "description", content: "Business, POS, sales, inventory, tax, printing, printers, permissions, backup and audit settings in one place — with search." },
      { property: "og:title", content: "POS Business Settings & Printing — HBPOS" },
      { property: "og:description", content: "Advanced POS settings and printing system." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsHub,
});

/** Custom (non-schema) blocks har section me. keywords search ke liye. */
const CUSTOM: Partial<Record<SectionId, { keywords: string; render: (p: { draft: PosConfig; upd: (p: string, v: unknown) => void; disabled: boolean; dirty: boolean; saving: boolean; onSave: () => void }) => ReactNode }[]>> = {
  numbering: [{ keywords: "next number serial start manual counter", render: (p) => <NumberingEditor draft={p.draft} disabled={p.disabled} dirty={p.dirty} /> }],
  business: [{ keywords: "logo image", render: (p) => <LogoField {...p} /> }],
  pos: [{ keywords: "scale weight barcode prefix kg grams pounds embedded check", render: (p) => <div data-pf={pf("billing", "Scale barcodes")}><WeightBarcodeEditor {...p} /></div> }],
  customers: [{ keywords: "import parties csv excel upload customers suppliers", render: () => <div data-pf={pf("parties", "Party import")}><PartyImport /></div> }],
  payments: [{ keywords: "payment method cash card bank jazzcash easypaisa credit custom default", render: (p) => <PaymentsEditor {...p} /> }],
  taxes: [{ keywords: "tax rates multiple gst percentage name", render: (p) => <TaxRatesEditor {...p} /> }],
  invoices: [{ keywords: "invoice fields show hide logo signature sku barcode columns width discount tax", render: (p) => <InvoiceFieldsEditor {...p} /> }],
  printing: [{ keywords: "template size orientation a4 a5 thermal 58mm 80mm letter label landscape portrait font style font size typography invoice fields", render: (p) => <PrintTemplatesPicker {...p} /> }],
  printers: [{ keywords: "printer default test print rename remove paper status", render: () => <PrintersManager /> }],
  users: [{ keywords: "user role permission pin staff cashier manager", render: () => <UsersSection /> }],
  backup: [{ keywords: "backup google drive automatic daily weekly monthly export csv excel import data", render: () => <BackupSection /> }],
  audit: [{ keywords: "audit log history reprint", render: () => <AuditSection /> }],
  attendance: [{ keywords: "biometric machine device usb wifi import file labour salary", render: (p) => <div className="space-y-4">{p.disabled ? <p className="text-xs text-muted-foreground">Attendance machines are Admin only. The labour list below can be edited by staff who manage Expenses.</p> : null}<DevicesManager disabled={p.disabled} /><LabourManager /><Link to="/attendance" className="text-sm font-semibold text-primary underline">Open Attendance & Salary sheet</Link></div> }],
  advanced: [{ keywords: "api status session cache numbering", render: () => <AdvancedStatus /> }],
};

const GROUPS = ["Shop", "Billing & Sales", "Purchases & Stock", "Parties", "Printing", "Staff", "System"];

const norm = (s: string) => s.toLowerCase();

function SettingsHub() {
  const qc = useQueryClient();
  const { access, can } = usePosAccess();
  const { data: mfg } = useMfgStatus();
  const featuresOff = useMySubscription().data?.features_off;
  const planMfg = navAllowed(featuresOff, "/item-manufacturing");
  // Settings sections whose plan switches are all off are not shown or searchable.
  const planSections = useMemo(() => SECTIONS.filter((s) => { const g = SETTINGS_GATES[s.id]; return !g || planAnyOn(featuresOff, g); }), [featuresOff]);
  const pc = usePrintCenter();
  const admin = can("settings");
  const [draft, setDraft] = useState<PosConfig>({});
  const [saved, setSaved] = useState<PosConfig>({});
  const [section, setSection] = useState<SectionId>("business");
  const [q, setQ] = useState("");
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);

  // Google returns here after connecting Drive for the automatic backup.
  useEffect(() => { if (new URLSearchParams(window.location.search).has("drive")) setSection("backup"); }, []);
  useEffect(() => { if (access) { setDraft(access.config); setSaved(access.config); } }, [access]);
  const resolved = useMemo(() => resolveCfg(draft), [draft]);
  const upd = (path: string, v: unknown) => setDraft((d) => setPath(d, path, v));
  const dirty = JSON.stringify(stripPrinters(draft)) !== JSON.stringify(stripPrinters(saved));

  const query = norm(q.trim());
  const matches = (f: Field) => !query || norm(`${f.label} ${f.help ?? ""} ${f.path}`).includes(query);
  const sectionHits = useMemo(() => {
    if (!query) return null;
    const hits = new Set<SectionId>();
    for (const f of FIELDS) if (matches(f)) hits.add(f.s);
    for (const s of planSections) {
      if (norm(`${s.label} ${s.keywords}`).includes(query)) hits.add(s.id);
      for (const c of CUSTOM[s.id] ?? []) if (norm(c.keywords).includes(query)) hits.add(s.id);
    }
    return planSections.filter((s) => hits.has(s.id)).map((s) => s.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, planSections]);

  const doSave = async () => {
    setSaving(true);
    try {
      await savePosSettings({ data: { config: stripPrinters(draft) as Record<string, unknown>, pin: null } });
      toast.success("Settings saved — applied on all devices");
      setSaved(draft); setConfirm(null);
      qc.invalidateQueries({ queryKey: ["pos-access"] });
    } catch (e) { const r = permissionAwareError(e, "Save failed"); toast.error(r.message); if (r.denied) qc.invalidateQueries({ queryKey: ["pos-access"] }); } finally { setSaving(false); }
  };
  const trySave = () => {
    const warns = FIELDS.filter((f) => f.danger && JSON.stringify(getPath(draft, f.path) ?? null) !== JSON.stringify(getPath(saved, f.path) ?? null)).map((f) => f.danger!);
    if (warns.length) setConfirm(warns); else void doSave();
  };

  const renderField = (f: Field) => {
    const raw = getPath(draft, f.path);
    const val = raw ?? getPath(resolved, f.path) ?? f.def;
    const dis = !admin;
    const lbl = <span className="flex items-center gap-1">{f.label}{f.danger ? <AlertTriangle className="size-3 text-destructive" aria-label="Important setting" /> : null}</span>;
    let control: ReactNode;
    if (f.type === "bool") {
      return (
        <label key={f.path} className="flex items-start gap-2 rounded-lg border border-border p-2.5 text-sm">
          <input type="checkbox" className="mt-0.5" disabled={dis} checked={!!val} onChange={(e) => upd(f.path, e.target.checked)} />
          <span><span className="text-foreground">{lbl}</span>{f.help ? <span className="block text-xs text-muted-foreground">{f.help}</span> : null}</span>
        </label>
      );
    }
    if (f.type === "select") control = <select className={inp} disabled={dis} value={String(val ?? "")} onChange={(e) => upd(f.path, f.path.endsWith("copies") ? Number(e.target.value) : e.target.value)}>{f.options!.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select>;
    else if (f.type === "textarea") control = <textarea className={`${inp} h-20 py-1.5`} disabled={dis} value={String(val ?? "")} placeholder={f.placeholder} maxLength={1000} onChange={(e) => upd(f.path, e.target.value)} />;
    else if (f.type === "number") control = <input className={inp} disabled={dis} inputMode="decimal" value={val == null ? "" : String(val)} placeholder={f.placeholder} onChange={(e) => {
      const t = e.target.value.trim();
      if (!t) return upd(f.path, f.nullable ? null : undefined);
      const n = Number(t); if (Number.isNaN(n)) return;
      upd(f.path, Math.min(f.max ?? 1e9, Math.max(f.min ?? -1e9, n)));
    }} />;
    else control = <input className={inp} disabled={dis} value={String(val ?? "")} placeholder={f.placeholder} maxLength={200} onChange={(e) => upd(f.path, e.target.value)} />;
    return <label key={f.path} className="block text-xs text-muted-foreground">{lbl}{control}{f.help ? <span className="mt-0.5 block text-[11px]">{f.help}</span> : null}</label>;
  };

  const renderSection = (id: SectionId, filtered: boolean) => {
    const meta = SECTIONS.find((s) => s.id === id)!;
    const fields = FIELDS.filter((f) => f.s === id && (!filtered || matches(f) || norm(`${meta.label} ${meta.keywords}`).includes(query)));
    const bools = fields.filter((f) => f.type === "bool");
    const others = fields.filter((f) => f.type !== "bool");
    const custom = (CUSTOM[id] ?? []).filter((c) => !filtered || norm(`${c.keywords} ${meta.label} ${meta.keywords}`).includes(query) || fields.length > 0);
    return (
      <section key={id} className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h2 className="text-base font-bold text-foreground">{meta.label}</h2>{meta.hint ? <p className="text-xs text-muted-foreground">{meta.hint}</p> : null}</div>
          {id === "business" ? (
            <Button size="sm" disabled={!admin || saving || !dirty} onClick={trySave} title={dirty ? "Save business settings" : "Nothing to save"}>
              <Save /> {saving ? "Saving…" : dirty ? "Save settings" : "Saved"}
            </Button>
          ) : null}
          {id === "printing" || id === "invoices" ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => pc.preview({ ...sampleDoc(), kind: "sale" })}><Eye /> Sample preview</Button>
              {id === "printing" ? (
                <Button size="sm" disabled={!admin || saving || !dirty} onClick={trySave} title={dirty ? "Save the selected print template" : "Nothing to save"}>
                  <Save /> {saving ? "Saving…" : dirty ? "Save template" : "Saved"}
                </Button>
              ) : null}
              {id === "invoices" ? <span className="text-[11px] text-muted-foreground">Preview shows saved settings — save first</span> : null}
            </div>
          ) : null}
        </div>
        {custom.map((c, i) => <div key={i}>{c.render({ draft, upd, disabled: !admin, dirty, saving, onSave: trySave })}</div>)}
        {others.length ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{others.map(renderField)}</div> : null}
        {bools.length ? <div className="grid gap-2 sm:grid-cols-2">{bools.map(renderField)}</div> : null}
      </section>
    );
  };

  const visible = sectionHits ?? (planSections.some((s) => s.id === section) ? [section] : planSections[0] ? [planSections[0].id] : []);

  return (
    <AppShell title="POS Settings" subtitle="Business, POS, printing, staff" active="/pos" wide>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-24 pt-3">
        <PosSubnav />
        <div className="relative">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input className="h-11 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm outline-none focus:border-primary" value={q} onChange={(e) => setQ(e.target.value)} placeholder='Settings search — "printer", "invoice", "discount", "barcode"…' aria-label="Settings search" />
        </div>
        {!admin ? (
          <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-accent bg-accent/40 p-2.5 text-sm text-foreground">
            <span className="mr-auto"><b>View only.</b> Greyed-out settings can only be changed by Admin{can("manage_printers") ? " — you can set up Printers" : ""}.</span>
            {can("manage_printers") && section !== "printers" ? <Button size="sm" variant="outline" onClick={() => { setSection("printers"); setQ(""); }}>Open Printers</Button> : null}
          </div>
        ) : null}
        <div className="flex flex-col gap-3 lg:flex-row">
          <nav className="flex gap-1 overflow-x-auto lg:w-52 lg:shrink-0 lg:flex-col" aria-label="Settings sections">
            {GROUPS.map((g) => (
              <div key={g} className="flex shrink-0 gap-1 lg:flex-col">
                <p className="hidden px-3 pb-0.5 pt-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground lg:block">{g}</p>
                {planSections.filter((s) => (s.group ?? "System") === g).map((s) => (
                  <button key={s.id} type="button" title={s.hint} onClick={() => { setSection(s.id); setQ(""); }} className={`whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm ${!sectionHits && section === s.id ? "bg-primary text-primary-foreground" : sectionHits?.includes(s.id) ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-muted"}`}>{s.label}</button>
                ))}
              </div>
            ))}
            {mfg?.canSettings && planMfg ? <Link to="/item-manufacturing" search={{}} className="whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm text-foreground hover:bg-muted">Item Manufacturing</Link> : null}
          </nav>
          <div className="min-w-0 flex-1 space-y-3">
            {sectionHits && !sectionHits.length ? <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No setting found for "{q}"</p> : null}
            {visible.map((id) => renderSection(id, !!sectionHits))}
          </div>
        </div>
      </div>
      {admin && dirty ? (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 p-3 backdrop-blur">
          <div className="mx-auto flex max-w-5xl items-center justify-end gap-2">
            <span className="mr-auto text-sm text-muted-foreground">Unsaved changes</span>
            <Button variant="ghost" onClick={() => setDraft(saved)}>Revert</Button>
            <Button disabled={saving} onClick={trySave}><Save /> Save changes</Button>
          </div>
        </div>
      ) : null}
      {confirm ? (
        <div className="app-popup fixed inset-0 z-50 grid place-items-center bg-foreground/50 p-4" role="alertdialog" aria-modal="true" aria-label="Confirm">
          <div className="w-full max-w-md space-y-3 rounded-xl border border-border bg-card p-4 shadow-xl">
            <p className="flex items-center gap-2 font-bold text-foreground"><AlertTriangle className="size-5 text-destructive" /> Important change — please confirm</p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{confirm.map((w) => <li key={w}>{w}</li>)}</ul>
            <p className="text-xs text-muted-foreground">Past financial data is never changed.</p>
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button><Button disabled={saving} onClick={doSave}>Yes, save</Button></div>
          </div>
        </div>
      ) : null}
      {pc.node}
    </AppShell>
  );
}

function stripPrinters(c: PosConfig): PosConfig {
  const { printers: _p, printerDefaults: _d, ...rest } = c;
  return rest;
}
