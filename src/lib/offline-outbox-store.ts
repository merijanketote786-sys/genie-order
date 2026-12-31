/**
 * H4: the on-device outbox. One IndexedDB entry PER RECORD (key "rec:<id>"), so queuing a bill and syncing another can never
 * overwrite each other (the old design stored one array under one key and rewrote all of it on every change).
 *
 * Old (untagged) entries live in the legacy key `pos-outbox-v1` of idb-keyval's default store. They are COPIED here as
 * quarantined "leg:<id>" envelopes and the old key is never deleted. A legacy entry has no owner, so it is never replayed.
 */
import { createStore, get as idbGet, set as idbSet, promisifyRequest, type UseStore } from "idb-keyval";
import {
  applyPatch, legacyId, scrubSecrets, validOwner, type LegacyEnvelope, type OutboxRecord, type RecordPatch,
} from "@/lib/offline-identity";

export const LEGACY_KEY = "pos-outbox-v1";
const REC = "rec:";
const LEG = "leg:";
const META_MIGRATION = "meta:legacy-migration";

/** The few storage operations the outbox needs. idbKV() is the real one; tests may also use memoryKV(). */
export interface KV {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  keys(): Promise<string[]>;
  /** Atomic read-modify-write of ONE existing key. fn returns the new value, or undefined to leave it alone. A missing key is never created. */
  patch(key: string, fn: (old: unknown) => unknown): Promise<boolean>;
  /** Writes only if the key does not exist yet (atomic). Returns true when it wrote. */
  setIfAbsent(key: string, value: unknown): Promise<boolean>;
}

export function idbKV(dbName = "hbpos-outbox", storeName = "records"): KV {
  const st: UseStore = createStore(dbName, storeName);
  return {
    get: (k) => st("readonly", (s) => promisifyRequest(s.get(k))),
    set: (k, v) => st("readwrite", (s) => { s.put(v, k); return promisifyRequest(s.transaction); }),
    del: (k) => st("readwrite", (s) => { s.delete(k); return promisifyRequest(s.transaction); }),
    keys: () => st("readonly", (s) => promisifyRequest(s.getAllKeys())).then((ks) => (ks as IDBValidKey[]).map(String)),
    patch: (k, fn) => st("readwrite", (s) => promisifyRequest(s.get(k)).then((old) => {
      if (old === undefined) return false;
      const next = fn(old);
      if (next === undefined) return false;
      s.put(next, k);
      return promisifyRequest(s.transaction).then(() => true);
    })),
    setIfAbsent: (k, v) => st("readwrite", (s) => promisifyRequest(s.get(k)).then((old) => {
      if (old !== undefined) return false;
      s.put(v, k);
      return promisifyRequest(s.transaction).then(() => true);
    })),
  };
}

export function memoryKV(): KV {
  const m = new Map<string, unknown>();
  const clone = (v: unknown) => (v === undefined ? v : structuredClone(v));
  return {
    get: async (k) => clone(m.get(k)),
    set: async (k, v) => { m.set(k, clone(v)); },
    del: async (k) => { m.delete(k); },
    keys: async () => [...m.keys()],
    patch: async (k, fn) => { if (!m.has(k)) return false; const n = fn(clone(m.get(k))); if (n === undefined) return false; m.set(k, clone(n)); return true; },
    setIfAbsent: async (k, v) => { if (m.has(k)) return false; m.set(k, clone(v)); return true; },
  };
}

export type OutboxStore = ReturnType<typeof createOutboxStore>;

export function createOutboxStore(kv: KV) {
  const isRec = (v: unknown): v is OutboxRecord => !!v && typeof v === "object" && (v as OutboxRecord).v === 2 && typeof (v as OutboxRecord).id === "string";
  return {
    /** Queues a record. Refuses to overwrite an existing one. */
    async add(rec: OutboxRecord): Promise<void> {
      if (!validOwner(rec.owner)) throw new Error("A queued entry needs a verified owner");
      if (!(await kv.setIfAbsent(REC + rec.id, rec))) throw new Error("Outbox entry already exists");
    },
    async list(): Promise<OutboxRecord[]> {
      const out: OutboxRecord[] = [];
      for (const k of await kv.keys()) {
        if (!k.startsWith(REC)) continue;
        const v = await kv.get(k);
        if (isRec(v)) out.push(v);
      }
      return out.sort((a, b) => (a.owner?.enqueuedAt ?? "").localeCompare(b.owner?.enqueuedAt ?? "") || a.id.localeCompare(b.id));
    },
    async get(id: string): Promise<OutboxRecord | null> {
      const v = await kv.get(REC + id);
      return isRec(v) ? v : null;
    },
    /** Updates only the mutable bookkeeping fields of ONE record, atomically. A record that was removed meanwhile is not brought back. */
    async patch(id: string, patch: RecordPatch): Promise<boolean> {
      return kv.patch(REC + id, (old) => (isRec(old) ? applyPatch(old, patch) : undefined));
    },
    /** Removes exactly this record. */
    async remove(id: string): Promise<void> { await kv.del(REC + id); },

    async legacyList(): Promise<LegacyEnvelope[]> {
      const out: LegacyEnvelope[] = [];
      for (const k of await kv.keys()) {
        if (!k.startsWith(LEG)) continue;
        const v = (await kv.get(k)) as LegacyEnvelope | undefined;
        if (v && v.kind === "legacy") out.push(v);
      }
      return out.sort((a, b) => a.id.localeCompare(b.id));
    },
    async legacyCount(): Promise<number> { return (await kv.keys()).filter((k) => k.startsWith(LEG)).length; },
    async migrationState(): Promise<{ done: boolean; count: number; at: string } | null> {
      return ((await kv.get(META_MIGRATION)) as { done: boolean; count: number; at: string } | undefined) ?? null;
    },

    /**
     * Copies the old untagged array into quarantine. Safe to run on every start and to interrupt at any point:
     *  - the old key is only read (and, after verification, rewritten without PIN fields; never deleted),
     *  - each copy has a deterministic key, so a re-run never duplicates,
     *  - the "done" marker is written only after every copy has been read back and compared.
     */
    async migrateLegacy(legacy: { read(): Promise<unknown>; write?(items: unknown[]): Promise<void> }, now: () => number = Date.now): Promise<{ copied: number; verified: boolean; total: number }> {
      const raw = await legacy.read();
      const items = Array.isArray(raw) ? raw : [];
      let copied = 0;
      const expected = new Map<string, unknown>();
      items.forEach((item, i) => {
        const id = legacyId(item, i);
        expected.set(id, scrubSecrets(item).value); // copy is the original minus any PIN/token field; nothing else is altered
      });
      for (const [id, original] of expected) {
        const env: LegacyEnvelope = { kind: "legacy", id, original, migratedAt: new Date(now()).toISOString() };
        if (await kv.setIfAbsent(LEG + id, env)) copied++;
      }
      let verified = true;
      for (const [id, original] of expected) {
        const got = (await kv.get(LEG + id)) as LegacyEnvelope | undefined;
        if (!got || JSON.stringify(got.original) !== JSON.stringify(original)) { verified = false; break; }
      }
      if (verified) {
        // Only now is it safe to take PIN/token fields off the old key (it is kept, as a backup, for ever).
        if (legacy.write && items.some((it) => scrubSecrets(it).removed > 0)) await legacy.write(items.map((it) => scrubSecrets(it).value));
        await kv.set(META_MIGRATION, { done: true, count: expected.size, at: new Date(now()).toISOString() });
      }
      return { copied, verified, total: expected.size };
    },
  };
}

/** The old array in idb-keyval's default store (never deleted by H4). */
export const idbLegacySource = {
  read: () => idbGet(LEGACY_KEY),
  write: (items: unknown[]) => idbSet(LEGACY_KEY, items),
};
