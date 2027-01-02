import { createFileRoute } from "@tanstack/react-router";

/**
 * ConfirmFlow webhook receiver.
 * URL: /api/public/confirmflow/<token>  (shown in Shipments > ConfirmFlow > Setup)
 * Optional: if a "Webhook secret" is saved, the request must carry header
 * X-Signature = hex HMAC-SHA256(secret, raw body).
 */
export const Route = createFileRoute("/api/public/confirmflow/$token")({
  server: {
    handlers: {
      GET: async () => Response.json({ ok: true, service: "HB POS ConfirmFlow webhook" }),
      POST: async ({ request, params }) => {
        const token = String(params.token ?? "");
        if (!/^[a-f0-9]{32,80}$/.test(token)) return new Response("Not found", { status: 404 });
        const raw = await request.text();
        if (raw.length > 256_000) return new Response("Too large", { status: 413 });

        const core = await import("@/lib/courier-core.server");
        const { hmacHex, safeEqual } = await import("@/lib/courier-booking.server");
        const { readConfirmFlowEvent } = await import("@/lib/confirmflow-webhook");
        const a = await core.admin();
        const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("webhook_token", token).eq("courier", "confirmflow").maybeSingle();
        if (!acc || !acc.is_active) return new Response("Not found", { status: 404 });

        let secret: string | undefined;
        try { const { credentialsFor } = await import("@/lib/courier-secrets.server"); secret = (await credentialsFor(a, acc))["webhookSecret"]; }
        catch { return new Response("Courier account needs attention", { status: 503 }); }
        if (secret) {
          const sig = (request.headers.get("x-signature") ?? request.headers.get("x-confirmflow-signature") ?? "").replace(/^sha256=/, "").toLowerCase();
          if (!sig || !safeEqual(sig, await hmacHex(secret, raw))) return new Response("Invalid signature", { status: 401 });
        }

        let body: any;
        try { body = JSON.parse(raw); } catch { return new Response("Invalid JSON", { status: 400 }); }
        if (!body || typeof body !== "object" || Array.isArray(body)) return new Response("Invalid JSON", { status: 400 });
        const p = body.data && typeof body.data === "object" ? { ...body, ...body.data } : body;

        const eventId = String(p.event_id ?? p.eventId ?? p.webhook_id ?? "").trim().slice(0, 120);
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
        const dedupeKey = `${acc.id}:${eventId || [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
        const { data: ev, error: evErr } = await a.from("pos_courier_events").insert({ workspace_id: acc.workspace_id, source: "confirmflow", payload: body, dedupe_key: dedupeKey }).select("id").single();
        if (evErr?.code === "23505") return Response.json({ ok: true, duplicate: true });
        if (evErr) return new Response("Storage error", { status: 500 });

        const e = readConfirmFlowEvent(body);
        const ws = acc.workspace_id as string;
        const done = async (result: string, matched: boolean, shipmentId: string | null = null) => {
          await a.from("pos_courier_events").update({ result: result.slice(0, 200), shipment_id: shipmentId }).eq("id", ev.id);
          return Response.json({ ok: true, matched });
        };
        if (!e.refs.length && !e.orderId) return done("no order reference", false);

        // 1) The order we pushed: by our stable ID, by ConfirmFlow's order number, or by the invoice number.
        const pushes = () => a.from("pos_confirmflow_pushes").select("*").eq("workspace_id", ws).order("created_at", { ascending: false }).limit(1);
        const push = (e.refs.length ? (await pushes().in("external_id", e.refs)).data?.[0] : null)
          ?? (e.orderId ? (await pushes().eq("confirmflow_order_id", e.orderId)).data?.[0] : null)
          ?? (e.refs.length ? (await pushes().in("order_number", e.refs)).data?.[0] : null) ?? null;
        const notes: string[] = [];
        if (push) {
          const patch = { ...(e.text ? { confirmflow_status: e.text.slice(0, 60) } : {}), ...(e.tracking ? { tracking_number: e.tracking } : {}), ...(e.courier ? { courier_name: e.courier } : {}) };
          if (Object.keys(patch).length) await a.from("pos_confirmflow_pushes").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", push.id);
          notes.push([push.order_number || push.external_id, e.text, e.tracking && `tracking ${e.tracking}`].filter(Boolean).join(" · "));
        }

        // 2) The shipment behind it, when there is one.
        const ships = () => a.from("pos_shipments").select("*").eq("workspace_id", ws).order("created_at", { ascending: false }).limit(1);
        const s = (push?.shipment_id ? (await ships().eq("id", push.shipment_id)).data?.[0] : null)
          ?? (push?.sale_id ? (await ships().eq("sale_id", push.sale_id).eq("courier", "confirmflow").neq("status", "cancelled")).data?.[0] : null)
          ?? (!push && e.refs.length ? (await ships().in("doc_number", e.refs)).data?.[0] : null) ?? null;
        if (!s) return done(notes.join(", ") || `order ${e.refs[0] ?? e.orderId} not found`, !!push);

        if (e.decision && s.confirmation === "pending") { await core.applyConfirmation(a, s, e.decision, "confirmflow"); notes.push(e.decision); }
        // A parcel that we booked with a courier ourselves follows that courier, not ConfirmFlow.
        if (s.courier === "confirmflow") {
          const { data: cur } = await a.from("pos_shipments").select("*").eq("id", s.id).single();
          const status = e.decision === "cancelled" && !cur.tracking_number ? "cancelled" : e.delivery || (e.tracking && e.tracking !== cur.tracking_number ? "booked" : cur.status);
          const newTracking = !!e.tracking && e.tracking !== cur.tracking_number;
          if (status !== cur.status || newTracking || (e.text && e.text !== cur.courier_status)) {
            const note = [e.text, e.courier, e.tracking].filter(Boolean).join(" ");
            await a.from("pos_shipments").update({
              status, ...(e.text ? { courier_status: e.text } : {}), ...(newTracking ? { tracking_number: e.tracking, booked_at: cur.booked_at ?? new Date().toISOString() } : {}),
              history: core.pushHistory(cur.history, { status, note, by: "confirmflow" }), updated_at: new Date().toISOString(),
            }).eq("id", s.id);
            await core.logEvent(a, s, { status, note, by: "confirmflow", kind: "webhook" });
          }
        }
        return done(notes.join(", ") || "stored", true, s.id);
      },
    },
  },
});
