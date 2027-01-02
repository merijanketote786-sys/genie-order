import { createFileRoute } from "@tanstack/react-router";

/**
 * Status updates from a courier connected by API (Shipments > Courier CRM > Couriers > Other courier).
 * URL: /api/public/courier/<token>. Every message must carry the signature declared in that courier's setup.
 */
export const Route = createFileRoute("/api/public/courier/$token")({
  server: {
    handlers: {
      GET: async () => Response.json({ ok: true, service: "HB POS courier webhook" }),
      POST: async ({ request, params }) => {
        const token = String(params.token ?? "");
        if (!/^[a-f0-9]{32,80}$/.test(token)) return new Response("Not found", { status: 404 });
        const raw = await request.text();
        if (raw.length > 256_000) return new Response("Too large", { status: 413 });
        const core = await import("@/lib/courier-core.server");
        const a = await core.admin();
        const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("webhook_token", token).eq("courier", "custom").maybeSingle();
        if (!acc || !acc.is_active || !acc.config?.webhook?.enabled) return new Response("Not found", { status: 404 });
        let ok = false;
        try { const { adapter, ctx } = await core.openAccount(a, acc); ok = await adapter.verifyWebhook(ctx, raw, request.headers); }
        catch { return new Response("Courier account needs attention", { status: 503 }); }
        if (!ok) return new Response("Invalid signature", { status: 401 });
        let body: unknown;
        try { body = JSON.parse(raw); } catch { return new Response("Invalid JSON", { status: 400 }); }

        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
        const key = `${acc.id}:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
        const { data: ev, error } = await a.from("pos_courier_events").insert({ workspace_id: acc.workspace_id, source: "custom", payload: body, dedupe_key: key }).select("id").single();
        if (error?.code === "23505") return Response.json({ ok: true, duplicate: true });
        if (error) return new Response("Storage error", { status: 500 });

        const { getPath } = await import("@/lib/courier-config");
        const at = (path: string | undefined) => { const v = path ? getPath(body, path) : undefined; return v === null || v === undefined || typeof v === "object" ? "" : String(v).trim().slice(0, 120); };
        const tracking = at(acc.config.webhook.trackingPath), status = at(acc.config.webhook.statusPath);
        const { data: s } = tracking ? await a.from("pos_shipments").select("*").eq("workspace_id", acc.workspace_id).eq("account_id", acc.id).eq("tracking_number", tracking).neq("status", "cancelled").order("created_at", { ascending: false }).limit(1).maybeSingle() : { data: null };
        if (s && status) await core.applyTracking(a, s, "custom", { detail: status }, acc.label, "webhook");
        await a.from("pos_courier_events").update({ shipment_id: s?.id ?? null, result: !tracking ? "no tracking number" : !s ? `parcel ${tracking} not found` : status || "no status" }).eq("id", ev.id);
        return Response.json({ ok: true, matched: !!s });
      },
    },
  },
});
