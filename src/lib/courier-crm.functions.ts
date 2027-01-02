/** Server functions of Shipments > Courier CRM. Shipments and payouts never touch stock, sales or accounting. */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { fetchAll, fetchAllIn, fetchNewest } from "./fetch-all";
import { cityKey, crmDashboard, customerHistory, isStuck, localPhone, OPEN_STATUSES, pkDay, trackingKey, DAY, type CrmRow } from "./courier-crm";
import { needsDecision } from "./courier-status";
import { codFromInvoice, shipmentFieldErrors } from "./shipment-rules";
import { STATUS_LABEL } from "./courier-ui";

type Ctx = { supabase: any; userId: string };
const server = () => import("./courier-guard.server");
const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const fail = (error: unknown, text: string) => { if (error) throw new Error(text); };
const chunk = <T,>(x: T[], n: number) => Array.from({ length: Math.ceil(x.length / n) }, (_, i) => x.slice(i * n, i * n + n));

const ROW = "id, status, courier, account_id, cod_amount, city, created_at, updated_at, booked_at, delivered_at, returned_at, return_received_at, settlement_id, courier_status, booking_uncertain, follow_up_on, cod_received, courier_charge, courier_tax";

export const getCrmDashboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ days: z.number().int().min(1).max(365).default(30) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const now = Date.now();
    const sinceDay = pkDay(now - (data.days - 1) * DAY);
    const since = new Date(`${sinceDay}T00:00:00+05:00`).toISOString();
    // Parcels of the chosen days, plus older ones that are still on the way or still owe money.
    const rows = await fetchAll<CrmRow>(() => a.from("pos_shipments").select(ROW).eq("workspace_id", ws).neq("courier", "confirmflow")
      .or(`created_at.gte.${since},delivered_at.gte.${since},returned_at.gte.${since},status.in.(${[...OPEN_STATUSES, "booking_failed"].join(",")}),and(status.eq.delivered,settlement_id.is.null),and(status.eq.returned,return_received_at.is.null)`));
    return { days: data.days, sinceDay, ...crmDashboard(rows, { sinceDay, now }) };
  });

/** Sale invoices that have no courier parcel yet and were not sent to ConfirmFlow. */
export const listReadyInvoices = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ days: z.number().int().min(1).max(180).default(14), search: z.string().max(80).default("") }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const since = new Date(`${pkDay(Date.now() - (data.days - 1) * DAY)}T00:00:00+05:00`).toISOString();
    const t = data.search.replace(/[%,()*\\"]/g, "").trim();
    const { rows, more } = await fetchNewest<any>(() => {
      let q = a.from("pos_sales").select("id, doc_number, customer_id, customer_name, customer_phone, grand_total, balance, delivery, payment_status, status, payload, created_at, client_ref").eq("workspace_id", ws).eq("doc_type", "sale").neq("status", "cancelled").gte("created_at", since);
      if (t) q = q.or(`doc_number.ilike.%${t}%,customer_name.ilike.%${t}%,customer_phone.ilike.%${t}%`);
      return q;
    }, 1000);
    const ids = rows.map((r) => r.id as string);
    const [ships, pushes] = await Promise.all([
      fetchAllIn<any>(ids, (x) => a.from("pos_shipments").select("id, sale_id, status").eq("workspace_id", ws).in("sale_id", x)),
      fetchAllIn<any>(ids, (x) => a.from("pos_confirmflow_pushes").select("id, sale_id, status").eq("workspace_id", ws).in("sale_id", x).in("status", ["created", "duplicate"])),
    ]);
    const taken = new Set([...ships.filter((s) => s.status !== "cancelled" && s.status !== "returned"), ...pushes].map((x) => x.sale_id));
    const back = new Set(ships.filter((s) => s.status === "returned").map((s) => s.sale_id));
    const open = rows.filter((r) => !taken.has(r.id));
    const list = open.slice(0, 300);
    const [cust, items] = await Promise.all([
      fetchAllIn<any>([...new Set(list.map((r) => r.customer_id).filter(Boolean))] as string[], (x) => a.from("customers").select("id, city, address").eq("workspace_id", ws).in("id", x)),
      fetchAllIn<any>(list.map((r) => r.id), (x) => a.from("pos_sale_items").select("id, sale_id, name, qty, unit").eq("workspace_id", ws).in("sale_id", x)),
    ]);
    const byCust = new Map(cust.map((c) => [c.id, c]));
    const bySale = new Map<string, string[]>();
    for (const i of items) bySale.set(i.sale_id, [...(bySale.get(i.sale_id) ?? []), `${i.name} x ${Number(i.qty)}${i.unit ? ` ${i.unit}` : ""}`]);
    return {
      more: more || open.length > list.length,
      invoices: list.map((r) => {
        const ui = (r.payload?.ui ?? r.payload ?? {}) as Record<string, unknown>, c = byCust.get(r.customer_id);
        return {
          id: r.id as string, doc: r.doc_number as string, name: String(r.customer_name ?? ""), phone: String(r.customer_phone ?? ""), city: String(ui["customerCityArea"] || c?.city || ""), address: String(ui["customerAddress"] || c?.address || ""),
          total: Number(r.grand_total), cod: codFromInvoice(r), delivery: Number(r.delivery ?? 0), paid: r.payment_status as string, createdAt: r.created_at as string, items: (bySale.get(r.id) ?? []).join("\n").slice(0, 600), cameBack: back.has(r.id),
        };
      }),
    };
  });

const CARD = `${ROW}, doc_number, sale_id, tracking_number, tracking_url, label_url, consignee_name, consignee_phone, consignee_address, attempt_count, staff_note, last_tracked_at, last_error, confirm_token, return_note`;

/** Parcels that need someone: failed bookings, courier waiting for a decision, failed attempts, no news, and today's reminders. */
export const listFollowUps = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const rows = await fetchAll<any>(() => a.from("pos_shipments").select(CARD).eq("workspace_id", ws).neq("courier", "confirmflow").in("status", [...OPEN_STATUSES, "booking_failed"]));
    const now = Date.now(), today = pkDay(now);
    const kind = (r: any) => (r.booking_uncertain ? "uncertain" : r.status === "booking_failed" ? "failed" : needsDecision(r.courier_status) ? "decision" : r.status === "attempted" ? "attempted" : isStuck(r, now) ? "stuck" : null);
    return rows.map((r) => ({ ...r, kind: kind(r), due: !!r.follow_up_on && r.follow_up_on <= today })).filter((r) => r.kind || r.due).sort((x, y) => Number(y.due) - Number(x.due) || (x.updated_at < y.updated_at ? -1 : 1));
  });

async function own(a: any, ws: string, id: string) {
  const { data } = await a.from("pos_shipments").select("*").eq("id", id).eq("workspace_id", ws).maybeSingle();
  if (!data) throw new Error("Shipment not found");
  return data;
}

export const saveFollowUp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: uuid, note: z.string().trim().max(500), followUpOn: day.nullable() }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "create_sale");
    const s = await own(a, ws, data.id);
    const { error } = await a.from("pos_shipments").update({ staff_note: data.note || null, follow_up_on: data.followUpOn }).eq("id", s.id).eq("workspace_id", ws);
    fail(error, "Could not save the note");
    if (data.note !== (s.staff_note ?? "")) {
      const { logEvent } = await import("./courier-core.server");
      await logEvent(a, s, { status: "note", note: data.note || "Note removed", by: "staff", kind: "note", actorId: context.userId });
    }
    return { ok: true };
  });

/** Corrects a parcel that is not booked yet (a wrong city or phone is why most bookings fail), or moves it to another courier. */
export const editParcel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    id: uuid, accountId: uuid, name: z.string().trim().min(1).max(120), phone: z.string().trim().min(7).max(20), address: z.string().trim().min(3).max(400), city: z.string().trim().min(2).max(60),
    cod: z.number().min(0).max(1e8), weightKg: z.number().positive().max(500), pieces: z.number().int().min(1).max(500), items: z.string().max(600), remarks: z.string().max(300).default(""),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const g = await server();
    const { a, ws } = await g.guard(context as Ctx, "create_sale");
    const s = await own(a, ws, data.id);
    if (s.tracking_number) throw new Error("This parcel is already booked. Cancel it and make a new one to change the details.");
    if (s.status === "cancelled") throw new Error("This parcel is cancelled");
    if (s.booking_uncertain || s.booking_started_at) throw new Error("Check first whether the last booking reached the courier");
    const { data: acc } = await a.from("pos_courier_accounts").select("id, courier, label, is_active").eq("id", data.accountId).eq("workspace_id", ws).neq("courier", "confirmflow").maybeSingle();
    if (!acc || (!acc.is_active && acc.id !== s.account_id)) throw new Error("Choose an active courier");
    const wrong = shipmentFieldErrors(acc.courier, data);
    if (wrong.length) throw new Error(wrong[0]);
    const { data: done, error } = await a.from("pos_shipments").update({
      account_id: acc.id, courier: acc.courier, consignee_name: data.name, consignee_phone: data.phone, consignee_address: data.address, city: data.city, city_code: null, cod_amount: data.cod, weight_kg: data.weightKg, pieces: data.pieces, item_summary: data.items, remarks: data.remarks || null,
      // An old reason no longer fits the new details; the parcel waits to be booked again.
      ...(s.status === "booking_failed" ? { status: s.confirmation === "confirmed" ? "confirmed" : "draft", last_error: null } : {}), updated_at: new Date().toISOString(),
    }).eq("id", s.id).eq("workspace_id", ws).is("tracking_number", null).is("booking_started_at", null).select("id");
    fail(error, "Could not save the parcel");
    if (!(done ?? []).length) throw new Error("This parcel is being booked right now. Wait a moment.");
    const changed = [["name", s.consignee_name, data.name], ["phone", s.consignee_phone, data.phone], ["address", s.consignee_address, data.address], ["city", s.city, data.city], ["COD", Number(s.cod_amount), data.cod], ["weight", Number(s.weight_kg), data.weightKg], ["pieces", s.pieces, data.pieces], ["courier", s.account_id, acc.id]].filter(([, x, y]) => x !== y).map(([k]) => k);
    const { logEvent } = await import("./courier-core.server");
    if (changed.length) await logEvent(a, s, { status: "edited", note: `Changed: ${changed.join(", ")}`, by: "staff", kind: "note", actorId: context.userId });
    return { ok: true };
  });

/** Tells the courier what to do with a parcel it is holding. Only couriers with an advice API; others are done on their portal. */
export const adviseCourier = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: uuid, advice: z.enum(["reattempt", "return", "hold"]), remarks: z.string().trim().max(200).default(""), address: z.string().trim().max(255).optional(), phone: z.string().trim().max(20).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "create_sale");
    const s = await own(a, ws, data.id);
    if (!s.tracking_number || !OPEN_STATUSES.includes(s.status)) throw new Error("This parcel is not with the courier");
    const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("id", s.account_id).eq("workspace_id", ws).maybeSingle();
    if (!acc) throw new Error("Courier account not found");
    const core = await import("./courier-core.server");
    const { adapter, ctx } = await core.openAccount(a, acc);
    if (!adapter.advise) throw new Error("Give this advice on the courier's own portal");
    await adapter.advise(ctx, s.tracking_number, { advice: data.advice, remarks: data.remarks, address: data.address || undefined, phone: data.phone ? localPhone(data.phone) : undefined });
    const said = { reattempt: "Deliver again", return: "Send it back", hold: "Hold for now" }[data.advice];
    await core.logEvent(a, s, { status: "advice", note: [said, data.remarks, data.address].filter(Boolean).join(" — "), by: "staff", kind: "advice", actorId: context.userId });
    return { ok: true };
  });

/* ---------- Returns ---------- */

export const listReturns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ received: z.boolean().default(false) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const base = () => a.from("pos_shipments").select(CARD).eq("workspace_id", ws).neq("courier", "confirmflow");
    if (data.received) { const r = await fetchNewest<any>(() => base().eq("status", "returned").not("return_received_at", "is", null), 300); return r; }
    const rows = await fetchAll<any>(() => base().in("status", ["returning", "returned"]).is("return_received_at", null));
    return { rows: rows.sort((x, y) => (x.status === y.status ? (x.updated_at < y.updated_at ? -1 : 1) : x.status === "returned" ? -1 : 1)), more: false };
  });

/** A returned parcel is back in the shop. Stock is not changed here: the sale return is made from the invoice. */
export const receiveReturn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: uuid.optional(), code: z.string().trim().min(3).max(60).optional(), note: z.string().trim().max(200).default("") }).refine((x) => !!x.id !== !!x.code, "Scan or choose one parcel").parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "create_sale");
    let s: any;
    if (data.id) s = await own(a, ws, data.id);
    else {
      const code = trackingKey(data.code);
      const hit = async (col: string, v: string) => (await a.from("pos_shipments").select("*").eq("workspace_id", ws).neq("courier", "confirmflow").neq("status", "cancelled").eq(col, v).order("created_at", { ascending: false }).limit(2)).data ?? [];
      let rows = await hit("tracking_number", data.code!);
      if (!rows.length && code !== data.code) rows = await hit("tracking_number", code);
      if (!rows.length) rows = await hit("doc_number", data.code!.toUpperCase());
      if (!rows.length) throw new Error(`No parcel found for ${data.code}`);
      if (rows.length > 1) throw new Error(`${data.code} has more than one parcel. Scan the tracking number instead.`);
      s = rows[0];
    }
    if (s.return_received_at) return { doc: s.doc_number as string, name: s.consignee_name as string, already: true };
    if (!["returning", "returned", "attempted"].includes(s.status)) throw new Error(`${s.doc_number} is not a return. Its status is "${STATUS_LABEL[s.status] ?? s.status}".`);
    const core = await import("./courier-core.server");
    const at = new Date().toISOString();
    // The database clears the received time whenever a parcel enters "returned", so the status is set first.
    if (s.status !== "returned") {
      const { error } = await a.from("pos_shipments").update({ status: "returned", history: core.pushHistory(s.history, { status: "returned", note: "Parcel is back in the shop", by: "staff" }), updated_at: at }).eq("id", s.id).eq("workspace_id", ws);
      fail(error, "Could not save the return");
    }
    const { error } = await a.from("pos_shipments").update({ return_received_at: at, return_note: data.note || null, follow_up_on: null, updated_at: at }).eq("id", s.id).eq("workspace_id", ws).is("return_received_at", null);
    fail(error, "Could not save the return");
    await core.logEvent(a, s, { status: "return_received", note: data.note || null, by: "staff", kind: "return", actorId: context.userId });
    return { doc: s.doc_number as string, name: s.consignee_name as string, already: false };
  });

/* ---------- COD payouts ---------- */

/** Every finished parcel of one courier account that is not in a payout yet, plus the ones already paid (for sheet checks). */
export const listPayoutParcels = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ accountId: uuid }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const rows = await fetchAll<any>(() => a.from("pos_shipments").select("id, doc_number, tracking_number, status, courier_status, cod_amount, city, consignee_name, delivered_at, returned_at, settlement_id").eq("workspace_id", ws).eq("account_id", data.accountId).not("tracking_number", "is", null).is("settlement_id", null).in("status", ["delivered", "returned"]));
    return rows.sort((x, y) => ((x.delivered_at ?? x.returned_at ?? "") < (y.delivered_at ?? y.returned_at ?? "") ? -1 : 1));
  });

/** Finds our parcels for the tracking numbers of a courier's sheet, whatever their state. */
export const findByTracking = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ accountId: uuid, trackings: z.array(z.string().max(60)).min(1).max(3000) }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const want = new Set(data.trackings.map(trackingKey));
    const rows = await fetchAll<any>(() => a.from("pos_shipments").select("id, doc_number, tracking_number, status, courier_status, cod_amount, city, consignee_name, delivered_at, returned_at, settlement_id").eq("workspace_id", ws).eq("account_id", data.accountId).not("tracking_number", "is", null).neq("status", "cancelled"));
    return rows.filter((r) => want.has(trackingKey(r.tracking_number)));
  });

export const savePayout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    clientRef: uuid, accountId: uuid, reference: z.string().trim().max(80).default(""), receivedOn: day, method: z.string().trim().max(30).default(""), note: z.string().trim().max(300).default(""), netReceived: z.number().min(-1e9).max(1e9),
    lines: z.array(z.object({ id: uuid, cod: z.number().min(0).max(1e8), charge: z.number().min(0).max(1e7), tax: z.number().min(0).max(1e7) })).min(1).max(3000),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const g = await server();
    const { a, ws } = await g.guard(context as Ctx, "create_sale");
    const { data: id, error } = await a.rpc("pos_courier_settle", { _ws: ws, _user: context.userId, _client_ref: data.clientRef, _account: data.accountId, _reference: data.reference, _received_on: data.receivedOn, _method: data.method, _note: data.note, _net_received: data.netReceived, _lines: data.lines });
    if (error) throw new Error(/already|belong|twice|negative|not found|least/i.test(error.message) ? error.message : "Could not save the payout");
    await g.audit(a, ws, context.userId, "courier_payout_saved", "pos_courier_settlements", String(id), { parcels: data.lines.length, net: data.netReceived });
    return { id: String(id) };
  });

export const listPayouts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    return await fetchNewest<any>(() => a.from("pos_courier_settlements").select("id, courier, account_id, reference, received_on, method, note, parcels, cod_total, charge_total, tax_total, net_expected, net_received, created_at").eq("workspace_id", ws), 300);
  });

export const getPayout = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: uuid }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    return await fetchAll<any>(() => a.from("pos_shipments").select("id, doc_number, tracking_number, status, consignee_name, cod_amount, cod_received, courier_charge, courier_tax").eq("workspace_id", ws).eq("settlement_id", data.id));
  });

export const deletePayout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: uuid }).parse(d))
  .handler(async ({ data, context }) => {
    const g = await server();
    const { a, ws } = await g.guard(context as Ctx, "admin");
    const { data: n, error } = await a.rpc("pos_courier_unsettle", { _ws: ws, _id: data.id });
    if (error) throw new Error(/not found/i.test(error.message) ? "This payout is already removed" : "Could not remove the payout");
    await g.audit(a, ws, context.userId, "courier_payout_removed", "pos_courier_settlements", data.id, { parcels: Number(n) });
    return { parcels: Number(n) };
  });

/** Asks the courier which of these parcels it has paid for. Reads only; nothing is saved. */
export const checkCourierPayments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ accountId: uuid, ids: z.array(uuid).min(1).max(10) }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("id", data.accountId).eq("workspace_id", ws).maybeSingle();
    if (!acc) throw new Error("Courier account not found");
    const { data: rows } = await a.from("pos_shipments").select("id, tracking_number").eq("workspace_id", ws).eq("account_id", acc.id).in("id", data.ids).not("tracking_number", "is", null);
    const list = (rows ?? []) as { id: string; tracking_number: string }[];
    if (!list.length) return [];
    const { openAccount } = await import("./courier-core.server");
    const { adapter, ctx } = await openAccount(a, acc);
    if (!adapter.payments) throw new Error("This courier does not show payments by API. Use its payment sheet.");
    const info = new Map((await adapter.payments(ctx, list.map((r) => r.tracking_number))).map((p) => [trackingKey(p.tracking), p]));
    return list.map((r) => ({ id: r.id, info: info.get(trackingKey(r.tracking_number)) ?? null }));
  });

/* ---------- Labels, cities, rates, customer, settings ---------- */

/** The courier's own label. Several parcels at once only where the courier puts them in one file (PostEx). */
export const getCourierLabels = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ ids: z.array(uuid).min(1).max(100) }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const rows = (await Promise.all(chunk([...new Set(data.ids)], 50).map(async (ids) => (await a.from("pos_shipments").select("id, account_id, tracking_number, label_url, status").eq("workspace_id", ws).in("id", ids)).data ?? []))).flat() as any[];
    if (rows.length !== new Set(data.ids).size || rows.some((r) => !r.tracking_number)) throw new Error("Choose booked parcels with a tracking number");
    if (rows.some((r) => r.account_id !== rows[0].account_id)) throw new Error("Choose parcels of one courier account");
    const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("workspace_id", ws).eq("id", rows[0].account_id).maybeSingle();
    if (!acc) throw new Error("Courier account not found");
    const { openAccount } = await import("./courier-core.server");
    const { adapter, ctx } = await openAccount(a, acc);
    if (adapter.capabilities(ctx.config).label !== "available") {
      if (rows.length === 1 && rows[0].label_url) return { url: rows[0].label_url as string };
      throw new Error("This courier gives no label here. Print the shop label instead.");
    }
    return await adapter.getLabel(ctx, rows.map((r) => String(r.tracking_number)));
  });

export const getCourierCities = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ accountId: uuid }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("id", data.accountId).eq("workspace_id", ws).eq("is_active", true).maybeSingle();
    if (!acc) throw new Error("Courier account not found");
    const { courierCities, openAccount } = await import("./courier-core.server");
    const { adapter, ctx } = await openAccount(a, acc);
    return { cities: await courierCities(acc, adapter, ctx), needsCode: !!adapter.needsCityCode };
  });

export const getCourierRate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ accountId: uuid, city: z.string().trim().min(2).max(60), weightKg: z.number().positive().max(500), cod: z.number().min(0).max(1e8), pieces: z.number().int().min(1).max(500).default(1) }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("id", data.accountId).eq("workspace_id", ws).eq("is_active", true).maybeSingle();
    if (!acc) throw new Error("Courier account not found");
    const { courierCities, openAccount } = await import("./courier-core.server");
    const { adapter, ctx } = await openAccount(a, acc);
    const hit = (await courierCities(acc, adapter, ctx)).find((c) => cityKey(c.name) === cityKey(data.city));
    if (adapter.needsCityCode && !hit) throw new Error(`This courier has no city "${data.city}"`);
    return await adapter.getRates(ctx, { docNumber: "RATE", name: "-", phone: "-", address: "-", city: hit?.name ?? data.city, cityCode: hit?.code ?? null, cod: data.cod, weightKg: data.weightKg, pieces: data.pieces, items: "-" });
  });

/** What this customer did with earlier parcels (by phone), so staff can take an advance from someone who returns often. */
export const getCustomerHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ phone: z.string().max(30) }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const p = localPhone(data.phone);
    if (p.length < 10) return null;
    const tail = p.replace(/^0/, "");
    const forms = [p, tail, `92${tail}`, `+92${tail}`, `0092${tail}`, `${p.slice(0, 4)}-${p.slice(4)}`, `${p.slice(0, 4)} ${p.slice(4)}`];
    const { data: rows } = await a.from("pos_shipments").select("status, consignee_address, city").eq("workspace_id", ws).neq("courier", "confirmflow").neq("status", "cancelled")
      .in("consignee_phone", forms).order("created_at", { ascending: false }).limit(200);
    const { data: people } = await a.from("customers").select("address, city").eq("workspace_id", ws).in("phone", forms).not("address", "is", null).limit(1);
    const person = (people ?? [])[0], last = (rows ?? [])[0];
    const saved = person?.address?.trim() ? person : last;
    return { ...customerHistory((rows ?? []) as any[]), address: String(saved?.address ?? saved?.consignee_address ?? "").trim(), city: String(saved?.city ?? "").trim() };
  });

/** CRM choices live in each account's settings, apart from the "Push button" default that ConfirmFlow uses. */
export const saveCrmSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ mainAccountId: uuid.nullable(), accounts: z.array(z.object({ id: uuid, cities: z.array(z.string().trim().min(2).max(60)).max(300), autoTrack: z.boolean() })).max(50) }).parse(d))
  .handler(async ({ data, context }) => {
    const g = await server();
    const { a, ws } = await g.guard(context as Ctx, "admin");
    const seen = new Set<string>();
    for (const c of data.accounts.flatMap((x) => x.cities)) { const k = cityKey(c); if (seen.has(k)) throw new Error(`${c} is given to two couriers`); seen.add(k); }
    const { data: accs } = await a.from("pos_courier_accounts").select("id, courier, settings").eq("workspace_id", ws);
    for (const acc of ((accs ?? []) as any[]).filter((x) => x.courier !== "confirmflow")) {
      const mine = data.accounts.find((x) => x.id === acc.id);
      const settings = { ...(acc.settings ?? {}), crmDefault: acc.id === data.mainAccountId, ...(mine ? { cities: mine.cities, autoTrack: mine.autoTrack } : {}) };
      const { error } = await a.from("pos_courier_accounts").update({ settings, updated_at: new Date().toISOString() }).eq("id", acc.id).eq("workspace_id", ws);
      fail(error, "Could not save the settings");
    }
    await g.audit(a, ws, context.userId, "courier_crm_settings", "pos_courier_accounts", data.mainAccountId, { rules: seen.size });
    return { ok: true };
  });

/** Everything a shop label or a handover list needs, for any courier. */
export const getPrintRows = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ ids: z.array(uuid).min(1).max(300) }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const rows = await fetchAllIn<any>([...new Set(data.ids)], (ids) => a.from("pos_shipments").select("id, doc_number, courier, account_id, tracking_number, consignee_name, consignee_phone, consignee_address, city, cod_amount, weight_kg, pieces, item_summary, remarks, created_at, status").eq("workspace_id", ws).in("id", ids));
    return rows.sort((x, y) => (x.created_at < y.created_at ? -1 : 1));
  });

/** Public parcel page for the customer (secret link). Shows no address, phone or money of anyone. */
export const getPublicTracking = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ token: z.string().regex(/^[a-f0-9]{48,80}$/) }).parse(d))
  .handler(async ({ data }) => {
    const { admin } = await import("./courier-core.server");
    const a = await admin();
    const { data: s } = await a.from("pos_shipments").select("id, workspace_id, account_id, doc_number, status, courier, tracking_number, tracking_url, city, consignee_name, booked_at, delivered_at, created_at, updated_at").eq("confirm_token", data.token).maybeSingle();
    if (!s) return null;
    const [{ data: st }, { data: ev }, { data: acc }] = await Promise.all([
      a.from("pos_settings").select("config").eq("workspace_id", s.workspace_id).maybeSingle(),
      a.from("pos_shipment_events").select("status, created_at").eq("shipment_id", s.id).eq("workspace_id", s.workspace_id).in("status", ["booked", "in_transit", "out_for_delivery", "attempted", "returning", "delivered", "returned", "cancelled"]).order("created_at", { ascending: true }).limit(100),
      s.account_id ? a.from("pos_courier_accounts").select("label, courier").eq("id", s.account_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const steps: { status: string; at: string }[] = [];
    for (const e of (ev ?? []) as any[]) if (steps.at(-1)?.status !== e.status) steps.push({ status: e.status, at: e.created_at });
    return {
      business: String((st as any)?.config?.business?.name || "Our store"), phone: String((st as any)?.config?.business?.phone ?? ""), doc: s.doc_number as string, status: s.status as string, city: s.city as string,
      firstName: String(s.consignee_name).split(" ")[0] ?? "", courier: s.courier as string, courierLabel: String(acc?.label ?? ""), tracking: (s.tracking_number as string | null) ?? null, trackingUrl: (s.tracking_url as string | null) ?? null, updatedAt: s.updated_at as string, steps,
    };
  });
