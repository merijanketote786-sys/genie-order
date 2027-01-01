/** One rule for finding a product by what the user typed: name, item code, barcode, category, brand or a search tag. */
export type SearchableProduct = { name: string; sku?: string | null; barcode?: string | null; category?: string | null; brand?: string | null; tags?: string | null };

const fields = (p: SearchableProduct) => [p.name, p.sku, p.barcode, p.category, p.brand, p.tags].filter((v): v is string => !!v).map((v) => v.toLowerCase());
/** "99.5 %" -> "995", so a dot, dash or space typed differently still matches. */
const plain = (v: string) => v.replace(/[^\p{L}\p{N}\p{M}]/gu, "");

/** `term` must already be trimmed and lower-cased. Words may come in any order: "usp gly" finds "Glycerine 99.5% USP". */
export function productHas(p: SearchableProduct, term: string): boolean {
  if (!term) return true;
  const all = fields(p);
  if (all.some((v) => v.includes(term))) return true;
  const words = term.split(/\s+/);
  const squashed = all.map(plain);
  return words.every((w) => {
    if (all.some((v) => v.includes(w))) return true;
    const q = plain(w);
    return !!q && squashed.some((v) => v.includes(q));
  });
}

/** Matching products, best first: exact code or name, name starts with it, a word in the name starts with it, in the name, elsewhere. Equal ones keep their order. */
export function searchProducts<T extends SearchableProduct>(products: T[], text: string): T[] {
  const term = text.trim().toLowerCase();
  if (!term) return products;
  const words = term.split(/\s+/);
  const rank = (p: T) => {
    const name = p.name.toLowerCase();
    if (p.barcode?.toLowerCase() === term || p.sku?.toLowerCase() === term) return 0;
    if (name === term) return 1;
    if (name.startsWith(term)) return 2;
    const parts = name.split(/[\s/()-]+/);
    if (words.every((w) => parts.some((x) => x.startsWith(w)))) return 3;
    if (words.every((w) => name.includes(w))) return 4;
    return 5;
  };
  return products.filter((p) => productHas(p, term)).map((p) => ({ p, r: rank(p) })).sort((a, b) => a.r - b.r).map((x) => x.p);
}

/** Splits a name into pieces so the part the user typed can be shown bold. */
export function matchParts(name: string, text: string): { text: string; hit: boolean }[] {
  const words = [...new Set(text.trim().toLowerCase().split(/\s+/).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!words.length) return [{ text: name, hit: false }];
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu");
  return name.split(re).map((t, i) => ({ text: t, hit: i % 2 === 1 })).filter((x) => x.text);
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
