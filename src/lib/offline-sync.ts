/**
 * Offline outbox for POS writes (H4). When the device is offline, a save is stored on the device (IndexedDB), bound to the user,
 * firm and store that made it, and replayed through the same server function when internet returns - only for that same identity,
 * and only for actions the database can dedupe (see offline-registry.ts). Every typed save carries a clientRef, so a retry never posts twice.
 * The rules live in offline-queue.ts / offline-identity.ts; this file wires them to the browser, the session and the server functions.
 */
import { useEffect, useState } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { savePosDoc } from "@/lib/pos.functions";
import { savePurchase, savePurchaseOrder, saveSalesReturn, saveUnlinkedSalesReturn } from "@/lib/business.functions";
import { ALL_STORES_ID, getSelectedStoreId } from "@/lib/pos-store-client";
import { createLockRunner, createEngine, createOfflineFetch, type FlushResult, type TypedKind } from "@/lib/offline-queue";
import { createOutboxStore, idbKV, idbLegacySource, type OutboxStore } from "@/lib/offline-outbox-store";
import { isUuid, type HoldReason, type OutboxKind, type OutboxRecord, type StoreFacts } from "@/lib/offline-identity";

export type { OutboxKind };
export type OutboxItem = OutboxRecord;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fn = (a: { data: any; fetch?: typeof fetch }) => Promise<unknown>;
const FNS: Record<TypedKind, Fn> = {
  posDoc: savePosDoc as Fn,
  purchase: savePurchase as Fn,
  purchaseOrder: savePurchaseOrder as Fn,
  salesReturn: saveSalesReturn as Fn,
  unlinkedReturn: saveUnlinkedSalesReturn as Fn,
};

const EVT = "pos-outbox-change";
const IDENT_KEY = "hbpos-identity-v1";
const OFFLINE_BUILD = import.meta.env.VITE_OFFLINE === "1";
const OFFLINE_WS = "offline-local"; // the desktop offline build has one local user and one local firm
const OFFLINE_STORE = "offline-local-store"; // ...and one local store
let syncing = false;
let qc: QueryClient | null = null;

export function isOnline() {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}

export function isNetworkError(e: unknown) {
  if (!isOnline()) return true;
  const msg = e instanceof Error ? e.message : String(e ?? "");
  return /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(msg);
}

// ---------- Device prefix (offline bill numbers) ----------
const PREFIX_KEY = "pos-device-prefix";
const SEQ_KEY = "pos-device-seq";
export function getDevicePrefix(): string {
  if (typeof window === "undefined") return "";
  let p = localStorage.getItem(PREFIX_KEY);
  if (!p) {
    p = "D" + Math.random().toString(36).slice(2, 4).toUpperCase();
    localStorage.setItem(PREFIX_KEY, p);
  }
  return p;
}
export function setDevicePrefix(p: string) {
  const v = p.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  if (v) localStorage.setItem(PREFIX_KEY, v);
  window.dispatchEvent(new Event(EVT));
  return v;
}
export function nextOfflineNumber(): string {
  const seq = (Number(localStorage.getItem(SEQ_KEY)) || 0) + 1;
  localStorage.setItem(SEQ_KEY, String(seq));
  return `${getDevicePrefix()}-${String(seq).padStart(4, "0")}`;
}

// ---------- Identity (who is signed in, which firm) ----------
/** The signed-in user per the saved sign-in (works offline). Stamps new entries. */
async function localUserId(): Promise<string | null> {
  try {
    const { supabase } = await import("@/integrations/supabase/client");
    const { data } = await supabase.auth.getSession();
    if (data.session?.user?.id) return data.session.user.id;
  } catch { /* fall through to the saved sign-in */ }
  return storedOfflineUser()?.id ?? null;
}
/** The user of a LIVE session (null when signed out). Decides whether anything may be replayed. */
async function sessionUserId(): Promise<string | null> {
  try {
    const { supabase } = await import("@/integrations/supabase/client");
    const { data } = await supabase.auth.getSession();
    return data.session?.user?.id ?? null;
  } catch { return null; }
}
type IdentEntry = { workspaceId: string; defaultStoreId?: string | null; stores?: string[]; at: number };
function readIdentityCache(): Record<string, IdentEntry> {
  try { return JSON.parse(localStorage.getItem(IDENT_KEY) ?? "{}") ?? {}; } catch { return {}; }
}
function cachedWorkspace(userId: string): string | null {
  if (OFFLINE_BUILD) return OFFLINE_WS;
  const v = readIdentityCache()[userId]?.workspaceId;
  return typeof v === "string" && v ? v : null;
}
/** Names the signed-in user and firm for things kept only on this device; "" while either is unknown. */
export function deviceScope(): string {
  const id = storedOfflineUser()?.id;
  const ws = id ? cachedWorkspace(id) : null;
  return id && ws ? `${id}|${ws}` : "";
}
/** The user's server-confirmed default store and allowed stores, as last learned online. Null = never confirmed. */
function storeFacts(userId: string): StoreFacts | null {
  if (OFFLINE_BUILD) return { defaultStoreId: OFFLINE_STORE, stores: [OFFLINE_STORE] };
  const e = readIdentityCache()[userId];
  if (!e || !Array.isArray(e.stores)) return null;
  return { defaultStoreId: typeof e.defaultStoreId === "string" ? e.defaultStoreId : null, stores: e.stores.filter((s): s is string => typeof s === "string") };
}
function cacheIdentity(r: { userId: string; workspaceId: string; defaultStoreId: string | null; stores: string[] }) {
  try { localStorage.setItem(IDENT_KEY, JSON.stringify({ ...readIdentityCache(), [r.userId]: { workspaceId: r.workspaceId, defaultStoreId: r.defaultStoreId, stores: r.stores, at: Date.now() } })); } catch { /* storage unavailable */ }
}
async function liveIdentity(): Promise<{ userId: string; workspaceId: string }> {
  if (OFFLINE_BUILD) return { userId: (await sessionUserId()) ?? "", workspaceId: OFFLINE_WS };
  const { getMyIdentity } = await import("@/lib/identity.functions");
  const r = await getMyIdentity();
  cacheIdentity(r);
  return r;
}
/** Online + signed in: ask the server which firm this user is in and remember it on this device (needed before saving offline). */
export async function refreshIdentity(): Promise<{ userId: string; workspaceId: string } | null> {
  if (!isOnline()) return null;
  try { return (await sessionUserId()) ? await liveIdentity() : null; } catch { return null; }
}

// ---------- Replay transport ----------
/** A fetch for ONE replayed request: states the identity the entry expects, never queues anything. */
function replayFetch(ctx: { expectUser: string; expectWs: string; store: string }): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("x-pos-replay", "1");
    headers.set("x-pos-expect-user", ctx.expectUser);
    headers.set("x-pos-expect-ws", ctx.expectWs);
    // Always the exact store saved with the entry. Never a default, never the store selected at replay time.
    headers.set("x-pos-store", ctx.store);
    headers.set("x-pos-expect-store", ctx.store);
    return fetch(input, { ...init, headers });
  };
}

async function send(rec: OutboxRecord, ctx: { expectUser: string; expectWs: string; store: string; pin: string | null }) {
  const f = replayFetch(ctx);
  if (rec.kind === "raw" && rec.raw) {
    const { supabase } = await import("@/integrations/supabase/client");
    const { data } = await supabase.auth.getSession();
    const headers = new Headers(rec.raw.headers);
    if (data.session?.access_token) headers.set("authorization", `Bearer ${data.session.access_token}`);
    const res = await f(rec.raw.url, { method: "POST", body: rec.raw.body, headers });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      const m = t.match(/"message"\s*:\s*"([^"]{1,200})"/);
      throw new Error(m?.[1] ?? `Server rejected this entry (${res.status})`);
    }
    return;
  }
  await FNS[rec.kind as TypedKind]({ data: ctx.pin ? { ...rec.data, managerPin: ctx.pin } : rec.data, fetch: f });
}

// ---------- The engine (created in the browser only) ----------
let _store: OutboxStore | null = null;
function outboxStore(): OutboxStore { return (_store ??= createOutboxStore(idbKV())); }
let _engine: ReturnType<typeof createEngine> | null = null;
function engine() {
  return (_engine ??= createEngine({
    store: outboxStore(),
    lock: createLockRunner(typeof navigator !== "undefined" ? (navigator as unknown as { locks?: never }).locks : undefined),
    now: () => Date.now(),
    isOnline,
    newId: () => crypto.randomUUID(),
    isNetworkError,
    localUserId, cachedWorkspace, storeFacts, sessionUserId, liveIdentity, send,
    changed: () => { if (typeof window !== "undefined") window.dispatchEvent(new Event(EVT)); },
    nextNumber: nextOfflineNumber,
  }));
}

/** The store the user has selected (a concrete id), or null = none selected. The engine resolves null to the confirmed default and refuses anything not allowed. */
function storeForQueue(): string | null {
  const id = getSelectedStoreId();
  if (id === ALL_STORES_ID) throw new Error("Select a specific store before saving offline");
  return isUuid(id) ? id : null;
}

// ---------- Run now, or queue when offline ----------
export type Queued = { queued: true; number: string };

export async function runOrQueue<T>(kind: TypedKind, data: Record<string, unknown>, opts: { label: string; numberField?: string }): Promise<T | Queued> {
  // The server dedupes on this reference, so it must exist BEFORE the first attempt: a retry after a lost answer can then never post twice.
  const withRef = { ...data, clientRef: isUuid(data.clientRef) ? data.clientRef : crypto.randomUUID() };
  if (isOnline()) {
    try { return (await FNS[kind]({ data: withRef })) as T; } catch (e) { if (!isNetworkError(e)) throw e; }
  }
  const q = await engine().enqueueTyped(kind, withRef, { label: opts.label, numberField: opts.numberField, storeId: storeForQueue() });
  return { queued: true, number: q.number };
}

export function isQueued(r: unknown): r is Queued {
  return !!r && typeof r === "object" && (r as Queued).queued === true;
}

/** Discards one of the signed-in user's OWN entries (never someone else's). */
export async function removeOutboxItem(id: string): Promise<boolean> {
  return engine().discardOwn(id, await localUserId());
}

/** The signed-in user's own entries. */
export async function readOutbox(): Promise<OutboxItem[]> {
  try { return (await engine().summary({ userId: await localUserId(), workspaceId: null })).own; } catch { return []; }
}

/** How many entries the signed-in user still has on this device (any firm). Other accounts' entries are not counted. */
export async function ownPendingCount(): Promise<number> {
  try { return await engine().ownPendingCount(await localUserId()); } catch { return 0; }
}

export async function flushOutbox(opts: { manual?: boolean; onlyId?: string } = {}): Promise<FlushResult> {
  if (syncing) return { sent: 0, failed: 0, held: 0, skipped: "busy" };
  syncing = true;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVT));
  let r: FlushResult = { sent: 0, failed: 0, held: 0 };
  try { r = await engine().flush(opts); }
  finally {
    syncing = false;
    if (typeof window !== "undefined") window.dispatchEvent(new Event(EVT));
    if (r.sent && qc) void qc.invalidateQueries();
  }
  return r;
}

/** A bill the server refused because it needs a manager (rate or discount): a manager types the PIN once, here, and the bill is retried now. */
export async function retryOutboxItemWithPin(id: string, pin: string): Promise<FlushResult> {
  if (!/^\d{4,8}$/.test(pin)) throw new Error("Enter the manager PIN (4 to 8 digits)");
  engine().vault.hold(id, pin); // memory only
  return flushOutbox({ manual: true, onlyId: id });
}

/** Call once on the client: copy old untagged entries into quarantine, then auto-sync on reconnect and every 60s. */
export function startOfflineSync(queryClient: QueryClient) {
  qc = queryClient;
  void outboxStore().migrateLegacy(idbLegacySource).then(() => window.dispatchEvent(new Event(EVT))).catch(() => { /* retried on the next start */ });
  const run = () => { void refreshIdentity().finally(() => { void flushOutbox(); }); };
  // Right after reconnecting the link is often not usable yet, so try again shortly instead of waiting a minute.
  const timers: number[] = [];
  const onOnline = () => { run(); timers.push(window.setTimeout(run, 5_000), window.setTimeout(run, 20_000)); };
  window.addEventListener("online", onOnline);
  const t = window.setInterval(run, 60_000);
  run();
  return () => { window.removeEventListener("online", onOnline); window.clearInterval(t); timers.forEach((x) => window.clearTimeout(x)); };
}

export type OutboxView = {
  online: boolean; syncing: boolean; prefix: string;
  /** Only the signed-in user's own entries. */
  items: OutboxItem[];
  /** Why an own entry is held right now (other firm, no session...). */
  holds: Record<string, HoldReason>;
  /** Entries of other accounts on this device: a count only. */
  otherAccounts: number;
  /** Old untagged entries kept in quarantine: a count only. */
  legacy: number;
  /** false = this browser cannot run the cross-tab lock, so automatic sync is off. */
  syncAvailable: boolean;
};

export function useOutboxStatus(): OutboxView {
  const [s, setS] = useState<OutboxView>({ online: true, syncing: false, items: [], holds: {}, otherAccounts: 0, legacy: 0, prefix: "", syncAvailable: true });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      let view: Partial<OutboxView> = {};
      try {
        const userId = await localUserId();
        const sum = await engine().summary({ userId, workspaceId: userId ? cachedWorkspace(userId) : null });
        view = { items: sum.own, holds: Object.fromEntries(sum.holds), otherAccounts: sum.otherAccounts, legacy: sum.legacy };
      } catch { view = { items: [], holds: {}, otherAccounts: 0, legacy: 0 }; }
      if (alive) setS((p) => ({ ...p, ...view, online: isOnline(), syncing, prefix: getDevicePrefix(), syncAvailable: typeof navigator !== "undefined" && !!(navigator as unknown as { locks?: unknown }).locks } as OutboxView));
    };
    void load();
    window.addEventListener(EVT, load);
    window.addEventListener("online", load);
    window.addEventListener("offline", load);
    return () => { alive = false; window.removeEventListener(EVT, load); window.removeEventListener("online", load); window.removeEventListener("offline", load); };
  }, []);
  return s;
}

/**
 * Old untagged entries, exactly as they were saved (only PIN / token fields removed). The caller MUST have asked the person to confirm:
 * the file holds customers' names, phones and bills. Nothing is deleted or replayed by exporting.
 */
export async function exportLegacyEntries(): Promise<{ filename: string; json: string; count: number }> {
  const list = await outboxStore().legacyList();
  const json = JSON.stringify({ kind: "hbpos-legacy-outbox-export", exportedAt: new Date().toISOString(), count: list.length, entries: list.map((e) => e.original) }, null, 2);
  return { filename: `hbpos-legacy-offline-entries-${new Date().toISOString().slice(0, 10)}.json`, json, count: list.length };
}

// ---------- Offline sign-in ----------
/** Last signed-in user saved on this device (used only when there is no internet). */
export function storedOfflineUser(): { id: string; email?: string } | null {
  if (typeof window === "undefined") return null;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? "";
      if (!/^sb-.*-auth-token$/.test(k)) continue;
      const v = JSON.parse(localStorage.getItem(k) ?? "null");
      const u = v?.user ?? v?.currentSession?.user;
      if (u?.id) return u;
    }
  } catch { /* ignore */ }
  return null;
}

/** Offline search: filter an already-downloaded full list instead of asking the server. */
export function offlineFilter<T extends Record<string, unknown>>(rows: T[] | undefined, q: string, fields: (keyof T)[]) {
  const t = q.trim().toLowerCase();
  const digits = t.replace(/\D/g, "");
  if (!rows) return [];
  if (!t) return rows;
  return rows.filter((r) => fields.some((f) => {
    const v = String(r[f] ?? "").toLowerCase();
    return v.includes(t) || (digits.length >= 3 && v.replace(/\D/g, "").includes(digits));
  }));
}

let lastWarm = 0;
let warmTimer: ReturnType<typeof setTimeout> | null = null;
const WARM_KEY = "hbpos-offline-warm-at";
const WARM_EVERY_MS = 10 * 60_000;
const readWarm = () => { try { return Number(localStorage.getItem(WARM_KEY)) || 0; } catch { return 0; } };

/**
 * While online, download full lists so search keeps working without internet.
 * Runs only after the page has finished opening (idle time) so it never slows page loads,
 * and at most every 10 minutes per device, even across reloads.
 */
export function warmOfflineData(queryClient: QueryClient) {
  if (warmTimer || !isOnline()) return;
  if (Date.now() - Math.max(lastWarm, readWarm()) < WARM_EVERY_MS) return;
  warmTimer = setTimeout(() => {
    const run = () => { warmTimer = null; void doWarmOfflineData(queryClient); };
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(run, { timeout: 10_000 }); else run();
  }, 8_000);
}

async function doWarmOfflineData(queryClient: QueryClient) {
  if (!isOnline() || Date.now() - Math.max(lastWarm, readWarm()) < WARM_EVERY_MS) return;
  lastWarm = Date.now();
  try { localStorage.setItem(WARM_KEY, String(lastWarm)); } catch { /* storage unavailable */ }
  const [{ listCustomers }, { getProducts }, biz] = await Promise.all([
    import("@/lib/records.functions"), import("@/lib/products.functions"), import("@/lib/business.functions"),
  ]);
  const opt = { staleTime: 5 * 60_000 };
  // Two small batches instead of six parallel downloads, so the user's own screen requests stay fast.
  await Promise.allSettled([
    queryClient.prefetchQuery({ queryKey: ["pos-products"], queryFn: () => getProducts({ data: { scope: "pos" } }), ...opt }),
    queryClient.prefetchQuery({ queryKey: ["pos-customers", ""], queryFn: () => listCustomers({ data: { posOnly: true } }), ...opt }),
    queryClient.prefetchQuery({ queryKey: ["suppliers"], queryFn: () => biz.listSuppliers(), ...opt }),
  ]);
  await Promise.allSettled([
    queryClient.prefetchQuery({ queryKey: ["customer-picker", ""], queryFn: () => listCustomers({ data: {} }), ...opt }),
    import("@/lib/inventory.functions").then((m) => queryClient.prefetchQuery({ queryKey: ["inventory"], queryFn: () => m.listInventory(), ...opt })),
    queryClient.prefetchQuery({ queryKey: ["products-lite"], queryFn: () => biz.listProductsLite(), ...opt }),
  ]);
  // Main screens ko offline kholne ke liye pehle se save kar lo (sirf live site par service worker hota hai).
  await savePagesForOffline(["/pos", "/quick-pos", "/pos-dashboard", "/purchases", "/returns", "/pos-labels", "/auth", "/"]);
}

/** The cache the service worker reads pages from when there is no internet. */
export const pagesCacheName = (scope: string) => `workbox-runtime-${scope}`;

/**
 * Saves fresh copies of these pages on the device so they open without internet.
 * Does nothing where the offline worker is not installed (preview, dev) or when offline.
 */
export async function savePagesForOffline(paths: string[]) {
  try {
    if (!isOnline() || !("caches" in window) || !("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration("/");
    if (!reg?.active) return;
    const c = await caches.open(pagesCacheName(reg.scope));
    await Promise.allSettled(paths.map((u) => c.add(u)));
  } catch { /* ignore */ }
}

// ---------- Offline-capable fetch for server calls ----------
/** Custom fetch for server calls: when a call fails for lack of internet, only allow-listed, replay-safe saves are stored (see offline-registry.ts). */
export const offlineFetch: typeof fetch = async (input, init) => {
  const canQueue = (init?.method ?? "GET").toUpperCase() === "POST" && typeof init?.body === "string";
  let failure: unknown = null;
  if (!canQueue || isOnline()) {
    try { return await fetch(input, init); } catch (e) { if (!canQueue || !isNetworkError(e)) throw e; failure = e; }
  }
  // Only reached when a save could not be sent for lack of internet.
  const { queueLabelFor, queueModeFor } = await import("@/lib/offline-registry");
  const f = createOfflineFetch({
    fetch: () => Promise.reject(failure ?? new TypeError("Failed to fetch")),
    isOnline, isNetworkError,
    modeFor: queueModeFor, labelFor: queueLabelFor,
    engine: engine(),
    storeFromHeaders: (h) => { const v = h.get("x-pos-store"); return isUuid(v) ? v : null; }, // null = none chosen; the engine resolves the confirmed default
    onQueued: (label, number) => { void import("sonner").then(({ toast }) => toast.info(`No internet — ${label} ${number} saved on this device. It will sync automatically.`)); },
  });
  return f(input, init);
};
