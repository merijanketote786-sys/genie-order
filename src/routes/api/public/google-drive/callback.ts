import { createFileRoute } from "@tanstack/react-router";
import { finishConnect } from "@/lib/drive-backup.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

// Google returns the browser here after the shop's admin allows the Drive backup. The signed `state` says which firm asked.
export const Route = createFileRoute("/api/public/google-drive/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => new Response(null, {
        status: 302,
        headers: { Location: await finishConnect(new URL(request.url).searchParams, { admin: supabaseAdmin }), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
      }),
    },
  },
});
