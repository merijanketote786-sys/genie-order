/** The couriers answer from made-up replies here, shaped like their API documents. No request leaves the machine. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { leopardsPayments, leopardsRate, mnpAdvise, mnpBook, mnpCancel, mnpPayments, mnpTrack, clearCourierTokens, tcsBook, tcsCancel, tcsPayment, tcsTrack, traxCancel, traxPayment, postexPayment } from "./courier-providers.server";
import { BookingUncertain } from "./courier-booking.server";
import { adapterFor } from "./courier-adapters.server";
import { emptyCustomConfig } from "./courier-config";

const PARCEL = { docNumber: "INV-1", name: "Ali Raza Khan", phone: "03001234567", address: "House 1, Street 2", city: "Lahore", cityCode: "789", cod: 1500.4, weightKg: 0.2, pieces: 2, items: "Soap x 2\nBrush x 1" };
const TCS = { token: "tok-1234567890123456", username: "u", password: "pw-long-1", accountNo: "A1", costCenterCode: "001", shipperName: "Shop", shipperAddress: "Main Road", shipperCity: "Karachi", shipperPhone: "03110000000" };
const MNP = { username: "u", password: "pw-long-1", accountNo: "A1", locationId: "7" };

type Sent = { url: string; body: any };
let sent: Sent[] = [];
const original = globalThis.fetch;
/** First rule whose text is in the address answers; a function may throw to act like a lost connection. */
function answer(rules: Record<string, unknown>) {
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("dns-query")) return Response.json({ Answer: [{ type: 1, data: "104.21.1.1" }] });
    sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    const hit = Object.entries(rules).find(([k]) => url.includes(k));
    if (!hit) throw new Error(`no reply for ${url}`);
    const v = typeof hit[1] === "function" ? (hit[1] as () => unknown)() : hit[1];
    return v instanceof Response ? v : Response.json(v);
  }) as typeof fetch;
}
beforeEach(() => { sent = []; clearCourierTokens(); });
afterEach(() => { globalThis.fetch = original; });
const lost = () => { throw new TypeError("network connection was lost"); };

test("TCS: logs in once, books with whole rupees and at least half a kilo", async () => {
  answer({ "authentication/token": { accesstoken: "AT" }, "booking/create": { message: "SUCCESS", consignmentNo: "77900001" } });
  assert.equal((await tcsBook(TCS, PARCEL)).tracking, "77900001");
  await tcsBook(TCS, PARCEL);
  assert.equal(sent.filter((x) => x.url.includes("authentication")).length, 1);
  const b = sent.find((x) => x.url.includes("booking/create"))!.body;
  assert.equal(b.accesstoken, "AT"); assert.equal(b.shipmentinfo.codamount, 1500); assert.equal(b.shipmentinfo.weightinkg, 0.5); assert.equal(b.consigneeinfo.firstname, "Ali Raza"); assert.equal(b.consigneeinfo.lastname, "Khan");
});

test("TCS: a refusal can be tried again, a lost or unclear answer cannot", async () => {
  answer({ "authentication/token": { accesstoken: "AT" }, "booking/create": { message: "Invalid cost center" } });
  await assert.rejects(tcsBook(TCS, PARCEL), (e: Error) => !(e instanceof BookingUncertain) && /Invalid cost center/.test(e.message));
  answer({ "booking/create": { message: "SUCCESS" } });
  await assert.rejects(tcsBook(TCS, PARCEL), BookingUncertain);
  answer({ "booking/create": lost });
  await assert.rejects(tcsBook(TCS, PARCEL), BookingUncertain);
  answer({ "booking/create": () => new Response("<html>gateway</html>", { status: 502 }) });
  await assert.rejects(tcsBook(TCS, PARCEL), BookingUncertain);
  await assert.rejects(tcsBook(TCS, { ...PARCEL, cod: 300_000 }), /250,000/);
  await assert.rejects(tcsBook({ ...TCS, costCenterCode: "" }, PARCEL), /missing/i);
});

test("TCS: tracking reads the newest event; cancel and payment need a clear answer", async () => {
  answer({ GetDynamicTrackDetail: { deliveryinfo: [{ datetime: "2026-12-30 15:00", status: "DELIVERED", code: "OK", station: "LHE" }, { datetime: "2026-12-29 10:00", status: "Out for delivery" }], checkpoints: [{ datetime: "2026-12-28 10:00", status: "Arrived" }] } });
  assert.equal((await tcsTrack(TCS, "77900001")).status, "delivered");
  answer({ GetDynamicTrackDetail: { message: "No data found" } });
  await assert.rejects(tcsTrack(TCS, "1"), /did not find/);
  answer({ "authentication/token": { accesstoken: "AT" }, "booking/cancel": { message: "Unable to cancel" }, "Payment/status": { detail: [{ "payment status": "Y", "amount paid": "1,500", "delivery charges": "250", gst: "40", "payment date": "2026-12-31" }] } });
  await assert.rejects(tcsCancel(TCS, "1"), /Unable to cancel/);
  const p = await tcsPayment(TCS, "1");
  assert.deepEqual([p.paid, p.cod, p.charges, p.tax], [true, 1500, 250, 40]);
});

test("M&P: books, and never repeats a parcel it may already have", async () => {
  answer({ InsertBookingData: [{ isSuccess: "true", message: "ok", orderReferenceId: "550001" }] });
  assert.equal((await mnpBook(MNP, PARCEL)).tracking, "550001");
  assert.equal(sent[0]!.body.codAmount, 1500); assert.equal(sent[0]!.body.productDetails, "Soap x 2 Brush x 1");
  answer({ InsertBookingData: [{ isSuccess: "false", message: "Invalid city" }] });
  await assert.rejects(mnpBook(MNP, PARCEL), (e: Error) => !(e instanceof BookingUncertain) && /Invalid city/.test(e.message));
  answer({ InsertBookingData: [{ isSuccess: "true" }] });
  await assert.rejects(mnpBook(MNP, PARCEL), BookingUncertain);
  answer({ InsertBookingData: lost });
  await assert.rejects(mnpBook(MNP, PARCEL), BookingUncertain);
  await assert.rejects(mnpBook(MNP, { ...PARCEL, cod: 100_000 }), /99,999/);
});

test("M&P: tracking, payment, advice and cancel", async () => {
  answer({ Bulk_Consignment_Tracking_New: [{ isSuccess: "true", tracking_Details: [{ ConsignmentNumber: "550001", ConsignmentStatus: "DELIVERED", PaymentID: "88", PaymentDate: "2026-12-31", AmountPaid: "1500", CNTrackingInvDetail: [{ AmountInvoiced: "210" }] }, { ConsignmentNumber: "550002", ConsignmentStatus: "RETURN TO SHIPPER", PaymentID: "0" }] }] });
  assert.equal((await mnpTrack(MNP, "550001")).status, "delivered");
  assert.ok(["returned", "returning"].includes((await mnpTrack(MNP, "550002")).status));
  const pay = await mnpPayments(MNP, ["550001", "550002"]);
  assert.deepEqual(pay.map((x) => [x.paid, x.cod, x.charges]), [[true, 1500, 210], [false, null, null]]);
  answer({ CloseShipperAdvice: [{ isSuccess: "true" }], VoidConsignment: [{ isSuccess: "false", message: "Already picked" }] });
  await mnpAdvise(MNP, "550001", { advice: "reattempt", remarks: "call first", address: "New address" });
  const u = new URL(sent.at(-1)!.url);
  assert.deepEqual([u.searchParams.get("adviceoption"), u.searchParams.get("reattempt")], ["3", "2"]);
  await assert.rejects(mnpCancel(MNP, "550001"), /Already picked/);
});

test("Leopards, Trax and PostEx: payments are paid only when the courier says so", async () => {
  const L = { apiKey: "key-123456", apiPassword: "pass-123456", originCity: "1" };
  answer({ getPaymentDetails: { status: 1, payment_list: [{ booked_packet_cn: "LE1", status: "Paid", booked_packet_collect_amount: "900" }, { booked_packet_cn: "LE2", status: "Unpaid" }] }, getTariffDetails: { status: 1, packet_charges: { shipment_charges: "200", gst_amount: "32", fuel_surcharge_amount: "20" } } });
  assert.deepEqual((await leopardsPayments(L, ["LE1", "LE2"])).map((x) => x.paid), [true, false]);
  assert.equal(await leopardsRate(L, PARCEL), 252);
  answer({ "shipment/payments": { status: 0, current_payment_status: "Payment - Paid", payments: [{ cod_amount: 900, total_charges: 180, payment_id: 5 }] }, "shipment/cancel": { status: 1, message: "Shipment already picked" } });
  const t = await traxPayment({ apiKey: "key-123456" }, "100");
  assert.deepEqual([t.paid, t.cod, t.charges], [true, 900, 180]);
  await assert.rejects(traxCancel({ apiKey: "key-123456" }, "100"), /already picked/);
  answer({ "payment-status": { statusCode: "200", dist: { settle: false, transactionFee: 250, transactionTax: 40 } } });
  assert.deepEqual([(await postexPayment({ token: "tok-123456" }, "CX1")).paid], [false]);
});

test("a custom courier books from its own setup, and an unclear answer is not repeated", async () => {
  const on = (path: string, response: Record<string, string>, bodyTemplate = "") => ({ enabled: true, method: bodyTemplate ? "POST" as const : "GET" as const, path, headers: {}, bodyTemplate, response });
  const config = { ...emptyCustomConfig(), environment: "production" as const, baseUrls: { sandbox: "", production: "https://courier.example/api" }, auth: { type: "api_key_header" as const, headerName: "X-Api-Key", customHeaderNames: [] },
    endpoints: { book: on("/orders", { trackingNumber: "data.cn" }, '{"ref":"{{shipment.reference}}","cod":"{{shipment.cod}}"}'), track: on("/track/{tracking}", { status: "state" }) } };
  const ctx = { creds: { apiKey: "key-123456" }, config }, ad = adapterFor("custom");
  answer({ "/orders": { data: { cn: "Z9" } }, "/track/Z9": { state: "Delivered" } });
  assert.equal((await ad.createShipment(ctx, PARCEL)).tracking, "Z9");
  assert.equal(sent[0]!.body.ref, "INV-1");
  assert.equal((await ad.trackShipment(ctx, "Z9")).status, "delivered");
  answer({ "/orders": { ok: true } });
  await assert.rejects(ad.createShipment(ctx, PARCEL), BookingUncertain);
  answer({ "/orders": () => new Response("bad key key-123456", { status: 401 }) });
  await assert.rejects(ad.createShipment(ctx, PARCEL), (e: Error) => !(e instanceof BookingUncertain) && !e.message.includes("key-123456"));
});
