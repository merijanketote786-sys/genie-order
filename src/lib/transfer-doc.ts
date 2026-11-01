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
    party: { label: "Deliver to", name: o.to },
    meta: [["From", o.from], ["To", o.to], ["Status", STATUS_LABEL[o.status]], ...(o.closeNote ? [["Remarks", o.closeNote] as [string, string]] : [])],
    table: {
      head: ["Item", "Unit", "Qty ordered", ...(sent ? ["Qty sent"] : [])],
      rows: o.items.map((i) => [i.name, i.unit, fmtQty(i.qty), ...(sent ? [fmtQty(i.sent_qty ?? 0)] : [])]),
      align: ["l", "l", "r", "r"],
    },
    customFields: [],
    notes: [o.note ? `Note: ${o.note}` : "", o.status === "open" ? `Sending store: enter reference ${o.refNo} in Stock transfer → Send to transfer this stock.` : ""].filter(Boolean).join("\n") || undefined,
  };
}

