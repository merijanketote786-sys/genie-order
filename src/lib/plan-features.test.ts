import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { BUSINESS_PRESETS, PLAN_FEATURES, featureOn, navAllowed, normalizeOff } from "./plan-features";

describe("plan features", () => {
  test("a business with nothing switched off keeps every screen", () => {
    for (const f of PLAN_FEATURES) for (const k of f.nav) assert.equal(navAllowed([], k), true, k);
    assert.equal(navAllowed(null, "/shipments"), true);
  });
  test("a switched-off feature hides all of its screens and nothing else", () => {
    assert.equal(navAllowed(["courier"], "/shipments"), false);
    assert.equal(navAllowed(["courier"], "/courier-calculator"), false);
    assert.equal(navAllowed(["courier"], "/shipments/"), false);
    assert.equal(navAllowed(["courier"], "/purchases"), true);
    assert.equal(featureOn(["manufacturing"], "manufacturing"), false);
    assert.equal(featureOn(["manufacturing"], "courier"), true);
  });
  test("core screens can never be switched off", () => {
    const everything = PLAN_FEATURES.map((f) => f.key);
    for (const k of ["/pos", "/pos-dashboard", "/pos-invoices", "/inventory", "/parties", "/pos-settings", "/pos-guide", "/admin", "items"]) assert.equal(navAllowed(everything, k), true, k);
  });
  test("unknown stored values are ignored", () => {
    assert.deepEqual(normalizeOff(["courier", "bogus", 5]), ["courier"]);
    assert.deepEqual(normalizeOff("courier"), []);
  });
  test("the full preset keeps all features; other presets only use known keys", () => {
    assert.deepEqual(BUSINESS_PRESETS.find((p) => p.type === "full")?.off, []);
    for (const p of BUSINESS_PRESETS) assert.deepEqual(normalizeOff(p.off).sort(), [...p.off].sort(), p.type);
  });
});
