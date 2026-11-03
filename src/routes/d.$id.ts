import { createFileRoute } from "@tanstack/react-router";
import { SHARE_ID_RE } from "@/lib/whatsapp-link";

// Short PDF link sent in WhatsApp messages: /d/<random id> → the bill PDF.
// The id is 144-bit random; it is the only way to reach the file, nothing can be listed or guessed.
const notFound = () =>
  new Response(
    `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Document not available</title></head><body style="font-family:system-ui,sans-serif;padding:32px;text-align:center;color:#243B53"><h2>Document not available</h2><p>This link is invalid or has been removed. Please ask the sender for a new one.</p></body></html>`,
    { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );

// The PDF is served from this app's own address (not a redirect to the storage host), so the customer
// sees the HB POS link in the browser bar and the file opens inline as a proper PDF.
export const Route = createFileRoute("/d/$id")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const id = String(params.id ?? "");
        if (!SHARE_ID_RE.test(id)) return notFound();
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data, error } = await supabaseAdmin.storage.from("shared-docs").download(`${id}.pdf`);
        if (error || !data) return notFound();
        return new Response(data.stream(), {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `inline; filename="document-${id.slice(0, 6)}.pdf"`,
            "Cache-Control": "private, max-age=300",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
          },
        });
      },
    },
  },
});
