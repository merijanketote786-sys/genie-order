import type { PrintDoc } from "@/lib/print/render";
import type { TransferStatus } from "@/lib/transfer-orders.functions";

const fmtQty = (n: number) => Number(n.toFixed(3)).toString();
const STATUS_LABEL: Record<TransferStatus, string> = { open: "Waiting", completed: "Transferred", cancelled: "Cancelled", rejected: "Rejected" };

/** Printable transfer order — same preview / print / PDF / WhatsApp / email as invoices. No rates or amounts. */
export function transferDoc(o: {
  id?: string; refNo: string; status: TransferStatus; createdAt: string | Date; from: string; to: string;
  note?: string | null; closeNote?: string | null; items: Array<{ name: string; unit: string; qty: number; sent_qty?: number }>;
}): PrintDoc {
  const sent = o.status === "completed";
  return {
    kind: "purchase", id: o.id, title: "Stock Transfer Order", number: o.refNo, date: o.createdAt,
    party: { label: "From (sending store)", name: o.from },
    meta: [["To (receiving store)", o.to], ["Status", STATUS_LABEL[o.status]], ...(o.closeNote ? [["Remarks", o.closeNote] as [string, string]] : [])],
    table: {
      head: ["Item", "Unit", "Qty ordered", ...(sent ? ["Qty sent"] : [])],
      rows: o.items.map((i) => [i.name, i.unit, fmtQty(i.qty), ...(sent ? [fmtQty(i.sent_qty ?? 0)] : [])]),
      align: ["l", "l", "r", "r"],
    },
    customFields: [],
    notes: [o.note ? `Note: ${o.note}` : "", o.status === "open" ? `Sending store: enter reference ${o.refNo} in Stock transfer → Send to transfer this stock.` : ""].filter(Boolean).join("\n") || undefined,
  };
}


/** Full WhatsApp text for a transfer order: sender first, receiver second, every item with ordered/sent qty. */
export function transferShareText(o: {
  refNo: string; status: TransferStatus; createdAt: string | Date; from: string; to: string;
  note?: string | null; closeNote?: string | null; items: Array<{ name: string; unit: string; qty: number; sent_qty?: number }>;
}): string {
  const sent = o.status === "completed";
  const d = new Date(o.createdAt);
  const date = Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const total = o.items.reduce((a, i) => a + (sent ? i.sent_qty ?? 0 : i.qty), 0);
  return [
    `*Stock Transfer Order ${o.refNo}*`,
    date ? `Date: ${date}` : "",
    `Status: ${STATUS_LABEL[o.status]}`,
    `From (sending store): ${o.from}`,
    `To (receiving store): ${o.to}`,
    "",
    `Items (${o.items.length}):`,
    ...o.items.map((i, n) => `${n + 1}. ${i.name} — ${sent ? `sent ${fmtQty(i.sent_qty ?? 0)} of ` : ""}${fmtQty(i.qty)} ${i.unit}`),
    `Total qty: ${fmtQty(total)}`,
    o.note ? `\nNote: ${o.note}` : "",
    o.closeNote ? `Remarks: ${o.closeNote}` : "",
    o.status === "open" ? `\nSending store: enter reference ${o.refNo} in Stock transfer → Send to transfer this stock.` : "",
  ].filter((l) => l !== "").join("\n");
}
