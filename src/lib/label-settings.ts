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
  "QR",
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
  /** Stickers side by side (roll: 1-4). */
  columns: number;
  /** Space between stickers side by side. */
  colGapMm: number;
  /** "a4" = a full page of stickers for an ordinary printer; "roll" = a label printer. */
  media: "roll" | "a4";
  rows: number;
  rowGapMm: number;
  topMm: number;
  leftMm: number;
  /** Moves the whole print, for a printer that does not start exactly at the sticker edge. */
  shiftXMm: number;
  shiftYMm: number;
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
  /** Long text gets smaller until it fits its width, instead of being cut. */
  fit?: boolean;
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

const ROLL = { columns: 1, colGapMm: 2, media: "roll" as const, rows: 1, rowGapMm: 0, topMm: 0, leftMm: 0, shiftXMm: 0, shiftYMm: 0 };
const roll = (name: string, widthMm: number, heightMm: number, more: Partial<PrinterProfile> = {}): Omit<PrinterProfile, "id"> =>
  ({ name, widthMm, heightMm, dpi: 203, gapMm: 2, marginMm: 1, ...ROLL, ...more });
const a4 = (name: string, widthMm: number, heightMm: number, more: Partial<PrinterProfile>) => roll(name, widthMm, heightMm, { media: "a4", gapMm: 0, ...more });

/** Common sticker sizes; any brand of label printer (TSC, Zebra, Godex, Xprinter, Argox...) uses the same rolls. */
export const PRINTER_PRESETS: Array<Omit<PrinterProfile, "id">> = [
  roll("50 x 25 mm", 50, 25),
  roll("38 x 25 mm", 38, 25),
  roll("50 x 30 mm", 50, 30),
  roll("40 x 30 mm", 40, 30),
  roll("60 x 40 mm", 60, 40),
  roll("Shipping label 100 x 150 mm", 100, 150, { gapMm: 3, marginMm: 2 }),
  roll("38 x 25 mm, 2 side by side", 38, 25, { columns: 2 }),
  roll("32 x 19 mm, 3 side by side", 32, 19, { columns: 3 }),
  a4("A4 page, 21 stickers", 63.5, 38.1, { columns: 3, rows: 7, colGapMm: 2.5, topMm: 15.1, leftMm: 7.2 }),
  a4("A4 page, 24 stickers", 70, 37, { columns: 3, rows: 8, colGapMm: 0, topMm: 0.5, leftMm: 0 }),
  a4("A4 page, 65 stickers", 38.1, 21.2, { columns: 5, rows: 13, colGapMm: 2.5, topMm: 10.7, leftMm: 4.7 }),
];

/** "50 x 25 mm", "38 x 25 mm, 2 side by side", "63.5 x 38.1 mm, 21 on A4" */
export function sizeText(p: Pick<PrinterProfile, "widthMm" | "heightMm" | "columns" | "rows" | "media">): string {
  const size = `${p.widthMm} x ${p.heightMm} mm`;
  return p.media === "a4" ? `${size}, ${p.columns * p.rows} on A4` : p.columns > 1 ? `${size}, ${p.columns} side by side` : size;
}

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
  "{{batch}}",
  "{{mfg}}",
  "{{expiry}}",
] as const;

/** What a person sees for each piece of item information. */
export const VARIABLE_LABEL: Record<(typeof FIELD_VARIABLES)[number], string> = {
  "{{business}}": "Shop name", "{{name}}": "Item name", "{{price}}": "Price", "{{currency}}": "Currency", "{{pack}}": "Pack", "{{code}}": "Barcode number",
  "{{itemcode}}": "Item code", "{{qty}}": "Number of labels", "{{date}}": "Today's date", "{{batch}}": "Batch no.", "{{mfg}}": "Mfg date", "{{expiry}}": "Expiry date",
};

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

type Design = { fields: LabelField[]; barcode: BarcodeBlock };
type Size = Pick<PrinterProfile, "widthMm" | "heightMm">;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Same design on another sticker size: places move in proportion, letters by the smaller side so they stay in shape. */
export function scaleDesign(d: Design, from: Size, to: Size, letters?: number): Design {
  const x = to.widthMm / from.widthMm, y = to.heightMm / from.heightMm, k = letters ?? Math.min(x, y);
  if (x === 1 && y === 1) return d;
  return {
    fields: d.fields.map((f) => ({ ...f, xMm: r1(f.xMm * x), yMm: r1(f.yMm * y), widthMm: r1(f.widthMm * x), fontPt: Math.min(72, Math.max(3, Math.round(f.fontPt * k * 2) / 2)) })),
    barcode: { ...d.barcode, xMm: r1(d.barcode.xMm * x), yMm: r1(d.barcode.yMm * y), widthMm: Math.max(5, r1(d.barcode.widthMm * x)), heightMm: Math.max(2, r1(d.barcode.heightMm * y)), textPt: Math.min(30, Math.max(3, Math.round(d.barcode.textPt * k * 2) / 2)) },
  };
}

/** Another sticker size for the active design, which is redrawn to fill it. Going back to the first size brings the first look back. */
export function chooseSticker(c: LabelConfig, id: string): LabelConfig {
  const from = c.printers.find((p) => p.id === c.activePrinterId), to = c.printers.find((p) => p.id === id);
  if (!to || to === from) return c;
  const next = { ...c, activePrinterId: id };
  if (!from) return next;
  const x = to.widthMm / from.widthMm, y = to.heightMm / from.heightMm;
  return { ...next, ...scaleDesign(c, from, to, Math.min(Math.sqrt(x * y), Math.min(x, y) * 1.3)) };
}

const PT_MM = 25.4 / 72;
/** Names of the parts that stick out of the sticker. */
export function outsideParts(d: Design, size: Size): string[] {
  const out = (x: number, y: number, w: number, h: number) => x < -0.2 || y < -0.2 || x + w > size.widthMm + 0.2 || y + h > size.heightMm + 0.2;
  return [
    ...d.fields.filter((f) => f.enabled && out(f.xMm, f.yMm, f.widthMm, f.fontPt * PT_MM)).map((f) => f.label),
    ...(d.barcode.enabled && out(d.barcode.xMm, d.barcode.yMm, d.barcode.widthMm, d.barcode.heightMm) ? ["Barcode"] : []),
  ];
}
/** Makes a design that sticks out small enough for the sticker. */
export function fitDesign(d: Design, size: Size): Design {
  const boxes = [...d.fields.filter((f) => f.enabled).map((f) => [f.xMm + f.widthMm, f.yMm + f.fontPt * PT_MM * 1.1]), ...(d.barcode.enabled ? [[d.barcode.xMm + d.barcode.widthMm, d.barcode.yMm + d.barcode.heightMm]] : [])];
  const from = { widthMm: Math.max(size.widthMm, ...boxes.map((b) => b[0]! + 1)), heightMm: Math.max(size.heightMm, ...boxes.map((b) => b[1]! + 0.5)) };
  const s = scaleDesign(d, from, size);
  return { fields: s.fields.map((f) => ({ ...f, xMm: Math.max(0, f.xMm), yMm: Math.max(0, f.yMm) })), barcode: { ...s.barcode, xMm: Math.max(0, s.barcode.xMm), yMm: Math.max(0, s.barcode.yMm) } };
}

/** Why a code cannot be printed in this barcode format; "" when it can. */
export function codeProblem(format: BarcodeFormat, code: string): string {
  const c = code.trim();
  if (!c) return "";
  const digits = (min: number, max: number) => (/^\d+$/.test(c) && c.length >= min && c.length <= max ? "" : `needs ${min === max ? min : `${min} or ${max}`} digits`);
  const checked = (len: number) => {
    const bad = digits(len - 1, len);
    if (bad || c.length < len) return bad;
    const sum = [...c.slice(0, -1)].reverse().reduce((t, d, i) => t + Number(d) * (i % 2 ? 1 : 3), 0);
    return (10 - (sum % 10)) % 10 === Number(c.at(-1)) ? "" : "has a wrong last digit";
  };
  switch (format) {
    case "EAN13": return checked(13);
    case "EAN8": return checked(8);
    case "UPC": return checked(12);
    case "ITF14": return checked(14);
    case "MSI": return /^\d+$/.test(c) ? "" : "can have digits only";
    case "pharmacode": return /^\d+$/.test(c) && Number(c) >= 3 && Number(c) <= 131070 ? "" : "needs a number from 3 to 131070";
    case "CODE39": return /^[0-9A-Z\-. $/+%]+$/i.test(c) ? "" : "can have English letters and digits only";
    case "codabar": return /^[A-D]?[0-9\-$:/.+]+[A-D]?$/i.test(c) ? "" : "can have digits only";
    case "CODE128": return /^[\x20-\x7e]+$/.test(c) ? "" : "can have English letters and digits only";
    default: return "";
  }
}
/** Bars thinner than about a hair do not scan; long codes on narrow stickers do this. */
export function barsTooThin(b: BarcodeBlock, code: string): boolean {
  const c = code.trim();
  if (b.format !== "CODE128" && b.format !== "CODE39") return false;
  const bars = b.format === "CODE39" ? (c.length + 2) * 16 : (/^\d+$/.test(c) ? Math.ceil(c.length / 2) : c.length) * 11 + 35;
  return b.widthMm / bars < 0.17;
}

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
    build: (p: Pick<PrinterProfile, "widthMm" | "heightMm">) => {
      const d = standardDesign();
      return scaleDesign({ fields: d.fields, barcode: { ...d.barcode, enabled: true, yMm: 17, heightMm: 6 } }, { widthMm: 50, heightMm: 25 }, p);
    },
  },
  {
    key: "name-price",
    name: "Name, price and barcode",
    build: (p: Pick<PrinterProfile, "widthMm" | "heightMm">) => scaleDesign({
      fields: [
        { ...textField("name", "Product", "{{name}}", 1.2, 10, { widthMm: 50 }), fit: true },
        { ...textField("price", "Price", "{{currency}} {{price}}", 6, 14, { widthMm: 50 }), fit: true, uppercase: false },
      ],
      barcode: { ...standardDesign().barcode, enabled: true, xMm: 4, yMm: 12.5, widthMm: 42, heightMm: 11, textPt: 7 },
    }, { widthMm: 50, heightMm: 25 }, p),
  },
  {
    key: "price-tag",
    name: "Big price tag",
    build: (p: Pick<PrinterProfile, "widthMm" | "heightMm">) => scaleDesign({
      fields: [
        { ...textField("name", "Product", "{{name}}", 1.5, 11, { widthMm: 50 }), fit: true },
        { ...textField("price", "Price", "{{currency}} {{price}}", 8, 28, { widthMm: 50 }), fit: true, uppercase: false },
        { ...textField("pack", "Pack", "{{pack}}", 20, 9, { widthMm: 50 }), fit: true, uppercase: false },
      ],
      barcode: offBarcode(),
    }, { widthMm: 50, heightMm: 25 }, p),
  },
  {
    key: "batch",
    name: "Batch and expiry",
    build: (p: Pick<PrinterProfile, "widthMm" | "heightMm">) => scaleDesign({
      fields: [
        { ...textField("business", "Business", "{{business}}", 1, 8, { widthMm: 50 }), fit: true },
        { ...textField("name", "Product", "{{name}}", 4.8, 12, { widthMm: 50 }), fit: true },
        { ...textField("pack", "Pack", "{{pack}}", 10.3, 9, { widthMm: 50 }), fit: true, uppercase: false },
        { ...textField("batch", "Batch no.", "Batch: {{batch}}", 14.8, 7, { widthMm: 50 }), fit: true, uppercase: false },
        { ...textField("mfg", "Mfg date", "Mfg: {{mfg}}", 18, 7, { widthMm: 50 }), fit: true, uppercase: false },
        { ...textField("expiry", "Expiry date", "Exp: {{expiry}}", 21.2, 7, { widthMm: 50 }), fit: true, uppercase: false },
      ],
      barcode: offBarcode(),
    }, { widthMm: 50, heightMm: 25 }, p),
  },
  {
    key: "qr",
    name: "QR code and name",
    build: (p: Pick<PrinterProfile, "widthMm" | "heightMm">) => scaleDesign({
      fields: [
        { ...textField("name", "Product", "{{name}}", 4, 11, { widthMm: 50 }), xMm: 23, widthMm: 26, align: "left" as TextAlign, fit: true },
        { ...textField("price", "Price", "{{currency}} {{price}}", 11, 13, { widthMm: 50 }), xMm: 23, widthMm: 26, align: "left" as TextAlign, fit: true, uppercase: false },
      ],
      barcode: { ...standardDesign().barcode, enabled: true, format: "QR" as BarcodeFormat, xMm: 2, yMm: 1.5, widthMm: 19, heightMm: 22, textPt: 6 },
    }, { widthMm: 50, heightMm: 25 }, p),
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
          media: p?.media === "a4" ? ("a4" as const) : ("roll" as const),
          columns: Math.round(num(p?.columns, 1, 1, p?.media === "a4" ? 10 : 4)),
          colGapMm: num(p?.colGapMm, 2, 0, 50),
          rows: Math.round(num(p?.rows, 1, 1, 30)),
          rowGapMm: num(p?.rowGapMm, 0, 0, 50),
          topMm: num(p?.topMm, 0, 0, 100),
          leftMm: num(p?.leftMm, 0, 0, 100),
          shiftXMm: num(p?.shiftXMm, 0, -20, 20),
          shiftYMm: num(p?.shiftYMm, 0, -20, 20),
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
    ...(f?.fit ? { fit: true } : {}),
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
  batch?: string;
  mfg?: string;
  expiry?: string;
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
