/** One rule for "low stock" everywhere in POS: in stock, and at or below the item's own minimum (or the shop default). */
export function isLowStock(stock: number | null | undefined, minStock: number | null | undefined, defaultLevel: number): boolean {
  const s = Number(stock ?? 0);
  const min = minStock != null ? Number(minStock) : defaultLevel;
  return s > 0 && s <= min;
}
