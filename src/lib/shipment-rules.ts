/** Pure shipment rules shared by the server functions, the Shipments screen and tests. */

export const BOOKING_FILTERS = ["all", "not_booked", "booked", "failed", "cancelled"] as const;
export const DELIVERY_FILTERS = ["all", "in_transit", "delivered", "returned"] as const;
export const PAYMENT_FILTERS = ["all", "paid", "partial", "unpaid"] as const;
export type BookingFilter = (typeof BOOKING_FILTERS)[number];
export type DeliveryFilter = (typeof DELIVERY_FILTERS)[number];

export const NOT_BOOKED_STATUSES = ["draft", "awaiting_confirmation", "confirmed", "sent_to_confirmflow", "awaiting_confirmflow"];
export const IN_TRANSIT_STATUSES = ["booked", "in_transit", "out_for_delivery", "attempted", "returning"];
/** Statuses that free the invoice for a new (non-additional) shipment. */
export const CLOSED_STATUSES = ["cancelled", "returned"];

/** Status list allowed by the booking + delivery filters, or null for "no restriction". Empty array = nothing matches. */
export function statusesFor(booking: BookingFilter, delivery: DeliveryFilter): string[] | null {
  let set: string[] | null = null;
  const b: Record<Exclude<BookingFilter, "all">, string[]> = {
    not_booked: NOT_BOOKED_STATUSES,
    booked: [...IN_TRANSIT_STATUSES, "delivered", "returned"],
    failed: ["booking_failed"],
    cancelled: ["cancelled"],
  };
  const d: Record<Exclude<DeliveryFilter, "all">, string[]> = {
    in_transit: IN_TRANSIT_STATUSES, delivered: ["delivered"], returned: ["returned"],
  };
  if (booking !== "all") set = b[booking];
  if (delivery !== "all") set = set ? set.filter((s) => d[delivery].includes(s)) : d[delivery];
  return set;
}

export interface ShipmentSummary { total: number; booked: number; inTransit: number; delivered: number; returned: number; cancelled: number; failed: number }

export function summarize(rows: { status: string }[]): ShipmentSummary {
  const m: ShipmentSummary = { total: rows.length, booked: 0, inTransit: 0, delivered: 0, returned: 0, cancelled: 0, failed: 0 };
  for (const r of rows) {
    if (r.status === "booked") m.booked++;
    else if (["in_transit", "out_for_delivery", "attempted", "returning"].includes(r.status)) m.inTransit++;
    else if (r.status === "delivered") m.delivered++;
    else if (r.status === "returned") m.returned++;
    else if (r.status === "cancelled") m.cancelled++;
    else if (r.status === "booking_failed") m.failed++;
  }
  return m;
}

/** Why a new shipment for this invoice is not allowed, or null. */
export function duplicateShipmentError(existing: { status: string; doc_number: string; tracking_number: string | null; additional_parcel?: boolean }[], additionalParcel: boolean): string | null {
  if (additionalParcel) return null;
  const open = existing.find((s) => !CLOSED_STATUSES.includes(s.status) && !s.additional_parcel);
  if (!open) return null;
  return `Invoice ${open.doc_number} already has a shipment${open.tracking_number ? ` (tracking ${open.tracking_number})` : ""}. Tick "Additional parcel" to send another one.`;
}

/** COD = what the customer still owes on the invoice (never negative). */
export function codFromInvoice(inv: { balance: number | string | null; status?: string | null }): number {
  if (inv.status === "cancelled") return 0;
  return Math.max(0, Math.round((Number(inv.balance) || 0) * 100) / 100);
}

/** Courier-specific required fields, checked before the booking preview. */
export function shipmentFieldErrors(courier: string, f: { name: string; phone: string; address: string; city: string; cityCode?: string; weightKg: number; pieces: number; cod: number }): string[] {
  const e: string[] = [];
  if (!f.name.trim()) e.push("Customer name is required");
  if (f.phone.replace(/\D/g, "").length < 10) e.push("Enter a valid phone number");
  if (f.address.trim().length < 3) e.push("Address is required");
  if (f.city.trim().length < 2) e.push("City is required");
  if (!(f.weightKg > 0)) e.push("Weight must be more than 0");
  if (!(f.pieces >= 1)) e.push("Pieces must be at least 1");
  if (!(f.cod >= 0)) e.push("COD cannot be negative");
  if (courier === "mnp" && f.cod > 99_999) e.push("M&P takes COD up to Rs 99,999 per parcel");
  if (courier === "tcs" && f.cod > 250_000) e.push("TCS takes COD up to Rs 250,000 per parcel");
  return e;
}
