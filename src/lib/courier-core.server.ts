/** Shared shipment logic used by authenticated server functions and public webhook/confirm routes. */
import { bookShipment, cancelPostex, postexLoadSheet, trackShipment, type CourierId } from "./courier-booking.server";

type Admin = any;

export async function admin(): Promise<Admin> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

export function pushHistory(history: unknown, entry: { status: string; note?: string; by?: string }) {
  const list = Array.isArray(history) ? history : [];
  return [...list, { ...entry, at: new Date().toISOString() }].slice(-60);
}

/** Appends an activity/tracking event. Never throws: history logging must not block the shipment action. */
export async function logEvent(sb: Admin, s: { id: string; workspace_id: string }, e: { status: string; note?: string | null; by?: string; kind?: string; actorId?: string | null }) {
  try {
    await sb.from("pos_shipment_events").insert({
      workspace_id: s.workspace_id, shipment_id: s.id, kind: e.kind ?? "status", status: e.status,
      note: e.note ? String(e.note).slice(0, 300) : null, actor: e.by ?? null, actor_id: e.actorId ?? null,
    });
  } catch { /* ignore */ }
}

/** Books a shipment with its courier account. Safe to call again: already-booked rows are left alone. */
export async function bookRow(sb: Admin, shipmentId: string, by = "system") {
  const { data: s } = await sb.from("pos_shipments").select("*").eq("id", shipmentId).maybeSingle();
  if (!s) throw new Error("Shipment not found");
  if (s.tracking_number) return s;
  if (s.confirmation === "cancelled") throw new Error("Customer cancelled this order");
  const { data: acc } = s.account_id ? await sb.from("pos_courier_accounts").select("*").eq("id", s.account_id).eq("workspace_id", s.workspace_id).maybeSingle() : { data: null };
  if (!acc) throw new Error("Courier account not found");
  try {
    const { credentialsFor } = await import("./courier-secrets.server");
    const r = await bookShipment(acc.courier as CourierId, await credentialsFor(sb, acc), {
      docNumber: s.doc_number, name: s.consignee_name, phone: s.consignee_phone, address: s.consignee_address,
      city: s.city, cityCode: s.city_code, cod: Number(s.cod_amount), weightKg: Number(s.weight_kg),
      pieces: Number(s.pieces), items: s.item_summary, remarks: s.remarks,
    });
    const { data: up, error } = await sb.from("pos_shipments").update({
      tracking_number: r.tracking, status: "booked", booked_at: new Date().toISOString(), last_error: null, courier_status: r.courierStatus ?? null, pickup_requested_at: null,
      history: pushHistory(s.history, { status: "booked", note: `Tracking ${r.tracking}`, by }), updated_at: new Date().toISOString(),
    }).eq("id", s.id).select("*").single();
    if (error) throw new Error(error.message);
    await logEvent(sb, s, { status: "booked", note: `Tracking ${r.tracking}`, by });
    return up;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await sb.from("pos_shipments").update({ status: "booking_failed", last_error: msg.slice(0, 500), history: pushHistory(s.history, { status: "booking_failed", note: msg.slice(0, 200), by }), updated_at: new Date().toISOString() }).eq("id", s.id);
    await logEvent(sb, s, { status: "booking_failed", note: msg.slice(0, 200), by });
    throw new Error(msg);
  }
}

export async function trackRow(sb: Admin, shipmentId: string) {
  const { data: s } = await sb.from("pos_shipments").select("*").eq("id", shipmentId).maybeSingle();
  if (!s?.tracking_number) throw new Error("Not booked yet");
  const { data: acc } = await sb.from("pos_courier_accounts").select("*").eq("id", s.account_id).eq("workspace_id", s.workspace_id).maybeSingle();
  if (!acc) throw new Error("Courier account not found");
  const { credentialsFor } = await import("./courier-secrets.server");
  const r = await trackShipment(acc.courier as CourierId, await credentialsFor(sb, acc), s.tracking_number);
  // The courier's own wording is the truth; an unrecognised wording keeps our current status.
  const status = r.status || s.status;
  const detail = (r.detail || "").slice(0, 120) || null;
  if (status !== s.status || detail !== (s.courier_status ?? null)) {
    const note = [r.detail, r.note].filter(Boolean).join(" — ").slice(0, 200);
    await sb.from("pos_shipments").update({ status, courier_status: detail, history: pushHistory(s.history, { status, note, by: acc.courier }), updated_at: new Date().toISOString() }).eq("id", s.id);
    await logEvent(sb, s, { status, note, by: acc.courier, kind: "tracking" });
  }
  return { status, detail: r.detail, note: r.note ?? "" };
}

async function accountFor(sb: Admin, s: any) {
  const { data: acc } = s.account_id ? await sb.from("pos_courier_accounts").select("*").eq("id", s.account_id).eq("workspace_id", s.workspace_id).maybeSingle() : { data: null };
  return acc;
}

/** Cancels a shipment. Booked PostEx parcels are cancelled at PostEx first; nothing changes here if PostEx refuses. */
export async function cancelRow(sb: Admin, s: any, by: string, actorId: string | null) {
  if (s.status === "cancelled") return { cancelledAtCourier: false, note: "Already cancelled" };
  let atCourier = false;
  let note = "Cancelled in POS";
  if (s.tracking_number) {
    const acc = await accountFor(sb, s);
    if (acc?.courier === "postex") {
      const { credentialsFor } = await import("./courier-secrets.server");
      try {
        await cancelPostex(await credentialsFor(sb, acc), s.tracking_number);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await logEvent(sb, s, { status: "cancel_failed", note: msg.slice(0, 200), by, actorId });
        throw new Error(`PostEx did not cancel this parcel: ${msg}. PostEx only allows cancelling before pickup.`);
      }
      atCourier = true;
      note = `Cancelled at PostEx (${s.tracking_number})`;
    } else {
      note = `Cancelled in POS only — also cancel ${s.tracking_number} on the courier's portal`;
    }
  }
  await sb.from("pos_shipments").update({
    status: "cancelled", ...(atCourier ? { courier_status: "Cancelled" } : {}), ...(s.confirmation === "pending" ? { confirmation: "cancelled" } : {}),
    history: pushHistory(s.history, { status: "cancelled", note, by }), updated_at: new Date().toISOString(),
  }).eq("id", s.id);
  await logEvent(sb, s, { status: "cancelled", note, by, actorId });
  return { cancelledAtCourier: atCourier, note };
}

/** Requests PostEx pickup for booked parcels (generates their load sheet), so PostEx shows them as Booked instead of Unbooked. */
export async function requestPickup(sb: Admin, rows: any[], by: string, actorId: string | null) {
  const list = rows.filter((r) => r.tracking_number && r.courier === "postex" && r.status !== "cancelled");
  if (!list.length) throw new Error("Choose booked PostEx parcels");
  const accId = list[0].account_id;
  if (list.some((r) => r.account_id !== accId)) throw new Error("Choose parcels from one PostEx account at a time");
  const acc = await accountFor(sb, list[0]);
  if (!acc || acc.courier !== "postex") throw new Error("PostEx account not found");
  const { credentialsFor } = await import("./courier-secrets.server");
  const pdf = await postexLoadSheet(await credentialsFor(sb, acc), list.map((r) => String(r.tracking_number)));
  const at = new Date().toISOString();
  for (const r of list) {
    await sb.from("pos_shipments").update({ pickup_requested_at: at, history: pushHistory(r.history, { status: "pickup_requested", note: "PostEx load sheet generated", by }), updated_at: at }).eq("id", r.id);
    await logEvent(sb, r, { status: "pickup_requested", note: "PostEx load sheet generated", by, actorId });
  }
  // Read PostEx's own status right away so the screen matches the portal.
  for (const r of list) { try { await trackRow(sb, r.id); } catch { /* status refreshes later */ } }
  return { pdf, count: list.length };
}

/** Customer (or ConfirmFlow) confirmed / cancelled. Auto-books when the account allows it. */
export async function applyConfirmation(sb: Admin, s: any, decision: "confirmed" | "cancelled", by: string) {
  if (s.confirmation === decision) return s;
  if (s.tracking_number && decision === "cancelled") {
    await sb.from("pos_shipments").update({ history: pushHistory(s.history, { status: "cancel_requested", note: "Customer asked to cancel after booking", by }) }).eq("id", s.id);
    await logEvent(sb, s, { status: "cancel_requested", note: "Customer asked to cancel after booking", by });
    return s;
  }
  await sb.from("pos_shipments").update({
    confirmation: decision, status: decision === "cancelled" ? "cancelled" : "confirmed",
    history: pushHistory(s.history, { status: decision, by }), updated_at: new Date().toISOString(),
  }).eq("id", s.id);
  await logEvent(sb, s, { status: decision, by });
  if (decision === "confirmed" && s.account_id) {
    const { data: acc } = await sb.from("pos_courier_accounts").select("courier, settings").eq("id", s.account_id).maybeSingle();
    if (acc && !["manual", "confirmflow", "custom"].includes(acc.courier) && acc.settings?.autoBookOnConfirm) {
      try { await bookRow(sb, s.id, "auto"); } catch { /* error saved on the row */ }
    }
  }
  return s;
}
