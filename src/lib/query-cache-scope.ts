/**
 * H4: the saved copy of the query cache (lists kept for offline search) belongs to ONE user.
 * Each user has their own key, so another person signing in on the same device can never restore it.
 * Pure logic with injected helpers, so it is unit-tested; offline-boot.ts wires the real persister.
 */
export const CACHE_PREFIX = "hbpos-query-cache";
export const LEGACY_CACHE_KEY = "hbpos-query-cache";
export const cacheKeyFor = (userId: string) => `${CACHE_PREFIX}:${userId}`;

export type Persistence = { stop(): void; restored: Promise<unknown> };

export function createCacheScope(d: {
  /** Empties the in-memory cache (never touches the outbox). */
  clearMemory(): void;
  /** Starts saving/restoring the cache under this key. */
  persist(key: string): Persistence;
  onRestored?(userId: string): void;
}) {
  let current: string | null = null;
  let active: Persistence | null = null;
  return {
    get user() { return current; },
    /** Call with the signed-in user id, or null when signed out. Same user = nothing happens. */
    bind(userId: string | null): Promise<unknown> {
      if (userId === current) return Promise.resolve();
      active?.stop();          // stop writing first, so clearing memory cannot overwrite the previous user's saved copy
      active = null;
      d.clearMemory();         // the next user never sees the previous user's data in memory
      current = userId;
      if (!userId) return Promise.resolve();
      active = d.persist(cacheKeyFor(userId));
      return active.restored.then(() => d.onRestored?.(userId), () => d.onRestored?.(userId));
    },
    /** Stops saving without touching memory (the page is going away). */
    release() { active?.stop(); active = null; current = null; },
  };
}

/** Removes every user's saved copy (used when switching firm: the next screen must be rebuilt from the server). Cache only, never the outbox. */
export async function clearAllSavedCaches(kv: { keys(): Promise<string[]>; del(k: string): Promise<void> }) {
  for (const k of await kv.keys()) if (k === LEGACY_CACHE_KEY || k.startsWith(CACHE_PREFIX + ":")) await kv.del(k);
}
