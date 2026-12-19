/** One rule for finding a product by what the user typed: name, item code, barcode, category, brand or a search tag. */
export type SearchableProduct = { name: string; sku?: string | null; barcode?: string | null; category?: string | null; brand?: string | null; tags?: string | null };

/** `term` must already be trimmed and lower-cased. */
export function productHas(p: SearchableProduct, term: string): boolean {
  if (!term) return true;
  return [p.name, p.sku, p.barcode, p.category, p.brand, p.tags].some((v) => !!v && v.toLowerCase().includes(term));
}

/** "Glycerol,  glycerin ; Glycerol" -> "Glycerol, glycerin" (trimmed, no repeats, at most 500 characters). */
export function cleanTags(text: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[,;\n]/)) {
    const tag = raw.trim().replace(/\s+/g, " ");
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    if ([...out, tag].join(", ").length > 500) break;
    out.push(tag);
  }
  return out.join(", ");
}

/** Adds new tags to the ones a product already has: ("glycerol", "glycerine,Glycerol") -> "glycerol, glycerine". */
export function addTags(existing: string, more: string): string {
  return cleanTags(`${existing},${more}`);
}
