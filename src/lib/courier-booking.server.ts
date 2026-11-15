/** Courier API adapters (server-only). Each returns a normalized booking / tracking result. */
import { describeFailure, safeFetch } from "./safe-fetch.server";

export type CourierId = "postex" | "trax" | "leopards" | "manual" | "confirmflow";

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
}

export interface BookResult { tracking: string; courierStatus?: string; raw: unknown }
export interface TrackResult { status: string; detail: string; note?: string; raw: unknown }

type Creds = Record<string, string | undefined>;

/** Official API hosts of the built-in couriers; requests anywhere else are refused. */
const BUILTIN_HOSTS = ["api.postex.pk", "sonic.pk", "merchantapi.leopardscourier.com"];

async function call(url: string, init: { method?: string; headers?: Record<string, string>; body?: string }, c: Creds = {}, allowHosts: string[] | undefined = BUILTIN_HOSTS): Promise<any> {
  const secrets = Object.values(c);
  const r = await safeFetch(url, { ...init, secrets, allowHosts, timeoutMs: 20000 });
  if (!r.ok) throw new Error(describeFailure(r, secrets));
  return r.json ?? r.text;
}

function need(c: Creds, ...keys: string[]) {
  for (const k of keys) if (!c[k]) throw new Error(`Courier account is missing "${k}". Add it in Courier Settings.`);
}

/** Map any courier wording to our simple status set. Returns "" when the wording is not recognised (keep the current status). */
export function normalizeStatus(s: string): string {
  const t = s.toLowerCase().trim();
  if (!t) return "";
  // PostEx: "Un-Assigned By Me" / "Booking Cancelled by Merchant" are merchant cancellations; "Expired" never moved.
  if (/cancel|un-?assigned|expired/.test(t)) return "cancelled";
  if (/deliver(ed)?\b|delivered to|successfully delivered/.test(t) && !/undeliver|not deliver|under review|out for deliver|waiting for deliver|enroute for deliver/.test(t)) return "delivered";
  if (/return|rto|refused/.test(t)) return "returned";
  if (/under review|attempt|fail|undeliver/.test(t)) return "attempted";
  if (/out for delivery|enroute for delivery|en-route for delivery/.test(t)) return "out_for_delivery";
  if (/un-?booked|merchant'?s? warehouse|^booked|\bbooked\b|created|pending|awaiting/.test(t)) return "booked";
  if (/transit|arriv|dispatch|depart|hub|picked|en.?route|warehouse|waiting for delivery|received/.test(t)) return "in_transit";
  return "";
}

/** PostEx keeps API orders "Unbooked" until a pickup (load sheet) is requested for them. */
export function isUnbookedStatus(s: string | null | undefined) {
  return /un-?booked/i.test(String(s ?? ""));
}

export async function bookShipment(courier: CourierId, c: Creds, s: ShipmentInput): Promise<BookResult> {
  if (courier === "postex") {
    need(c, "token");
    if (!c.pickupAddressCode && !c.storeAddressCode) {
      throw new Error("PostEx needs your pickup address code. Open Courier Settings → PostEx → Edit, press \"Fetch from PostEx\" and pick your pickup address, then Save.");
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
      method: "POST", headers: { token: c.token!, "Content-Type": "application/json" }, body: JSON.stringify(body),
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
      method: "POST", headers: { Authorization: c.apiKey!, "Content-Type": "application/json" }, body: JSON.stringify(body),
    }, c);
    const tn = r?.tracking_number;
    if (!tn) throw new Error(r?.message || "Trax did not return a tracking number");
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
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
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
    const list = r?.details?.tracking_history ?? [];
    const st = String(list[0]?.status ?? r?.details?.status ?? "");
    return { status: normalizeStatus(st), detail: st, raw: r };
  }
  if (courier === "leopards") {
    need(c, "apiKey", "apiPassword");
    const r = await call("https://merchantapi.leopardscourier.com/api/trackBookedPacket/format/json/", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: c.apiKey, api_password: c.apiPassword, track_numbers: tracking }),
    }, c);
    const st = String(r?.packet_list?.[0]?.booked_packet_status ?? "");
    return { status: normalizeStatus(st), detail: st, raw: r };
  }
  throw new Error("Live tracking is not available for this courier.");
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
  let bin = "";
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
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
  const res = await safeFetch(`https://api.postex.pk/services/integration/api/order/v1/getinvoice?trackingNumbers=${encodeURIComponent(trackings.join(","))}`, {
    headers: { token: String(c.token) }, secrets: Object.values(c), allowHosts: BUILTIN_HOSTS,
    timeoutMs: 30000, maxBytes: 8_000_000, binary: true,
  });
  if (!res.ok) throw new Error(describeFailure(res, Object.values(c)));
  const bytes = res.bytes ?? new Uint8Array();
  if (String.fromCharCode(...bytes.slice(0, 4)) !== "%PDF") throw new Error("PostEx did not return an airway bill PDF");
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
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
