import { test } from "node:test";
import { strict as assert } from "node:assert";
import { bookShipment, parsePostexAddresses } from "./courier-booking.server";

const shipment = { docNumber: "INV-1", name: "Test", phone: "03001234567", address: "Papar mandi", city: "Lahore", cod: 1000, weightKg: 0.5, pieces: 1, items: "" };

test("PostEx booking stops with a clear message when no pickup or store address code is saved", async () => {
  await assert.rejects(bookShipment("postex", { token: "t" }, shipment), /pickup address code/);
});

test("PostEx merchant addresses are read into code, address, city and type", () => {
  const r = parsePostexAddresses({ statusCode: "200", dist: [
    { addressCode: "002", address: "Shop 5", cityName: "Lahore", addressType: "Pickup Address" },
    { addressCode: 3, address: "Nusrat market", cityName: "Lahore", addressType: "Pickup/Return Address" },
    { address: "no code" },
  ] });
  assert.deepEqual(r, [
    { code: "002", address: "Shop 5", city: "Lahore", type: "Pickup Address" },
    { code: "3", address: "Nusrat market", city: "Lahore", type: "Pickup/Return Address" },
  ]);
  assert.deepEqual(parsePostexAddresses(null), []);
});

test("PostEx cancel sends PUT cancel-order with the tracking number", async () => {
  const orig = globalThis.fetch;
  let seen: { url: string; method?: string; body?: string } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (String(url).includes("dns-query")) return new Response(JSON.stringify({ Answer: [{ type: 1, data: "104.21.1.1" }] }));
    seen = { url: String(url), method: init.method, body: String(init.body) };
    return new Response(JSON.stringify({ statusCode: "200", statusMessage: "ORDER HAS BEEN CANCELLED" }));
  }) as typeof fetch;
  try {
    const { cancelPostex } = await import("./courier-booking.server");
    await cancelPostex({ token: "t" }, "28708660000211");
    assert.equal(seen!.url, "https://api.postex.pk/services/integration/api/order/v1/cancel-order");
    assert.equal(seen!.method, "PUT");
    assert.deepEqual(JSON.parse(seen!.body!), { trackingNumber: "28708660000211" });
  } finally { globalThis.fetch = orig; }
});

test("PostEx booking sends documented weight, service and return address while keeping invoice reference", async () => {
  const orig = globalThis.fetch;
  let body: Record<string, unknown> = {};
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (String(url).includes("dns-query")) return new Response(JSON.stringify({ Answer: [{ type: 1, data: "104.21.1.1" }] }));
    body = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ statusCode: "200", dist: { trackingNumber: "CN-1", orderStatus: "Unbooked" } }));
  }) as typeof fetch;
  try {
    await bookShipment("postex", { token: "t", pickupAddressCode: "002", returnAddressCode: "003", orderType: "Overland" }, { ...shipment, weightKg: 5 });
    assert.equal(body.bookingWeight, 5);
    assert.equal(body.orderType, "Overland");
    assert.equal(body.returnAddressCode, "003");
    assert.equal(body.orderRefNumber, "INV-1");
    assert.equal(body.invoicePayment, 1000);
  } finally { globalThis.fetch = orig; }
});

test("PostEx tracking rejects a provider failure instead of treating it as a valid status", async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string) => new Response(JSON.stringify(String(url).includes("dns-query") ? { Answer: [{ type: 1, data: "104.21.1.1" }] } : { statusCode: "400", statusMessage: "Invalid token" }))) as typeof fetch;
  try {
    const { trackShipment } = await import("./courier-booking.server");
    await assert.rejects(trackShipment("postex", { token: "t" }, "CN-1"), /Invalid token/);
  } finally { globalThis.fetch = orig; }
});

test("PostEx setup uses the unfiltered cities endpoint and excludes pickup-only cities", async () => {
  const orig = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    if (String(url).includes("dns-query")) return new Response(JSON.stringify({ Answer: [{ type: 1, data: "104.21.1.1" }] }));
    urls.push(String(url));
    return new Response(JSON.stringify({ statusCode: "200", dist: String(url).includes("get-order-types") ? ["Normal", "Overland"] : [{ operationalCityName: "Lahore", isDeliveryCity: true }, { operationalCityName: "Pickup only", isDeliveryCity: "false" }] }));
  }) as typeof fetch;
  try {
    const { postexOptions } = await import("./courier-booking.server");
    const options = await postexOptions({ token: "t" });
    assert.deepEqual(options.cities, ["Lahore"]);
    assert.deepEqual(options.orderTypes, ["Normal", "Overland"]);
    assert.ok(urls.includes("https://api.postex.pk/services/integration/api/order/v2/get-operational-city"));
    assert.ok(urls.every((url) => !url.includes("payment-status")));
  } finally { globalThis.fetch = orig; }
});
