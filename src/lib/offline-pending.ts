/**
 * Bills and estimates saved without internet that are still waiting on this device.
 * Lists show them on top so a document saved offline is visible straight away.
 */
import type { OutboxItem } from "@/lib/offline-sync";

/** The few fields a list needs (the real entries carry more: owner, attempts...). */
export type PendingSource = Pick<OutboxItem, "id" | "kind" | "number" | "data" | "createdAt"> & { error?: string };

export type PendingDoc = {
  id: string;
  number: string;
  docType: "sale" | "quotation" | "held" | "return";
  customerName: string;
  phone: string;
  total: number;
  createdAt: string;
  /** Set when the server refused this entry during sync. */
  error?: string;
};

const TYPES = ["sale", "quotation", "held", "return"] as const;

export function pendingDocs(items: PendingSource[], docTypes: PendingDoc["docType"][], search = ""): PendingDoc[] {
  const t = search.trim().toLowerCase();
  const out: PendingDoc[] = [];
  for (const i of items) {
    if (i.kind !== "posDoc") continue;
    const d = i.data;
    const docType = TYPES.find((x) => x === d["docType"]);
    if (!docType || !docTypes.includes(docType)) continue;
    const row: PendingDoc = {
      id: i.id,
      number: i.number,
      docType,
      customerName: typeof d["customerName"] === "string" ? d["customerName"] : "",
      phone: typeof d["phone"] === "string" ? d["phone"] : "",
      total: Number(d["total"]) || 0,
      createdAt: i.createdAt,
      ...(i.error ? { error: i.error } : {}),
    };
    if (t && ![row.number, row.customerName, row.phone].some((v) => v.toLowerCase().includes(t))) continue;
    out.push(row);
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
