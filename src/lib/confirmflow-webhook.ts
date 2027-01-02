/** Reads a ConfirmFlow webhook message (pure). ConfirmFlow's order API sends no status today, so unknown wording must never change an order. */
import { mapCourierStatus, type ParcelStatus } from "./courier-status";

export interface ConfirmFlowEvent {
  /** Every reference in the message that may name our order. */
  refs: string[];
  orderId: number | null;
  /** The status wording exactly as sent. */
  text: string;
  decision: "confirmed" | "cancelled" | null;
  delivery: ParcelStatus;
  tracking: string;
  courier: string;
}

const str = (v: unknown, n = 120) => (v === null || v === undefined || typeof v === "object" ? "" : String(v).trim().slice(0, n));

export function readConfirmFlowEvent(body: unknown): ConfirmFlowEvent {
  const top = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const inner = (k: string) => (top[k] && typeof top[k] === "object" && !Array.isArray(top[k]) ? (top[k] as Record<string, unknown>) : {});
  const p: Record<string, unknown> = { ...top, ...inner("data"), ...inner("order") };
  const first = (...keys: string[]) => { for (const k of keys) { const v = str(p[k]); if (v) return v; } return ""; };
  const refs = [...new Set(["external_id", "externalId", "order_number", "orderNumber", "order_ref", "orderRef", "reference", "invoice_no", "order_id", "orderId"].map((k) => str(p[k])).filter(Boolean))];
  const oid = Number(first("confirmflow_order_id", "order_id", "orderId"));
  const status = first("order_status", "orderStatus", "status");
  const text = status || first("event", "type");
  const t = text.toLowerCase().replace(/[._-]+/g, " ").trim();
  const waiting = /pending|awaiting|unconfirm|not confirm|to confirm|no answer|call ?back|hold/.test(t);
  const confirmed = !waiting && /\bconfirmed\b|\bconfirm\b|order confirmation received/.test(t);
  const cancelled = !waiting && !confirmed && /cancel|reject|declin|refused by customer/.test(t);
  const tracking = first("tracking_number", "trackingNumber", "tracking", "cn", "consignment_no", "consignment_number");
  return {
    refs, orderId: Number.isSafeInteger(oid) && oid > 0 ? oid : null, text, decision: confirmed ? "confirmed" : cancelled ? "cancelled" : null,
    delivery: confirmed || cancelled || waiting ? "" : mapCourierStatus("confirmflow", t), tracking: tracking.slice(0, 60), courier: first("courier", "courier_name", "courierName").slice(0, 60),
  };
}
