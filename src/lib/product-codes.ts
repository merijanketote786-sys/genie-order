/**
 * Item code and barcode are one value in POS: typing either one fills the other.
 * The database trigger `products_sync_codes` enforces the same rule on every save.
 */
export const CODE_KEYS = ["sku", "barcode"] as const;

export function isCodeKey(k: string): k is (typeof CODE_KEYS)[number] {
  return k === "sku" || k === "barcode";
}

/** Returns a copy of `form` with `key` set to `value`; item code / barcode are mirrored. */
export function setWithCodes<T extends Record<string, unknown>>(form: T, key: string, value: string): T {
  if (isCodeKey(key)) return { ...form, sku: value, barcode: value };
  return { ...form, [key]: value };
}

/** One display code for a product: item code first, then barcode. */
export function productCode(p: { sku?: string | null; barcode?: string | null }) {
  return (p.sku || p.barcode || "").trim();
}

/** Product whose item code or barcode equals a scanned / typed code (exact, ignoring case and spaces). */
export function findByCode<T extends { sku?: string | null; barcode?: string | null }>(list: readonly T[], code: string): T | undefined {
  const c = code.trim().toLowerCase();
  if (!c) return undefined;
  return list.find((p) => (p.sku ?? "").trim().toLowerCase() === c || (p.barcode ?? "").trim().toLowerCase() === c);
}
