/** PostEx portal-style dashboard buckets. Classified from the courier's own status wording, falling back to our status. */
export const POSTEX_BUCKETS = [
  { key: "unbooked", label: "Unbooked", like: ["%un-booked%", "%unbooked%"], statuses: ["draft", "awaiting_confirmation", "confirmed", "sent_to_confirmflow", "awaiting_confirmflow", "booking_failed", "confirmflow_failed"] },
  { key: "booked", label: "Booked", like: ["booked"], statuses: ["booked", "pickup_requested"] },
  { key: "warehouse", label: "PostEx Warehouse", like: ["%warehouse%"], statuses: ["in_transit"] },
  { key: "out_for_delivery", label: "Out For Delivery", like: ["%out for delivery%"], statuses: ["out_for_delivery"] },
  { key: "delivered", label: "Delivered", like: ["%delivered%"], statuses: ["delivered"] },
  { key: "attempted", label: "Attempted", like: ["%attempt%"], statuses: ["attempted"] },
  { key: "out_for_return", label: "Out For Return", like: ["%out for return%"], statuses: [] },
  { key: "returned", label: "Returned", like: ["%returned%"], statuses: ["returned"] },
  { key: "under_review", label: "Delivery Under Review", like: ["%under review%"], statuses: [] },
  { key: "transferred", label: "Transferred", like: ["%transfer%"], statuses: [] },
  { key: "unassigned", label: "Un-Assigned By Me", like: ["%un-assigned%", "%unassigned%"], statuses: [] },
  { key: "cancelled", label: "Cancelled", like: ["%cancel%"], statuses: ["cancelled", "cancel_requested", "cancel_failed"] },
] as const;
export type PostexBucket = (typeof POSTEX_BUCKETS)[number]["key"];
export const POSTEX_BUCKET_KEYS = POSTEX_BUCKETS.map((b) => b.key) as [PostexBucket, ...PostexBucket[]];

// Specific wordings first so "Out For Return" never counts as Returned, "Un-Booked" never as Booked.
const ORDER: PostexBucket[] = ["under_review", "out_for_return", "out_for_delivery", "unassigned", "unbooked", "cancelled", "transferred", "warehouse", "attempted", "delivered", "returned", "booked"];
const re = (p: string) => new RegExp("^" + p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$", "i");

export function classifyPostex(r: { status: string; courier_status?: string | null }): PostexBucket | null {
  const cs = (r.courier_status ?? "").trim();
  if (cs) {
    for (const k of ORDER) { const b = POSTEX_BUCKETS.find((x) => x.key === k)!; if (b.like.some((p) => re(p).test(cs))) return k; }
  }
  for (const b of POSTEX_BUCKETS) if ((b.statuses as readonly string[]).includes(r.status)) return b.key;
  return null;
}

export const OPEN_BUCKETS: PostexBucket[] = ["unbooked", "booked", "warehouse", "out_for_delivery", "attempted", "under_review", "transferred", "unassigned"];

export type PostexDashRow = { status: string; courier_status?: string | null; cod_amount: number | string | null; created_at: string };

/** Counts per bucket for rows in range, plus today's figures and pending COD (open parcels). */
export function postexDashboard(rows: PostexDashRow[], sinceIso: string, todayIso: string) {
  const counts = Object.fromEntries(POSTEX_BUCKETS.map((b) => [b.key, 0])) as Record<PostexBucket, number>;
  let total = 0, todayOrders = 0, todayCod = 0, pendingOrders = 0, pendingAmount = 0;
  for (const r of rows) {
    const k = classifyPostex(r);
    const cod = Number(r.cod_amount ?? 0) || 0;
    if (r.created_at >= sinceIso) { total++; if (k) counts[k]++; }
    if (r.created_at >= todayIso) { todayOrders++; todayCod += cod; }
    if (k && OPEN_BUCKETS.includes(k)) { pendingOrders++; pendingAmount += cod; }
  }
  return { total, counts, todayOrders, todayCod, pendingOrders, pendingAmount };
}
