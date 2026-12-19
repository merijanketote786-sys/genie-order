import { isLowStock } from "./low-stock";

export type DemandItem = {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  stock: number;
  minStock: number | null;
  tags?: string;
};
export type DemandFilter = "out" | "low" | "all";

export function demandItems<T extends DemandItem>(items: readonly T[], filter: DemandFilter, threshold: number, query = "", includeAvailable = false): T[] {
  const term = query.trim().toLowerCase();
  return items.filter((item) => {
    const out = item.stock <= 0;
    const low = isLowStock(item.stock, item.minStock, threshold);
    const matchesStock = filter === "out" ? out : filter === "low" ? low : includeAvailable || out || low;
    return matchesStock && (!term || [item.name, item.sku, item.barcode, item.tags ?? ""].some((text) => text.toLowerCase().includes(term)));
  });
}

export function demandQuantityValid(value: string): boolean {
  const quantity = Number(value);
  return value.trim() !== "" && Number.isFinite(quantity) && quantity > 0 && quantity <= 1e9;
}