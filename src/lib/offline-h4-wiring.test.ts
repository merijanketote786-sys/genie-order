import "fake-indexeddb/auto";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { clearCacheFor, createCacheScope, cacheKeyFor, clearAllSavedCaches, CACHE_PREFIX, LEGACY_CACHE_KEY } from "./query-cache-scope";
import { createStore, set as idbSet, get as idbGet, keys as idbKeys, del as idbDel } from "idb-keyval";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

describe("H4 query cache isolation", () => {
  function scope() {
    const log: string[] = [];
    const persisted: Record<string, string> = {};
    let memory = "";
    const s = createCacheScope({
      clearMemory: () => { memory = ""; log.push("clear"); },
      persist: (key) => { log.push(`persist:${key}`); memory = persisted[key] ?? ""; return { stop: () => log.push(`stop:${key}`), restored: Promise.resolve() }; },
    });
    return { s, log, persisted, get memory() { return memory; }, set memory(v: string) { memory = v; } };
  }
  test("each user has their own key; user B never restores user A's copy", async () => {
    const t = scope();
    await t.s.bind("A");
    t.memory = "A's customers"; t.persisted[cacheKeyFor("A")] = "A's customers";
    await t.s.bind(null);                                   // sign-out
    assert.equal(t.memory, "");                             // nothing left in memory
    await t.s.bind("B");
    assert.equal(t.memory, "");                             // B restored B's (empty) copy, not A's
    assert.notEqual(cacheKeyFor("A"), cacheKeyFor("B"));
    assert.ok(t.log.indexOf("stop:" + cacheKeyFor("A")) < t.log.lastIndexOf("clear")); // stopped writing BEFORE clearing, so A's saved copy is not overwritten
    await t.s.bind("A");
    assert.equal(t.memory, "A's customers");                // the same user still gets their own copy back
  });
  test("opening the app does not throw away the screen's own running requests", async () => {
    const t = scope();
    await t.s.bind("A");
    assert.equal(t.log.includes("clear"), false);           // clearing here left the screen on "Loading…" for a minute
  });
  test("a different user after release() still starts with empty memory", async () => {
    const t = scope();
    await t.s.bind("A");
    t.s.release();
    await t.s.bind("B");
    assert.equal(t.log.filter((x) => x === "clear").length, 1);
  });
  test("someone else signing in without a sign-out: open screens lose the old data and ask again", async () => {
    const qc = new QueryClient();
    let who = "A";
    const obs = new QueryObserver(qc, { queryKey: ["x"], queryFn: async () => who });
    const off = obs.subscribe(() => {});
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(obs.getCurrentResult().data, "A");
    who = "B";
    clearCacheFor(qc, "B");
    assert.equal(obs.getCurrentResult().data, undefined);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(obs.getCurrentResult().data, "B");
    off(); qc.clear();
  });
  test("the same user signing in again changes nothing", async () => {
    const t = scope();
    await t.s.bind("A");
    const n = t.log.length;
    await t.s.bind("A");
    assert.equal(t.log.length, n);
  });
  test("firm switch clears every saved copy but never the outbox", async () => {
    const out = createStore(`cache-${Math.random()}`, "kv");
    await idbSet(LEGACY_CACHE_KEY, "old", out);
    await idbSet(cacheKeyFor("A"), "a", out);
    await idbSet(cacheKeyFor("B"), "b", out);
    await idbSet("rec:keep-me", { outbox: true }, out);
    await idbSet("leg:keep-me", { legacy: true }, out);
    await clearAllSavedCaches({ keys: async () => (await idbKeys(out)).map(String), del: (k) => idbDel(k, out) });
    assert.deepEqual((await idbKeys(out)).map(String).sort(), ["leg:keep-me", "rec:keep-me"]);
    assert.equal(await idbGet("rec:keep-me", out) !== undefined, true);
    assert.ok(CACHE_PREFIX.length > 0);
  });
  test("offline-boot is wired to the per-user scope and drops the old unscoped copy", () => {
    const src = read("src/lib/offline-boot.ts");
    assert.match(src, /createCacheScope/);
    assert.match(src, /scope\.bind\(null\)/);                              // sign-out
    assert.match(src, /del\(LEGACY_CACHE_KEY\)/);
    assert.equal(/"hbpos-query-cache"/.test(src), false);                  // no hard-coded shared key left
    assert.match(read("src/components/firm-switcher.tsx"), /clearAllSavedCaches/);
  });
});

describe("H4 non-idempotent operations are not queueable offline", () => {
  const reg = read("src/lib/offline-registry.ts");
  const listed = (name: string) => new RegExp(`\\[\\s*(?:\\w+\\.)?${name}\\s*,`).test(reg);
  test("only the replay-safe set is on the list", () => {
    for (const ok of ["savePosDoc", "savePurchase", "savePurchaseOrder", "saveSalesReturn", "saveUnlinkedSalesReturn", "saveFixedAsset", "saveDayAttendance", "payLabour", "saveMyLabelSettings"]) assert.ok(listed(ok), `${ok} should be queueable`);
  });
  test("financial, stock and master-data mutations without server-side idempotency are NOT on the list", () => {
    const disabled = ["partyPayment", "receiveSalePayment", "saveExpense", "cancelExpense", "saveCashEntry", "cancelCashEntry", "saveCustomerAccount", "saveCashCount",
      "adjustStock", "bulkUpdateProducts", "updateProductDetails", "createPosProduct", "saveProductPrices", "saveProductPricesBulk",
      "saveParty", "saveSupplier", "saveOrder", "saveInvoice", "setInvoiceStatus", "closePosDoc", "saveLabour"];
    for (const fn of disabled) assert.equal(listed(fn), false, `${fn} must not be queueable`);
  });
  test("typed kinds are queued only by runOrQueue, raw ones only by offlineFetch", () => {
    assert.match(reg, /mode: "typed"|"typed"/);
    const q = read("src/lib/offline-queue.ts");
    assert.match(q, /mode === "typed"\) throw new TypeError/);
  });
});

describe("H4 wiring (source checks for the parts that need a browser)", () => {
  const sync = read("src/lib/offline-sync.ts");
  test("replay sends the expected identity and the exact stored store (never 'default'), and never queues", () => {
    for (const h of ["x-pos-replay", "x-pos-expect-user", "x-pos-expect-ws", "x-pos-expect-store"]) assert.match(sync, new RegExp(h));
    assert.match(sync, /headers\.set\("x-pos-store", ctx\.store\)/);
    assert.match(sync, /headers\.set\("x-pos-expect-store", ctx\.store\)/);
    assert.equal(/"default"/.test(sync.slice(sync.indexOf("function replayFetch"), sync.indexOf("async function send"))), false);
    assert.equal(/"default"/.test(read("src/lib/replay-identity.ts").replace(/"default store"/g, "")), false);
    assert.match(sync, /fetch: f/);                                        // the replay transport is the call-site fetch
  });
  test("runOrQueue gives every typed save a clientRef BEFORE the first attempt", () => {
    assert.match(sync, /const withRef = \{ \.\.\.data, clientRef: isUuid\(data\.clientRef\)/);
  });
  test("the legacy array key is never deleted and never written except to remove PIN fields after a verified copy", () => {
    assert.equal(/del\(\s*LEGACY_KEY/.test(sync + read("src/lib/offline-outbox-store.ts")), false);
    assert.match(read("src/lib/offline-outbox-store.ts"), /never deleted by H4/);
  });
  test("the server identity middleware is registered globally", () => {
    assert.match(read("src/start.ts"), /enforceReplayIdentity/);
    assert.match(read("src/lib/replay-identity.middleware.ts"), /verifyReplayIdentity/);
  });
  test("14. Electron: the desktop app still loads the published site and nothing clears its storage; the offline build keeps a single local identity", () => {
    const main = read("electron/main.cjs");
    assert.match(main, /loadURL\(SITE\)/);
    assert.equal(/clearStorageData|clearCache|session\.defaultSession\.clear/.test(main), false);
    assert.match(sync, /OFFLINE_BUILD/);
    assert.match(sync, /"offline-local"/);
    assert.match(read("src/offline/supabase-client.ts"), /getSession: \(\) => ok\(\{ session \}\)/);
  });
  test("sign-out does not delete the outbox and warns about unsent entries", () => {
    const so = read("src/components/sign-out-button.tsx");
    assert.match(so, /ownPendingCount/);
    assert.equal(/removeOutboxItem|del\(/.test(so), false);
  });
  test("firm switching counts only the signed-in user's own entries", () => {
    assert.match(read("src/components/firm-switcher.tsx"), /ownPendingCount\(\)\) > 0/);
  });
});
