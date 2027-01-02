/** Server functions of Shipments > ConfirmFlow. Nothing here reads or changes the Courier CRM's accounts or parcels. */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { DAY, pkDay } from "./courier-crm";
import { draftTag } from "./confirmflow-order";
import { confirmFlowOverview } from "./confirmflow-overview";
import { fetchAll, fetchAllIn, fetchNewest } from "./fetch-all";
import { sourceEstimateNumber } from "./pos-doc-number";
import { codFromInvoice } from "./shipment-rules";

type Ctx = { supabase: any; userId: string };
const server = () => import("./courier-guard.server");
const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const start = (d: string) => new Date(`${d}T00:00:00+05:00`).toISOString();

export const getConfirmFlowOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ days: z.number().int().min(1).max(365).default(30) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const now = Date.now(), sinceDay = pkDay(now - (data.days - 1) * DAY);
    const [rows, acc, last] = await Promise.all([
      fetchAll<any>(() => a.from("pos_confirmflow_pushes").select("id, status, confirmflow_status, created_at, updated_at, cod:payload->cod_amount, total:payload->order_total, city:payload->>customer_city").eq("workspace_id", ws).gte("created_at", start(sinceDay))),
      a.from("pos_courier_accounts").select("id, label, is_active, is_default, credentials_status, last_test_at, last_validated_at, last_test_result").eq("workspace_id", ws).eq("courier", "confirmflow").order("is_active", { ascending: false }).order("is_default", { ascending: false }).order("created_at").limit(1).maybeSingle(),
      a.from("pos_courier_events").select("received_at").eq("workspace_id", ws).eq("source", "confirmflow").order("received_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    const c = acc.data;
    return {
      days: data.days, ...confirmFlowOverview(rows, { sinceDay, now }),
      account: c ? { id: c.id as string, label: c.label as string, isActive: c.is_active as boolean, isDefault: c.is_default as boolean, keySaved: c.credentials_status === "encrypted", lastTestAt: c.last_test_at as string | null, lastOkAt: c.last_validated_at as string | null, lastTestResult: c.last_test_result as string | null } : null,
      lastUpdateAt: (last.data?.received_at as string | undefined) ?? null,
    };
  });

const LIST = "id, sale_id, shipment_id, external_id, order_number, status, http_status, confirmflow_order_id, confirmflow_status, message, attempts, tracking_number, courier_name, created_at, updated_at, payload";

export const listConfirmFlowOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    search: z.string().max(80).default(""), state: z.enum(["all", "sent", "problem", "sending"]).default("all"), from: day.optional(), to: day.optional(),
    page: z.number().int().min(1).max(10000).default(1), pageSize: z.number().int().min(10).max(500).default(25),
  }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    let q = a.from("pos_confirmflow_pushes").select(LIST, { count: "exact" }).eq("workspace_id", ws);
    if (data.state === "sent") q = q.in("status", ["created", "duplicate"]);
    if (data.state === "problem") q = q.in("status", ["failed", "retry", "conflict"]);
    if (data.state === "sending") q = q.eq("status", "sending");
    if (data.from) q = q.gte("created_at", start(data.from));
    if (data.to) q = q.lt("created_at", new Date(new Date(start(data.to)).getTime() + DAY).toISOString());
    const t = data.search.replace(/[%,()*\\"]/g, "").trim();
    if (t) q = q.or([`order_number.ilike.%${t}%`, `external_id.ilike.%${t}%`, `tracking_number.ilike.%${t}%`, `payload->>customer_name.ilike.%${t}%`, `payload->>customer_phone.ilike.%${t}%`, `payload->>customer_city.ilike.%${t}%`, ...(/^\d{1,15}$/.test(t) ? [`confirmflow_order_id.eq.${t}`] : [])].join(","));
    const at = (data.page - 1) * data.pageSize;
    const { data: rows, count, error } = await q.order("created_at", { ascending: false }).order("id").range(at, at + data.pageSize - 1);
    if (error) throw new Error("Could not load the ConfirmFlow orders");
    return { orders: (rows ?? []) as any[], total: (count as number | null) ?? 0 };
  });

/** Invoices and open estimates that are not in ConfirmFlow yet. */
export const listConfirmFlowReady = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ days: z.number().int().min(1).max(180).default(7), kind: z.enum(["sale", "quotation"]).default("sale"), search: z.string().max(80).default("") }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "view_pos");
    const since = start(pkDay(Date.now() - (data.days - 1) * DAY));
    const t = data.search.replace(/[%,()*\\"]/g, "").trim();
    const { rows, more } = await fetchNewest<any>(() => {
      let q = a.from("pos_sales").select("id, doc_number, doc_type, customer_id, customer_name, customer_phone, grand_total, balance, status, payload, created_at, client_ref").eq("workspace_id", ws).eq("doc_type", data.kind).not("status", "in", "(cancelled,converted)").gte("created_at", since);
      if (t) q = q.or(`doc_number.ilike.%${t}%,customer_name.ilike.%${t}%,customer_phone.ilike.%${t}%`);
      return q;
    }, 1000);
    const ids = rows.map((r) => r.id as string);
    // The same four ways the push itself uses to know that an order is already in ConfirmFlow.
    const drafts = rows.filter((r) => r.client_ref).length;
    const estimates = data.kind === "sale" ? [...new Set(rows.map((r) => sourceEstimateNumber(String(r.doc_number))).filter((x): x is string => !!x))] : [];
    const [pushed, ships, unsaved, est] = await Promise.all([
      fetchAllIn<any>(ids, (x) => a.from("pos_confirmflow_pushes").select("id, sale_id, status").eq("workspace_id", ws).in("sale_id", x)),
      fetchAllIn<any>(ids, (x) => a.from("pos_shipments").select("id, sale_id, courier, status").eq("workspace_id", ws).in("sale_id", x)),
      drafts ? fetchAll<any>(() => a.from("pos_confirmflow_pushes").select("id, external_id").eq("workspace_id", ws).is("sale_id", null).like("external_id", "%DRAFT-%").in("status", ["created", "duplicate"]).gte("created_at", new Date(new Date(since).getTime() - 30 * DAY).toISOString())) : [],
      estimates.length ? fetchAllIn<any>(estimates, (x) => a.from("pos_sales").select("id, doc_number").eq("workspace_id", ws).eq("doc_type", "quotation").eq("status", "converted").in("doc_number", x)) : [],
    ]);
    const estPushed = est.length ? await fetchAllIn<any>(est.map((e) => e.id), (x) => a.from("pos_confirmflow_pushes").select("id, sale_id").eq("workspace_id", ws).in("sale_id", x).in("status", ["created", "duplicate"])) : [];
    const estDone = new Set(est.filter((e) => estPushed.some((p) => p.sale_id === e.id)).map((e) => e.doc_number));
    const tags = new Set(unsaved.map((u) => String(u.external_id).slice(String(u.external_id).indexOf("DRAFT-"))));
    const sent = new Set(pushed.filter((p) => p.status === "created" || p.status === "duplicate").map((p) => p.sale_id));
    const failed = new Set(pushed.filter((p) => p.status !== "created" && p.status !== "duplicate").map((p) => p.sale_id));
    const withCourier = new Set(ships.filter((s) => s.courier !== "confirmflow" && s.status !== "cancelled" && s.status !== "returned").map((s) => s.sale_id));
    const back = new Set(ships.filter((s) => s.status === "returned").map((s) => s.sale_id));
    const open = rows.filter((r) => !sent.has(r.id) && !withCourier.has(r.id) && !(r.client_ref && tags.has(draftTag(String(r.client_ref)))) && !estDone.has(sourceEstimateNumber(String(r.doc_number)) ?? ""));
    const list = open.slice(0, 300);
    const cust = new Map((await fetchAllIn<any>([...new Set(list.map((r) => r.customer_id).filter(Boolean))] as string[], (x) => a.from("customers").select("id, city, address").eq("workspace_id", ws).in("id", x))).map((c) => [c.id, c]));
    return {
      more: more || open.length > list.length,
      invoices: list.map((r) => {
        const ui = (r.payload?.ui ?? r.payload ?? {}) as Record<string, unknown>, c = cust.get(r.customer_id);
        return { id: r.id as string, doc: r.doc_number as string, name: String(r.customer_name ?? ""), phone: String(r.customer_phone ?? ""), city: String(ui["customerCityArea"] || c?.city || ""), address: String(ui["customerAddress"] || c?.address || ""), total: Number(r.grand_total), cod: codFromInvoice(r), createdAt: r.created_at as string, failed: failed.has(r.id), cameBack: back.has(r.id) };
      }),
    };
  });

export const resendConfirmFlowOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: uuid }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "create_sale");
    const { resendPush } = await import("./confirmflow.server");
    return await resendPush(a, ws, context.userId, data.id);
  });

/** Messages that ConfirmFlow sent to our webhook address (admin only). */
export const listConfirmFlowEvents = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { a, ws } = await (await server()).guard(context as Ctx, "admin");
    const { data, error } = await a.from("pos_courier_events").select("id, result, shipment_id, received_at, payload").eq("workspace_id", ws).eq("source", "confirmflow").order("received_at", { ascending: false }).limit(200);
    if (error) throw new Error("Could not load the updates");
    return ((data ?? []) as any[]).map((e) => ({ id: e.id as string, at: e.received_at as string, result: (e.result as string | null) ?? "", matched: !/not found|no order reference/.test(e.result ?? ""), raw: JSON.stringify(e.payload, null, 2).slice(0, 4000) }));
  });

