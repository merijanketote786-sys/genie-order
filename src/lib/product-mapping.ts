/**
 * H3: how a bill line gets its product id. Pure, so it is unit-tested.
 *
 * A line that carries a product id keeps it (the database then checks it exists in this firm). A line without one (an old held bill,
 * an estimate being converted, an offline entry saved before ids were sent) is matched by name using the same normalisation as the
 * database's unique index (trim, collapse spaces, lower-case). Exactly one product may match; two different products for one name is
 * refused rather than guessed.
 *
 * No match is NOT assumed to be a custom line (a typo of a real item name would then skip stock). A line is custom only when the caller
 * said so explicitly (`custom: true`); the database enforces the same rule, so this is a convenience, not the security boundary.
 * An explicit custom line whose name IS a catalog item is resolved to that product instead: stock is never skipped by a label.
 */
export const normalizeName = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export class ProductMappingError extends Error {
  constructor(name: string) {
    super(`More than one product is called "${name}". Pick the item again from the product list.`);
    this.name = "ProductMappingError";
  }
}

export type CatalogRow = { id: string; name: string; normalized_name?: string | null };
export type SourceItem = { name: string; product_id: string | null };

export type ResolvedLine = { id: string | null; custom: boolean };

export function resolveLineProducts(items: readonly { name: string; productId?: string | null; custom?: boolean }[], catalog: readonly CatalogRow[], source: readonly SourceItem[] = []): ResolvedLine[] {
  const byName = (rows: readonly { name: string; id: string | null }[]) => {
    const m = new Map<string, Set<string>>();
    for (const r of rows) {
      if (!r.id) continue;
      const k = normalizeName(r.name);
      m.set(k, (m.get(k) ?? new Set()).add(r.id));
    }
    return m;
  };
  const cat = byName(catalog.map((c) => ({ name: c.normalized_name ?? c.name, id: c.id })));
  const src = byName(source.map((s) => ({ name: s.name, id: s.product_id })));
  return items.map((i) => {
    if (i.productId) return { id: i.productId, custom: false };
    const k = normalizeName(i.name);
    const fromSource = src.get(k);
    if (fromSource?.size === 1) return { id: [...fromSource][0]!, custom: false };
    const fromCatalog = cat.get(k);
    if (!fromCatalog || fromCatalog.size === 0) return { id: null, custom: i.custom === true };
    if (fromCatalog.size > 1) throw new ProductMappingError(i.name);
    return { id: [...fromCatalog][0]!, custom: false };
  });
}
