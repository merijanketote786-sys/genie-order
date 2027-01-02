/** ConfirmFlow Order Push (server-only): sends one order, records the result, keeps retries idempotent. */
import { CONFIRMFLOW_ENDPOINT, CONFIRMFLOW_HOST, buildConfirmFlowOrder, missingFields, draftExternalId, draftTag, classifyConfirmFlowReply, confirmFlowExternalId, type ConfirmFlowOrder, type MissingField, type OrderSource, type PushOutcome } from "./confirmflow-order";
import { safeFetch, type SafeFetchOptions } from "./safe-fetch.server";
import { codFromInvoice } from "./shipment-rules";
import { sourceEstimateNumber } from "./pos-doc-number";

type Admin = any;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SendResult { outcome: PushOutcome; http: number | null; orderId: number | null; cfStatus: string | null; message: string }

/** One POST with bounded backoff on timeouts / 5xx (same body + same Idempotency-Key every time). */
export async function sendConfirmFlowOrder(apiKey: string, order: ConfirmFlowOrder, opts: Pick<SafeFetchOptions, "resolver" | "fetcher"> & { backoffMs?: number[] } = {}): Promise<SendResult> {
  const backoff = opts.backoffMs ?? [800, 2000];
  const body = JSON.stringify(order);
  let last: SendResult = { outcome: "retry", http: null, orderId: null, cfStatus: null, message: "ConfirmFlow did not respond. Press Push again — the order will not be duplicated." };
  for (let attempt = 0; attempt <= backoff.length; attempt++) {
    try {
      const r = await safeFetch(CONFIRMFLOW_ENDPOINT, {
        method: "POST", body, allowHosts: [CONFIRMFLOW_HOST], maxRedirects: 0, timeoutMs: 20000, secrets: [apiKey],
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "application/json", "Idempotency-Key": order.external_id },
        resolver: opts.resolver, fetcher: opts.fetcher,
      });
      const c = classifyConfirmFlowReply(r.status, r.json);
      last = { ...c, http: r.status };
      if (!(c.outcome === "retry" && r.status >= 500)) return last;
    } catch {
      // Timeout / network: the order may or may not be saved — retrying with the same ID is safe.
    }
    if (attempt < backoff.length) await wait(backoff[attempt]!);
  }
  return last;
}

/** Synthetic dry run for "Test" in ConfirmFlow Setup: checks the key, creates nothing. */
export async function testConfirmFlowKey(apiKey: string) {
  const { order } = buildConfirmFlowOrder({
    externalId: "HBPOS-TEST-DRYRUN", name: "Integration Test", phone: "03001234567", city: "Lahore", address: "House 10, Example Road, Lahore",
    total: 2500, delivery: 200, cod: 2000, lines: [{ name: "Example product", qty: 2, rate: 1150, sku: "SKU-1" }], note: "HB POS connection test",
  }, { dryRun: true });
  const r = await sendConfirmFlowOrder(apiKey, order!, { backoffMs: [] });
  return r.outcome === "dry_run" || r.outcome === "created" || r.outcome === "duplicate"
    ? { ok: true, message: "ConfirmFlow accepted the API key (dry run — no order was created)." }
    : { ok: false, message: r.message };
}

/** An unsaved bill from the billing page (details exactly as shown in the WhatsApp popup). */
export interface DraftOrder {
  clientRef: string; /** Number shown on the bill (invoice/estimate). */ orderNumber?: string; kind: "sale" | "quotation"; /** Saved bill being edited, if any. */ sourceSaleId?: string; name: string; phone: string; city: string; address: string;
  total: number; delivery: number; paid: number; note?: string;
  lines: { name: string; qty: number; rate?: number; sku?: string; unit?: string }[];
}
export type PushTarget = { saleId: string } | { shipmentId: string } | { draft: DraftOrder };
export interface Overrides { name?: string; phone?: string; city?: string; address?: string }

export type PushResponse =
  | { ok: true; already: boolean; orderId: number | null; externalId: string; message: string; orderNumber?: string }
  | { ok: false; needs: { missing: MissingField[]; name: string; phone: string; city: string; address: string } }
  | { ok: false; error: string; retryable: boolean; orderNumber?: string };

async function saleSource(a: Admin, ws: string, saleId: string) {
  const { data: sale } = await a.from("pos_sales").select("id, doc_type, doc_number, status, client_ref, customer_id, customer_name, customer_phone, delivery, grand_total, balance, notes, payload").eq("id", saleId).eq("workspace_id", ws).maybeSingle();
  if (!sale || (sale.doc_type !== "sale" && sale.doc_type !== "quotation")) throw new Error("Invoice or estimate not found");
  if (sale.status === "cancelled") throw new Error(sale.doc_type === "quotation" ? "This estimate is cancelled" : "This invoice is cancelled");
  // A converted estimate lives on as its invoice — push the invoice so the order is not created twice.
  if (sale.doc_type === "quotation" && sale.status === "converted") throw new Error("This estimate is already converted to an invoice. Push the invoice instead.");
  const { data: items } = await a.from("pos_sale_items").select("name, sku, unit, qty, rate").eq("sale_id", saleId).eq("workspace_id", ws).limit(200);
  const ui = (sale.payload?.ui ?? sale.payload ?? {}) as Record<string, unknown>;
  let cust: { city?: string | null; address?: string | null } | null = null;
  if (sale.customer_id) cust = (await a.from("customers").select("city, address").eq("id", sale.customer_id).eq("workspace_id", ws).maybeSingle()).data;
  return {
    sale,
    lines: ((items ?? []) as any[]).map((i) => ({ name: String(i.name ?? ""), qty: Number(i.qty), rate: Number(i.rate), sku: i.sku, unit: i.unit })),
    name: String(sale.customer_name ?? ""), phone: String(sale.customer_phone ?? ""),
    city: String(ui["customerCityArea"] || cust?.city || ""), address: String(ui["customerAddress"] || cust?.address || ""),
  };
}

/** Builds the order for an invoice or shipment, then pushes it once. Already-pushed orders are returned, never re-created. */
export async function pushToConfirmFlow(a: Admin, ws: string, userId: string, target: PushTarget, overrides: Overrides = {}): Promise<PushResponse> {
  const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("workspace_id", ws).eq("courier", "confirmflow").eq("is_active", true).order("is_default", { ascending: false }).order("created_at").limit(1).maybeSingle();
  if (!acc) return { ok: false, error: "Connect ConfirmFlow first: Shipments → ConfirmFlow → Setup (paste your ConfirmFlow Order API key).", retryable: false };
  const { credentialsFor } = await import("./courier-secrets.server");
  const creds = await credentialsFor(a, acc);
  if (!creds["apiKey"]) return { ok: false, error: "Save your ConfirmFlow Order API key first: Shipments → ConfirmFlow → Setup.", retryable: false };
  const prefix = creds["orderPrefix"];

  let src: OrderSource;
  let saleId: string | null = null;
  let shipmentId: string | null = null;
  let shipment: any = null;
  let reservedNumber: string | undefined;
  let saleDoc: { doc_type: string; doc_number: string; client_ref?: string | null } | null = null;
  if ("draft" in target) {
    const d = target.draft;
    const total = Math.max(0, Number(d.total) || 0);
    const externalId = draftExternalId(prefix, d.clientRef);
    let orderNumber = (d.orderNumber ?? "").trim();
    if (!orderNumber) {
      // Unsaved bill without a number: take the real next invoice/estimate number once (re-used on every retry);
      // the billing page saves the bill with this same number so POS and ConfirmFlow match.
      const prev = (await a.from("pos_confirmflow_pushes").select("order_number").eq("workspace_id", ws).eq("external_id", externalId).maybeSingle()).data;
      if (prev?.order_number && prev.order_number !== externalId) orderNumber = String(prev.order_number);
      else {
        const who = { name: overrides.name ?? d.name, phone: overrides.phone ?? d.phone, city: overrides.city ?? d.city, address: overrides.address ?? d.address };
        const miss = missingFields(who);
        if (miss.length) return { ok: false, needs: { missing: miss, name: who.name ?? "", phone: who.phone ?? "", city: who.city ?? "", address: who.address ?? "" } };
        const { data: num, error } = await a.rpc("pos_reserve_doc_number", { _ws: ws, _kind: d.kind });
        if (error || !num) return { ok: false, error: "Could not get the next invoice number. Please try again.", retryable: true };
        orderNumber = String(num);
      }
    }
    reservedNumber = orderNumber;
    src = {
      externalId, orderNumber, name: overrides.name ?? d.name, phone: overrides.phone ?? d.phone,
      city: overrides.city ?? d.city, address: overrides.address ?? d.address, total, delivery: Number(d.delivery) || 0,
      // Paid amount on the bill (sale or estimate) is the advance; only the remaining credit is COD.
      cod: Math.max(0, total - Math.max(0, Number(d.paid) || 0)), lines: d.lines, note: d.note,
    };
  } else if ("saleId" in target) {
    const s = await saleSource(a, ws, target.saleId);
    saleId = s.sale.id; saleDoc = s.sale;
    src = {
      externalId: confirmFlowExternalId(prefix, s.sale.doc_number), orderNumber: s.sale.doc_number, name: overrides.name ?? s.name, phone: overrides.phone ?? s.phone,
      city: overrides.city ?? s.city, address: overrides.address ?? s.address, total: Number(s.sale.grand_total), delivery: Number(s.sale.delivery),
      cod: codFromInvoice(s.sale), lines: s.lines, note: s.sale.notes,
    };
  } else {
    const { data: sh } = await a.from("pos_shipments").select("*").eq("id", target.shipmentId).eq("workspace_id", ws).maybeSingle();
    if (!sh) throw new Error("Shipment not found");
    if (sh.status === "cancelled") throw new Error("This shipment is cancelled");
    shipment = sh; shipmentId = sh.id;
    const base = { name: overrides.name ?? sh.consignee_name, phone: overrides.phone ?? sh.consignee_phone, city: overrides.city ?? sh.city, address: overrides.address ?? sh.consignee_address, cod: Number(sh.cod_amount), note: sh.remarks, pieces: Number(sh.pieces) };
    if (sh.sale_id && !sh.additional_parcel) {
      const s = await saleSource(a, ws, sh.sale_id);
      saleId = s.sale.id; saleDoc = s.sale;
      src = { ...base, externalId: confirmFlowExternalId(prefix, s.sale.doc_number), orderNumber: s.sale.doc_number, total: Math.max(Number(sh.cod_amount), Number(s.sale.grand_total)), delivery: Number(s.sale.delivery), lines: s.lines };
    } else {
      src = { ...base, externalId: confirmFlowExternalId(prefix, sh.doc_number, String(sh.id).slice(0, 6)), orderNumber: sh.doc_number || undefined, total: Number(sh.cod_amount), delivery: Number(sh.shipping_charges ?? 0), lines: [], summary: sh.item_summary };
    }
  }

  // An invoice that is already in ConfirmFlow (even under an older prefix) is never pushed twice.
  let done = saleId
    ? (await a.from("pos_confirmflow_pushes").select("*").eq("workspace_id", ws).eq("sale_id", saleId).in("status", ["created", "duplicate"]).limit(1).maybeSingle()).data
    : (await a.from("pos_confirmflow_pushes").select("*").eq("workspace_id", ws).eq("external_id", src.externalId).in("status", ["created", "duplicate"]).maybeSingle()).data;
  // Editing a saved bill that is already in ConfirmFlow: the order exists, so it is not sent again.
  if (!done && "draft" in target && target.draft.sourceSaleId) {
    done = (await a.from("pos_confirmflow_pushes").select("*").eq("workspace_id", ws).eq("sale_id", target.draft.sourceSaleId).in("status", ["created", "duplicate"]).limit(1).maybeSingle()).data;
  }
  // A bill pushed from the WhatsApp popup before saving is the same ConfirmFlow order as the saved bill.
  if (!done && saleId && saleDoc?.client_ref) {
    done = (await a.from("pos_confirmflow_pushes").select("*").eq("workspace_id", ws).like("external_id", `%${draftTag(String(saleDoc.client_ref))}`).in("status", ["created", "duplicate"]).limit(1).maybeSingle()).data;
  }
  // An invoice converted from an estimate that was already pushed is the same ConfirmFlow order.
  if (!done && saleId && saleDoc?.doc_type === "sale") {
    const qt = sourceEstimateNumber(String(saleDoc.doc_number));
    const { data: est } = qt ? await a.from("pos_sales").select("id").eq("workspace_id", ws).eq("doc_type", "quotation").eq("doc_number", qt).eq("status", "converted").limit(1).maybeSingle() : { data: null };
    if (est) done = (await a.from("pos_confirmflow_pushes").select("*").eq("workspace_id", ws).eq("sale_id", est.id).in("status", ["created", "duplicate"]).limit(1).maybeSingle()).data;
  }
  if (done) {
    if (shipmentId && !done.shipment_id) await a.from("pos_confirmflow_pushes").update({ shipment_id: shipmentId, updated_at: new Date().toISOString() }).eq("id", done.id);
    return { ok: true, already: true, orderId: done.confirmflow_order_id, externalId: done.external_id, orderNumber: "draft" in target ? (done.order_number ?? reservedNumber) : undefined, message: `Already in ConfirmFlow${done.confirmflow_order_id ? ` (order #${done.confirmflow_order_id})` : ""}.` };
  }

  const built = buildConfirmFlowOrder(src);
  if (built.missing.length) return { ok: false, needs: { missing: built.missing, name: src.name ?? "", phone: src.phone ?? "", city: src.city ?? "", address: src.address ?? "" } };
  if (!built.order) return { ok: false, error: built.error ?? "Order could not be prepared", retryable: false };

  // Claim the push row (unique per firm + external_id) so double clicks cannot send twice at once.
  const now = new Date().toISOString();
  const { data: inserted } = await a.from("pos_confirmflow_pushes").upsert({
    workspace_id: ws, account_id: acc.id, sale_id: saleId, shipment_id: shipmentId, external_id: src.externalId, order_number: built.order.order_number,
    status: "sending", payload: built.order, attempts: 1, created_by: userId,
  }, { onConflict: "workspace_id,external_id", ignoreDuplicates: true }).select("*");
  let row = (inserted ?? [])[0];
  let order = built.order;
  if (!row) {
    const { data: prev } = await a.from("pos_confirmflow_pushes").select("*").eq("workspace_id", ws).eq("external_id", src.externalId).maybeSingle();
    if (!prev) return { ok: false, error: "Could not start the push. Please try again.", retryable: true };
    if (prev.status === "created" || prev.status === "duplicate") return { ok: true, already: true, orderId: prev.confirmflow_order_id, externalId: prev.external_id, orderNumber: prev.order_number ?? reservedNumber, message: "Already in ConfirmFlow." };
    if (prev.status === "sending" && Date.now() - new Date(prev.updated_at).getTime() < 60_000) return { ok: false, error: "This order is being sent to ConfirmFlow right now. Wait a moment.", retryable: true };
    // After a timeout / 5xx / 429 the docs require the exact same body; after a rejection, send the corrected details.
    if (prev.status === "retry" || prev.status === "sending") order = prev.payload as ConfirmFlowOrder;
    const { data: claimed } = await a.from("pos_confirmflow_pushes").update({ status: "sending", payload: order, attempts: Number(prev.attempts) + 1, account_id: acc.id, shipment_id: prev.shipment_id ?? shipmentId, updated_at: now })
      .eq("id", prev.id).eq("status", prev.status).select("*");
    row = (claimed ?? [])[0];
    if (!row) return { ok: false, error: "This order is being sent to ConfirmFlow right now. Wait a moment.", retryable: true };
  }

  const r = await sendConfirmFlowOrder(creds["apiKey"], order);
  const status = r.outcome === "dry_run" ? "failed" : r.outcome;
  await a.from("pos_confirmflow_pushes").update({
    status, http_status: r.http, confirmflow_order_id: r.orderId, confirmflow_status: r.cfStatus, message: r.message.slice(0, 300), updated_at: new Date().toISOString(),
  }).eq("id", row.id);
  // Log only the ID, HTTP status and returned order ID — never the key or full customer data.
  try {
    await a.from("audit_log").insert({ workspace_id: ws, action: "confirmflow_push", entity: shipmentId ? "pos_shipments" : "pos_sales", entity_id: shipmentId ?? saleId, details: { external_id: src.externalId, http: r.http, outcome: r.outcome, order_id: r.orderId }, created_by: userId });
  } catch { /* audit must not block */ }

  const ok = r.outcome === "created" || r.outcome === "duplicate";
  const sid = shipmentId ?? (saleId ? (await a.from("pos_shipments").select("id").eq("workspace_id", ws).eq("sale_id", saleId).neq("status", "cancelled").order("created_at", { ascending: false }).limit(1).maybeSingle()).data?.id : null);
  if (sid) {
    const core = await import("./courier-core.server");
    const s = shipment ?? (await a.from("pos_shipments").select("*").eq("id", sid).maybeSingle()).data;
    if (s) {
      const note = ok ? `ConfirmFlow order${r.orderId ? ` #${r.orderId}` : ""} · ${src.externalId}` : r.message;
      if (ok && s.courier === "confirmflow" && !s.tracking_number) {
        await a.from("pos_shipments").update({ status: "sent_to_confirmflow", last_error: null, history: core.pushHistory(s.history, { status: "sent_to_confirmflow", note, by: "user" }), updated_at: new Date().toISOString() }).eq("id", s.id);
      } else if (!ok && s.courier === "confirmflow") {
        await a.from("pos_shipments").update({ last_error: r.message.slice(0, 300), updated_at: new Date().toISOString() }).eq("id", s.id);
      }
      await core.logEvent(a, s, { status: ok ? "sent_to_confirmflow" : "confirmflow_failed", note, by: "user", kind: "confirmflow", actorId: userId });
    }
  }
  return ok
    ? { ok: true, already: r.outcome === "duplicate", orderId: r.orderId, externalId: src.externalId, orderNumber: reservedNumber, message: r.outcome === "duplicate" ? "Already in ConfirmFlow." : `Order pushed to ConfirmFlow${r.cfStatus ? ` (${r.cfStatus})` : ""}.` }
    : { ok: false, error: r.message, retryable: r.outcome === "retry", orderNumber: reservedNumber };
}

/** Sends a failed order again exactly as it was prepared (also bills that were pushed before saving). */
export async function resendPush(a: Admin, ws: string, userId: string, id: string): Promise<PushResponse> {
  const { data: p } = await a.from("pos_confirmflow_pushes").select("*").eq("id", id).eq("workspace_id", ws).maybeSingle();
  if (!p) throw new Error("Order not found");
  if (p.status === "created" || p.status === "duplicate") return { ok: true, already: true, orderId: p.confirmflow_order_id, externalId: p.external_id, message: "Already in ConfirmFlow." };
  // Saved bills are built again, so corrected customer details and amounts are used.
  if (p.sale_id) return pushToConfirmFlow(a, ws, userId, { saleId: p.sale_id });
  if (p.shipment_id) return pushToConfirmFlow(a, ws, userId, { shipmentId: p.shipment_id });
  const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("workspace_id", ws).eq("courier", "confirmflow").eq("is_active", true).order("is_default", { ascending: false }).order("created_at").limit(1).maybeSingle();
  if (!acc) return { ok: false, error: "Connect ConfirmFlow first (ConfirmFlow → Setup).", retryable: false };
  const { credentialsFor } = await import("./courier-secrets.server");
  const key = (await credentialsFor(a, acc))["apiKey"];
  if (!key) return { ok: false, error: "Save your ConfirmFlow Order API key first (ConfirmFlow → Setup).", retryable: false };
  if (p.status === "sending" && Date.now() - new Date(p.updated_at).getTime() < 60_000) return { ok: false, error: "This order is being sent right now. Wait a moment.", retryable: true };
  const { data: claimed } = await a.from("pos_confirmflow_pushes").update({ status: "sending", attempts: Number(p.attempts) + 1, account_id: acc.id, updated_at: new Date().toISOString() }).eq("id", p.id).eq("status", p.status).eq("updated_at", p.updated_at).select("id");
  if (!(claimed ?? []).length) return { ok: false, error: "This order is being sent right now. Wait a moment.", retryable: true };
  const r = await sendConfirmFlowOrder(key, p.payload as ConfirmFlowOrder);
  await a.from("pos_confirmflow_pushes").update({ status: r.outcome === "dry_run" ? "failed" : r.outcome, http_status: r.http, confirmflow_order_id: r.orderId, confirmflow_status: r.cfStatus, message: r.message.slice(0, 300), updated_at: new Date().toISOString() }).eq("id", p.id);
  try { await a.from("audit_log").insert({ workspace_id: ws, action: "confirmflow_push", entity: "pos_confirmflow_pushes", entity_id: p.id, details: { external_id: p.external_id, http: r.http, outcome: r.outcome, order_id: r.orderId }, created_by: userId }); } catch { /* audit must not block */ }
  return r.outcome === "created" || r.outcome === "duplicate"
    ? { ok: true, already: r.outcome === "duplicate", orderId: r.orderId, externalId: p.external_id, message: r.outcome === "duplicate" ? "Already in ConfirmFlow." : "Order pushed to ConfirmFlow." }
    : { ok: false, error: r.message, retryable: r.outcome === "retry" };
}

/** Latest push per invoice / shipment for showing "In ConfirmFlow" badges. */
export async function pushStatus(a: Admin, ws: string, q: { saleIds?: string[]; shipmentId?: string }) {
  let query = a.from("pos_confirmflow_pushes").select("sale_id, shipment_id, status, confirmflow_order_id, external_id, message, updated_at").eq("workspace_id", ws).order("updated_at", { ascending: false }).limit(200);
  if (q.shipmentId) query = query.eq("shipment_id", q.shipmentId);
  else if (q.saleIds?.length) query = query.in("sale_id", q.saleIds);
  else return [];
  return ((await query).data ?? []) as { sale_id: string | null; shipment_id: string | null; status: string; confirmflow_order_id: number | null; external_id: string; message: string | null; updated_at: string }[];
}
