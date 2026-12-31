import { definePlugin } from "nitro";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { runDueBackup } from "@/lib/drive-backup.server";
import { applyEnvFallback } from "@/lib/env-fallback";

/** Cloudflare's timer (crons in vite.config.ts) wakes the app; it makes one due Google Drive backup, if there is one. */
export default definePlugin((app) => {
  app.hooks.hook("cloudflare:scheduled" as never, (async () => {
    applyEnvFallback();
    await runDueBackup({ admin: supabaseAdmin });
  }) as never);
});
