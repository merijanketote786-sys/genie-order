/**
 * A manager PIN typed to unlock a custom rate or discount travels with the bill so the server can check it.
 * It must never be written to disk: the offline outbox (IndexedDB) keeps the bill WITHOUT it, and the PIN
 * lives only in this tab's memory until the bill has been tried once. No imports, so it is testable on its own.
 */
export const PIN_KEY = "managerPin";

/** Splits a save request into what may be stored and the PIN that may not. */
export function splitPin<T extends Record<string, unknown>>(data: T): { safe: Omit<T, "managerPin">; pin: string | null } {
  const { [PIN_KEY]: raw, ...safe } = data;
  const pin = typeof raw === "string" && raw.trim() ? raw.trim() : null;
  return { safe: safe as Omit<T, "managerPin">, pin };
}

/** Removes any PIN from outbox entries (also cleans entries written by an older build). */
export function scrubPins<T extends { data: Record<string, unknown> }>(items: T[]): { items: T[]; changed: boolean } {
  let changed = false;
  const out = items.map((i) => {
    if (!i.data || !(PIN_KEY in i.data)) return i;
    changed = true;
    return { ...i, data: splitPin(i.data).safe } as T;
  });
  return { items: out, changed };
}

/** In-memory PIN holder for queued bills. Never serialised. */
export function createPinVault() {
  const m = new Map<string, string>();
  return {
    hold: (id: string, pin: string | null) => { if (pin) m.set(id, pin); },
    take: (id: string) => m.get(id) ?? null,
    drop: (id: string) => { m.delete(id); },
    size: () => m.size,
  };
}
