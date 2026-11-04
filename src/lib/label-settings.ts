/**
 * Per-user label designer settings — printer profiles, text blocks aur barcode block.
 * Har user ka apna config hota hai (DB me user_id scoped, doosre user ko nahi dikhta).
 */

export const BARCODE_FORMATS = [
  "CODE128",
  "CODE39",
  "EAN13",
  "EAN8",
  "UPC",
  "ITF14",
  "MSI",
  "codabar",
  "pharmacode",
] as const;
export type BarcodeFormat = (typeof BARCODE_FORMATS)[number];

export type PrinterProfile = {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
  dpi: 203 | 300 | 600;
  gapMm: number;
  marginMm: number;
};

export type TextAlign = "left" | "center" | "right";

/** Print-safe font families — thermal printers pe reliably render hote hain. */
export const FONT_FAMILIES = [
  { label: "Arial", value: "Arial, Helvetica, sans-serif" },
  { label: "Helvetica", value: "Helvetica, Arial, sans-serif" },
  { label: "Verdana", value: "Verdana, Geneva, sans-serif" },
  { label: "Tahoma", value: "Tahoma, Verdana, sans-serif" },
  { label: "Trebuchet", value: "'Trebuchet MS', Tahoma, sans-serif" },
  { label: "Times", value: "'Times New Roman', Times, serif" },
  { label: "Georgia", value: "Georgia, 'Times New Roman', serif" },
  { label: "Courier", value: "'Courier New', Courier, monospace" },
  { label: "Impact", value: "Impact, Haettenschweiler, sans-serif" },
] as const;

export const DEFAULT_FONT_FAMILY = FONT_FAMILIES[0].value;

export type LabelField = {
  id: string;
  label: string;
  template: string;
  enabled: boolean;
  xMm: number;
  yMm: number;
  widthMm: number;
  fontPt: number;
  fontFamily: string;
  bold: boolean;
  italic: boolean;
  uppercase: boolean;
  underline: boolean;
  align: TextAlign;
};

export type BarcodeBlock = {
  enabled: boolean;
  format: BarcodeFormat;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  moduleWidth: number;
  showText: boolean;
  textPt: number;
};

/** A saved label design ("label profile") — one click switches the whole design. */
export type LabelLayout = {
  id: string;
  name: string;
  fields: LabelField[];
  barcode: BarcodeBlock;
  /** Printer/sticker size this profile prints on (optional). */
  printerId?: string;
};

export type LabelConfig = {
  printers: PrinterProfile[];
  activePrinterId: string;
  /** Design of the active label profile (kept in sync with layouts[activeLayoutId]). */
  fields: LabelField[];
  barcode: BarcodeBlock;
  layouts: LabelLayout[];
  activeLayoutId: string;
};

export const MAX_LAYOUTS = 20;

/** Common barcode label stocks — har brand (TSC, Zebra, Godex, Xprinter, Argox…) ke liye chalte hain. */
export const PRINTER_PRESETS: Array<Omit<PrinterProfile, "id">> = [
  { name: "TSC 244 Pro — 50 x 25 mm", widthMm: 50, heightMm: 25, dpi: 203, gapMm: 2, marginMm: 1 },
  { name: "TSC 244 Pro — 38 x 25 mm", widthMm: 38, heightMm: 25, dpi: 203, gapMm: 2, marginMm: 1 },
  { name: "TSC 244 Pro — 50 x 30 mm", widthMm: 50, heightMm: 30, dpi: 203, gapMm: 2, marginMm: 1 },
  { name: "Zebra / Godex — 40 x 30 mm", widthMm: 40, heightMm: 30, dpi: 203, gapMm: 2, marginMm: 1 },
  { name: "Xprinter — 60 x 40 mm", widthMm: 60, heightMm: 40, dpi: 203, gapMm: 2, marginMm: 1 },
  { name: "Shipping label — 100 x 150 mm", widthMm: 100, heightMm: 150, dpi: 203, gapMm: 3, marginMm: 2 },
];

export const FIELD_VARIABLES = [
  "{{business}}",
  "{{name}}",
  "{{price}}",
  "{{currency}}",
  "{{pack}}",
  "{{code}}",
  "{{itemcode}}",
  "{{qty}}",
  "{{date}}",
] as const;

export function defaultPrinter(): PrinterProfile {
  return { id: "default", ...PRINTER_PRESETS[0]! };
}

export function defaultConfig(): LabelConfig {
  const base = standardDesign();
  return withSeedLayouts({ printers: [defaultPrinter()], activePrinterId: "default", ...base }, defaultPrinter());
}

export function standardDesign(): { fields: LabelField[]; barcode: BarcodeBlock } {
  return {
    fields: [
      {
        id: "business",
        label: "Business",
        template: "{{business}}",
        enabled: true,
        xMm: 2,
        yMm: 1.5,
        widthMm: 46,
        fontPt: 11,
        fontFamily: DEFAULT_FONT_FAMILY,
        bold: true,
        italic: false,
        uppercase: true,
        underline: true,
        align: "center",
      },
      {
        id: "name",
        label: "Product",
        template: "{{name}}",
        enabled: true,
        xMm: 2,
        yMm: 8.5,
        widthMm: 46,
        fontPt: 13,
        fontFamily: DEFAULT_FONT_FAMILY,
        bold: true,
        italic: false,
        uppercase: true,
        underline: false,
        align: "center",
      },
      {
        id: "price",
        label: "Pack / Price",
        template: "{{pack}}",
        enabled: true,
        xMm: 2,
        yMm: 16.5,
        widthMm: 46,
        fontPt: 10,
        fontFamily: DEFAULT_FONT_FAMILY,
        bold: true,
        italic: false,
        uppercase: false,
        underline: false,
        align: "center",
      },
    ],
    barcode: {
      enabled: false,
      format: "CODE128",
      xMm: 5,
      yMm: 17,
      widthMm: 40,
      heightMm: 7,
      moduleWidth: 1.4,
      showText: true,
      textPt: 6,
    },
  };
}

function textField(id: string, label: string, template: string, yMm: number, fontPt: number, printer: Pick<PrinterProfile, "widthMm">): LabelField {
  return {
    id, label, template, enabled: true,
    xMm: 1, yMm, widthMm: Math.max(10, printer.widthMm - 2), fontPt,
    fontFamily: DEFAULT_FONT_FAMILY, bold: true, italic: false, uppercase: true, underline: false, align: "center",
  };
}

const offBarcode = (b?: BarcodeBlock): BarcodeBlock => ({ ...(b ?? standardDesign().barcode), enabled: false });

/** Ready-made label profiles sized for the given sticker. */
export const LAYOUT_PRESETS = [
  {
    key: "name-qty",
    name: "Name + quantity",
    build: (p: Pick<PrinterProfile, "widthMm" | "heightMm">) => ({
      fields: [
        textField("name", "Product", "{{name}}", Math.max(0.5, p.heightMm * 0.18), Math.min(16, Math.max(8, p.heightMm * 0.5)), p),
        { ...textField("pack", "Quantity", "{{pack}}", Math.max(1, p.heightMm * 0.58), Math.min(14, Math.max(7, p.heightMm * 0.42)), p), uppercase: false },
      ],
      barcode: offBarcode(),
    }),
  },
  {
    key: "barcode",
    name: "Barcode only",
    build: (p: Pick<PrinterProfile, "widthMm" | "heightMm">) => ({
      fields: [] as LabelField[],
      barcode: {
        enabled: true, format: "CODE128" as BarcodeFormat,
        xMm: 2, yMm: 1.5, widthMm: Math.max(5, p.widthMm - 4), heightMm: Math.max(4, p.heightMm - 7),
        moduleWidth: 1.6, showText: true, textPt: 8,
      },
    }),
  },
  {
    key: "full",
    name: "Full label",
    build: (_p: Pick<PrinterProfile, "widthMm" | "heightMm">) => {
      const d = standardDesign();
      return { fields: d.fields, barcode: { ...d.barcode, enabled: true, yMm: 17, heightMm: 6 } };
    },
  },
] as const;

export type LayoutPresetKey = (typeof LAYOUT_PRESETS)[number]["key"];

export function presetLayout(key: LayoutPresetKey, printer: PrinterProfile, id: string = key): LabelLayout {
  const preset = LAYOUT_PRESETS.find((x) => x.key === key)!;
  const d = preset.build(printer);
  return { id, name: preset.name, fields: d.fields, barcode: d.barcode, printerId: printer.id };
}

/** Existing design becomes "Standard"; the two ready-made one-click profiles are added beside it. */
function withSeedLayouts(c: Omit<LabelConfig, "layouts" | "activeLayoutId">, printer: PrinterProfile): LabelConfig {
  return {
    ...c,
    layouts: [
      { id: "standard", name: "Standard", fields: c.fields, barcode: c.barcode, printerId: printer.id },
      presetLayout("name-qty", printer),
      presetLayout("barcode", printer),
    ],
    activeLayoutId: "standard",
  };
}

/** Writes the current design back into the active profile. */
export function syncActiveLayout(c: LabelConfig): LabelConfig {
  return {
    ...c,
    layouts: c.layouts.map((l) =>
      l.id === c.activeLayoutId ? { ...l, fields: c.fields, barcode: c.barcode, printerId: c.activePrinterId } : l,
    ),
  };
}

/** One-click switch: keeps the current profile's edits, then loads the chosen profile's design and printer. */
export function switchLayout(c: LabelConfig, id: string): LabelConfig {
  const synced = syncActiveLayout(c);
  const target = synced.layouts.find((l) => l.id === id);
  if (!target) return synced;
  return {
    ...synced,
    activeLayoutId: target.id,
    fields: target.fields,
    barcode: target.barcode,
    activePrinterId:
      target.printerId && synced.printers.some((p) => p.id === target.printerId) ? target.printerId : synced.activePrinterId,
  };
}

export function addLayout(c: LabelConfig, layout: LabelLayout): LabelConfig {
  const synced = syncActiveLayout(c);
  if (synced.layouts.length >= MAX_LAYOUTS) return synced;
  return switchLayout({ ...synced, layouts: [...synced.layouts, layout] }, layout.id);
}

export function removeLayout(c: LabelConfig, id: string): LabelConfig {
  if (c.layouts.length <= 1) return c;
  const left = c.layouts.filter((l) => l.id !== id);
  if (id !== c.activeLayoutId) return { ...c, layouts: left };
  const next = left[0]!;
  // Load the next profile's own printer too, so its sticker size is not overwritten by the deleted one.
  const activePrinterId =
    next.printerId && c.printers.some((p) => p.id === next.printerId) ? next.printerId : c.activePrinterId;
  return { ...c, layouts: left, activeLayoutId: next.id, fields: next.fields, barcode: next.barcode, activePrinterId };
}

/** DB/unknown JSON ko safe config me badalta hai. */
export function normalizeConfig(raw: unknown): LabelConfig {
  const base = defaultConfig();
  if (!raw || typeof raw !== "object") return base;
  const c = raw as Partial<LabelConfig>;
  const printers =
    Array.isArray(c.printers) && c.printers.length
      ? c.printers.slice(0, 30).map((p, i) => ({
          id: String(p?.id ?? `p${i}`),
          name: String(p?.name ?? `Printer ${i + 1}`).slice(0, 80),
          widthMm: num(p?.widthMm, 50, 5, 300),
          heightMm: num(p?.heightMm, 25, 5, 300),
          dpi: ([203, 300, 600] as number[]).includes(Number(p?.dpi)) ? (Number(p?.dpi) as 203) : 203,
          gapMm: num(p?.gapMm, 2, 0, 20),
          marginMm: num(p?.marginMm, 1, 0, 20),
        }))
      : base.printers;
  const activePrinterId = printers.some((p) => p.id === c.activePrinterId) ? String(c.activePrinterId) : printers[0]!.id;
  const hasLayouts = Array.isArray(c.layouts) && c.layouts.length > 0;
  // A profile may have no text at all (e.g. Barcode only); legacy configs never did.
  const fields = hasLayouts || (Array.isArray(c.fields) && c.fields.length) ? normalizeFields(c.fields, base.fields) : base.fields;
  const barcode = normalizeBarcode(c.barcode);
  const core = { printers, activePrinterId, fields, barcode };

  if (!hasLayouts) {
    return withSeedLayouts(core, printers.find((p) => p.id === activePrinterId)!);
  }
  const seen = new Set<string>();
  const layouts: LabelLayout[] = [];
  for (const [i, l] of c.layouts!.slice(0, MAX_LAYOUTS).entries()) {
    const id = String(l?.id ?? `l${i}`);
    if (seen.has(id)) continue;
    seen.add(id);
    layouts.push({
      id,
      name: String(l?.name ?? `Profile ${i + 1}`).trim().slice(0, 60) || `Profile ${i + 1}`,
      fields: normalizeFields(l?.fields, []),
      barcode: normalizeBarcode(l?.barcode),
      printerId: l?.printerId && printers.some((p) => p.id === l.printerId) ? String(l.printerId) : undefined,
    });
  }
  const activeLayoutId = layouts.some((l) => l.id === c.activeLayoutId) ? String(c.activeLayoutId) : layouts[0]!.id;
  // The top-level design is the live one for the active profile.
  return syncActiveLayout({ ...core, layouts, activeLayoutId });
}

function normalizeFields(raw: unknown, fallback: LabelField[]): LabelField[] {
  if (!Array.isArray(raw)) return fallback;
  return raw.slice(0, 40).map((f, i) => ({
    id: String(f?.id ?? `f${i}`),
    label: String(f?.label ?? `Text ${i + 1}`),
    template: String(f?.template ?? ""),
    enabled: f?.enabled !== false,
    xMm: num(f?.xMm, 1, -50, 300),
    yMm: num(f?.yMm, 1, -50, 300),
    widthMm: num(f?.widthMm, 40, 2, 300),
    fontPt: num(f?.fontPt, 7, 3, 72),
    fontFamily: String(f?.fontFamily ?? DEFAULT_FONT_FAMILY) || DEFAULT_FONT_FAMILY,
    bold: Boolean(f?.bold),
    italic: Boolean(f?.italic),
    uppercase: Boolean(f?.uppercase),
    underline: Boolean(f?.underline),
    align: (["left", "center", "right"] as string[]).includes(String(f?.align)) ? (f.align as TextAlign) : "center",
  }));
}

function normalizeBarcode(raw: unknown): BarcodeBlock {
  const b = (raw ?? {}) as Partial<BarcodeBlock>;
  return {
    enabled: b.enabled !== false,
    format: (BARCODE_FORMATS as readonly string[]).includes(String(b.format)) ? (b.format as BarcodeFormat) : "CODE128",
    xMm: num(b.xMm, 5, -50, 300),
    yMm: num(b.yMm, 11.5, -50, 300),
    widthMm: num(b.widthMm, 40, 5, 300),
    heightMm: num(b.heightMm, 9, 2, 200),
    moduleWidth: num(b.moduleWidth, 1.6, 0.6, 6),
    showText: b.showText !== false,
    textPt: num(b.textPt, 6, 3, 30),
  };
}

function num(v: unknown, fallback: number, min: number, max: number) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export type LabelValues = {
  business: string;
  name: string;
  price: string;
  currency: string;
  pack: string;
  code: string;
  /** Product item code (same as its barcode); blank for labels without one. */
  itemcode: string;
  qty: string;
  date: string;
};

export const ITEM_CODE_FIELD_ID = "itemcode";

/** Text block that prints the product's item code near the bottom of the label. */
export function itemCodeField(printer: Pick<PrinterProfile, "widthMm" | "heightMm">): LabelField {
  return {
    id: ITEM_CODE_FIELD_ID,
    label: "Item code",
    template: "Item code: {{itemcode}}",
    enabled: true,
    xMm: 1,
    yMm: Math.max(0, printer.heightMm - 3.2),
    widthMm: Math.max(10, printer.widthMm - 2),
    fontPt: 6,
    fontFamily: DEFAULT_FONT_FAMILY,
    bold: true,
    italic: false,
    uppercase: false,
    underline: false,
    align: "center",
  };
}

/** Template ke {{variables}} bharta hai aur khali tukde saaf karta hai. */
export function renderTemplate(template: string, values: LabelValues) {
  // A line built only from variables that are all blank prints nothing (no stray "Item code:").
  const vars = [...template.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]!);
  if (vars.length && vars.every((k) => !String((values as Record<string, string>)[k] ?? "").trim())) return "";
  const out = template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, key: string) => {
    const v = (values as Record<string, string>)[key];
    return v == null ? "" : v;
  });
  return out
    .replace(/\s*\/\s*$/g, "")
    .replace(/^\s*\/\s*/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
