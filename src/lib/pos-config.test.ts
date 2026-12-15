import { test } from "node:test";
import { strict as assert } from "node:assert";
import { resolveCfg } from "./pos-config";

test("Online rates and credit tax show on billing until the shop turns them off", () => {
  const cfg = resolveCfg({});
  assert.equal(cfg.pos.showOnlineRates, true);
  assert.equal(cfg.pos.showCreditTax, true);
});

test("each billing switch is hidden independently when turned off in settings", () => {
  const a = resolveCfg({ pos: { showOnlineRates: false } }).pos;
  assert.equal(a.showOnlineRates, false);
  assert.equal(a.showCreditTax, true);
  const b = resolveCfg({ pos: { showCreditTax: false } }).pos;
  assert.equal(b.showOnlineRates, true);
  assert.equal(b.showCreditTax, false);
});
