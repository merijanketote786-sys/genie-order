// Pure rules of the Stock transfer page: one order list, its filters, quantities, refill suggestions, CSV and the saved draft.
import { csvSafe } from "@/lib/csv-safe";
import { isLowStock } from "@/lib/low-stock";
import type { TransferIncoming, TransferLine, TransferRequest, TransferStatus } from "@/lib/transfer-orders.functions";

export const fmtQty = (n: number) => Number(n.toFixed(3)).toString();

/** "1,250.5" -> 1250.5 (3 decimals, like the stock screens). Empty text is 0; anything that is not a quantity is NaN. */
export function parseQty(text: string): number {
  const t = text.trim().replace(/,/g, "");
  if (!t) return 0;
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Math.round(Number(t) * 1000) / 1000 : NaN;
}

/** One transfer order as this firm sees it. `receive` = we asked for the stock, `send` = another firm asked us, `inside` = between our own stores. */
export type BoardOrder = {
  id: string; refNo: string | null; status: TransferStatus; createdAt: string; closedAt: string | null; editedAt: string | null;
  side: "receive" | "send" | "inside"; from: string; to: string; fromStoreId: string | null; toStoreId: string | null;
  note: string | null; closeNote: string | null; itemCount: number;
  /** null: the order belongs to a sister firm, its items load when it is opened by reference. */
  items: TransferLine[] | null;
  request: TransferRequest | null;
};

/** Orders between our own stores come back in both lists; the requester's copy is kept because it carries the items. */
export function boardOrders(lists: { requests: TransferRequest[]; incoming: TransferIncoming[] } | undefined): BoardOrder[] {
  if (!lists) return [];
  const mine = new Set(lists.requests.map((o) => o.id));
  const rows: BoardOrder[] = [
    ...lists.requests.map((o): BoardOrder => ({
      id: o.id, refNo: o.refNo, status: o.status, createdAt: o.createdAt, closedAt: o.closedAt, editedAt: o.editedAt ?? null,
      side: o.otherFirm ? "receive" : "inside", from: o.otherFirm ? `${o.fromStore} (${o.fromFirm})` : o.fromStore, to: o.toStore,
      fromStoreId: o.fromStoreId ?? null, toStoreId: o.toStoreId ?? null, note: o.note, closeNote: o.closeNote, itemCount: o.items.length, items: o.items, request: o,
    })),
    ...lists.incoming.filter((o) => !mine.has(o.id)).map((o): BoardOrder => ({
      id: o.id, refNo: o.refNo, status: o.status, createdAt: o.createdAt, closedAt: o.closedAt, editedAt: o.editedAt ?? null,
      side: o.otherFirm ? "send" : "inside", from: o.fromStore, to: o.otherFirm ? `${o.toStore} (${o.toFirm})` : o.toStore,
      fromStoreId: null, toStoreId: null, note: null, closeNote: null, itemCount: o.itemCount, items: null, request: null,
    })),
  ];
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Orders waiting for one of our stores to send. The reference is known only when this firm raised the order itself. */
export function toSend(lists: { requests: TransferRequest[]; incoming: TransferIncoming[] } | undefined): Array<TransferIncoming & { knownRef: string | null }> {
  const refs = new Map((lists?.requests ?? []).map((o) => [o.id, o.refNo]));
  return (lists?.incoming ?? []).filter((o) => o.status === "open")
    .map((o) => ({ ...o, knownRef: refs.get(o.id) ?? null }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export type StatusFilter = "all" | "open" | "completed" | "closed";
export type OrderFilter = { q: string; status: StatusFilter; days: number };

export function filterOrders(rows: readonly BoardOrder[], f: OrderFilter, now = Date.now()): BoardOrder[] {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((o) => {
    if (f.status === "closed" ? o.status !== "cancelled" && o.status !== "rejected" : f.status !== "all" && o.status !== f.status) return false;
    if (f.days && now - new Date(o.createdAt).getTime() > f.days * 86_400_000) return false;
    if (!words.length) return true;
    const text = [o.refNo, o.from, o.to, o.note, o.closeNote, ...(o.items ?? []).map((i) => i.name)].filter(Boolean).join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export const sumQty = (items: readonly { qty: number }[]) => items.reduce((a, i) => a + Number(i.qty), 0);

/** What a transferred order still owes: ordered minus sent, only the lines that came short. */
export function shortLines(items: readonly TransferLine[]): Array<{ id: string; name: string; unit: string; qty: number }> {
  return items.map((l) => ({ id: l.product_id, name: l.name, unit: l.unit, qty: Math.round((Number(l.qty) - Number(l.sent_qty)) * 1000) / 1000 })).filter((l) => l.qty > 0);
}

export function waitingFor(createdAt: string, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - new Date(createdAt).getTime()) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h`;
  const d = Math.floor(min / 1440);
  return `${d} day${d === 1 ? "" : "s"}`;
}

export type Refill = { id: string; name: string; unit: string; have: number; available: number; qty: number; out: boolean };
/** Items the receiving store is low on or out of and the sending store has. Fills up to double the item's minimum, never more than the sender has. */
export function refillList(
  products: readonly { id: string; name: string; unit: string; minStock: number | null; isActive?: boolean }[],
  from: Record<string, number> | undefined, to: Record<string, number> | undefined, defaultLevel: number,
): Refill[] {
  if (!from || !to) return [];
  const out: Refill[] = [];
  for (const p of products) {
    if (p.isActive === false) continue;
    const have = Number(to[p.id] ?? 0), available = Number(from[p.id] ?? 0);
    const empty = have <= 0;
    if (available <= 0 || !(empty || isLowStock(have, p.minStock, defaultLevel))) continue;
    const min = p.minStock != null && p.minStock > 0 ? p.minStock : Math.max(defaultLevel, 1);
    const qty = Math.round(Math.min(available, Math.max(min * 2 - Math.max(have, 0), 0)) * 1000) / 1000;
    if (qty > 0) out.push({ id: p.id, name: p.name, unit: p.unit, have, available, qty, out: empty });
  }
  return out.sort((a, b) => Number(b.out) - Number(a.out) || a.name.localeCompare(b.name));
}

const STATUS_TEXT: Record<TransferStatus, string> = { open: "Waiting", completed: "Transferred", cancelled: "Cancelled", rejected: "Rejected" };

/** One line per item, ready for Excel. */
export function ordersCsv(rows: readonly BoardOrder[]): string {
  const head = ["Reference", "Status", "Requested on", "Closed on", "From", "To", "Item", "Unit", "Qty ordered", "Qty sent", "Note", "Remarks"];
  const day = (s: string | null) => (s ? new Date(s).toLocaleString("en-GB") : "");
  const lines = rows.flatMap((o) => {
    const base = [o.refNo ?? "", STATUS_TEXT[o.status], day(o.createdAt), day(o.closedAt), o.from, o.to];
    return o.items?.length
      ? o.items.map((i) => [...base, i.name, i.unit, Number(i.qty), Number(i.sent_qty), o.note ?? "", o.closeNote ?? ""])
      : [[...base, `${o.itemCount} items`, "", "", "", o.note ?? "", o.closeNote ?? ""]];
  });
  return [head, ...lines].map((l) => l.map((c) => `"${String(csvSafe(c)).replace(/"/g, '""')}"`).join(",")).join("\r\n");
}

export type DraftItem = { id: string; name: string; unit: string; qty: string };
export type TransferDraft = { firm: string; from: string; to: string; note: string; items: DraftItem[] };

/** A saved draft is used only in the firm it was typed in. */
export function readDraft(raw: string | null, firm: string): TransferDraft | null {
  try {
    const d = JSON.parse(raw ?? "") as TransferDraft;
    if (!firm || d.firm !== firm || !Array.isArray(d.items)) return null;
    const items = d.items.filter((i) => i && typeof i.id === "string" && typeof i.name === "string").map((i) => ({ id: i.id, name: i.name, unit: String(i.unit ?? ""), qty: String(i.qty ?? "") }));
    return items.length ? { firm, from: String(d.from ?? ""), to: String(d.to ?? ""), note: String(d.note ?? "").slice(0, 200), items } : null;
  } catch { return null; }
}
