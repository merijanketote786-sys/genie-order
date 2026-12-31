/** Pure rules of the Printers settings page. */
import type { DocKind, PaperFormat, PrinterCfg, PrinterRole } from "@/lib/pos-config";

export type MainRole = Extract<PrinterRole, "pos" | "sales" | "report">;
/** What a person prints, in the shop's words. `kind` stands for the group when its paper is looked up. */
export const JOBS: { role: MainRole; kind: DocKind; label: string; help: string }[] = [
  { role: "pos", kind: "pos", label: "Bills and receipts", help: "Counter bills, payment receipts, expense vouchers" },
  { role: "sales", kind: "quotation", label: "Estimates, returns and purchases", help: "Also purchase orders and purchase returns" },
  { role: "report", kind: "report", label: "Reports and statements", help: "Ledgers, day book, salary sheet" },
];

export const PRESETS: { key: string; type: PrinterCfg["type"]; paper: PaperFormat; label: string; hint: string }[] = [
  { key: "t80", type: "thermal", paper: "t80", label: "Receipt printer, 80mm", hint: "The usual counter printer with a wide roll" },
  { key: "t58", type: "thermal", paper: "t58", label: "Receipt printer, 58mm", hint: "Small printer with a narrow roll" },
  { key: "a4", type: "a4", paper: "a4", label: "A4 printer", hint: "Laser or inkjet, full page" },
  { key: "a5", type: "a5", paper: "a5", label: "A5 printer", hint: "Half-page invoices" },
  { key: "label", type: "label", paper: "custom", label: "Label printer", hint: "Barcode stickers: TSC, Zebra, Xprinter" },
  { key: "other", type: "other", paper: "custom", label: "Other size", hint: "Set the size in Print design" },
];

export const isRoll = (f: PaperFormat) => f === "t58" || f === "t80";
/** A printer can take this paper: a roll must match exactly, an A4 printer also takes A5. */
export const takesPaper = (printer: PaperFormat, paper: PaperFormat) => printer === paper || (!isRoll(printer) && !isRoll(paper) && printer !== "custom" && paper !== "custom");

export function uniqueName(base: string, list: { name: string }[]): string {
  const has = (n: string) => list.some((p) => p.name.trim().toLowerCase() === n.toLowerCase());
  let name = base;
  for (let i = 2; has(name); i++) name = `${base} ${i}`;
  return name;
}

type Defs = Partial<Record<PrinterRole, string>>;
/** A new printer takes the jobs that have no printer yet and whose paper it can print. */
export function claimJobs(defs: Defs, list: PrinterCfg[], p: PrinterCfg, paperOf: (k: DocKind) => PaperFormat): Defs {
  const out = { ...defs };
  if (p.type === "label") return out;
  for (const j of JOBS) if (!list.some((x) => x.id === out[j.role]) && takesPaper(p.paper, paperOf(j.kind))) out[j.role] = p.id;
  return out;
}

/** Windows' printer status bits, in plain words. */
export function printerStatus(s: number): { ok: boolean; text: string } {
  if (s === 0) return { ok: true, text: "Ready" };
  const bits: [number, string][] = [[0x80, "Offline"], [0x10, "Out of paper"], [0x8, "Paper jam"], [0x400000, "Cover open"], [0x1, "Paused"], [0x1000, "Not available"], [0x40, "Paper problem"], [0x2, "Error"]];
  const hit = bits.find(([b]) => s & b);
  if (hit) return { ok: false, text: hit[1] };
  return s & (0x400 | 0x200 | 0x4000 | 0x100) ? { ok: true, text: "Printing" } : { ok: true, text: "Ready" };
}

/** Best guess for a printer found on the computer, from its Windows name. */
export function guessPreset(name: string) {
  const key = /tsc|zebra|godex|argox|label|barcode|zdesigner/i.test(name) ? "label" : /58/.test(name) ? "t58" : /80|pos|thermal|receipt|epson tm|bixolon/i.test(name) ? "t80" : "a4";
  return PRESETS.find((p) => p.key === key)!;
}

/** Names of what changed, for the save bar. */
export function printerChanges(a: { list: PrinterCfg[]; defs: Defs }, b: { list: PrinterCfg[]; defs: Defs }): string[] {
  const out: string[] = [];
  for (const p of b.list) {
    const old = a.list.find((x) => x.id === p.id);
    if (!old) out.push(`${p.name || "Printer"} added`);
    else if (JSON.stringify(old) !== JSON.stringify({ ...old, ...p }) || Object.keys(old).some((k) => old[k as keyof PrinterCfg] !== p[k as keyof PrinterCfg])) out.push(`${p.name || "Printer"} changed`);
  }
  for (const p of a.list) if (!b.list.some((x) => x.id === p.id)) out.push(`${p.name} removed`);
  const roles = new Set([...Object.keys(a.defs), ...Object.keys(b.defs)] as PrinterRole[]);
  if ([...roles].some((r) => (a.defs[r] || "") !== (b.defs[r] || ""))) out.push("What prints where");
  return out;
}
