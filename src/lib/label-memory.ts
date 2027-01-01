/** This device remembers the unfinished print list and the last prints, per firm. */
import type { LabelRow } from "./label-job";

export type PastJob = { at: number; title: string; total: number; rows: LabelRow[] };
type Memory = { rows: LabelRow[]; past: PastJob[] };
const KEY = "hb-labels:";
const MAX_ROWS = 500;

export function readMemory(owner: string): Memory {
  try {
    const v = JSON.parse(localStorage.getItem(KEY + owner) || "{}") as Partial<Memory>;
    const ok = (r: unknown): r is LabelRow => !!r && typeof (r as LabelRow).id === "string" && typeof (r as LabelRow).name === "string" && typeof (r as LabelRow).code === "string" && Number.isFinite((r as LabelRow).qty);
    const clean = (rows: unknown) => (Array.isArray(rows) ? rows.filter(ok) : []).map((r) => ({ ...r, price: String(r.price ?? ""), pack: String(r.pack ?? "") }));
    return { rows: clean(v.rows), past: (Array.isArray(v.past) ? v.past : []).filter((p) => p && Number.isFinite(p.at)).map((p) => ({ at: p.at, title: String(p.title ?? ""), total: Number(p.total) || 0, rows: clean(p.rows) })) };
  } catch { return { rows: [], past: [] }; }
}
export function writeMemory(owner: string, m: Memory) {
  try { localStorage.setItem(KEY + owner, JSON.stringify({ rows: m.rows.slice(0, MAX_ROWS), past: m.past })); } catch { /* storage full or blocked: only the convenience is lost */ }
}
export function rememberJob(past: PastJob[], rows: LabelRow[], total: number, at = Date.now()): PastJob[] {
  const title = rows.slice(0, 2).map((r) => r.name || r.code).join(", ") + (rows.length > 2 ? ` and ${rows.length - 2} more` : "");
  const sig = (l: LabelRow[]) => JSON.stringify(l.map(({ id: _id, ...r }) => r));
  // Very big jobs are not remembered, so the storage of the device never fills.
  const job = { at, title, total, rows };
  return rows.length > 200 ? past : [job, ...past.filter((p) => sig(p.rows) !== sig(rows))].slice(0, 6);
}
