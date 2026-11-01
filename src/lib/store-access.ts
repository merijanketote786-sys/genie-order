/** Per-user store access: null = every store (also stores added later). */
export type StoreAccess = { storeIds: string[] | null; defaultStoreId: string | null };

/** Turn one store on/off for a user. Keeps at least one store on and drops a default that loses access. */
export function toggleStoreAccess(allStoreIds: string[], current: StoreAccess, storeId: string): StoreAccess | { error: string } {
  const cur = current.storeIds ?? allStoreIds;
  const next = cur.includes(storeId) ? cur.filter((x) => x !== storeId) : [...cur, storeId];
  if (!next.length) return { error: "Keep at least one store on for this user." };
  const allOn = allStoreIds.every((id) => next.includes(id));
  const def = current.defaultStoreId && next.includes(current.defaultStoreId) ? current.defaultStoreId : null;
  return { storeIds: allOn ? null : next, defaultStoreId: def };
}
