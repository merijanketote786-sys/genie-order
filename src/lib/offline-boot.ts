import type { QueryClient } from "@tanstack/react-query";
import { persistQueryClient } from "@tanstack/react-query-persist-client";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import { get, set, del } from "idb-keyval";
import { clearCacheFor, createCacheScope, LEGACY_CACHE_KEY } from "@/lib/query-cache-scope";
import { savePagesForOffline, startOfflineSync } from "@/lib/offline-sync";
import { TEST_SITE } from "@/lib/test-site";
import { readEntryEnv, shouldEnterPos } from "@/lib/pos-entry";

const SW_URL = "/sw.js";

function swRefused() {
  if (!import.meta.env.PROD || TEST_SITE) return true; // the test website must always show the newest build
  try { if (window.self !== window.top) return true; } catch { return true; }
  if (new URLSearchParams(window.location.search).get("sw") === "off") return true;
  return false;
}

async function registerSw() {
  if (!("serviceWorker" in navigator)) return;
  if (swRefused()) {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.filter((r) => r.active?.scriptURL.endsWith(SW_URL)).map((r) => r.unregister()));
    return;
  }
  try {
    await navigator.serviceWorker.register(SW_URL, { scope: "/" });
    await navigator.serviceWorker.ready;
    // The apps and returning users must open with no internet from the very next launch:
    // keep the opening pages on the device. A first-time visitor reading the home page is left alone.
    if (window.location.pathname !== "/" || shouldEnterPos(readEntryEnv())) {
      await savePagesForOffline(["/", "/auth", "/pos-dashboard", "/pos"]);
    }
  } catch { /* ignore */ }
}

/** Client-only: keeps a device copy of loaded data (one per signed-in user), starts outbox sync and the offline app cache. */
export function bootOffline(queryClient: QueryClient) {
  const scope = createCacheScope({
    clearMemory: (next) => clearCacheFor(queryClient, next),
    persist: (key) => {
      const persister = createAsyncStoragePersister({
        storage: { getItem: (k) => get(k), setItem: (k, v) => set(k, v), removeItem: (k) => del(k) },
        key,
        throttleTime: 2000,
      });
      const [unsub, restored] = persistQueryClient({ queryClient, persister, maxAge: 1000 * 60 * 60 * 24 * 30, buster: "v1" });
      return { stop: unsub, restored };
    },
  });
  // The old single, unscoped copy may hold another person's data: it is only a cache, so it is removed (the outbox is never touched).
  void del(LEGACY_CACHE_KEY).catch(() => {});
  // Sync only after the device copy is back in memory; otherwise the restored (older) lists
  // would replace the fresh ones and a just-synced bill would stay missing from them.
  let stop = () => {};
  let ended = false;
  let unsubAuth = () => {};
  void (async () => {
    const { supabase } = await import("@/integrations/supabase/client");
    const { storedOfflineUser } = await import("@/lib/offline-sync");
    if (ended) return;
    // Sign-out or a different person signing in: their data must not be shown or restored for someone else.
    // Listen first, so a sign-out while the saved copy is loading is never missed.
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") void scope.bind(null);
      else if (session?.user?.id) void scope.bind(session.user.id);
    });
    unsubAuth = () => data.subscription.unsubscribe();
    // The sign-in saved on this device is known at once; asking for the session can wait seconds on a token refresh.
    let uid: string | null = storedOfflineUser()?.id ?? null;
    if (!uid) { try { uid = (await supabase.auth.getSession()).data.session?.user?.id ?? null; } catch { /* offline */ } }
    if (ended) return;
    if (uid) await scope.bind(uid).catch(() => {});
    if (ended) return;
    stop = startOfflineSync(queryClient);
  })();
  void registerSw();
  return () => { ended = true; unsubAuth(); scope.release(); stop(); };
}
