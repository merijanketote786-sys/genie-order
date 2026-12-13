import { pf } from "@/lib/plan-gate";
/**
 * Labels — har user ka apna label designer + printer profiles.
 * Custom text, font size/position manual adjust, koi bhi barcode format,
 * aur har brand ke barcode printer (TSC 244 Pro, Zebra, Godex, Xprinter…) ke liye size presets.
 */
import { AppShell } from "@/components/app-shell";
import { Barcode } from "@/components/barcode";
import { LabelCanvas, type CanvasSelection } from "@/components/label-canvas";

import { WorkspaceHeader } from "@/components/workspace-header";
import { getMySettings } from "@/lib/settings.functions";
import { getMyLabelSettings, saveMyLabelSettings } from "@/lib/label-settings.functions";
import {
  BARCODE_FORMATS,
  DEFAULT_FONT_FAMILY,
  FIELD_VARIABLES,
  FONT_FAMILIES,
  ITEM_CODE_FIELD_ID,
  PRINTER_PRESETS,
  itemCodeField,
  defaultConfig,
  addLayout,
  removeLayout,
  switchLayout,
  presetLayout,
  standardDesign,
  syncActiveLayout,
  LAYOUT_PRESETS,
  MAX_LAYOUTS,
  type LayoutPresetKey,
  renderTemplate,
  type LabelConfig,
  type LabelField,
  type LabelValues,
  type PrinterProfile,
  type TextAlign,
} from "@/lib/label-settings";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Layers,
  ListChecks,
  Loader2,
  Plus,
  Printer,
  QrCode,
  RotateCcw,
  Save,
  Settings2,
  Trash2,
  Usb,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { listProductsLite } from "@/lib/business.functions";
import { productCode } from "@/lib/product-codes";
import { mmToDots, packMonochrome, zplLabel } from "@/lib/zpl";
import { chromeIntentUrl, pickUsbPrinter, printerName, sendRawToUsb, usbBlocker } from "@/lib/usb-label-printer";

export const Route = createFileRoute("/_authenticated/labels")({
  // The old Workspace labels page now always opens POS Labels.
  beforeLoad: () => { throw redirect({ to: "/pos-labels", replace: true }); },
  head: () => ({
    meta: [
      { title: "Barcode Labels — HBPOS" },
      {
        name: "description",
        content:
          "Design your label — custom text, font size, position and printer profile — then print barcode labels.",
      },
      { property: "og:title", content: "Barcode Labels — HBPOS" },
      {
        property: "og:description",
        content: "Custom barcode labels: your own text, font size and printer — print instantly.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: LabelsPage,
});

type LabelRow = { id: string; name: string; code: string; price: string; pack: string; qty: number };

function cleanName(name: string) {
  return name
    .replace(/\s*\/\s*(kg|kilogram|g|gm|gram|ml|ltr|litre|liter|pcs|pc|piece|bottle)s?\b/gi, "")
    .trim();
}

function autoCode(name: string, pack: string) {
  const base = cleanName(name).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
  const suffix = pack.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 4);
  return (base || "ITEM") + (suffix ? `-${suffix}` : "");
}

const inputCls =
  "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30";
const smallInput =
  "h-9 w-full rounded-lg border border-input bg-background px-2 text-xs text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30";

export function LabelsPage({ pos = false }: { pos?: boolean } = {}) {
  const loadLabelSettings = useServerFn(getMyLabelSettings);
  const persistLabelSettings = useServerFn(saveMyLabelSettings);

  // Print list mein hamesha 1 khali label default mojood rahta hai —
  // user ko har dafa "Label add karein" dabana nahi parta.
  const emptyRow = (): LabelRow => ({
    id: crypto.randomUUID(),
    name: "",
    code: "",
    price: "",
    pack: "",
    qty: 1,
  });
  const [rows, setRows] = useState<LabelRow[]>(() => [emptyRow()]);
  const [manual, setManual] = useState({ name: "", code: "", price: "", pack: "", qty: "1" });
  const [config, setConfig] = useState<LabelConfig>(() => defaultConfig());
  const [showDesign, setShowDesign] = useState(false);
  const [selection, setSelection] = useState<CanvasSelection>(null);
  const [zoom, setZoom] = useState(7);


  const settings = useQuery({
    queryKey: ["my-settings"],
    queryFn: () => getMySettings(),
    staleTime: 5 * 60_000,
  });
  const posItems = useQuery({
    queryKey: ["products-lite"],
    queryFn: () => listProductsLite(),
    staleTime: 60_000,
    enabled: pos,
  });
  const itemOptions: ItemOption[] = useMemo(
    () => (posItems.data?.products ?? []).map((p) => ({ name: p.name, code: productCode(p), itemCode: (p.sku ?? "").trim(), barcode: (p.barcode ?? "").trim(), price: p.salePrice ? String(p.salePrice) : "" })),
    [posItems.data],
  );
  const business = settings.data?.workspace.businessName?.trim() || "";
  const currency = settings.data?.workspace.currency?.trim() || "Rs";

  const queryClient = useQueryClient();
  const labelKey = ["my-label-settings", pos ? "pos" : "workspace"] as const;
  // The query cache is kept on the device, so update it too — otherwise a reload shows the old profile.
  const remember = (next: LabelConfig) => queryClient.setQueryData(labelKey, { config: syncActiveLayout(next) });
  const labelSettings = useQuery({
    queryKey: ["my-label-settings", pos ? "pos" : "workspace"],
    queryFn: () => loadLabelSettings({ data: { scope: pos ? "pos" : "workspace" } }),
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    if (labelSettings.data?.config) setConfig(labelSettings.data.config);
  }, [labelSettings.data]);

  const save = useMutation({
    mutationFn: () => persistLabelSettings({ data: { scope: pos ? "pos" : "workspace", config: syncActiveLayout(config) } }),
    onSuccess: (res) => {
      if (res.ok) { remember(config); toast.success(res.message); }
      else toast.error(res.message);
    },
    onError: () => toast.error("Save failed, please try again"),
  });

  const printer =
    config.printers.find((p) => p.id === config.activePrinterId) ?? config.printers[0] ?? defaultConfig().printers[0]!;

  const addManual = () => {
    const name = manual.name.trim();
    if (!name && !manual.code.trim()) {
      toast.error("Enter name or code");
      return;
    }
    setRows((prev) => {
      const next = {
        id: crypto.randomUUID(),
        name,
        code: manual.code.trim() || autoCode(name, manual.pack.trim()),
        price: manual.price.trim(),
        pack: manual.pack.trim(),
        qty: Math.max(1, Number(manual.qty.replace(/[^\d]/g, "")) || 1),
      };
      // Pehli khali row ho to usi ko bhar do — nayi row append karne ki zaroorat nahi.
      const emptyIdx = prev.findIndex(
        (r) => !r.name.trim() && !r.code.trim() && !r.price.trim() && !r.pack.trim(),
      );
      if (emptyIdx >= 0) {
        const copy = [...prev];
        copy[emptyIdx] = next;
        return copy;
      }
      return [...prev, next];
    });
    setManual({ name: "", code: "", price: "", pack: "", qty: "1" });
  };

  const update = (id: string, patch: Partial<LabelRow>) =>
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const remove = (id: string) =>
    // Aakhri row kabhi delete nahi hoti — khali ho kar default 1 label rehta hai.
    setRows((prev) => (prev.length <= 1 ? [emptyRow()] : prev.filter((r) => r.id !== id)));

  const printLabels = useMemo(
    () =>
      rows
        .filter((r) => r.name.trim() || r.code.trim())
        .flatMap((r) => Array.from({ length: Math.max(1, r.qty) }, (_, i) => ({ ...r, key: `${r.id}-${i}`, copyIndex: i }))),
    [rows],
  );

  useEffect(() => {
    if (!pos) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        if (!printLabels.length) { toast.error("Add at least one label to print"); return; }
        printLabelSheet(printer, printLabels.length);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pos, printLabels, printer]);

  const [usbBusy, setUsbBusy] = useState(false);
  const [usbState, setUsbState] = useState<ReturnType<typeof usbBlocker>>("ok");
  useEffect(() => { setUsbState(usbBlocker()); }, []);
  const usbPrint = async (chooseAnother: boolean) => {
    if (!printLabels.length) { toast.error("Add at least one label to print"); return; }
    const blocker = usbBlocker();
    if (blocker === "ios") {
      toast.error("iPhone cannot print to a USB/OTG label printer. Use an Android phone in Google Chrome, or a computer.", { duration: 10000 });
      return;
    }
    if (blocker === "android-other-browser") {
      toast.error("This browser cannot reach USB printers. Open this page in Google Chrome.", {
        duration: 15000,
        action: { label: "Open in Chrome", onClick: () => { window.location.href = chromeIntentUrl(window.location.href); } },
      });
      return;
    }
    setUsbBusy(true);
    try {
      // Ask for the device first — the browser only shows its chooser right after a tap.
      const device = await pickUsbPrinter(chooseAnother);
      const job = await buildZplJob(printer);
      await sendRawToUsb(device, job.zpl);
      toast.success(`${job.total} label${job.total === 1 ? "" : "s"} sent to ${printerName(device)}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "USB print failed");
    } finally {
      setUsbBusy(false);
    }
  };

  const valuesFor = (r: LabelRow): LabelValues => ({
    business,
    name: r.name,
    price: r.price,
    currency,
    pack: r.pack,
    code: r.code.trim() || autoCode(r.name, r.pack),
    itemcode: r.code.trim(),
    qty: String(r.qty),
    date: new Date().toLocaleDateString("en-GB"),
  });

  /* --------------------------- config mutators --------------------------- */

  const patchPrinter = (patch: Partial<PrinterProfile>) =>
    setConfig((c) => ({
      ...c,
      printers: c.printers.map((p) => (p.id === printer.id ? { ...p, ...patch } : p)),
    }));

  const addPrinter = (presetIndex: number) => {
    const preset = PRINTER_PRESETS[presetIndex]!;
    const id = crypto.randomUUID();
    setConfig((c) => ({ ...c, printers: [...c.printers, { id, ...preset }], activePrinterId: id }));
  };

  const removePrinter = () => {
    if (config.printers.length <= 1) {
      toast.error("At least one printer profile is required");
      return;
    }
    setConfig((c) => {
      const left = c.printers.filter((p) => p.id !== printer.id);
      return { ...c, printers: left, activePrinterId: left[0]!.id };
    });
  };

  const patchField = (id: string, patch: Partial<LabelField>) =>
    setConfig((c) => ({ ...c, fields: c.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));

  const addField = (kind: "text" | "headline" = "text") => {
    const id = crypto.randomUUID();
    const headline = kind === "headline";
    setConfig((c) => ({
      ...c,
      fields: [
        ...c.fields,
        {
          id,
          label: headline ? `Headline ${c.fields.length + 1}` : `Custom text ${c.fields.length + 1}`,
          template: headline ? "NEW HEADLINE" : "Enter your text",
          enabled: true,
          xMm: 1,
          yMm: Math.min(printer.heightMm - 3, 2 + c.fields.length * 3.5),
          widthMm: Math.max(10, printer.widthMm - 2),
          fontPt: headline ? 12 : 7,
          fontFamily: DEFAULT_FONT_FAMILY,
          bold: headline,
          italic: false,
          uppercase: headline,
          underline: false,
          align: "center",
        },
      ],
    }));
    return id;
  };


  const removeField = (id: string) =>
    setConfig((c) => ({ ...c, fields: c.fields.filter((f) => f.id !== id) }));

  /* ---------------------------- label profiles ---------------------------- */

  const persist = (next: LabelConfig, failMsg = "Could not save the label profile") =>
    persistLabelSettings({ data: { scope: pos ? "pos" : "workspace", config: next } }).then(
      (res) => { if (!res.ok) toast.error(res.message); else remember(next); },
      () => toast.error(failMsg),
    );
  const activeLayout = config.layouts.find((l) => l.id === config.activeLayoutId) ?? config.layouts[0];
  const pickLayout = (id: string) => {
    if (id === config.activeLayoutId) return;
    const next = switchLayout(config, id);
    setConfig(next);
    setSelection(null);
    void persist(next);
  };
  const newLayout = (kind: LayoutPresetKey | "copy") => {
    if (config.layouts.length >= MAX_LAYOUTS) { toast.error(`You can keep up to ${MAX_LAYOUTS} label profiles`); return; }
    const id = crypto.randomUUID();
    const layout = kind === "copy"
      ? { id, name: `${activeLayout?.name ?? "Label"} copy`, fields: config.fields, barcode: config.barcode, printerId: printer.id }
      : presetLayout(kind, printer, id);
    const next = addLayout(config, layout);
    setConfig(next);
    setSelection(null);
    setShowDesign(true);
    void persist(next);
    toast.success(`Label profile "${layout.name}" added — rename or adjust it below`);
  };
  const renameLayout = (name: string) =>
    setConfig((c) => ({ ...c, layouts: c.layouts.map((l) => (l.id === c.activeLayoutId ? { ...l, name } : l)) }));
  const deleteLayout = () => {
    if (config.layouts.length <= 1) { toast.error("At least one label profile is required"); return; }
    if (!window.confirm(`Delete label profile "${activeLayout?.name ?? ""}"?`)) return;
    const next = removeLayout(config, config.activeLayoutId);
    setConfig(next);
    setSelection(null);
    void persist(next);
  };

  /* ------------------------------ bulk add ------------------------------- */
  const [bulkOpen, setBulkOpen] = useState(false);
  const addBulk = (picked: ItemOption[], copies: number, pack: string) => {
    const fresh = picked.map((o) => ({
      id: crypto.randomUUID(), name: o.name, code: o.code, price: o.price, pack, qty: Math.max(1, copies),
    }));
    setRows((prev) => {
      const filled = prev.filter((r) => r.name.trim() || r.code.trim() || r.price.trim() || r.pack.trim());
      return [...filled, ...fresh];
    });
    const noCode = picked.filter((o) => !o.code.trim()).length;
    toast.success(`${picked.length} item${picked.length === 1 ? "" : "s"} added to the print list`);
    if (noCode && config.barcode.enabled) toast.warning(`${noCode} item${noCode === 1 ? " has" : "s have"} no item code/barcode, so no barcode will print for ${noCode === 1 ? "it" : "them"}.`);
  };

  // "Item code on label" — adds / shows / hides the item code line and saves it for this user.
  const itemCodeOn = config.fields.some((f) => f.id === ITEM_CODE_FIELD_ID && f.enabled);
  const setItemCodeOn = (on: boolean) => {
    const has = config.fields.some((f) => f.id === ITEM_CODE_FIELD_ID);
    const next: LabelConfig = {
      ...config,
      fields: has
        ? config.fields.map((f) => (f.id === ITEM_CODE_FIELD_ID ? { ...f, enabled: on } : f))
        : on
          ? [...config.fields, itemCodeField(printer)]
          : config.fields,
    };
    setConfig(next);
    persistLabelSettings({ data: { scope: pos ? "pos" : "workspace", config: next } }).then(
      (res) => { if (!res.ok) toast.error(res.message); else remember(next); },
      () => toast.error("Could not save the item code setting"),
    );
  };

  const selectedField =
    selection?.kind === "field" ? config.fields.find((f) => f.id === selection.id) ?? null : null;


  const previewRow: LabelRow = rows[0] ?? {
    id: "preview",
    name: "Acetanilide",
    code: "ACETANILID-250",
    price: "920",
    pack: "250 gram",
    qty: 1,
  };

  return (
    <AppShell title="Labels" subtitle="Design your label and print" active={pos ? "/pos" : "/labels"} wide>
      <style>{`
        #label-sheet { position: fixed; left: -10000px; top: 0; }
      `}</style>



      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-8 pt-3">
        <WorkspaceHeader
          icon={QrCode}
          eyebrow="Labeling"
          title="Barcode Labels"
          description="Set your own text, font size and position. Each user's label setup and printer profile is saved separately."
          meta={[`${printer.widthMm} x ${printer.heightMm} mm`, config.barcode.format, `${printer.dpi} dpi`]}
        />

        {/* printer bar */}
        <section className="rounded-2xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-[200px] flex-1 text-xs font-semibold text-muted-foreground">
              Printer / sticker size
              <select
                value={printer.id}
                onChange={(e) => setConfig((c) => ({ ...c, activePrinterId: e.target.value }))}
                className={`${inputCls} mt-1`}
              >
                {config.printers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.widthMm}x{p.heightMm}mm
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-[200px] flex-1 text-xs font-semibold text-muted-foreground">
              New profile (from preset)
              <select
                value=""
                onChange={(e) => e.target.value !== "" && addPrinter(Number(e.target.value))}
                className={`${inputCls} mt-1`}
              >
                <option value="">Choose a preset…</option>
                {PRINTER_PRESETS.map((p, i) => (
                  <option key={p.name} value={i}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              data-pf={pf("labels", "Custom label design")}
              type="button"
              onClick={() => setShowDesign((v) => !v)}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground hover:bg-muted"
            >
              <Settings2 className="size-4" /> {showDesign ? "Close design" : "Edit design"}
            </button>
            <label className="inline-flex h-10 items-center gap-2 rounded-lg border border-border px-3 text-xs font-semibold text-foreground">
              <input
                type="checkbox"
                checked={itemCodeOn}
                onChange={(e) => setItemCodeOn(e.target.checked)}
                aria-label="Print item code on label"
              />
              Item code on label
            </label>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Pressing Print opens the browser's print dialog — there, choose your printer (TSC 244 Pro or any
            brand) and set paper size {printer.widthMm}x{printer.heightMm} mm, scale 100%, margins none.
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Phone with a Zebra printer on an OTG cable (e.g. LP 2844-Z)? Use <b>USB print</b> in Google Chrome — it
            prints directly at {printer.dpi} dpi without the print dialog. Long-press it to pick a different printer.
          </p>
          {usbState === "android-other-browser" ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-accent bg-accent/15 p-2 text-xs text-foreground">
              <span className="min-w-0 flex-1">USB print only works in Google Chrome. This browser cannot reach the printer.</span>
              <a href={typeof window === "undefined" ? "#" : chromeIntentUrl(window.location.href)} className="rounded-md bg-primary px-3 py-1.5 font-semibold text-primary-foreground">
                Open in Chrome
              </a>
            </div>
          ) : usbState === "ios" ? (
            <div className="mt-2 rounded-lg border border-accent bg-accent/15 p-2 text-xs text-foreground">
              iPhone cannot send labels to a USB/OTG printer. Print labels from an Android phone (Google Chrome) or a computer.
            </div>
          ) : null}
        </section>

        <section data-pf={pf("labels", "Saved label profiles")} className="rounded-2xl border border-border bg-card p-4" aria-labelledby="label-profiles-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="label-profiles-title" className="inline-flex items-center gap-2 font-display text-sm font-bold text-foreground">
              <Layers className="size-4 text-primary" /> Label profiles
            </h3>
            <select
              value=""
              aria-label="New label profile"
              onChange={(e) => e.target.value && newLayout(e.target.value as LayoutPresetKey | "copy")}
              className={`${smallInput} w-auto min-w-[190px]`}
            >
              <option value="">+ New label profile…</option>
              <option value="copy">Copy of current profile</option>
              {LAYOUT_PRESETS.map((p) => (
                <option key={p.key} value={p.key}>{p.name}</option>
              ))}
            </select>
          </div>
          <div role="radiogroup" aria-label="Label profile" className="mt-3 flex flex-wrap gap-2">
            {config.layouts.map((l) => {
              const on = l.id === config.activeLayoutId;
              const what = [
                l.fields.filter((f) => f.enabled).map((f) => f.label).join(", "),
                l.barcode.enabled ? "barcode" : "",
              ].filter(Boolean).join(" + ") || "empty";
              return (
                <button
                  key={l.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => pickLayout(l.id)}
                  className={`min-w-0 max-w-full rounded-xl border px-3 py-2 text-left transition ${
                    on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:bg-muted"
                  }`}
                >
                  <span className="block truncate text-xs font-bold">{l.name}</span>
                  <span className={`block truncate text-[10px] ${on ? "opacity-80" : "text-muted-foreground"}`}>{what}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            One click switches the whole label — the print list below prints with the selected profile. Use Edit design to change it; each profile keeps its own design and sticker size.
          </p>
          {config.barcode.enabled && config.barcode.showText ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold text-muted-foreground">
              <span>Barcode text size</span>
              <button
                type="button"
                aria-label="Smaller barcode text"
                className="h-8 w-8 rounded-md border border-border bg-background font-bold text-foreground hover:bg-muted"
                onClick={() =>
                  setConfig((c) => ({ ...c, barcode: { ...c.barcode, textPt: Math.max(3, Math.round((c.barcode.textPt - 0.5) * 2) / 2) } }))
                }
              >
                A−
              </button>
              <span className="min-w-12 text-center text-foreground">{config.barcode.textPt} pt</span>
              <button
                type="button"
                aria-label="Larger barcode text"
                className="h-8 w-8 rounded-md border border-border bg-background font-bold text-foreground hover:bg-muted"
                onClick={() =>
                  setConfig((c) => ({ ...c, barcode: { ...c.barcode, textPt: Math.min(30, Math.round((c.barcode.textPt + 0.5) * 2) / 2) } }))
                }
              >
                A+
              </button>
            </div>
          ) : null}
        </section>

        {showDesign ? (
          <section className="space-y-4 rounded-2xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="font-display text-sm font-bold text-foreground">Label design</h3>
                <input
                  className={`${smallInput} w-48`}
                  value={activeLayout?.name ?? ""}
                  maxLength={60}
                  aria-label="Label profile name"
                  placeholder="Label profile name"
                  onChange={(e) => renameLayout(e.target.value)}
                />
                <button
                  type="button"
                  onClick={deleteLayout}
                  disabled={config.layouts.length <= 1}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-muted-foreground hover:bg-muted disabled:opacity-50"
                >
                  <Trash2 className="size-4" /> Delete label profile
                </button>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, ...standardDesign() }))}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground hover:bg-muted"
                >
                  <RotateCcw className="size-4" /> Reset
                </button>
                <button
                  type="button"
                  onClick={() => save.mutate()}
                  disabled={save.isPending}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {save.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
                </button>
              </div>
            </div>

            {/* printer size */}
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <Labeled title="Profile name">
                <input
                  className={smallInput}
                  value={printer.name}
                  onChange={(e) => patchPrinter({ name: e.target.value })}
                />
              </Labeled>
              <Labeled title="Width (mm)">
                <NumInput value={printer.widthMm} step={1} onChange={(v) => patchPrinter({ widthMm: v })} />
              </Labeled>
              <Labeled title="Height (mm)">
                <NumInput value={printer.heightMm} step={1} onChange={(v) => patchPrinter({ heightMm: v })} />
              </Labeled>
              <Labeled title="DPI">
                <select
                  className={smallInput}
                  value={printer.dpi}
                  onChange={(e) => patchPrinter({ dpi: Number(e.target.value) as 203 })}
                >
                  <option value={203}>203</option>
                  <option value={300}>300</option>
                  <option value={600}>600</option>
                </select>
              </Labeled>
              <Labeled title="Gap (mm)">
                <NumInput value={printer.gapMm} step={0.5} onChange={(v) => patchPrinter({ gapMm: v })} />
              </Labeled>
              <Labeled title="">
                <button
                  type="button"
                  onClick={removePrinter}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-border text-xs font-semibold text-muted-foreground hover:bg-muted"
                >
                  <Trash2 className="size-4" /> Delete profile
                </button>
              </Labeled>
            </div>

            {/* WYSIWYG canvas */}
            <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-muted-foreground">
                  Double-click on text to edit it directly; drag to move it; drag a corner diagonally
                  to resize font and width. If a line shows "(empty)", double-click it to enter your
                  own text — otherwise it won't print on the label.
                </p>
                <label className="flex items-center gap-2 text-[11px] font-semibold text-muted-foreground">
                  Zoom
                  <input
                    type="range"
                    min={3}
                    max={14}
                    step={0.5}
                    value={zoom}
                    onChange={(e) => setZoom(Number(e.target.value))}
                  />
                </label>
              </div>

              <div className="flex justify-center overflow-auto">
                <LabelCanvas
                  config={config}
                  printer={printer}
                  values={{ ...valuesFor(previewRow), itemcode: previewRow.code.trim() || valuesFor(previewRow).code }}
                  scale={zoom}
                  selection={selection}
                  onSelect={setSelection}
                  onPatchField={(id, patch) => patchField(id, patch as Partial<LabelField>)}
                  onPatchBarcode={(patch) => setConfig((c) => ({ ...c, barcode: { ...c.barcode, ...patch } }))}
                  onEditText={(id, template) => patchField(id, { template })}
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {config.fields.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setSelection({ kind: "field", id: f.id })}
                    className={`h-8 rounded-lg border px-2.5 text-[11px] font-semibold transition ${
                      selection?.kind === "field" && selection.id === f.id
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-foreground hover:bg-muted"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setSelection({ kind: "barcode" })}
                  className={`h-8 rounded-lg border px-2.5 text-[11px] font-semibold transition ${
                    selection?.kind === "barcode"
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-foreground hover:bg-muted"
                  }`}
                >
                  Barcode
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = addField();
                    setSelection({ kind: "field", id });
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-dashed border-border px-2.5 text-[11px] font-semibold text-foreground hover:bg-muted"
                >
                  <Plus className="size-3.5" /> Custom text
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = addField("headline");
                    setSelection({ kind: "field", id });
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-dashed border-primary px-2.5 text-[11px] font-semibold text-primary hover:bg-primary/10"
                >
                  <Plus className="size-3.5" /> New headline
                </button>
                {!config.fields.some((f) => f.id === ITEM_CODE_FIELD_ID) ? (
                  <button
                    type="button"
                    onClick={() => {
                      setConfig((c) => ({ ...c, fields: [...c.fields, itemCodeField(printer)] }));
                      setSelection({ kind: "field", id: ITEM_CODE_FIELD_ID });
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-dashed border-border px-2.5 text-[11px] font-semibold text-foreground hover:bg-muted"
                  >
                    <Plus className="size-3.5" /> Item code
                  </button>
                ) : null}
              </div>
            </div>

            {/* selected element inspector */}
            {selectedField ? (
              <div className="rounded-xl border border-border bg-background p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    className={`${smallInput} w-40`}
                    value={selectedField.label}
                    aria-label="Text block name"
                    onChange={(e) => patchField(selectedField.id, { label: e.target.value })}
                  />
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={selectedField.enabled}
                      onChange={(e) => patchField(selectedField.id, { enabled: e.target.checked })}
                    />
                    Show
                  </label>
                  <div className="ml-auto flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        patchField(selectedField.id, { fontPt: Math.max(3, selectedField.fontPt - 0.5) })
                      }
                      className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-xs font-bold hover:bg-muted"
                      aria-label="Decrease font"
                    >
                      A-
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        patchField(selectedField.id, { fontPt: Math.min(72, selectedField.fontPt + 0.5) })
                      }
                      className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-xs font-bold hover:bg-muted"
                      aria-label="Increase font"
                    >
                      A+
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        removeField(selectedField.id);
                        setSelection(null);
                      }}
                      aria-label="Remove text"
                      className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-muted"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </div>

                <input
                  className={`${inputCls} mt-2`}
                  value={selectedField.template}
                  aria-label="Text"
                  placeholder="Your text or variables like {{name}}"
                  onChange={(e) => patchField(selectedField.id, { template: e.target.value })}
                />
                <div className="mt-2 flex flex-wrap gap-1">
                  {FIELD_VARIABLES.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() =>
                        patchField(selectedField.id, { template: `${selectedField.template} ${v}`.trim() })
                      }
                      className="rounded-md border border-border px-2 py-1 text-[10px] font-semibold text-muted-foreground hover:bg-muted"
                    >
                      {v}
                    </button>
                  ))}
                </div>

                <div className="mt-2 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <Labeled title="Font style">
                    <select
                      className={smallInput}
                      value={selectedField.fontFamily || DEFAULT_FONT_FAMILY}
                      aria-label="Font style"
                      style={{ fontFamily: selectedField.fontFamily || DEFAULT_FONT_FAMILY }}
                      onChange={(e) => patchField(selectedField.id, { fontFamily: e.target.value })}
                    >
                      {FONT_FAMILIES.map((f) => (
                        <option key={f.value} value={f.value} style={{ fontFamily: f.value }}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </Labeled>
                  <Labeled title="Font (pt)">
                    <NumInput
                      value={selectedField.fontPt}
                      step={0.5}
                      min={3}
                      max={72}
                      ariaLabel="Font size in points"
                      onChange={(v) => patchField(selectedField.id, { fontPt: v })}
                    />
                  </Labeled>
                  <Labeled title="X (mm)">
                    <NumInput
                      value={selectedField.xMm}
                      step={0.5}
                      onChange={(v) => patchField(selectedField.id, { xMm: v })}
                    />
                  </Labeled>
                  <Labeled title="Y (mm)">
                    <NumInput
                      value={selectedField.yMm}
                      step={0.5}
                      onChange={(v) => patchField(selectedField.id, { yMm: v })}
                    />
                  </Labeled>
                  <Labeled title="Width (mm)">
                    <NumInput
                      value={selectedField.widthMm}
                      step={0.5}
                      onChange={(v) => patchField(selectedField.id, { widthMm: v })}
                    />
                  </Labeled>
                  <Labeled title="Align">
                    <select
                      className={smallInput}
                      value={selectedField.align}
                      onChange={(e) => patchField(selectedField.id, { align: e.target.value as TextAlign })}
                    >
                      <option value="left">Left</option>
                      <option value="center">Center</option>
                      <option value="right">Right</option>
                    </select>
                  </Labeled>
                  <Labeled title="Style">
                    <div className="flex h-9 items-center gap-3 text-xs font-semibold text-muted-foreground">
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={selectedField.bold}
                          onChange={(e) => patchField(selectedField.id, { bold: e.target.checked })}
                        />
                        Bold
                      </label>
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={selectedField.italic}
                          onChange={(e) => patchField(selectedField.id, { italic: e.target.checked })}
                        />
                        Italic
                      </label>
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={selectedField.uppercase}
                          onChange={(e) => patchField(selectedField.id, { uppercase: e.target.checked })}
                        />
                        CAPS
                      </label>
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={selectedField.underline}
                          onChange={(e) => patchField(selectedField.id, { underline: e.target.checked })}
                        />
                        Underline
                      </label>
                    </div>
                  </Labeled>
                </div>
              </div>
            ) : null}

            {selection?.kind === "barcode" ? (
              <div className="rounded-xl border border-border bg-background p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <h4 className="font-display text-xs font-bold text-foreground">Barcode</h4>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={config.barcode.enabled}
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, barcode: { ...c.barcode, enabled: e.target.checked } }))
                      }
                    />
                    Show
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={config.barcode.showText}
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, barcode: { ...c.barcode, showText: e.target.checked } }))
                      }
                    />
                    Code text
                  </label>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-3 lg:grid-cols-7">
                  <Labeled title="Format">
                    <select
                      className={smallInput}
                      value={config.barcode.format}
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, barcode: { ...c.barcode, format: e.target.value as never } }))
                      }
                    >
                      {BARCODE_FORMATS.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </Labeled>
                  <Labeled title="X (mm)">
                    <NumInput
                      value={config.barcode.xMm}
                      step={0.5}
                      onChange={(v) => setConfig((c) => ({ ...c, barcode: { ...c.barcode, xMm: v } }))}
                    />
                  </Labeled>
                  <Labeled title="Y (mm)">
                    <NumInput
                      value={config.barcode.yMm}
                      step={0.5}
                      onChange={(v) => setConfig((c) => ({ ...c, barcode: { ...c.barcode, yMm: v } }))}
                    />
                  </Labeled>
                  <Labeled title="Width (mm)">
                    <NumInput
                      value={config.barcode.widthMm}
                      step={0.5}
                      onChange={(v) => setConfig((c) => ({ ...c, barcode: { ...c.barcode, widthMm: v } }))}
                    />
                  </Labeled>
                  <Labeled title="Height (mm)">
                    <NumInput
                      value={config.barcode.heightMm}
                      step={0.5}
                      onChange={(v) => setConfig((c) => ({ ...c, barcode: { ...c.barcode, heightMm: v } }))}
                    />
                  </Labeled>
                  <Labeled title="Bar width">
                    <NumInput
                      value={config.barcode.moduleWidth}
                      step={0.1}
                      onChange={(v) => setConfig((c) => ({ ...c, barcode: { ...c.barcode, moduleWidth: v } }))}
                    />
                  </Labeled>
                  <Labeled title="Code font (pt)">
                    <NumInput
                      value={config.barcode.textPt}
                      step={0.5}
                      onChange={(v) => setConfig((c) => ({ ...c, barcode: { ...c.barcode, textPt: v } }))}
                    />
                  </Labeled>
                </div>
              </div>
            ) : null}

          </section>
        ) : null}

        {/* manual label */}
        <div>
          <section className="rounded-2xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold text-foreground">Manual label</h3>
              {pos ? (
                <button
                  data-pf={pf("labels", "Bulk item labels")}
                  type="button"
                  onClick={() => setBulkOpen(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-secondary px-3 text-xs font-semibold text-secondary-foreground hover:opacity-90"
                >
                  <ListChecks className="size-4" /> Bulk add items
                </button>
              ) : null}
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {pos ? (
                <NameCombo
                  className={`${inputCls} w-full`}
                  wrapClass="sm:col-span-2"
                  value={manual.name}
                  options={itemOptions}
                  onChange={(name) => setManual({ ...manual, name })}
                  onPick={(o) => setManual({ ...manual, name: o.name, code: o.code || manual.code, price: o.price || manual.price })}
                />
              ) : (
                <input
                  className={`${inputCls} sm:col-span-2`}
                  placeholder="Product name"
                  value={manual.name}
                  onChange={(e) => setManual({ ...manual, name: e.target.value })}
                />
              )}
              <input
                className={inputCls}
                placeholder="Item code / Barcode (blank = auto)"
                value={manual.code}
                onChange={(e) => setManual({ ...manual, code: e.target.value })}
              />
              <input
                className={inputCls}
                placeholder="Price"
                inputMode="numeric"
                value={manual.price}
                onChange={(e) => setManual({ ...manual, price: e.target.value })}
              />
              <input
                className={inputCls}
                placeholder="Pack (250 gram)"
                value={manual.pack}
                onChange={(e) => setManual({ ...manual, pack: e.target.value })}
              />
              <input
                className={inputCls}
                placeholder="Qty"
                inputMode="numeric"
                value={manual.qty}
                onChange={(e) => setManual({ ...manual, qty: e.target.value })}
              />
            </div>
            <button
              type="button"
              onClick={addManual}
              className="mt-3 inline-flex h-10 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90"
            >
              <Plus className="size-4" /> Add label
            </button>
          </section>
        </div>

        <section className="pb-10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-foreground">
              Print list · {printLabels.length} label{printLabels.length === 1 ? "" : "s"}
              <span className="ml-2 text-xs font-semibold text-muted-foreground">({activeLayout?.name ?? "Label"})</span>
            </h3>
            <div className="flex gap-2">
              {rows.length ? (
                <button
                  type="button"
                  onClick={() => setRows([emptyRow()])}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground hover:bg-muted"
                >
                  <Trash2 className="size-4" /> Clear
                </button>
              ) : null}
              <button
                data-pf={pf("labels", "USB label printing")}
                type="button"
                disabled={!printLabels.length || usbBusy}
                onClick={() => void usbPrint(false)}
                onContextMenu={(e) => { e.preventDefault(); void usbPrint(true); }}
                title="Print straight to a Zebra (ZPL) printer on USB / OTG — long-press to choose another printer"
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-secondary px-3 text-xs font-semibold text-secondary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {usbBusy ? <Loader2 className="size-4 animate-spin" /> : <Usb className="size-4" />} USB print
              </button>
              <button
                data-pf={pf("labels", "Barcode label printing")}
                type="button"
                disabled={!printLabels.length}
                onClick={() => printLabelSheet(printer, printLabels.length)}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                <Printer className="size-4" /> Print
              </button>
            </div>
          </div>

          {rows.length === 0 ? (
            <p className="mt-4 rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
              No labels yet. Add a manual label above.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {rows.map((r) => (
                <li key={r.id} className="rounded-2xl border border-border bg-card p-3">
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                    <div className="grid gap-2 sm:grid-cols-4">
                      {pos ? (
                        <NameCombo
                          className={`${inputCls} w-full`}
                          wrapClass="sm:col-span-2"
                          value={r.name}
                          options={itemOptions}
                          onChange={(name) => update(r.id, { name })}
                          onPick={(o) => update(r.id, { name: o.name, code: o.code || r.code, price: o.price || r.price })}
                        />
                      ) : (
                        <input
                          className={`${inputCls} sm:col-span-2`}
                          placeholder="Product name"
                          value={r.name}
                          aria-label="Name"
                          onChange={(e) => update(r.id, { name: e.target.value })}
                        />
                      )}
                      <input
                        className={inputCls}
                        placeholder="Item code / Barcode"
                        value={r.code}
                        aria-label="Item code / Barcode"
                        onChange={(e) => update(r.id, { code: e.target.value })}
                      />
                      <input
                        className={inputCls}
                        placeholder="Price"
                        value={r.price}
                        aria-label="Price"
                        inputMode="numeric"
                        onChange={(e) => update(r.id, { price: e.target.value })}
                      />
                      <input
                        className={inputCls}
                        placeholder="Pack (250 gram)"
                        value={r.pack}
                        aria-label="Pack"
                        onChange={(e) => update(r.id, { pack: e.target.value })}
                      />
                      <label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                        Qty
                        <input
                          className={`${inputCls} w-20`}
                          value={r.qty === 0 ? "" : String(r.qty)}
                          inputMode="numeric"
                          placeholder="1"
                          onChange={(e) =>
                            update(r.id, { qty: Number(e.target.value.replace(/[^\d]/g, "")) || 0 })
                          }
                          onBlur={() => {
                            if (r.qty < 1) update(r.id, { qty: 1 });
                          }}
                        />
                      </label>
                    </div>
                    <div className="flex items-start justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => remove(r.id)}
                        aria-label="Remove label"
                        className="inline-flex size-10 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-muted"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 flex justify-center rounded-xl bg-muted/40 p-3">
                    <LabelCard config={config} printer={printer} values={valuesFor(r)} preview />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <PrintSheet>
          {printLabels.map((r) => (
            <div
              className="label-print-page"
              key={r.key}
              data-usb-copies={r.copyIndex === 0 ? Math.max(1, r.qty) : undefined}
            >
              <LabelCard config={config} printer={printer} values={valuesFor(r)} />
            </div>
          ))}
        </PrintSheet>
      </div>
      {pos ? (
        <BulkAddDialog open={bulkOpen} onOpenChange={setBulkOpen} options={itemOptions} loading={posItems.isLoading} onAdd={addBulk} />
      ) : null}

    </AppShell>
  );
}

/**
 * Renders each distinct label in the hidden print sheet to a 1-bit bitmap at the
 * printer's dpi and wraps it in ZPL (copies via ^PQ), so the printed label looks
 * exactly like the on-screen design.
 */
async function buildZplJob(printer: PrinterProfile): Promise<{ zpl: string; total: number }> {
  const sheet = document.getElementById("label-sheet");
  const pages = sheet ? Array.from(sheet.querySelectorAll<HTMLElement>(".label-print-page[data-usb-copies]")) : [];
  if (!pages.length) throw new Error("Labels are not ready. Please try again.");
  // Let barcodes finish drawing (jsbarcode loads lazily).
  await new Promise((r) => window.setTimeout(r, 120));
  const { toCanvas } = await import("html-to-image");
  const w = mmToDots(printer.widthMm, printer.dpi);
  const h = mmToDots(printer.heightMm, printer.dpi);
  let zpl = "";
  let total = 0;
  for (const page of pages) {
    const card = page.querySelector<HTMLElement>(".label-card") ?? page;
    const src = await toCanvas(card, {
      backgroundColor: "#ffffff",
      pixelRatio: printer.dpi / 96,
      skipFonts: true,
      cacheBust: false,
    });
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This phone could not prepare the label image.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(src, 0, 0, w, h);
    const { bytesPerRow, data } = packMonochrome(ctx.getImageData(0, 0, w, h).data, w, h);
    const copies = Math.max(1, Number(page.dataset.usbCopies) || 1);
    zpl += zplLabel({ widthDots: w, heightDots: h, bytesPerRow, data, copies });
    total += copies;
  }
  return { zpl, total };
}

function printLabelSheet(printer: PrinterProfile, expectedCount: number) {
  const sheet = document.getElementById("label-sheet");
  if (!sheet) return;
  // Landscape fix: page width = lamba side, height = chhota side. Agar profile
  // portrait (w < h) set hui ho to bhi label ko rotate kar ke landscape page pe
  // ek hi sticker me fit karte hain — kabhi multiple stickers pe split nahi.
  const landscape = printer.widthMm >= printer.heightMm;
  const w = Math.max(printer.widthMm, printer.heightMm);
  const h = Math.min(printer.widthMm, printer.heightMm);
  const pages = sheet.querySelectorAll(".label-print-page");
  if (pages.length !== expectedCount || expectedCount < 1) {
    toast.error("Labels are not ready. Please press Print again.");
    return;
  }
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${expectedCount} Labels</title><style>
    @page { size: ${w}mm ${h}mm; margin: 0; }
    html, body { margin: 0; padding: 0; background: #fff; width: ${w}mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: Arial, Helvetica, sans-serif; color: #000; }
    .label-print-page { position: relative; display: block; overflow: hidden; margin: 0; padding: 0;
      width: ${w}mm; height: ${h}mm; page-break-inside: avoid; break-inside: avoid;
      page-break-after: always; break-after: page; }
    .label-print-page:last-child { page-break-after: auto; break-after: auto; }
    .label-card { position: relative; display: block; overflow: hidden; background: #fff; color: #000;
      margin: 0; padding: 0;
      width: ${w}mm !important; height: ${h}mm !important;
    }
    ${landscape ? "" : `.label-card > * { transform-origin: top left; }
    .label-card { transform: rotate(90deg) translateY(-100%); transform-origin: top left; }`}
    svg { display: block; max-width: 100%; max-height: 100%; }
  </style></head><body>${sheet.innerHTML}</body></html>`);
  doc.close();

  const go = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } finally {
      // Thermal printer drivers spool multi-page jobs slowly. Removing the iframe
      // immediately can leave only page one in the queue and put the printer in error.
      window.setTimeout(() => frame.remove(), 60_000);
    }
  };
  if (doc.readyState === "complete") window.setTimeout(go, 150);
  else frame.onload = () => window.setTimeout(go, 150);
}

function PrintSheet({ children }: { children: React.ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const el = document.createElement("div");
    el.id = "label-sheet";
    document.body.appendChild(el);
    setHost(el);
    return () => {
      el.remove();
    };
  }, []);
  if (!host) return null;
  return createPortal(<>{children}</>, host);
}


function Labeled({ title, children }: { title: string; children: React.ReactNode }) {

  return (
    <label className="block text-[11px] font-semibold text-muted-foreground">
      {title ? <span className="mb-1 block">{title}</span> : <span className="mb-1 block">&nbsp;</span>}
      {children}
    </label>
  );
}

function NumInput({
  value,
  step,
  min,
  max,
  ariaLabel,
  onChange,
}: {
  value: number;
  step: number;
  min?: number;
  max?: number;
  ariaLabel?: string;
  onChange: (v: number) => void;
}) {
  return (
    <input
      type="number"
      step={step}
      min={min}
      max={max}
      value={value}
      aria-label={ariaLabel}
      className={smallInput}
      onChange={(e) => {
        const n = Number(e.target.value);
        if (Number.isFinite(n)) onChange(Math.min(max ?? n, Math.max(min ?? n, n)));
      }}
    />
  );
}

function LabelCard({
  config,
  printer,
  values,
  preview,
}: {
  config: LabelConfig;
  printer: PrinterProfile;
  values: LabelValues;
  preview?: boolean;
}) {
  const b = config.barcode;
  return (
    <div
      className={`label-card relative overflow-hidden bg-white text-black ${
        preview ? "rounded-md border border-border shadow-sm" : ""
      }`}
      style={{ width: `${printer.widthMm}mm`, height: `${printer.heightMm}mm` }}
    >
      {config.fields
        .filter((f) => f.enabled)
        .map((f) => {
          const text = renderTemplate(f.template, values);
          if (!text) return null;
          return (
            <div
              key={f.id}
              style={{
                position: "absolute",
                left: `${f.xMm}mm`,
                top: `${f.yMm}mm`,
                width: `${f.widthMm}mm`,
                fontSize: `${f.fontPt}pt`,
                fontFamily: f.fontFamily,
                fontWeight: f.bold ? 700 : 400,
                fontStyle: f.italic ? "italic" : "normal",
                textTransform: f.uppercase ? "uppercase" : "none",
                textDecoration: f.underline ? "underline" : "none",
                textAlign: f.align,
                lineHeight: 1.1,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {text}
            </div>
          );
        })}

      {b.enabled && values.code.trim() ? (
        <div
          style={{
            position: "absolute",
            left: `${b.xMm}mm`,
            top: `${b.yMm}mm`,
            width: `${b.widthMm}mm`,
            height: `${b.heightMm}mm`,
          }}
        >
          <Barcode
            value={values.code}
            format={b.format}
            height={Math.max(10, b.heightMm * 3.78)}
            moduleWidth={b.moduleWidth}
            displayValue={b.showText}
            fontSize={Math.round(b.textPt * 1.6)}
          />
        </div>
      ) : null}
    </div>
  );
}

type ItemOption = { name: string; code: string; itemCode: string; barcode: string; price: string };

/** POS item name field: click par saare POS items ki list, type karne par filter; custom naam bhi chalta hai. */
function NameCombo({ value, options, onChange, onPick, className, wrapClass }: {
  value: string; options: ItemOption[]; onChange: (v: string) => void; onPick: (o: ItemOption) => void; className: string; wrapClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.children[hi] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [hi, open]);
  const q = value.trim().toLowerCase();
  const list = useMemo(() => (q ? options.filter((o) => [o.name, o.code, o.itemCode, o.barcode].some((v) => v.toLowerCase().includes(q))) : options).slice(0, 100), [q, options]);
  const pick = (o: ItemOption) => { onPick(o); setOpen(false); };
  return (
    <div className={`relative ${wrapClass ?? ""}`}>
      <input
        className={className}
        placeholder="Product name (choose or type)"
        aria-label="Product name"
        value={value}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setHi(0); }}
        onKeyDown={(e) => {
          if (!open || !list.length) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(list.length - 1, h + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
          else if (e.key === "Enter") { e.preventDefault(); pick(list[hi] ?? list[0]!); }
          else if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && list.length > 0 ? (
        <ul ref={listRef} role="listbox" className="absolute left-0 right-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg">
          {list.map((o, i) => (
            <li key={`${o.name}-${i}`} role="option" aria-selected={i === hi}>
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); pick(o); }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${i === hi ? "bg-accent text-accent-foreground" : "hover:bg-muted"}`}
              >
                <span className="min-w-0">
                  <span className="block truncate">{o.name}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    Item code: {o.itemCode || "—"} · Barcode: {o.barcode || "—"}
                  </span>
                </span>
                {o.price ? <span className="shrink-0 text-xs text-muted-foreground">{o.price}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Pick many POS items at once (search, select all, copies each) and add them to the print list. */
function BulkAddDialog({ open, onOpenChange, options, loading, onAdd }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  options: ItemOption[];
  loading: boolean;
  onAdd: (picked: ItemOption[], copies: number, pack: string) => void;
}) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<number>>(() => new Set());
  const [copies, setCopies] = useState("1");
  const [onlyCoded, setOnlyCoded] = useState(false);
  const [pack, setPack] = useState("");
  useEffect(() => { if (open) { setQ(""); setPicked(new Set()); setCopies("1"); setPack(""); } }, [open]);
  const indexed = useMemo(() => options.map((o, i) => ({ o, i })), [options]);
  const query = q.trim().toLowerCase();
  const shown = useMemo(
    () => indexed.filter(({ o }) =>
      (!onlyCoded || o.code.trim()) &&
      (!query || [o.name, o.code, o.itemCode, o.barcode].some((v) => v.toLowerCase().includes(query)))),
    [indexed, query, onlyCoded],
  );
  const visible = shown.slice(0, 500);
  const allShownOn = shown.length > 0 && shown.every(({ i }) => picked.has(i));
  const toggle = (i: number) => setPicked((s) => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; });
  const toggleAll = () => setPicked((s) => {
    const n = new Set(s);
    if (allShownOn) shown.forEach(({ i }) => n.delete(i)); else shown.forEach(({ i }) => n.add(i));
    return n;
  });
  const submit = () => {
    if (!picked.size) { toast.error("Select at least one item"); return; }
    onAdd([...picked].sort((a, b) => a - b).map((i) => options[i]!), Math.max(1, Number(copies.replace(/[^\d]/g, "")) || 1), pack.trim().slice(0, 60));
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-3">
        <DialogHeader>
          <DialogTitle>Bulk add items</DialogTitle>
          <DialogDescription>Select items to print labels for — they print with the selected label profile.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <input
            autoFocus
            className={inputCls}
            placeholder="Search name, item code or barcode"
            aria-label="Search items"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (e.ctrlKey || e.metaKey) submit(); else toggleAll(); } }}
          />
          <label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
            Labels per item
            <input className={`${inputCls} w-20`} inputMode="numeric" value={copies} aria-label="Labels per item" onChange={(e) => setCopies(e.target.value)} />
          </label>
          <input
            className={`${inputCls} sm:col-span-2`}
            placeholder="Quantity / pack for all (optional, e.g. 250 gram)"
            aria-label="Quantity or pack for all selected items"
            value={pack}
            onChange={(e) => setPack(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-muted-foreground">
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={allShownOn} onChange={toggleAll} aria-label="Select all shown items" />
            Select all shown ({shown.length})
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={onlyCoded} onChange={(e) => setOnlyCoded(e.target.checked)} />
            Only items with a barcode
          </label>
          <span className="ml-auto">{picked.size} selected</span>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-border p-1" aria-label="Items">
          {loading ? (
            <li className="p-4 text-center text-sm text-muted-foreground">Loading items…</li>
          ) : visible.length === 0 ? (
            <li className="p-4 text-center text-sm text-muted-foreground">No items found</li>
          ) : visible.map(({ o, i }) => (
            <li key={i}>
              <label className={`flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm ${picked.has(i) ? "bg-accent text-accent-foreground" : "hover:bg-muted"}`}>
                <input type="checkbox" checked={picked.has(i)} onChange={() => toggle(i)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{o.name}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">Item code / Barcode: {o.code || "—"}</span>
                </span>
                {o.price ? <span className="shrink-0 text-xs text-muted-foreground">{o.price}</span> : null}
              </label>
            </li>
          ))}
          {shown.length > visible.length ? (
            <li className="p-2 text-center text-[11px] text-muted-foreground">Showing first {visible.length} — search to narrow, or use Select all shown to pick all {shown.length}.</li>
          ) : null}
        </ul>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => onOpenChange(false)} className="inline-flex h-10 items-center rounded-lg border border-border px-4 text-xs font-semibold text-foreground hover:bg-muted">
            Cancel
          </button>
          <button type="button" onClick={submit} disabled={!picked.size} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50">
            <Plus className="size-4" /> Add {picked.size || ""} to print list
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
