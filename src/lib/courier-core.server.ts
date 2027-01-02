/** Shared shipment logic used by authenticated server functions and public webhook/confirm routes. */
import { adapterFor, type AdapterContext, type CourierAdapter } from "./courier-adapters.server";
import { BookingUncertain } from "./courier-booking.server";
import type { CustomCourierConfig } from "./courier-config";
import { localPhone, matchCity, OPEN_STATUSES, similarCities } from "./courier-crm";
import type { CourierCity } from "./courier-providers.server";
import { mapCourierStatus } from "./courier-status";
import { COURIER_NAMES } from "./courier-ui";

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

async function accountFor(sb: Admin, s: any) {
  const { data: acc } = s.account_id ? await sb.from("pos_courier_accounts").select("*").eq("id", s.account_id).eq("workspace_id", s.workspace_id).maybeSingle() : { data: null };
  return acc;
}

/** Unlocks an account's keys and picks its adapter. Server-side only: the keys never leave this call chain. */
export async function openAccount(sb: Admin, acc: any): Promise<{ adapter: CourierAdapter; ctx: AdapterContext }> {
  const { credentialsFor } = await import("./courier-secrets.server");
  return { adapter: adapterFor(acc.courier), ctx: { creds: await credentialsFor(sb, acc), config: acc.courier === "custom" ? (acc.config as CustomCourierConfig) : null } };
}

const name = (courier: string, label?: string | null) => (courier === "custom" ? label : null) || COURIER_NAMES[courier] || courier;

/** The courier's city list changes rarely, so it is kept for an hour while this server instance lives. */
const cityCache = new Map<string, { at: number; list: CourierCity[] }>();
export async function courierCities(acc: any, adapter: CourierAdapter, ctx: AdapterContext): Promise<CourierCity[]> {
  if (!adapter.cities) return [];
  const key = `${acc.id}:${acc.updated_at}`;
  const had = cityCache.get(key);
  if (had && Date.now() - had.at < 3_600_000) return had.list;
  const list = await adapter.cities(ctx);
  if (cityCache.size > 50) cityCache.clear();
  if (list.length) cityCache.set(key, { at: Date.now(), list });
  return list;
}

/** Turns our city into the courier's own spelling / ID. Never guesses: an unknown city stops the booking with near names. */
async function resolveCity(acc: any, adapter: CourierAdapter, ctx: AdapterContext, city: string, code: string | null) {
  if (!adapter.cities || (adapter.needsCityCode && code)) return { city, code };
  let list: CourierCity[];
  try { list = await courierCities(acc, adapter, ctx); }
  catch (e) { if (adapter.needsCityCode) throw e; return { city, code }; }
  const hit = matchCity(list, city);
  if (hit) return { city: hit.name, code: hit.code || code };
  if (!list.length && !adapter.needsCityCode) return { city, code };
  const near = similarCities(list, city);
  throw new Error(`${name(acc.courier, acc.label)} has no city "${city}".${near.length ? ` Did you mean: ${near.join(", ")}?` : " Open the parcel and choose the city from its list."}`);
}

const CLAIM_MS = 2 * 60_000;

/**
 * Books a shipment with its courier account. Safe to call again: a booked row is left alone, one row is booked by one
 * request at a time, and after an unclear answer nothing is sent again until someone has checked the courier's portal.
 */
export async function bookRow(sb: Admin, shipmentId: string, by = "system", o: { checkedPortal?: boolean } = {}) {
  const { data: s } = await sb.from("pos_shipments").select("*").eq("id", shipmentId).maybeSingle();
  if (!s) throw new Error("Shipment not found");
  if (s.tracking_number) return s;
  if (s.confirmation === "cancelled" || s.status === "cancelled") throw new Error("This order is cancelled");
  if (s.confirmation === "pending") throw new Error("The customer has not confirmed yet. Mark it confirmed first.");
  const started = s.booking_started_at ? new Date(s.booking_started_at).getTime() : 0;
  if (started && Date.now() - started < CLAIM_MS) throw new Error("This parcel is being booked right now. Wait a moment.");
  // A booking that never finished (server stopped halfway) is as unclear as a timeout.
  if ((s.booking_uncertain || started) && !o.checkedPortal) {
    if (!s.booking_uncertain) await sb.from("pos_shipments").update({ booking_uncertain: true, status: "booking_failed", last_error: "The last booking did not finish", updated_at: new Date().toISOString() }).eq("id", s.id).is("tracking_number", null);
    throw new Error("The last try may already be booked. Check the courier's portal: if it is there, enter its tracking number; if not, press \"Not there, book again\".");
  }
  const acc = await accountFor(sb, s);
  if (!acc) throw new Error("Courier account not found");
  if (!acc.is_active) throw new Error(`${acc.label || name(acc.courier)} is switched off. Switch it on in Couriers.`);
  const now = new Date().toISOString();
  let claim = sb.from("pos_shipments").update({ booking_started_at: now }).eq("id", s.id).is("tracking_number", null);
  claim = s.booking_started_at ? claim.eq("booking_started_at", s.booking_started_at) : claim.is("booking_started_at", null);
  const { data: claimed } = await claim.select("id");
  if (!(claimed ?? []).length) throw new Error("This parcel is being booked right now. Wait a moment.");
  let booked: string | null = null;
  try {
    const { adapter, ctx } = await openAccount(sb, acc);
    const problems = adapter.validateCredentials(ctx);
    if (problems.length) throw new Error(`${problems[0]}. Open Couriers and complete this account.`);
    const where = await resolveCity(acc, adapter, ctx, s.city, s.city_code);
    const r = await adapter.createShipment(ctx, {
      docNumber: s.doc_number, name: s.consignee_name, phone: localPhone(s.consignee_phone), address: s.consignee_address,
      city: where.city, cityCode: where.code, cod: Number(s.cod_amount), weightKg: Number(s.weight_kg), postalCode: s.postal_code, shippingCharges: Number(s.shipping_charges ?? 0),
      pieces: Number(s.pieces), items: s.item_summary, remarks: s.remarks,
    });
    booked = r.tracking;
    const at = new Date().toISOString();
    const patch = {
      tracking_number: r.tracking, consignment_number: r.consignment ?? null, tracking_url: r.trackingUrl ?? null, label_url: r.labelUrl ?? null, city_code: where.code || null,
      status: "booked", booked_at: at, booking_started_at: null, booking_uncertain: false, last_error: null, courier_status: r.courierStatus ?? null, pickup_requested_at: null,
      history: pushHistory(s.history, { status: "booked", note: `Tracking ${r.tracking}`, by }), updated_at: at,
    };
    let saved = await sb.from("pos_shipments").update(patch).eq("id", s.id).select("*").single();
    if (saved.error) saved = await sb.from("pos_shipments").update(patch).eq("id", s.id).select("*").single();
    if (saved.error) throw new BookingUncertain(`Booked with tracking ${r.tracking}, but it could not be saved here. Enter this tracking number by hand.`);
    await logEvent(sb, s, { status: "booked", note: `Tracking ${r.tracking}`, by });
    return saved.data;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await sb.from("pos_shipments").update({ status: "booking_failed", booking_started_at: null, booking_uncertain: e instanceof BookingUncertain || booked !== null, last_error: msg.slice(0, 500), history: pushHistory(s.history, { status: "booking_failed", note: msg.slice(0, 200), by }), updated_at: new Date().toISOString() }).eq("id", s.id);
    await logEvent(sb, s, { status: "booking_failed", note: msg.slice(0, 200), by });
    throw new Error(msg);
  }
}

/** Saves what the courier says about a parcel. The courier's own wording is kept; unknown wording keeps our current status. */
export async function applyTracking(sb: Admin, s: any, courier: string, r: { detail: string; code?: string; note?: string }, by: string, kind = "tracking") {
  let status: string = mapCourierStatus(courier, r.detail, r.code) || mapCourierStatus(courier, r.note) || s.status;
  // "Booked" is also what couriers answer when they have no news: a parcel already moving never goes back to it.
  if (status === "booked" && OPEN_STATUSES.includes(s.status)) status = s.status;
  const detail = (r.detail || "").slice(0, 120) || null;
  const at = new Date().toISOString();
  if (status !== s.status || detail !== (s.courier_status ?? null)) {
    const note = [r.detail, r.note].filter(Boolean).join(" — ").slice(0, 200);
    await sb.from("pos_shipments").update({ status, courier_status: detail, last_tracked_at: at, history: pushHistory(s.history, { status, note, by }), updated_at: at }).eq("id", s.id);
    await logEvent(sb, s, { status, note, by, kind });
  } else await sb.from("pos_shipments").update({ last_tracked_at: at }).eq("id", s.id);
  return { status, detail: r.detail, note: r.note ?? "" };
}

type Opened = { acc: any; adapter: CourierAdapter; ctx: AdapterContext };
/** `opened` keeps unlocked accounts between the parcels of one run, so a list does not read the same keys again and again. */
export async function trackRow(sb: Admin, shipmentId: string, opened: Map<string, Opened> = new Map()) {
  const { data: s } = await sb.from("pos_shipments").select("*").eq("id", shipmentId).maybeSingle();
  if (!s?.tracking_number) throw new Error("Not booked yet");
  try {
    const key = `${s.workspace_id}:${s.account_id}`;
    let o = opened.get(key);
    if (!o) {
      const acc = await accountFor(sb, s);
      if (!acc) throw new Error("Courier account not found");
      o = { acc, ...(await openAccount(sb, acc)) };
      opened.set(key, o);
    }
    return await applyTracking(sb, s, o.acc.courier, await o.adapter.trackShipment(o.ctx, s.tracking_number), o.acc.courier);
  } catch (e) {
    // Counted as checked, so one broken parcel cannot hold up the automatic tracking of the others.
    await sb.from("pos_shipments").update({ last_tracked_at: new Date().toISOString() }).eq("id", s.id);
    throw e;
  }
}

/** Timer: refreshes the parcels that were checked longest ago, for shops that left automatic tracking on. */
export async function trackDue(sb: Admin, limit = 5, olderThanMs = 3 * 3_600_000) {
  const { data: accs } = await sb.from("pos_courier_accounts").select("id, courier, settings, config").eq("is_active", true).limit(1000);
  const ids = ((accs ?? []) as any[]).filter((a) => a.settings?.autoTrack !== false && adapterFor(a.courier).capabilities(a.courier === "custom" ? a.config : null).track === "available").map((a) => a.id).slice(0, 150);
  if (!ids.length) return { ok: 0, failed: 0 };
  const due = new Date(Date.now() - olderThanMs).toISOString();
  const { data: rows } = await sb.from("pos_shipments").select("id").in("account_id", ids).in("status", OPEN_STATUSES).not("tracking_number", "is", null)
    .or(`last_tracked_at.is.null,last_tracked_at.lt.${due}`).gte("created_at", new Date(Date.now() - 60 * 86_400_000).toISOString()).order("last_tracked_at", { ascending: true, nullsFirst: true }).limit(limit);
  let ok = 0, failed = 0;
  const opened = new Map<string, Opened>();
  for (const r of (rows ?? []) as { id: string }[]) { try { await trackRow(sb, r.id, opened); ok++; } catch { failed++; } }
  return { ok, failed };
}

/** Cancels a shipment. A booked parcel is cancelled at the courier first; nothing changes here if the courier refuses. */
export async function cancelRow(sb: Admin, s: any, by: string, actorId: string | null) {
  if (s.status === "cancelled") return { cancelledAtCourier: false, note: "Already cancelled" };
  if (["delivered", "returned"].includes(s.status)) throw new Error(`This parcel is already ${s.status}`);
  if (s.settlement_id) throw new Error("This parcel is in a courier payout. Remove the payout first.");
  if (!s.tracking_number && s.booking_started_at && Date.now() - new Date(s.booking_started_at).getTime() < CLAIM_MS) throw new Error("This parcel is being booked right now. Wait a moment.");
  let atCourier = false;
  let note = s.booking_uncertain ? "Cancelled in POS — also make sure it is not on the courier's portal" : "Cancelled in POS";
  if (s.tracking_number) {
    const acc = await accountFor(sb, s);
    const canCancel = acc && adapterFor(acc.courier).capabilities(acc.courier === "custom" ? acc.config : null).cancel === "available";
    if (canCancel) {
      const who = name(acc.courier, acc.label);
      try {
        const { adapter, ctx } = await openAccount(sb, acc);
        await adapter.cancelShipment(ctx, s.tracking_number);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await logEvent(sb, s, { status: "cancel_failed", note: msg.slice(0, 200), by, actorId });
        throw new Error(`${who} did not cancel this parcel: ${msg}. Couriers allow cancelling only before pickup.`);
      }
      atCourier = true;
      note = `Cancelled at ${who} (${s.tracking_number})`;
    } else {
      note = `Cancelled in POS only — also cancel ${s.tracking_number} on the courier's portal`;
    }
  }
  const { error } = await sb.from("pos_shipments").update({
    status: "cancelled", ...(atCourier ? { courier_status: "Cancelled" } : {}), ...(s.confirmation === "pending" ? { confirmation: "cancelled" } : {}), booking_uncertain: false, booking_started_at: null,
    history: pushHistory(s.history, { status: "cancelled", note, by }), updated_at: new Date().toISOString(),
  }).eq("id", s.id);
  if (error) throw new Error(`${note}, but it could not be saved here. Please try again.`);
  await logEvent(sb, s, { status: "cancelled", note, by, actorId });
  return { cancelledAtCourier: atCourier, note };
}

/** Asks the courier to collect booked parcels (PostEx load sheet), so PostEx shows them as Booked instead of Unbooked. */
export async function requestPickup(sb: Admin, rows: any[], by: string, actorId: string | null) {
  const list = rows.filter((r) => r.tracking_number && r.status !== "cancelled");
  if (!list.length) throw new Error("Choose booked parcels");
  const accId = list[0].account_id;
  if (list.some((r) => r.account_id !== accId)) throw new Error("Choose parcels from one courier account at a time");
  const acc = await accountFor(sb, list[0]);
  if (!acc) throw new Error("Courier account not found");
  const { adapter, ctx } = await openAccount(sb, acc);
  if (!adapter.requestPickup) throw new Error(`${name(acc.courier, acc.label)} takes no pickup request from here. Print the handover list instead.`);
  const pdf = await adapter.requestPickup(ctx, list.map((r) => String(r.tracking_number)));
  const at = new Date().toISOString(), note = `${name(acc.courier, acc.label)} load sheet made`;
  // One write for the whole list: the load sheet exists now, whatever happens to the single rows afterwards.
  await sb.from("pos_shipments").update({ pickup_requested_at: at, updated_at: at }).eq("workspace_id", acc.workspace_id).in("id", list.map((r) => r.id));
  try { await sb.from("pos_shipment_events").insert(list.map((r) => ({ workspace_id: r.workspace_id, shipment_id: r.id, kind: "status", status: "pickup_requested", note, actor: by, actor_id: actorId }))); } catch { /* history must not block */ }
  // Read the courier's own status right away so the screen matches its portal. A few are enough; the rest refresh later.
  const opened = new Map<string, Opened>([[`${acc.workspace_id}:${acc.id}`, { acc, adapter, ctx }]]);
  for (const r of list.slice(0, 3)) { try { await trackRow(sb, r.id, opened); } catch { /* status refreshes later */ } }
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
    const { data: acc } = await sb.from("pos_courier_accounts").select("courier, settings, config").eq("id", s.account_id).eq("workspace_id", s.workspace_id).maybeSingle();
    if (acc && canBookByApi(acc) && acc.settings?.autoBookOnConfirm) {
      try { await bookRow(sb, s.id, "auto"); } catch { /* error saved on the row */ }
    }
  }
  return s;
}

/** Couriers the app itself can book with (ConfirmFlow is an order service and has its own push). */
export function canBookByApi(acc: { courier: string; config?: unknown }) {
  return acc.courier !== "confirmflow" && adapterFor(acc.courier).capabilities(acc.courier === "custom" ? (acc.config as CustomCourierConfig) : null).book === "available";
}
