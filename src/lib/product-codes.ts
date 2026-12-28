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

/** Every product whose item code or barcode equals a scanned / typed code (exact, ignoring case and spaces). */
export function allByCode<T extends { sku?: string | null; barcode?: string | null }>(list: readonly T[], code: string): T[] {
  const c = code.trim().toLowerCase();
  if (!c) return [];
  return list.filter((p) => (p.sku ?? "").trim().toLowerCase() === c || (p.barcode ?? "").trim().toLowerCase() === c);
}

/**
 * The product for a scanned / typed code - only when exactly ONE product has it. Two products sharing a barcode are ambiguous, so
 * nothing is returned (never the first one found): the caller shows "not found" / asks for a unique code instead of guessing a product.
 */
export function findByCode<T extends { sku?: string | null; barcode?: string | null }>(list: readonly T[], code: string): T | undefined {
  const hits = allByCode(list, code);
  return hits.length === 1 ? hits[0] : undefined;
}

/**
 * Next free sequential codes for bulk auto item code / barcode.
 * Codes are `prefix` + zero-padded number. Numbering continues after the highest existing code
 * with the same prefix (or from `start`), and any code already in use is skipped, so every
 * returned code is unique within `existing` and within the result.
 */
export function nextCodes(existing: readonly string[], count: number, opts: { prefix?: string; start?: number; digits?: number } = {}): string[] {
  const prefix = (opts.prefix ?? "").trim();
  const used = new Set(existing.map((c) => c.trim().toLowerCase()).filter(Boolean));
  const pl = prefix.toLowerCase();
  let max = 0, longest = 0;
  for (const raw of existing) {
    const c = raw.trim();
    if (!c.toLowerCase().startsWith(pl)) continue;
    const rest = c.slice(prefix.length);
    if (!/^\d{1,15}$/.test(rest)) continue;
    max = Math.max(max, Number(rest));
    longest = Math.max(longest, rest.length);
  }
  const digits = Math.min(15, Math.max(1, Math.floor(opts.digits ?? Math.max(8, longest))));
  let n = opts.start != null && Number.isFinite(opts.start) && opts.start > 0 ? Math.floor(opts.start) : max + 1;
  const out: string[] = [];
  while (out.length < Math.max(0, count)) {
    const code = prefix + String(n).padStart(digits, "0");
    n++;
    if (used.has(code.toLowerCase())) continue;
    used.add(code.toLowerCase());
    out.push(code);
  }
  return out;
}
