/**
 * TCS, M&P and the extra Leopards / Trax operations (server-only). Request and reply shapes follow the couriers' published
 * guides; every reply is checked before it is trusted, and anything unclear becomes an error instead of a guess.
 */
import { BookingUncertain, call, callPdf, need, newestEvent, traxMessage, type BookResult, type CourierAddress, type Creds, type ShipmentInput, type TrackResult } from "./courier-booking.server";
import { mapCourierStatus } from "./courier-status";

export interface CourierCity { code: string; name: string }
export interface PaymentInfo { tracking: string; cod: number | null; charges: number | null; tax: number | null; paid: boolean | null; paidOn: string | null; reference: string | null }
export type Advice = "reattempt" | "return" | "hold";

const json = (body: unknown, headers: Record<string, string> = {}) => ({ method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", ...headers }, body: JSON.stringify(body) });
const qs = (o: Record<string, string | number>) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();
const text = (v: unknown, n = 200) => (v === null || v === undefined || typeof v === "object" ? "" : String(v).trim().slice(0, n));
const num = (v: unknown): number | null => { if (v === null || v === undefined || v === "") return null; const n = Number(String(v).replace(/[,\s]/g, "").replace(/^(rs|pkr)\.?/i, "")); return Number.isFinite(n) ? n : null; };
/** Reads a key whatever its capital letters: couriers are not consistent between replies. */
export function pick(o: unknown, ...keys: string[]): unknown {
  if (!o || typeof o !== "object" || Array.isArray(o)) return undefined;
  const want = keys.map((k) => k.toLowerCase().replace(/[^a-z0-9]/g, ""));
  for (const w of want) for (const [k, v] of Object.entries(o)) if (k.toLowerCase().replace(/[^a-z0-9]/g, "") === w && v !== null && v !== undefined) return v;
  return undefined;
}
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") as Record<string, unknown>[] : v && typeof v === "object" ? [v as Record<string, unknown>] : []);
const isTrue = (v: unknown) => v === true || /^(true|1|success|ok)$/i.test(String(v ?? "").trim());
const wholeRupees = (n: number) => Math.round(n);

/* ---------- TCS (Envio / OCI Connect) ---------- */

const TCS = "https://ociconnect.tcscourier.com";
const tcsHead = (c: Creds) => ({ Authorization: `Bearer ${c.token}`, Accept: "application/json" });

/** The second, short-lived token that TCS wants inside each booking. Kept for 40 minutes per login. */
const tcsTokens = new Map<string, { value: string; at: number }>();
async function tcsAccess(c: Creds): Promise<string> {
  need(c, "token", "username", "password");
  const key = `${c.username}|${c.token!.slice(-16)}|${c.password!.length}`;
  const had = tcsTokens.get(key);
  if (had && Date.now() - had.at < 40 * 60_000) return had.value;
  const r = await call(`${TCS}/ecom/api/authentication/token?${qs({ username: c.username!, password: c.password! })}`, { headers: tcsHead(c) }, c);
  const value = text(pick(r, "accesstoken", "accessToken") ?? pick(pick(r, "detail", "data", "result"), "accesstoken"), 4000);
  if (!value) throw new Error(`TCS did not accept the username or password${text(pick(r, "message")) ? `: ${text(pick(r, "message"))}` : ""}`);
  tcsTokens.set(key, { value, at: Date.now() });
  return value;
}
export function clearCourierTokens() { tcsTokens.clear(); }

export async function tcsBook(c: Creds, s: ShipmentInput): Promise<BookResult> {
  need(c, "token", "username", "password", "accountNo", "costCenterCode", "shipperName", "shipperAddress", "shipperCity", "shipperPhone");
  const cod = wholeRupees(s.cod);
  if (cod > 250_000) throw new Error("TCS takes COD up to Rs 250,000 per parcel");
  const weight = Math.max(0.5, s.weightKg);
  const parts = s.name.trim().split(/\s+/);
  const last = parts.length > 1 ? parts.pop()! : "";
  const desc = (s.items || s.docNumber).replace(/\s+/g, " ").slice(0, 200);
  const body = {
    accesstoken: await tcsAccess(c), consignmentno: "",
    shipperinfo: { tcsaccount: c.accountNo, shippername: c.shipperName, address1: c.shipperAddress, countrycode: "PK", countryname: "Pakistan", cityname: c.shipperCity, mobile: c.shipperPhone },
    consigneeinfo: { firstname: parts.join(" "), middlename: "", lastname: last, address1: s.address.slice(0, 400), countrycode: "PK", countryname: "Pakistan", cityname: s.city, email: "", mobile: s.phone },
    shipmentinfo: {
      costcentercode: c.costCenterCode, referenceno: s.docNumber, contentdesc: desc, servicecode: c.serviceCode || "O", currency: "PKR", codamount: cod, declaredvalue: cod,
      weightinkg: weight, pieces: s.pieces, remarks: (s.remarks ?? "").slice(0, 200), fragile: false,
      skus: [{ description: desc, quantity: s.pieces, weight, uom: "KG", unitprice: cod }],
    },
  };
  const r = await call(`${TCS}/ecom/api/booking/create`, { ...json(body, tcsHead(c)), booking: true }, c);
  const cn = text(pick(r, "consignmentNo", "consignmentNumber", "cn") ?? pick(pick(r, "detail", "data", "result"), "consignmentNo", "consignmentNumber", "cn"), 40);
  if (!cn) {
    const m = text(pick(r, "message", "error", "status"));
    if (/success/i.test(m)) throw new BookingUncertain("TCS accepted the parcel but sent no consignment number. Check the TCS portal first.");
    throw new Error(m ? `TCS: ${m}` : "TCS did not return a consignment number");
  }
  return { tracking: cn, consignment: cn, courierStatus: "Booked", raw: r };
}

export async function tcsTrack(c: Creds, tn: string): Promise<TrackResult> {
  need(c, "token");
  const r = await call(`${TCS}/tracking/api/Tracking/GetDynamicTrackDetail?${qs({ consignee: tn })}`, { headers: tcsHead(c) }, c);
  return readTcsTracking(r);
}
export function readTcsTracking(r: unknown): TrackResult {
  const delivery = list(pick(r, "deliveryinfo"));
  const points = list(pick(r, "checkpoints"));
  const d = newestEvent(delivery), p = newestEvent(points);
  const code = text(pick(d, "code"), 10), st = text(pick(d, "status")) || text(pick(p, "status"));
  if (!st && !code) {
    if (/fail|no (data|record)|not found/i.test(text(pick(r, "message")))) throw new Error("TCS did not find this consignment yet");
    return { status: "booked", detail: "Booked", raw: r };
  }
  return { status: mapCourierStatus("tcs", st, code), detail: st || code, code, note: text(pick(d, "station"), 80), raw: r };
}

export async function tcsCancel(c: Creds, tn: string) {
  const r = await call(`${TCS}/ecom/api/booking/cancel`, json({ consignmentnumber: tn, accesstoken: await tcsAccess(c) }, tcsHead(c)), c);
  const m = text(pick(r, "message", "error", "status"));
  if (!/success|cancel/i.test(m) || /fail|unable|cannot|not |error/i.test(m)) throw new Error(m ? `TCS: ${m}` : "TCS did not confirm the cancellation");
}

export async function tcsLabel(c: Creds, tn: string) {
  need(c, "token", "username", "password");
  return callPdf(`${TCS}/ecom/api/print/label?${qs({ consignmentno: tn, shipperdetail: "true", accesstoken: await tcsAccess(c) })}`, { headers: { Authorization: `Bearer ${c.token}` } }, c, "TCS");
}

export async function tcsCities(c: Creds): Promise<CourierCity[]> {
  need(c, "token");
  const r = await call(`${TCS}/ecom/api/setup/citylistbycountry?${qs({ countrycode: "PK", accesstoken: await tcsAccess(c) })}`, { headers: tcsHead(c) }, c);
  return cities(list(pick(r, "detail", "data", "result", "cities") ?? r).map((x) => ({ code: text(pick(x, "citycode", "code", "areacode"), 20), name: text(pick(x, "cityname", "name", "city"), 80) })));
}

export async function tcsPayment(c: Creds, tn: string): Promise<PaymentInfo> {
  need(c, "token", "accountNo");
  const r = await call(`${TCS}/ecom/api/Payment/status?${qs({ customerno: c.accountNo!, consignmentno: tn, accesstoken: await tcsAccess(c) })}`, { headers: tcsHead(c) }, c);
  const o = list(pick(r, "detail", "data", "result"))[0] ?? {};
  const st = text(pick(o, "payment status", "paymentstatus"));
  return { tracking: tn, cod: num(pick(o, "amount paid", "codamount", "amountpaid")), charges: num(pick(o, "delivery charges", "courier_charges", "deliverycharges")), tax: num(pick(o, "gst", "tax")), paid: st ? /^(y|yes|paid)$/i.test(st) : null, paidOn: text(pick(o, "payment date", "paymentdate"), 30) || null, reference: text(pick(o, "invoice no", "cheque no", "payment id"), 60) || null };
}

/* ---------- M&P (Muller & Phipps) ---------- */

const MNP = "https://mnpcourier.com/mycodapi/api";
const mnpUser = (c: Creds) => { need(c, "username", "password", "accountNo"); return { username: c.username!, password: c.password!, AccountNo: c.accountNo! }; };
const mnpFail = (r: unknown, fallback: string) => { const o = list(r)[0]; const m = text(pick(o, "message", "messege", "error")); return new Error(m ? `M&P: ${m}` : fallback); };

export async function mnpBook(c: Creds, s: ShipmentInput): Promise<BookResult> {
  const u = mnpUser(c);
  need(c, "locationId");
  const cod = wholeRupees(s.cod);
  if (cod > 99_999) throw new Error("M&P takes COD up to Rs 99,999 per parcel");
  if (s.pieces > 99) throw new Error("M&P takes up to 99 pieces per parcel");
  const body = {
    ...u, consigneeName: s.name.slice(0, 50), consigneeAddress: s.address.slice(0, 255), consigneeMobNo: s.phone, consigneeEmail: "", destinationCityName: s.city,
    pieces: s.pieces, weight: s.weightKg, codAmount: cod, custRefNo: s.docNumber.slice(0, 50), productDetails: (s.items || s.docNumber).replace(/\s+/g, " ").slice(0, 50),
    fragile: "NO", service: c.serviceType || "Overnight", remarks: (s.remarks ?? "").slice(0, 400), insuranceValue: "0", locationID: c.locationId, InsertType: 19,
    ReturnLocation: c.returnLocationId || c.locationId, subAccountId: c.subAccountId || 0,
  };
  const r = await call(`${MNP}/Booking/InsertBookingData`, { ...json(body), booking: true }, c);
  const o = list(r)[0];
  const cn = text(pick(o, "orderReferenceId", "consignmentNumber"), 40);
  if (!isTrue(pick(o, "isSuccess", "isSucces"))) throw mnpFail(r, "M&P did not book this parcel");
  if (!cn) throw new BookingUncertain("M&P accepted the parcel but sent no consignment number. Check the M&P portal first.");
  return { tracking: cn, consignment: cn, courierStatus: "Booked", raw: r };
}

async function mnpTracking(c: Creds, tns: string[]) {
  const u = mnpUser(c);
  const r = await call(`${MNP}/Tracking/Bulk_Consignment_Tracking_New`, json({ Username: u.username, Password: u.password, AccountNo: u.AccountNo, Consignments: tns.slice(0, 200) }), c);
  const top = list(r)[0];
  const rows = list(pick(top, "tracking_Details", "trackingDetails"));
  if (!rows.length) throw mnpFail(r, "M&P did not find this consignment yet");
  return rows;
}
export function readMnpTracking(row: Record<string, unknown>): TrackResult {
  const events = list(pick(row, "CNTrackingDetail")).map((e) => ({ date: text(pick(e, "TransactionTime", "TransactionDate"), 40), status: text(pick(e, "TrackingStatus", "status")), place: text(pick(e, "Location"), 80) }));
  const last = newestEvent(events);
  const st = text(pick(row, "ConsignmentStatus", "CurrentStatus")) || last?.status || "";
  if (!st) return { status: "booked", detail: "Booked", raw: row };
  return { status: mapCourierStatus("mnp", st), detail: st, note: last?.place ?? "", raw: row };
}
export async function mnpTrack(c: Creds, tn: string): Promise<TrackResult> {
  const rows = await mnpTracking(c, [tn]);
  return readMnpTracking(rows.find((x) => text(pick(x, "ConsignmentNumber")) === tn) ?? rows[0]!);
}

export async function mnpPayments(c: Creds, tns: string[]): Promise<PaymentInfo[]> {
  const rows = await mnpTracking(c, tns);
  return rows.map((x) => {
    const inv = list(pick(x, "CNTrackingInvDetail"))[0] ?? {};
    const id = text(pick(x, "PaymentID"), 60), on = text(pick(x, "PaymentDate"), 30), paid = num(pick(x, "AmountPaid"));
    return { tracking: text(pick(x, "ConsignmentNumber"), 40), cod: paid, charges: num(pick(inv, "AmountInvoiced")), tax: null, paid: !!id && id !== "0" && (paid ?? 0) > 0, paidOn: on || null, reference: id && id !== "0" ? id : null };
  }).filter((x) => x.tracking);
}

export async function mnpCancel(c: Creds, tn: string) {
  const u = mnpUser(c);
  need(c, "locationId");
  const r = await call(`${MNP}/Booking/VoidConsignment`, json({ Username: u.username, password: u.password, locationID: c.locationId, consignmentNumberList: [tn] }), c);
  if (!isTrue(pick(list(r)[0], "isSuccess", "isSucces"))) throw mnpFail(r, "M&P did not confirm the cancellation");
}

export async function mnpCities(c: Creds): Promise<CourierCity[]> {
  const r = await call(`${MNP}/Branches/Get_Cities_All?${qs(mnpUser(c))}`, { headers: { Accept: "application/json" } }, c);
  const top = list(r)[0];
  const names = pick(top, "City", "Cities");
  if (!Array.isArray(names) || !names.length) throw mnpFail(r, "M&P did not return its city list");
  return cities(names.map((x) => ({ code: "", name: text(x, 80) })));
}

export async function mnpLocations(c: Creds): Promise<CourierAddress[]> {
  const r = await call(`${MNP}/Locations/Get_locations?${qs(mnpUser(c))}`, { headers: { Accept: "application/json" } }, c);
  const top = list(r)[0];
  const rows = list(pick(top, "locationList", "locations"));
  if (!rows.length) throw mnpFail(r, "M&P did not return any pickup location");
  return rows.map((x) => ({ code: text(pick(x, "locationID"), 40), address: text(pick(x, "locationAddress")), city: text(pick(x, "locationName"), 60), type: "Pickup" })).filter((x) => x.code);
}

/** M&P: what to do with a parcel on hold. */
export async function mnpAdvise(c: Creds, tn: string, a: { advice: Advice; remarks: string; address?: string; phone?: string }) {
  const u = mnpUser(c);
  const option = { hold: 1, return: 2, reattempt: 3 }[a.advice];
  const r = await call(`${MNP}/ShipperAdvice/CloseShipperAdvice?${qs({
    username: u.username, password: u.password, accountno: u.AccountNo, consignment: tn, adviceoption: option, reattempt: a.advice === "reattempt" ? (a.address ? 2 : 1) : 0,
    remarks: a.remarks.slice(0, 200), consigneeaddress: a.address ?? "", consigneeno: a.phone ?? "",
  })}`, { headers: { Accept: "application/json" } }, c);
  if (!isTrue(pick(list(r)[0], "isSuccess", "isSucces"))) throw mnpFail(r, "M&P did not accept the advice");
}

/* ---------- Leopards: cities, cancel, payments, rate ---------- */

const LCS = "https://merchantapi.leopardscourier.com/api";
async function lcs(c: Creds, op: string, body: Record<string, unknown> = {}) {
  need(c, "apiKey", "apiPassword");
  const r = await call(`${LCS}/${op}/format/json/`, json({ api_key: c.apiKey, api_password: c.apiPassword, ...body }), c);
  if (String((r as any)?.status) !== "1") throw new Error(`Leopards: ${text(pick(r, "error", "message")) || "request was not accepted"}`);
  return r;
}
export async function leopardsCities(c: Creds): Promise<CourierCity[]> {
  return cities(list(pick(await lcs(c, "getAllCities"), "city_list")).map((x) => ({ code: text(pick(x, "id"), 20), name: text(pick(x, "name"), 80) })));
}
export async function leopardsCancel(c: Creds, tn: string) { await lcs(c, "cancelBookedPackets", { cn_numbers: tn }); }
export async function leopardsPayments(c: Creds, tns: string[]): Promise<PaymentInfo[]> {
  const rows = list(pick(await lcs(c, "getPaymentDetails", { cn_numbers: tns.join(",") }), "payment_list"));
  return rows.map((x) => {
    const st = text(pick(x, "status", "payment_status"));
    return { tracking: text(pick(x, "booked_packet_cn", "track_number", "cn_number"), 40), cod: num(pick(x, "booked_packet_collect_amount", "collect_amount", "cod_amount")), charges: num(pick(x, "shipment_charges", "charges")), tax: null, paid: st ? /paid/i.test(st) && !/un-?paid|not paid/i.test(st) : null, paidOn: text(pick(x, "payment_date", "paid_date", "invoice_cheque_date"), 30) || null, reference: text(pick(x, "invoice_cheque_no", "cheque_no"), 60) || null };
  }).filter((x) => x.tracking);
}
export async function leopardsRate(c: Creds, s: ShipmentInput): Promise<number> {
  const from = c.originCity && /^\d+$/.test(c.originCity) ? c.originCity : "";
  if (!from) throw new Error("Save the Leopards origin city ID to see rates");
  const r = await lcs(c, "getTariffDetails", { packet_weight: Math.round(s.weightKg * 1000), shipment_type: 10, origin_city: from, destination_city: s.cityCode, cod_amount: wholeRupees(s.cod) });
  const p = pick(r, "packet_charges");
  const total = num(pick(p, "total_charges")) ?? num(pick(r, "total_charges"));
  const parts = ["shipment_charges", "cash_handling", "insurance_charges", "gst_amount", "fuel_surcharge_amount"].map((k) => num(pick(p, k)));
  const amount = total ?? (parts[0] === null ? null : parts.reduce<number>((a, b) => a + (b ?? 0), 0));
  if (amount === null || amount === undefined) throw new Error("Leopards did not return a rate");
  return Math.round(amount * 100) / 100;
}

/* ---------- Trax: cities, pickup addresses, label, cancel, payment ---------- */

const TRAX = "https://sonic.pk/api";
async function trax(c: Creds, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  need(c, "apiKey");
  const r = await call(`${TRAX}${path}`, { ...init, headers: { Accept: "application/json", ...init.headers, Authorization: c.apiKey! } }, c);
  if (String((r as any)?.status) !== "0") throw new Error(`Trax: ${traxMessage(r) || "request was not accepted"}`);
  return r;
}
export async function traxCities(c: Creds): Promise<CourierCity[]> {
  return cities(list(pick(await trax(c, "/cities"), "cities")).map((x) => ({ code: text(pick(x, "id"), 20), name: text(pick(x, "name"), 80) })));
}
export async function traxPickups(c: Creds): Promise<CourierAddress[]> {
  return list(pick(await trax(c, "/pickup_addresses"), "pickup_addresses")).map((x) => ({ code: text(pick(x, "id"), 40), address: text(pick(x, "address")), city: text(pick(pick(x, "city"), "name") ?? pick(x, "city_name"), 60), type: text(pick(x, "person_of_contact"), 40) || "Pickup" })).filter((x) => x.code);
}
export async function traxLabel(c: Creds, tn: string) {
  need(c, "apiKey");
  return callPdf(`${TRAX}/shipment/air_waybill?${qs({ tracking_number: tn, type: 1 })}`, { headers: { Authorization: c.apiKey! } }, c, "Trax");
}
export async function traxCancel(c: Creds, tn: string) { await trax(c, "/shipment/cancel", json({ tracking_number: tn })); }
export async function traxPayment(c: Creds, tn: string): Promise<PaymentInfo> {
  const r = await trax(c, `/shipment/payments?${qs({ tracking_number: tn })}`);
  const p = pick(r, "payment", "payments", "details") ?? r;
  const o = list(p)[0] ?? {};
  const st = text(pick(o, "payment_status", "current_payment_status") ?? pick(r, "current_payment_status", "payment_status"));
  return { tracking: tn, cod: num(pick(o, "cod_amount", "amount")), charges: num(pick(o, "total_charges", "charges")), tax: num(pick(o, "gst")), paid: st ? /paid/i.test(st) && !/un-?paid|not paid/i.test(st) : null, paidOn: text(pick(o, "payment_date", "paid_at", "date"), 30) || null, reference: text(pick(o, "payment_id", "invoice_number", "id"), 60) || null };
}

/* ---------- PostEx: payment status ---------- */

export async function postexPayment(c: Creds, tn: string): Promise<PaymentInfo> {
  need(c, "token");
  const r = await call(`https://api.postex.pk/services/integration/api/order/v1/payment-status/${encodeURIComponent(tn)}`, { headers: { token: c.token! } }, c);
  if (String((r as any)?.statusCode ?? "") !== "200") throw new Error(text(pick(r, "statusMessage")) || "PostEx could not check this payment");
  const d = pick(r, "dist");
  const settled = pick(d, "settle", "settled");
  return { tracking: tn, cod: null, charges: num(pick(d, "transactionFee")), tax: num(pick(d, "transactionTax")), paid: settled === undefined ? null : isTrue(settled), paidOn: text(pick(d, "settlementDate"), 30) || null, reference: text(pick(d, "cprNumber_1", "cprNumber1", "cprNumber"), 60) || null };
}

function cities(rows: CourierCity[]) {
  const seen = new Set<string>();
  return rows.filter((x) => { const k = x.name.toLowerCase(); if (!x.name || seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => a.name.localeCompare(b.name));
}
