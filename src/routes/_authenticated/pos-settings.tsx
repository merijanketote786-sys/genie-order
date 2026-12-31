import { PrintersManager } from "@/components/settings/printers-manager";
import { DevicesManager, LabourManager } from "@/components/attendance";
import { AppShell } from "@/components/app-shell";
import { useMfgStatus } from "@/components/mfg-gate";
import { usePosAccess } from "@/components/pos-access";
import { LivePreview } from "@/components/settings/invoice-preview";
import { NumberingEditor } from "@/components/settings/numbering-editor";
import { SECTION_ICON, SettingsOverview } from "@/components/settings/overview";
import { PartyImport } from "@/components/settings/party-import";
import { PrintTemplatesPicker } from "@/components/settings/print-templates";
import { BLOCKS, FIELDS, GROUPS, SECTIONS, type Field, type SectionId } from "@/components/settings/schema";
import { AdvancedStatus, AuditSection, BackupSection, InvoiceColumnsEditor, InvoiceFieldsEditor, LogoField, PaymentsEditor, TaxExample, TaxRatesEditor, UsersSection } from "@/components/settings/sections";
import { SettingField, SettingsCard } from "@/components/settings/ui";
import { WeightBarcodeEditor } from "@/components/settings/weight-barcode-editor";
import { useMySubscription } from "@/components/subscription";
import { Button } from "@/components/ui/button";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { navAllowed } from "@/lib/plan-features";
import { SETTINGS_GATES, pf, planAnyOn } from "@/lib/plan-gate";
import { savePosSettings } from "@/lib/pos-access.functions";
import { formatDate, getPath, resolveCfg, setPath, type PosConfig } from "@/lib/pos-config";
import { permissionAwareError } from "@/lib/pos-errors";
import { rebaseSettings, settingChanges } from "@/lib/settings-changes";
import { useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, ChevronRight, Eye, Factory, LayoutGrid, Save, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

const isSection = (v: unknown): v is SectionId => SECTIONS.some((s) => s.id === v);

export const Route = createFileRoute("/_authenticated/pos-settings")({
  /** `s` = open section; `drive` = answer from Google after connecting Drive. */
  validateSearch: (q: Record<string, unknown>): { s?: SectionId; drive?: string } => ({
    ...(isSection(q["s"]) ? { s: q["s"] } : {}),
    ...(typeof q["drive"] === "string" ? { drive: q["drive"] } : {}),
  }),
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

type BlockProps = { draft: PosConfig; upd: (path: string, v: unknown) => void; disabled: boolean; open: (id: SectionId) => void };

/** Editors that are more than a list of settings, by "section/block". `after` = below the block's own settings, `bare` = draws its own cards. */
const EDITORS: Record<string, { render: (p: BlockProps) => ReactNode; after?: boolean; bare?: boolean; flush?: boolean; gate?: string }> = {
  "business/logo": { render: (p) => <LogoField {...p} /> },
  "numbering/series": { render: (p) => <NumberingEditor {...p} />, flush: true },
  "pos/scale": { render: (p) => <WeightBarcodeEditor {...p} />, after: true, gate: pf("billing", "Scale barcodes") },
  "payments/methods": { render: (p) => <PaymentsEditor {...p} />, flush: true },
  "taxes/basic": { render: (p) => <TaxExample draft={p.draft} />, after: true },
  "taxes/rates": { render: (p) => <TaxRatesEditor {...p} /> },
  "customers/reminder": { render: (p) => <ReminderExample draft={p.draft} />, after: true },
  "customers/import": { render: () => <PartyImport />, gate: pf("parties", "Party import") },
  "invoices/show": { render: (p) => <InvoiceFieldsEditor {...p} /> },
  "invoices/columns": { render: (p) => <InvoiceColumnsEditor {...p} />, flush: true },
  "printing/design": { render: (p) => <PrintTemplatesPicker draft={p.draft} upd={p.upd} disabled={p.disabled} onOpenContent={() => p.open("invoices")} />, bare: true },
  "users/users": { render: () => <UsersSection />, bare: true },
  "backup/backup": { render: () => <BackupSection />, bare: true },
  "audit/log": { render: () => <AuditSection />, bare: true },
  "attendance/machines": { render: (p) => <>{p.disabled ? <p className="mb-3 text-xs text-muted-foreground">Attendance machines are Admin only.</p> : null}<DevicesManager disabled={p.disabled} /></> },
  "attendance/labour": { render: () => <div className="space-y-3"><LabourManager /><Link to="/attendance" className="text-sm font-semibold text-foreground underline underline-offset-2">Open the Attendance and Salary sheet</Link></div> },
  "advanced/format": { render: (p) => <FormatExample draft={p.draft} />, after: true },
  "advanced/status": { render: () => <AdvancedStatus /> },
};
/** Sections where the sample bill shows the changes. */
const WITH_PREVIEW: SectionId[] = ["invoices", "printing"];

function ReminderExample({ draft }: { draft: PosConfig }) {
  const text = resolveCfg(draft).customers.reminderText || "Assalam o Alaikum {name}, your outstanding balance is {balance}. Thank you.";
  return (
    <div className="px-4 py-3">
      <p className="mb-1.5 text-xs text-muted-foreground">The customer sees</p>
      <p className="w-fit max-w-full whitespace-pre-line break-words rounded-xl rounded-tl-sm bg-success/15 px-3 py-2 text-sm text-foreground">{text.replaceAll("{name}", "Ali Traders").replaceAll("{balance}", "Rs 12,500")}</p>
    </div>
  );
}

function FormatExample({ draft }: { draft: PosConfig }) {
  const c = resolveCfg(draft);
  return <p className="px-4 py-3 text-xs text-muted-foreground"><b className="text-foreground">Looks like:</b> {formatDate(new Date(), c)} · {c.business.currencySymbol || "Rs"} {(1234.5).toLocaleString("en-US", { minimumFractionDigits: c.decimals, maximumFractionDigits: c.decimals })}</p>;
}

const DESIGN_PATH = /^printing\.(preset|templates|defaults|layout|a5\.(?!columns)|thermal|custom\.)/;
const PATH_LABEL: [RegExp, string][] = [
  [/^business\.logo/, "Logo"], [/^payments\./, "Payment methods"], [/^tax\.rates/, "Tax rates"], [/^printing\.fields/, "What prints on the invoice"],
  [/^printing\.(columns|colWidths|a5\.columns)/, "Item table columns"], [/^printing\.(fontFamily|fontSizes)/, "Letters"], [/^printing\.customFields/, "Your own lines and charges"], [DESIGN_PATH, "Print design"],
];
const changeLabel = (path: string) => {
  const f = FIELDS.find((x) => x.path === path);
  if (!f) return PATH_LABEL.find(([re]) => re.test(path))?.[1] ?? path;
  const block = BLOCKS[f.s].find((b) => b.id === f.b);
  return f.b === "barcode" ? `Barcode: ${f.label}` : f.b === "do" ? `D-O: ${f.label}` : f.b === "reminder" ? block!.title : f.label;
};

const norm = (s: string) => s.toLowerCase();

function SettingsHub() {
  const qc = useQueryClient();
  const navigate = Route.useNavigate();
  const { s, drive } = Route.useSearch();
  const { access, can } = usePosAccess();
  const { data: mfg } = useMfgStatus();
  const featuresOff = useMySubscription().data?.features_off;
  const planMfg = navAllowed(featuresOff, "/item-manufacturing");
  // Settings sections whose plan switches are all off are not shown or searchable.
  const planSections = useMemo(() => SECTIONS.filter((x) => { const g = SETTINGS_GATES[x.id]; return !g || planAnyOn(featuresOff, g); }), [featuresOff]);
  const admin = can("settings");
  const [draft, setDraft] = useState<PosConfig>({});
  const [saved, setSaved] = useState<PosConfig>({});
  const [q, setQ] = useState("");
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [printersDirty, setPrintersDirty] = useState(false);
  const [printersSeen, setPrintersSeen] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);

  const wanted = s ?? (drive ? "backup" : undefined);
  const section = planSections.some((x) => x.id === wanted) ? wanted : undefined;
  useEffect(() => { if (section === "printers") setPrintersSeen(true); }, [section]);
  useEffect(() => {
    top.current?.scrollTo({ top: 0 });
    const nav = navRef.current, on = nav?.querySelector<HTMLElement>("[aria-current]");
    if (nav && on && (on.offsetTop < nav.scrollTop || on.offsetTop + on.offsetHeight > nav.scrollTop + nav.clientHeight)) nav.scrollTop = on.offsetTop - nav.clientHeight / 2;
  }, [section]);

  // Settings saved on another device (or the printers list) come in without losing what is being changed here.
  const savedRef = useRef(saved);
  savedRef.current = saved;
  useEffect(() => {
    if (!access) return;
    setDraft((d) => rebaseSettings(savedRef.current, d, access.config));
    setSaved(access.config);
  }, [access]);
  const resolved = useMemo(() => resolveCfg(draft), [draft]);
  const upd = (path: string, v: unknown) => setDraft((d) => setPath(d, path, v));
  const changes = useMemo(() => settingChanges(saved, draft, (p) => FIELDS.find((f) => f.path === p)?.def), [saved, draft]);
  const changedPaths = useMemo(() => new Set(changes.map((c) => c.path)), [changes]);
  const changeNames = [...new Set(changes.map((c) => changeLabel(c.path)))];
  const dirty = changes.length > 0;

  const open = (id?: SectionId) => { setQ(""); void navigate({ search: id ? { s: id } : {} }); };

  const save = async (): Promise<boolean> => {
    setSaving(true);
    try {
      await savePosSettings({ data: { config: stripPrinters(draft) as Record<string, unknown>, pin: null } });
      toast.success("Settings saved on all devices");
      setSaved(draft); setConfirm(null);
      qc.invalidateQueries({ queryKey: ["pos-access"] });
      return true;
    } catch (e) { const r = permissionAwareError(e, "Save failed"); toast.error(r.message); if (r.denied) qc.invalidateQueries({ queryKey: ["pos-access"] }); return false; } finally { setSaving(false); }
  };
  const trySave = async () => {
    const warns = FIELDS.filter((f) => f.danger && changedPaths.has(f.path)).map((f) => f.danger!);
    if (warns.length) setConfirm(warns); else await save();
  };
  const guard = useUnsavedGuard((admin && dirty) || printersDirty, printersDirty ? undefined : trySave, { samePage: true });

  const words = norm(q.trim()).split(/\s+/).filter(Boolean);
  const hit = (text: string) => { const t = norm(text); return words.every((w) => t.includes(w)); };
  const visible = (f: Field) => !f.when || !!(getPath(draft, f.when) ?? getPath(resolved, f.when) ?? FIELDS.find((x) => x.path === f.when)?.def);

  const field = (f: Field, place?: string) => (
    <SettingField key={f.path} f={f} place={place} disabled={!admin} changed={changedPaths.has(f.path)}
      value={getPath(draft, f.path) ?? getPath(resolved, f.path) ?? f.def}
      onChange={(v) => upd(f.path, v)} onUndo={() => upd(f.path, getPath(saved, f.path))} />
  );
  const blockProps: BlockProps = { draft, upd, disabled: !admin, open };

  const renderBlock = (id: SectionId, b: (typeof BLOCKS)[SectionId][number]) => {
    const editor = EDITORS[`${id}/${b.id}`];
    const fields = FIELDS.filter((f) => f.s === id && f.b === b.id && !f.custom && visible(f));
    if (editor?.bare) return <div key={b.id}>{editor.render(blockProps)}</div>;
    const extra = editor?.render(blockProps);
    return (
      <div key={b.id} data-pf={editor?.gate}>
        <SettingsCard title={b.title} hint={b.hint} flush={fields.length > 0 || editor?.flush}>
          {fields.length ? <div className="divide-y divide-border">{editor && !editor.after ? extra : null}{fields.map((f) => field(f))}{editor?.after ? extra : null}</div> : extra}
        </SettingsCard>
      </div>
    );
  };

  const results = () => {
    const secs = planSections.filter((x) => hit(`${x.label} ${x.keywords} ${BLOCKS[x.id].map((b) => b.title).join(" ")}`) || FIELDS.some((f) => f.s === x.id && f.custom && hit(`${f.label} ${f.help ?? ""}`)));
    const fields = FIELDS.filter((f) => !f.custom && planSections.some((x) => x.id === f.s) && visible(f) && hit(`${f.label} ${f.help ?? ""} ${f.path} ${BLOCKS[f.s].find((b) => b.id === f.b)?.title ?? ""}`));
    if (!secs.length && !fields.length) return <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No setting found for “{q.trim()}”. Try another word, such as printer, tax or udhaar.</p>;
    return (
      <div className="space-y-4">
        {fields.length ? <SettingsCard flush title={`${fields.length} setting${fields.length === 1 ? "" : "s"}`} hint="You can change them here"><div className="divide-y divide-border">{fields.slice(0, 40).map((f) => field(f, SECTIONS.find((x) => x.id === f.s)?.label + (f.b === "barcode" || f.b === "do" ? ` › ${BLOCKS[f.s].find((b) => b.id === f.b)?.title}` : "")))}</div></SettingsCard> : null}
        {secs.length ? <SettingsCard flush title="Sections"><div className="divide-y divide-border">{secs.map((x) => { const Icon = SECTION_ICON[x.id]; return (
          <button key={x.id} type="button" onClick={() => open(x.id)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-accent/60">
            <Icon className="size-5 shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground">{x.label}</span><span className="block text-xs text-muted-foreground">{x.hint}</span></span><ChevronRight className="size-4 shrink-0 text-muted-foreground" />
          </button>); })}</div></SettingsCard> : null}
      </div>
    );
  };

  const meta = SECTIONS.find((x) => x.id === section);
  const changedIn = (id: SectionId) => changes.some((c) => FIELDS.find((f) => f.path === c.path)?.s === id);
  const navCls = (on: boolean) => `flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm ${on ? "bg-primary/20 font-semibold text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`;
  const preview = section && WITH_PREVIEW.includes(section) && !words.length;

  return (
    <AppShell title="POS Settings" subtitle={meta && !words.length ? meta.label : "Set up your shop"} active="/pos" wide>
      <div ref={top} className="min-h-0 flex-1 overflow-y-auto pb-8 pt-3">
        <div className="flex gap-6">
          <nav ref={navRef} className="sticky top-0 hidden max-h-[calc(100dvh-6.5rem)] w-56 shrink-0 self-start overflow-y-auto pb-4 lg:block" aria-label="Settings sections">
            <button type="button" onClick={() => open()} aria-current={!section ? "true" : undefined} className={navCls(!section && !words.length)}><LayoutGrid className="size-4 shrink-0" /> All settings</button>
            {GROUPS.map((g) => {
              const list = planSections.filter((x) => (x.group ?? "System") === g);
              return list.length ? (
                <div key={g} className="pt-3">
                  <p className="px-3 pb-1 text-xs font-semibold text-foreground">{g}</p>
                  {list.map((x) => { const Icon = SECTION_ICON[x.id]; const on = section === x.id && !words.length; return (
                    <button key={x.id} type="button" onClick={() => open(x.id)} aria-current={on ? "true" : undefined} className={navCls(on)}><Icon className="size-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{x.label}</span>{changedIn(x.id) ? <span className="size-2 shrink-0 rounded-full bg-primary" title="Unsaved changes" /> : null}</button>); })}
                </div>
              ) : null;
            })}
          </nav>

          <div className="min-w-0 flex-1 space-y-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input type="search" className="h-11 w-full rounded-xl border border-border bg-card pl-9 pr-10 text-sm outline-none focus:border-primary [&::-webkit-search-cancel-button]:hidden" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setQ(""); }} placeholder="Search settings: printer, discount, udhaar…" aria-label="Settings search" />
              {q ? <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="absolute right-1 top-1/2 grid size-9 -translate-y-1/2 place-items-center text-muted-foreground"><X className="size-4" /></button> : null}
            </div>
            {!admin ? (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted p-3 text-sm text-foreground">
                <span className="mr-auto"><b>View only.</b> Only Admin can change these{can("manage_printers") ? ". You can set up Printers." : "."}</span>
                {can("manage_printers") && section !== "printers" ? <Button size="sm" variant="outline" onClick={() => open("printers")}>Open Printers</Button> : null}
              </div>
            ) : null}

            {words.length ? results() : meta ? (
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="icon-sm" className="-ml-2 shrink-0 lg:hidden" onClick={() => open()} aria-label="Back to all settings"><ArrowLeft /></Button>
                <div className="min-w-0"><h2 className="text-lg font-bold leading-tight text-foreground">{meta.label}</h2><p className="text-sm text-muted-foreground">{meta.hint}</p></div>
                {preview ? <Button variant="outline" size="sm" className="ml-auto shrink-0 2xl:hidden" onClick={() => previewRef.current?.scrollIntoView({ block: "start", behavior: "smooth" })}><Eye /> Preview</Button> : null}
              </div>
            ) : (
              <>
                <SettingsOverview draft={draft} hasPin={!!access?.hasPin} admin={admin} sections={planSections.map((x) => x.id)} onOpen={open} />
                {mfg?.canSettings && planMfg ? <Link to="/item-manufacturing" search={{}} className="flex min-h-16 items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 hover:border-primary"><span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/15"><Factory className="size-5" /></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground">Item Manufacturing</span><span className="block text-xs text-muted-foreground">Recipes, batches and the manufacturing PIN</span></span><ChevronRight className="size-4 text-muted-foreground" /></Link> : null}
              </>
            )}

            {section && !words.length && section !== "printers" ? (
              <div className={preview ? "grid items-start gap-4 2xl:grid-cols-[minmax(0,1fr)_26rem]" : "max-w-4xl"}>
                <div className="min-w-0 space-y-4">{BLOCKS[section].map((b) => renderBlock(section, b))}</div>
                {preview ? <div ref={previewRef} className="min-w-0 2xl:sticky 2xl:top-0"><LivePreview draft={draft} /></div> : null}
              </div>
            ) : null}
            {/* Stays mounted once opened, so a half-made printers list is not lost on a look at another section. */}
            {printersSeen || section === "printers" ? <div hidden={section !== "printers" || words.length > 0} className="max-w-4xl"><PrintersManager onDirty={setPrintersDirty} onOpenDesign={() => open("printing")} /></div> : null}
          </div>
        </div>
      </div>
      {admin && dirty ? (
        <div className="-mx-3 shrink-0 border-t border-border bg-card px-3 py-2.5 sm:-mx-5 sm:px-5 xl:-mx-8 xl:px-8" role="region" aria-label="Unsaved changes">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <div className="mr-auto min-w-0 basis-32 flex-1">
              <p className="text-sm font-semibold text-foreground">{changeNames.length} unsaved change{changeNames.length === 1 ? "" : "s"}</p>
              <p className="truncate text-xs text-muted-foreground" title={changeNames.join(", ")}>{changeNames.join(", ")}</p>
            </div>
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(saved)}>Undo all</Button>
            <Button size="sm" disabled={saving} onClick={() => void trySave()}><Save /> {saving ? "Saving…" : "Save changes"}</Button>
          </div>
        </div>
      ) : null}
      {confirm ? (
        <div className="app-popup fixed inset-0 z-50 grid place-items-center bg-foreground/50 p-4" role="alertdialog" aria-modal="true" aria-label="Confirm">
          <div className="w-full max-w-md space-y-3 rounded-xl border border-border bg-card p-4 shadow-xl">
            <p className="flex items-center gap-2 font-bold text-foreground"><AlertTriangle className="size-5 text-destructive" /> Please check before saving</p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{confirm.map((w) => <li key={w}>{w}</li>)}</ul>
            <p className="text-xs text-muted-foreground">Past financial data is never changed.</p>
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button><Button disabled={saving} onClick={() => void save()}>Yes, save</Button></div>
          </div>
        </div>
      ) : null}
      {guard}
    </AppShell>
  );
}

function stripPrinters(c: PosConfig): PosConfig {
  const { printers: _p, printerDefaults: _d, ...rest } = c;
  return rest;
}
