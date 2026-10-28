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
