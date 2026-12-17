import type { QueryClient } from "@tanstack/react-query";
import { persistQueryClient } from "@tanstack/react-query-persist-client";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import { get, set, del } from "idb-keyval";
import { savePagesForOffline, startOfflineSync } from "@/lib/offline-sync";
import { readEntryEnv, shouldEnterPos } from "@/lib/pos-entry";

const SW_URL = "/sw.js";

function swRefused() {
  if (!import.meta.env.PROD) return true;
  try { if (window.self !== window.top) return true; } catch { return true; }
  const h = window.location.hostname.toLowerCase();
  if (/^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+\.(?:lovable\.app|gpt-eng\.com|gptengineer\.run)$/.test(h)) return true;
  if (/^project--.+-dev\.(?:lovable\.app|gpt-eng\.com|gptengineer\.run)$/.test(h)) return true;
  if (/(^|\.)lovableproject(-dev)?\.com$/.test(h)) return true;
  if (h === "beta.lovable.dev" || h.endsWith(".beta.lovable.dev")) return true;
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

/** Client-only: keeps a device copy of loaded data, starts outbox sync and the offline app cache. */
export function bootOffline(queryClient: QueryClient) {
  const persister = createAsyncStoragePersister({
    storage: { getItem: (k) => get(k), setItem: (k, v) => set(k, v), removeItem: (k) => del(k) },
    key: "hbpos-query-cache",
    throttleTime: 2000,
  });
  const [unsub, restored] = persistQueryClient({ queryClient, persister, maxAge: 1000 * 60 * 60 * 24 * 30, buster: "v1" });
  // Sync only after the device copy is back in memory; otherwise the restored (older) lists
  // would replace the fresh ones and a just-synced bill would stay missing from them.
  let stop = () => {};
  let ended = false;
  void restored.catch(() => {}).then(() => { if (!ended) stop = startOfflineSync(queryClient); });
  void registerSw();
  return () => { ended = true; unsub(); stop(); };
}
