type PurchaseHistoryRow = {
  doc_type: string;
  status: string;
  supplier_name: string | null;
  doc_number: string;
};

export function filterPurchaseHistory<T extends PurchaseHistoryRow>(
  rows: readonly T[],
  type: "all" | "purchase" | "order" | "return",
  party: string,
): T[] {
  const query = party.trim().toLowerCase();
  return rows.filter((row) =>
    !(row.doc_type === "order" && row.status === "converted") &&
    (type === "all" || row.doc_type === type) &&
    (!query || (row.supplier_name ?? "").toLowerCase().includes(query) || row.doc_number.toLowerCase().includes(query)),
  );
}