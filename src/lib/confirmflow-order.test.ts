import { test } from "node:test";
import { strict as assert } from "node:assert";
import { buildConfirmFlowOrder, classifyConfirmFlowReply, confirmFlowExternalId } from "./confirmflow-order";

const base = { externalId: "HBPOS-INV-00054", name: "Ali", phone: "03001234567", city: "Lahore", address: "House 10, Example Road", lines: [{ name: "Soap", qty: 2, rate: 1150, sku: "S1" }] };

test("order total includes delivery and COD equals total minus advance", () => {
  const { order } = buildConfirmFlowOrder({ ...base, total: 2500, delivery: 200, cod: 2000 });
  assert.equal(order!.order_total, 2500);
  assert.equal(order!.delivery_charges, 0);
  assert.equal(order!.advance_payment, 500);
  assert.equal(order!.cod_amount, 2000);
  assert.equal(order!.currency, "PKR");
  assert.deepEqual(order!.items, [{ name: "Soap", qty: 2, price: 1150, sku: "S1" }, { name: "Delivery charges", qty: 1, price: 200 }]);
});

test("COD above the total is capped so advance is never negative", () => {
  const { order } = buildConfirmFlowOrder({ ...base, total: 1000, delivery: 1500, cod: 1800 });
  assert.equal(order!.cod_amount, 1000);
  assert.equal(order!.advance_payment, 0);
  assert.equal(order!.delivery_charges, 0);
});

test("fractional quantities (0.5 kg) go as a product summary, never rounded into items", () => {
  const { order } = buildConfirmFlowOrder({ ...base, total: 500, delivery: 0, cod: 500, pieces: 1, lines: [{ name: "Caustic", qty: 0.5, rate: 1000, unit: "kg" }] });
  assert.equal(order!.items, undefined);
  assert.equal(order!.product_summary, "Caustic x 0.5 kg");
  assert.equal(order!.qty, 1);
});

test("missing city and address are reported instead of sending", () => {
  const r = buildConfirmFlowOrder({ ...base, city: "", address: " ", total: 100, delivery: 0, cod: 100 });
  assert.equal(r.order, null);
  assert.deepEqual(r.missing, ["city", "address"]);
});

test("external ID is prefix + invoice number, stable and at most 50 characters", () => {
  assert.equal(confirmFlowExternalId(undefined, "INV-00054"), "HBPOS-INV-00054");
  assert.equal(confirmFlowExternalId("HB-", "#INV 7"), "HB-INV-7");
  assert.equal(confirmFlowExternalId("", "MAN-1", "a1b2c3"), "HBPOS-MAN-1-a1b2c3");
  assert.ok(confirmFlowExternalId("X-", "A".repeat(80), "abcdef").length <= 50);
});

test("ConfirmFlow replies: 201 created, 200 duplicate, 409 conflict, 429/5xx retry, 401/422 fail", () => {
  assert.equal(classifyConfirmFlowReply(201, { success: true, created: true, order_id: 12345 }).outcome, "created");
  assert.equal(classifyConfirmFlowReply(201, { success: true, created: true, order_id: 12345 }).orderId, 12345);
  assert.equal(classifyConfirmFlowReply(200, { success: true, created: false, duplicate: true, order_id: 7 }).outcome, "duplicate");
  assert.equal(classifyConfirmFlowReply(200, { success: true, dry_run: true }).outcome, "dry_run");
  assert.equal(classifyConfirmFlowReply(409, { error: "changed" }).outcome, "conflict");
  assert.equal(classifyConfirmFlowReply(429, null).outcome, "retry");
  assert.equal(classifyConfirmFlowReply(503, null).outcome, "retry");
  assert.equal(classifyConfirmFlowReply(401, null).outcome, "failed");
  assert.match(classifyConfirmFlowReply(422, { error: "customer_city required" }).message, /customer_city required/);
});

test("sending uses Bearer auth, Idempotency-Key = external_id and retries a 500 with the same body", async () => {
  const { sendConfirmFlowOrder } = await import("./confirmflow.server");
  const { order } = buildConfirmFlowOrder({ ...base, total: 2500, delivery: 200, cod: 2000 });
  const seen: { url: string; headers: Record<string, string>; body: string }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    seen.push({ url: String(url), headers: init.headers as Record<string, string>, body: String(init.body) });
    return seen.length === 1 ? new Response("oops", { status: 500 }) : new Response(JSON.stringify({ success: true, created: true, order_id: 99 }), { status: 201 });
  }) as unknown as typeof fetch;
  const r = await sendConfirmFlowOrder("cf_key", order!, { fetcher, resolver: async () => ["104.21.1.1"], backoffMs: [0, 0] });
  assert.equal(r.outcome, "created");
  assert.equal(r.orderId, 99);
  assert.equal(seen.length, 2);
  assert.equal(seen[0]!.url, "https://confirmflow.pk/api_push_order.php");
  assert.equal(seen[0]!.headers["Authorization"], "Bearer cf_key");
  assert.equal(seen[0]!.headers["Idempotency-Key"], "HBPOS-INV-00054");
  assert.equal(seen[0]!.body, seen[1]!.body);
});

test("a 422 rejection is not retried", async () => {
  const { sendConfirmFlowOrder } = await import("./confirmflow.server");
  const { order } = buildConfirmFlowOrder({ ...base, total: 100, delivery: 0, cod: 100 });
  let calls = 0;
  const fetcher = (async () => { calls++; return new Response(JSON.stringify({ success: false, error: "bad phone" }), { status: 422 }); }) as unknown as typeof fetch;
  const r = await sendConfirmFlowOrder("k", order!, { fetcher, resolver: async () => ["104.21.1.1"], backoffMs: [0, 0] });
  assert.equal(r.outcome, "failed");
  assert.equal(calls, 1);
});

test("bill 1000 + delivery 500, paid 700: total 1500, advance 700, COD 800, delivery not added twice", () => {
  const { order } = buildConfirmFlowOrder({ ...base, lines: [{ name: "Soap", qty: 1, rate: 1000 }], total: 1500, delivery: 500, cod: 1500 - 700 });
  assert.equal(order!.order_total, 1500);
  assert.equal(order!.delivery_charges, 0);
  assert.equal(order!.advance_payment, 700);
  assert.equal(order!.cod_amount, 800);
  const itemsSum = order!.items!.reduce((t, i) => t + i.qty * (i.price ?? 0), 0);
  assert.equal(itemsSum, 1500);
});

test("fractional quantities put delivery in the product summary", () => {
  const { order } = buildConfirmFlowOrder({ ...base, lines: [{ name: "Caustic", qty: 0.5, rate: 1000, unit: "kg" }], total: 800, delivery: 300, cod: 800 });
  assert.equal(order!.delivery_charges, 0);
  assert.match(order!.product_summary!, /Delivery charges Rs 300/);
});

test("1080 bill with 500 paid sends advance 500, COD 580 and shows the split in the note", () => {
  const { order } = buildConfirmFlowOrder({ ...base, total: 1080, delivery: 300, cod: 580, lines: [{ name: "Aloe vera gel", qty: 1, rate: 780 }], note: "Thanks" });
  assert.equal(order!.order_total, 1080);
  assert.equal(order!.advance_payment, 500);
  assert.equal(order!.cod_amount, 580);
  assert.equal(order!.note, "Advance paid: Rs 500 | COD to collect: Rs 580\nThanks");
});

test("no advance line in the note when nothing is paid", () => {
  const { order } = buildConfirmFlowOrder({ ...base, total: 1000, delivery: 0, cod: 1000 });
  assert.equal(order!.note, undefined);
});

test("saved shipping method leads the ConfirmFlow note", () => {
  const { order } = buildConfirmFlowOrder({ externalId: "HBPOS-INV-1", name: "Ali", phone: "03001234567", city: "Lahore", address: "House 1, Road", total: 1000, delivery: 0, cod: 1000, lines: [{ name: "Soap", qty: 1, rate: 1000 }], note: "Hello", shippingMethod: "Leopards" });
  assert.equal(order!.note, "Shipping method: Leopards\nHello");
});
