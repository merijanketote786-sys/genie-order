import { test } from "node:test";
import { strict as assert } from "node:assert";
import { creditTaxBreakdown, creditTaxSettings } from "./credit-tax";

test("custom charge identity survives saved settings without changing calculation", () => {
  const settings = creditTaxSettings(JSON.parse(JSON.stringify({ enabled: true, percent: 4, name: "  COD withholding  " })));
  assert.equal(settings.name, "COD withholding");
  assert.equal(creditTaxBreakdown(1000, 200, settings).tax, 32);
});
test("older settings without a name retain the original charge identity", () => {
  assert.equal(creditTaxSettings({ enabled: true, percent: 4 }).name, "Credit tax");
});

test("received amount updates remaining and adds 4 percent only to unpaid balance", () => {
  assert.deepEqual(creditTaxBreakdown(1000, 200, { enabled: true, percent: 4 }), { remaining: 800, tax: 32, total: 1032, outstanding: 832 });
  assert.deepEqual(creditTaxBreakdown(1000, 500, { enabled: true, percent: 4 }), { remaining: 500, tax: 20, total: 1020, outstanding: 520 });
});
test("disabled credit tax leaves bill total unchanged", () => {
  assert.deepEqual(creditTaxBreakdown(1000, 200, { enabled: false, percent: 4 }), { remaining: 800, tax: 0, total: 1000, outstanding: 800 });
});
test("saved percentage survives settings serialization and is reused", () => {
  const saved = creditTaxSettings(JSON.parse(JSON.stringify({ enabled: true, percent: 6 })));
  assert.equal(creditTaxBreakdown(1000, 200, saved).tax, 48);
});
test("zero received on credit invoice or estimate taxes the full remaining amount", () => {
  assert.equal(creditTaxBreakdown(1000, 0, { enabled: true, percent: 4 }).total, 1040);
});
test("full payment or overpayment never incurs credit tax", () => {
  assert.equal(creditTaxBreakdown(1000, 1000, { enabled: true, percent: 4 }).tax, 0);
  assert.equal(creditTaxBreakdown(1000, 1200, { enabled: true, percent: 4 }).outstanding, 0);
});
test("currency is rounded per charge and tax is not compounded", () => {
  assert.deepEqual(creditTaxBreakdown(100.01, 10, { enabled: true, percent: 4 }), { remaining: 90.01, tax: 3.6, total: 103.61, outstanding: 93.61 });
});