import { definePlugin } from "nitro";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { runDueBackup } from "@/lib/drive-backup.server";
import { trackDue } from "@/lib/courier-core.server";
import { applyEnvFallback } from "@/lib/env-fallback";

/** Cloudflare's timer (crons in vite.config.ts) wakes the app: one due Google Drive backup, or else a few courier parcels are refreshed. */
export default definePlugin((app) => {
  app.hooks.hook("cloudflare:scheduled" as never, (async () => {
    applyEnvFallback();
    // A backup needs the whole time of this wake-up, so parcels wait for the next one (10 minutes later).
    if (await runDueBackup({ admin: supabaseAdmin })) return;
    try { await trackDue(supabaseAdmin); } catch (e) { console.error("courier tracking: timer run failed", e instanceof Error ? e.message : e); }
  }) as never);
});
