/** Courier API adapters (server-only). Each returns a normalized booking / tracking result. */
import { describeFailure, OutboundError, safeFetch } from "./safe-fetch.server";
import { redactSecrets } from "./courier-crypto";
import { normalizeStatus } from "./courier-wording";

export { normalizeStatus };

export type CourierId = "postex" | "trax" | "leopards" | "tcs" | "mnp" | "manual" | "confirmflow";

export interface ShipmentInput {
  docNumber: string;
  name: string;
  phone: string;
  address: string;
  city: string;
  cityCode?: string | null;
  cod: number;
  weightKg: number;
  pieces: number;
  items: string;
  remarks?: string | null;
  postalCode?: string | null;
  shippingCharges?: number;
}

export interface BookResult { tracking: string; courierStatus?: string; consignment?: string; trackingUrl?: string; labelUrl?: string; /** City spelled or coded the courier's way, when it was looked up. */ cityCode?: string; raw: unknown }
export interface TrackResult { status: string; detail: string; /** Courier's own short code, when it sends one. */ code?: string; note?: string; raw: unknown }

/** The courier may have taken the booking although we got no clear answer: never book again before someone checks its portal. */
export class BookingUncertain extends Error {
  constructor(message: string) { super(message); this.name = "BookingUncertain"; }
}

export type Creds = Record<string, string | undefined>;

/** Official API hosts of the built-in couriers; requests anywhere else are refused. */
export const BUILTIN_HOSTS = ["api.postex.pk", "sonic.pk", "merchantapi.leopardscourier.com", "ociconnect.tcscourier.com", "mnpcourier.com"];

export async function call(url: string, init: { method?: string; headers?: Record<string, string>; body?: string; /** Booking: an unclear answer becomes BookingUncertain. */ booking?: boolean }, c: Creds = {}, allowHosts: string[] | undefined = BUILTIN_HOSTS): Promise<any> {
  const secrets = Object.values(c);
  const { booking, ...req } = init;
  let r;
  try { r = await safeFetch(url, { ...req, secrets, allowHosts, timeoutMs: 20000 }); }
  catch (e) {
    if (booking && e instanceof OutboundError && e.sent) throw new BookingUncertain(`${e.message}. The courier may still have booked it — check the courier's portal first.`);
    throw e;
  }
  if (!r.ok) {
    if (booking && r.status >= 500) throw new BookingUncertain(`${describeFailure(r, secrets)}. The courier may still have booked it — check the courier's portal first.`);
    throw new Error(describeFailure(r, secrets));
  }
  return r.json ?? r.text;
}

/** Downloads a PDF (base64). Throws the courier's own message when it is not a PDF. */
export async function callPdf(url: string, init: { method?: string; headers?: Record<string, string>; body?: string }, c: Creds, who: string): Promise<string> {
  const secrets = Object.values(c);
  const r = await safeFetch(url, { ...init, secrets, allowHosts: BUILTIN_HOSTS, timeoutMs: 30000, maxBytes: 8_000_000, binary: true });
  if (!r.ok) throw new Error(describeFailure(r, secrets));
  const b = r.bytes ?? new Uint8Array(0);
  if (String.fromCharCode(...b.slice(0, 4)) !== "%PDF") {
    const j = r.json as { message?: unknown; error?: unknown; statusMessage?: unknown } | null;
    const m = j && typeof j === "object" ? String(j.message ?? j.error ?? j.statusMessage ?? "") : "";
    throw new Error(m ? redactSecrets(m.slice(0, 200), secrets) : `${who} did not return a label PDF`);
  }
  return toBase64(b);
}

export function toBase64(b: Uint8Array) {
  let bin = "";
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function need(c: Creds, ...keys: string[]) {
  for (const k of keys) if (!c[k]) throw new Error(`Courier account is missing "${k}". Add it in Courier CRM → Couriers.`);
}

/** PostEx keeps API orders "Unbooked" until a pickup (load sheet) is requested for them. */
export function isUnbookedStatus(s: string | null | undefined) {
  return /un-?booked/i.test(String(s ?? ""));
}

export async function bookShipment(courier: CourierId, c: Creds, s: ShipmentInput): Promise<BookResult> {
  if (courier === "postex") {
    need(c, "token");
    if (!c.pickupAddressCode && !c.storeAddressCode) {
      throw new Error("PostEx needs your pickup address code. Open Courier CRM → Couriers → PostEx, press \"Fetch addresses\" and pick your pickup address, then Save.");
    }
    const body = {
      orderRefNumber: s.docNumber,
      invoicePayment: s.cod,
      orderDetail: s.items.slice(0, 250),
      customerName: s.name,
      customerPhone: s.phone,
      deliveryAddress: s.address,
      cityName: s.city,
      invoiceDivision: 1,
      items: s.pieces,
      orderType: c.orderType || "Normal",
      bookingWeight: s.weightKg,
      transactionNotes: s.remarks ?? "",
      ...(c.pickupAddressCode ? { pickupAddressCode: c.pickupAddressCode } : {}),
      ...(c.storeAddressCode ? { storeAddressCode: c.storeAddressCode } : {}),
      ...(c.returnAddressCode ? { returnAddressCode: c.returnAddressCode } : {}),
    };
    const r = await call("https://api.postex.pk/services/integration/api/order/v3/create-order", {
      method: "POST", booking: true, headers: { token: c.token!, "Content-Type": "application/json" }, body: JSON.stringify(body),
    }, c);
    const tn = r?.dist?.trackingNumber;
    if (String(r?.statusCode ?? "200") !== "200" || !tn) throw new Error(r?.statusMessage || "PostEx did not return a tracking number");
    return { tracking: String(tn), courierStatus: String(r?.dist?.orderStatus ?? "Unbooked"), raw: r };
  }
  if (courier === "trax") {
    need(c, "apiKey", "pickupAddressId");
    if (!s.cityCode) throw new Error("Trax needs the destination city ID (enter it in the City code box).");
    const body = {
      service_type_id: 1, pickup_address_id: Number(c.pickupAddressId), information_display: 1,
      consignee_city_id: Number(s.cityCode), consignee_name: s.name, consignee_address: s.address,
      consignee_phone_number_1: s.phone, consignee_email_address: c.email || "orders@example.invalid",
      order_id: s.docNumber, item_product_type_id: 1, item_description: s.items.slice(0, 250),
      item_quantity: s.pieces, item_insurance: 0, pickup_date: new Date().toISOString().slice(0, 10),
      special_instructions: s.remarks || "-", estimated_weight: s.weightKg, shipping_mode_id: 1,
      amount: s.cod, payment_mode_id: 1, charges_mode_id: 4,
    };
    const r = await call("https://sonic.pk/api/shipment/book", {
      method: "POST", booking: true, headers: { Authorization: c.apiKey!, "Content-Type": "application/json" }, body: JSON.stringify(body),
    }, c);
    const tn = r?.tracking_number;
    if (!tn || String(r?.status ?? "0") !== "0") throw new Error(traxMessage(r) || "Trax did not return a tracking number");
    return { tracking: String(tn), raw: r };
  }
  if (courier === "leopards") {
    need(c, "apiKey", "apiPassword");
    if (!s.cityCode) throw new Error("Leopards needs the destination city ID (enter it in the City code box).");
    const body = {
      api_key: c.apiKey, api_password: c.apiPassword,
      booked_packet_weight: Math.max(1, Math.round(s.weightKg * 1000)), booked_packet_no_piece: s.pieces,
      booked_packet_collect_amount: s.cod, booked_packet_order_id: s.docNumber,
      origin_city: c.originCity || "self", destination_city: s.cityCode,
      shipment_name_eng: "self", shipment_email: "self", shipment_phone: "self", shipment_address: "self",
      consignment_name_eng: s.name, consignment_phone: s.phone, consignment_address: s.address,
      special_instructions: s.remarks || s.items.slice(0, 200) || "-",
    };
    const r = await call("https://merchantapi.leopardscourier.com/api/bookPacket/format/json/", {
      method: "POST", booking: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }, c);
    if (Number(r?.status) !== 1 || !r?.track_number) throw new Error(r?.error || "Leopards booking failed");
    return { tracking: String(r.track_number), raw: r };
  }
  throw new Error("This courier is booked manually — enter the tracking number by hand.");
}

export async function trackShipment(courier: CourierId, c: Creds, tracking: string): Promise<TrackResult> {
  if (courier === "postex") {
    need(c, "token");
    const r = await call(`https://api.postex.pk/services/integration/api/order/v1/track-order/${encodeURIComponent(tracking)}`, { headers: { token: c.token! } }, c);
    assertPostexSuccess(r);
    return postexTrackResult(r);
  }
  if (courier === "trax") {
    need(c, "apiKey");
    const r = await call(`https://sonic.pk/api/shipment/track?tracking_number=${encodeURIComponent(tracking)}&type=0`, { headers: { Authorization: c.apiKey! } }, c);
    if (String(r?.status ?? "0") !== "0") throw new Error(traxMessage(r) || "Trax did not find this parcel");
    const ev = newestEvent(Array.isArray(r?.details?.tracking_history) ? r.details.tracking_history : []);
    const st = String(ev?.status ?? r?.details?.status ?? "");
    return { status: normalizeStatus(st), detail: st, raw: r };
  }
  if (courier === "leopards") {
    need(c, "apiKey", "apiPassword");
    const r = await call("https://merchantapi.leopardscourier.com/api/trackBookedPacket/format/json/", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: c.apiKey, api_password: c.apiPassword, track_numbers: tracking }),
    }, c);
    if (Number(r?.status) !== 1) throw new Error(String(r?.error || "Leopards did not find this parcel").slice(0, 200));
    const st = String(r?.packet_list?.[0]?.booked_packet_status ?? "");
    return { status: normalizeStatus(st), detail: st, raw: r };
  }
  throw new Error("Live tracking is not available for this courier.");
}

/** Trax puts the reason in message, and the field problems in errors. */
export function traxMessage(r: any): string {
  const e = r?.errors && typeof r.errors === "object" ? Object.values(r.errors).flat().map(String).join("; ") : "";
  return [r?.message, e].filter(Boolean).map(String).join(": ").slice(0, 300);
}

/** Newest entry of a history list by its own time; lists without readable times keep the courier's first entry. */
export function newestEvent<T extends Record<string, any>>(list: T[]): T | undefined {
  let best = list[0], at = -Infinity;
  for (const e of list) {
    const raw = e["timestamp"] ?? e["date_time"] ?? e["datetime"] ?? e["date"] ?? e["created_at"];
    const t = typeof raw === "number" ? (raw < 1e12 ? raw * 1000 : raw) : Date.parse(String(raw ?? ""));
    if (Number.isFinite(t) && t > at) { at = t; best = e; }
  }
  return best;
}

/** Reads a PostEx track-order response: the exact portal status plus the latest journey message. */
export function postexTrackResult(r: any): TrackResult {
  const hist = Array.isArray(r?.dist?.transactionStatusHistory) ? r.dist.transactionStatusHistory : [];
  const last = hist.length ? String(hist[hist.length - 1]?.transactionStatusMessage ?? "").trim() : "";
  const st = String(r?.dist?.transactionStatus ?? "").trim() || last;
  const status = normalizeStatus(st) || normalizeStatus(last);
  return { status, detail: st, note: last && last !== st ? last : "", raw: r };
}

/** PostEx: cancels an order (only allowed before PostEx picks it up). */
export async function cancelPostex(c: Creds, tracking: string): Promise<void> {
  need(c, "token");
  const r = await call("https://api.postex.pk/services/integration/api/order/v1/cancel-order", {
    method: "PUT", headers: { token: c.token!, "Content-Type": "application/json" }, body: JSON.stringify({ trackingNumber: tracking }),
  }, c);
  const code = String(r?.statusCode ?? "200");
  if (code !== "200") throw new Error(r?.statusMessage || "PostEx did not cancel this order");
}

/** PostEx: requests pickup for parcels by generating their load sheet. Returns the PDF as base64. */
export async function postexLoadSheet(c: Creds, trackings: string[], pickupAddress?: string): Promise<string> {
  need(c, "token");
  const secrets = Object.values(c);
  const res = await safeFetch("https://api.postex.pk/services/integration/api/order/v2/generate-load-sheet", {
    method: "POST", headers: { token: c.token!, "Content-Type": "application/json" },
    body: JSON.stringify({ trackingNumbers: trackings, ...(pickupAddress ? { pickupAddress } : {}) }),
    secrets, allowHosts: BUILTIN_HOSTS, timeoutMs: 30000, maxBytes: 8_000_000, binary: true,
  });
  if (!res.ok) throw new Error(describeFailure(res, secrets));
  const j = res.json as any;
  if (j && typeof j === "object" && j.statusCode && String(j.statusCode) !== "200") throw new Error(j.statusMessage || "PostEx could not create the load sheet");
  const b = res.bytes ?? new Uint8Array(0);
  if (b.length < 5 || String.fromCharCode(...b.slice(0, 4)) !== "%PDF") throw new Error("PostEx did not return a load sheet PDF");
  return toBase64(b);
}

export interface CourierAddress { code: string; address: string; city: string; type: string }

/** Reads one PostEx merchant address entry, tolerating field-name differences between API versions. */
export function parsePostexAddresses(r: unknown): CourierAddress[] {
  const root = r as Record<string, unknown> | null;
  const list = Array.isArray(root?.["dist"]) ? (root!["dist"] as unknown[]) : Array.isArray(r) ? (r as unknown[]) : [];
  const out: CourierAddress[] = [];
  for (const x of list.slice(0, 100)) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const code = o["addressCode"] ?? o["pickupAddressCode"] ?? o["storeAddressCode"] ?? o["code"];
    if (code === undefined || code === null || String(code).trim() === "") continue;
    out.push({
      code: String(code).slice(0, 40),
      address: String(o["address"] ?? o["pickupAddress"] ?? o["addressDetail"] ?? "").slice(0, 200),
      city: String(o["cityName"] ?? o["city"] ?? "").slice(0, 60),
      type: String(o["addressType"] ?? o["type"] ?? "").slice(0, 40),
    });
  }
  return out;
}

/** PostEx: the merchant's registered pickup/return addresses (each has the code used when booking). */
export async function postexAddresses(c: Creds): Promise<CourierAddress[]> {
  need(c, "token");
  const r = await call("https://api.postex.pk/services/integration/api/order/v1/get-merchant-address", { headers: { token: c.token! } }, c);
  assertPostexSuccess(r);
  return parsePostexAddresses(r);
}

function assertPostexSuccess(r: any) {
  if (String(r?.statusCode ?? "") !== "200") throw new Error(r?.statusMessage || "PostEx could not complete this request");
}

/** Read-only merchant setup; never fetches settlements or posts payments. */
export async function postexOptions(c: Creds) {
  need(c, "token");
  const headers = { token: String(c.token) };
  const [cities, types] = await Promise.all([
    call("https://api.postex.pk/services/integration/api/order/v2/get-operational-city", { headers }, c),
    call("https://api.postex.pk/services/integration/api/order/v1/get-order-types", { headers }, c),
  ]);
  assertPostexSuccess(cities); assertPostexSuccess(types);
  return {
    cities: [...new Set<string>((Array.isArray(cities.dist) ? cities.dist : []).filter((x: any) => x.isDeliveryCity !== false && x.isDeliveryCity !== "false").map((x: any) => String(x.operationalCityName ?? "").trim()).filter(Boolean))].sort(),
    orderTypes: (Array.isArray(types.dist) ? types.dist : []).filter((x: unknown): x is string => typeof x === "string" && x.length > 0),
  };
}

/** Official airway bills, downloaded as PDF without revealing the merchant token. */
export async function postexAirwayBills(c: Creds, trackings: string[]) {
  need(c, "token");
  return callPdf(`https://api.postex.pk/services/integration/api/order/v1/getinvoice?trackingNumbers=${encodeURIComponent(trackings.join(","))}`, { headers: { token: String(c.token) } }, c, "PostEx");
}

export async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
