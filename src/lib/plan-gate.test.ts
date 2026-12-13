import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ALWAYS_ON_KEYS, DETAIL_KEYS, detailKey } from "./plan-feature-catalog";
import { navAllowed, normalizeOff } from "./plan-features";
import { pf, planFeatureOn, planOffCss } from "./plan-gate";

const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !n.includes(".test.") ? [p] : [];
});
/** Every `pf("section", "Label")`, `pfOn(...)` and `["section", "Label"]` gate written in the app. */
const used = new Set<string>();
const unknown: string[] = [];
for (const file of files("src")) {
  const text = readFileSync(file, "utf8");
  const gateFile = /plan-gate\.ts$|plan-features\.ts$/.test(file);
  const re = gateFile ? /\[\s*"([a-z_]+)",\s*"([^"]+)"\s*\]/g : /(?:\bpf(?:On)?|usePlanOn\(\))\(\s*"([a-z_]+)",\s*"([^"]+)"/g;
  for (const m of text.matchAll(re)) {
    const key = detailKey(m[1] ?? "", m[2] ?? "");
    if (DETAIL_KEYS.includes(key)) used.add(key); else unknown.push(`${file}: ${m[1]} / ${m[2]}`);
  }
}

describe("plan feature switches", () => {
  it("every gate in the app names a real catalog feature", () => {
    assert.deepEqual(unknown, []);
  });
  it("every feature is wired to the app, a report, or is always on", () => {
    const missing = DETAIL_KEYS.filter((k) => !used.has(k) && !ALWAYS_ON_KEYS.includes(k) && !k.startsWith("detail:reports:"));
    assert.deepEqual(missing, []);
  });
  it("switching one feature off hides only that feature", () => {
    const off = [detailKey("billing", "Hold / restore bill")];
    assert.equal(planFeatureOn(off, "billing", "Hold / restore bill"), false);
    assert.equal(planFeatureOn(off, "billing", "Estimate / quotation"), true);
    assert.equal(planOffCss(off), `[data-pf~="${pf("billing", "Hold / restore bill")}"]{display:none!important}`);
    assert.equal(planOffCss([]), "");
  });
  it("a switched-off group turns off each of its features", () => {
    assert.equal(planFeatureOn(["courier"], "courier", "PostEx dashboard"), false);
    assert.match(planOffCss(["courier"]), /courier:postex-dashboard/);
  });
  it("always-on features cannot be switched off", () => {
    const key = detailKey("billing", "New sale / invoice");
    assert.deepEqual(normalizeOff([key]), []);
    assert.equal(planFeatureOn([key], "billing", "New sale / invoice"), true);
  });
  it("a page closes once all of its own switches are off", () => {
    assert.equal(navAllowed([detailKey("app", "POS Guide")], "/pos-guide"), false);
    assert.equal(navAllowed([detailKey("courier", "Courier rate calculator")], "/courier-calculator"), true);
    assert.equal(navAllowed([detailKey("courier", "Courier rate calculator"), detailKey("courier", "Delivery GST / COD withholding calculator")], "/courier-calculator"), false);
    assert.equal(navAllowed([detailKey("courier", "Courier rate calculator")], "/shipments"), true);
  });
});
