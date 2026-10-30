/**
 * ConfirmFlow Order Push API v1 (https://confirmflow.pk/order_api_docs.php) — pure helpers.
 * Builds the create-only order body and reads ConfirmFlow's reply. No network here, so every rule is testable.
 */

export const CONFIRMFLOW_ENDPOINT = "https://confirmflow.pk/api_push_order.php";
export const CONFIRMFLOW_HOST = "confirmflow.pk";
export const DEFAULT_CONFIRMFLOW_PREFIX = "HBPOS-";
const MAX_AMOUNT = 99_999_999.99;

export interface ConfirmFlowItem { name: string; qty: number; price?: number; sku?: string }

export interface ConfirmFlowOrder {
  external_id: string;
  order_number: string;
  customer_name: string;
  customer_phone: string;
  customer_city: string;
  customer_address: string;
  currency: "PKR";
  order_total: number;
  delivery_charges: number;
  advance_payment: number;
  cod_amount: number;
  items?: ConfirmFlowItem[];
  product_summary?: string;
  qty?: number;
  note?: string;
  dry_run?: boolean;
}

export interface OrderSource {
  externalId: string;
  name: string;
  phone: string;
  city: string;
  address: string;
  /** Final total including delivery, after discounts. */
  total: number;
  delivery: number;
  /** Amount the customer pays on delivery. */
  cod: number;
  lines: { name: string; qty: number; rate?: number; sku?: string | null; unit?: string | null }[];
  /** Used when there are no lines (manual parcels). */
  summary?: string | null;
  pieces?: number;
  note?: string | null;
  /** Shown in ConfirmFlow; defaults to externalId. */
  orderNumber?: string;
  /** Firm's saved shipping method (ConfirmFlow has no field for it, so it leads the note). */
  shippingMethod?: string | null;
}

export type MissingField = "name" | "phone" | "city" | "address";

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const cut = (s: string | null | undefined, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** Stable ConfirmFlow ID: prefix + POS number (+ suffix for extra parcels / manual orders). Max 50 so it can also be the order number. */
export function confirmFlowExternalId(prefix: string | null | undefined, docNumber: string, suffix?: string) {
  const p = (prefix ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20) || DEFAULT_CONFIRMFLOW_PREFIX;
  const doc = docNumber.replace(/^#+/, "").replace(/[^A-Za-z0-9_-]/g, "-").replace(/-+/g, "-");
  const tail = suffix ? `-${suffix.replace(/[^A-Za-z0-9]/g, "").slice(0, 8)}` : "";
  return `${p}${doc}`.slice(0, 50 - tail.length) + tail;
}

/** Short tag for an unsaved bill, taken from its save reference so the saved invoice can be matched later. */
export function draftTag(clientRef: string) {
  return `DRAFT-${clientRef.replace(/[^A-Za-z0-9]/g, "").slice(0, 12).toUpperCase()}`;
}

/** Stable ConfirmFlow ID for an unsaved bill pushed from the WhatsApp popup. */
export function draftExternalId(prefix: string | null | undefined, clientRef: string) {
  return confirmFlowExternalId(prefix, draftTag(clientRef));
}

/** Keeps the message's line breaks (WhatsApp text) while trimming extra spaces. */
const cutNote = (s: string | null | undefined, n: number) => String(s ?? "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);

export function missingFields(s: Pick<OrderSource, "name" | "phone" | "city" | "address">): MissingField[] {
  const m: MissingField[] = [];
  if (!cut(s.name, 255)) m.push("name");
  if (String(s.phone ?? "").replace(/\D/g, "").length < 10) m.push("phone");
  if (cut(s.city, 100).length < 2) m.push("city");
  if (cut(s.address, 2000).length < 3) m.push("address");
  return m;
}

/**
 * Order body per the v1 contract: order_total includes delivery, cod_amount = order_total - advance_payment
 * exactly, delivery/advance never exceed the total. Items are sent only when every quantity is a whole number
 * (1–1000); fractional quantities (e.g. 0.5 kg) go as a product summary instead of being rounded.
 */
export function buildConfirmFlowOrder(s: OrderSource, o: { dryRun?: boolean } = {}): { order: ConfirmFlowOrder | null; missing: MissingField[]; error: string | null } {
  const missing = missingFields(s);
  if (missing.length) return { order: null, missing, error: null };
  const total = round2(Math.max(0, Number(s.total) || 0));
  if (total > MAX_AMOUNT) return { order: null, missing, error: "Order total is too large for ConfirmFlow" };
  const cod = round2(clamp(Number(s.cod) || 0, 0, total));
  const advance = round2(total - cod);
  // The ConfirmFlow portal adds delivery_charges on top of order_total, so delivery travels inside the
  // total (as its own item line / summary note) and delivery_charges stays 0 — otherwise it is charged twice.
  const delivery = round2(clamp(Number(s.delivery) || 0, 0, total));

  const lines = s.lines.filter((l) => cut(l.name, 255) && Number(l.qty) > 0);
  const whole = lines.length >= 1 && lines.length <= (delivery > 0 ? 99 : 100) && lines.every((l) => Number.isInteger(Number(l.qty)) && Number(l.qty) >= 1 && Number(l.qty) <= 1000);
  const order: ConfirmFlowOrder = {
    external_id: s.externalId,
    order_number: (s.orderNumber || s.externalId).slice(0, 50),
    customer_name: cut(s.name, 255),
    customer_phone: cut(s.phone, 50),
    customer_city: cut(s.city, 100),
    customer_address: cut(s.address, 2000),
    currency: "PKR",
    order_total: total,
    delivery_charges: 0,
    advance_payment: advance,
    cod_amount: cod,
  };
  if (whole) {
    order.items = lines.map((l) => {
      const it: ConfirmFlowItem = { name: cut(l.name, 255), qty: Number(l.qty) };
      if (l.rate !== undefined && Number(l.rate) >= 0) it.price = round2(Number(l.rate));
      if (l.sku) it.sku = cut(l.sku, 100);
      return it;
    });
    if (delivery > 0) order.items.push({ name: "Delivery charges", qty: 1, price: delivery });
  } else {
    const fromLines = lines.map((l) => `${cut(l.name, 200)} x ${round2(Number(l.qty))}${l.unit ? ` ${cut(l.unit, 20)}` : ""}`).join(", ");
    const deliveryText = delivery > 0 ? ` + Delivery charges Rs ${delivery}` : "";
    order.product_summary = cut(`${fromLines || s.summary || `Order ${s.externalId}`}${deliveryText}`, 2000);
    order.qty = clamp(Math.trunc(Number(s.pieces) || 1), 1, 1000);
  }
  // The portal list does not show advance_payment for API orders, so the paid/COD split is also written
  // at the top of the note where staff always see it.
  const money = advance > 0 ? `Advance paid: Rs ${advance} | COD to collect: Rs ${cod}` : "";
  const method = cut(s.shippingMethod, 60);
  const note = cutNote([method ? `Shipping method: ${method}` : "", money, s.note].filter((x) => x && String(x).trim()).join("\n"), 4000);
  if (note) order.note = note;
  if (o.dryRun) order.dry_run = true;
  return { order, missing, error: null };
}

export type PushOutcome = "created" | "duplicate" | "dry_run" | "conflict" | "retry" | "failed";

/** Reads a ConfirmFlow reply into what the POS should do next. Retry only where the docs allow it (429 / 5xx). */
export function classifyConfirmFlowReply(status: number, body: unknown): { outcome: PushOutcome; orderId: number | null; cfStatus: string | null; message: string } {
  const j = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const orderId = Number.isFinite(Number(j["order_id"])) && j["order_id"] !== null && j["order_id"] !== undefined ? Number(j["order_id"]) : null;
  const cfStatus = typeof j["status"] === "string" ? (j["status"] as string).slice(0, 60) : null;
  const errs = Array.isArray(j["errors"]) ? (j["errors"] as unknown[]).map(String).join("; ") : j["errors"] && typeof j["errors"] === "object" ? Object.values(j["errors"] as object).map(String).join("; ") : "";
  const text = String(j["message"] ?? j["error"] ?? (errs || "")).replace(/\s+/g, " ").slice(0, 240);
  if ((status === 200 || status === 201) && j["success"] !== false) {
    if (j["dry_run"] === true) return { outcome: "dry_run", orderId, cfStatus, message: text || "Dry run OK — key and fields accepted, no order created." };
    if (j["duplicate"] === true || (status === 200 && j["created"] === false)) return { outcome: "duplicate", orderId, cfStatus, message: text || "Already in ConfirmFlow." };
    return { outcome: "created", orderId, cfStatus, message: text || "Order created in ConfirmFlow." };
  }
  if (status === 409) return { outcome: "conflict", orderId, cfStatus, message: `This order is already in ConfirmFlow with different details. Edit it in the ConfirmFlow portal.${text ? ` (${text})` : ""}` };
  if (status === 429) return { outcome: "retry", orderId, cfStatus, message: "ConfirmFlow limit reached (60 orders per minute). Wait one minute and press Push again." };
  if (status >= 500) return { outcome: "retry", orderId, cfStatus, message: "ConfirmFlow had a problem. Press Push again in a moment — the order will not be duplicated." };
  if (status === 401) return { outcome: "failed", orderId, cfStatus, message: "ConfirmFlow did not accept the API key. Generate a new Order API key in ConfirmFlow and save it in Courier Settings." };
  if (status === 403) return { outcome: "failed", orderId, cfStatus, message: "This API key belongs to a different ConfirmFlow store." };
  if (status === 422) return { outcome: "failed", orderId, cfStatus, message: `ConfirmFlow rejected the order details${text ? `: ${text}` : "."}` };
  return { outcome: "failed", orderId, cfStatus, message: `ConfirmFlow responded ${status}${text ? `: ${text}` : ""}` };
}
