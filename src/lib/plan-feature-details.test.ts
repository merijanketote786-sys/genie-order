import { ALWAYS_ON_KEYS } from "./plan-feature-catalog";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { PLAN_FEATURES } from "./plan-features";
import { REPORT_IDS, reportTitle } from "./report-catalog";
import { ALL_FEATURE_SECTIONS, CORE_FEATURE_SECTIONS, OPTIONAL_FEATURE_SECTIONS, detailKey, detailEnabled, toggleDetail, toggleSection, filterFeatureSections, sectionEnabled } from "./plan-feature-details";
import { normalizeOff, navAllowed } from "./plan-features";

describe("complete POS feature inventory", () => {
  test("every optional group has actual feature details", () => {
    assert.deepEqual(OPTIONAL_FEATURE_SECTIONS.map((s) => s.key), PLAN_FEATURES.map((s) => s.key));
    for (const s of OPTIONAL_FEATURE_SECTIONS) assert.ok(s.features.length > 0, s.key);
  });
  test("all report catalog entries appear in the reports group", () => {
    assert.deepEqual(OPTIONAL_FEATURE_SECTIONS.find((s) => s.key === "reports")?.features, REPORT_IDS.map(reportTitle));
  });
  test("disabled courier details inherit courier availability without disabling purchases", () => {
    const courier = OPTIONAL_FEATURE_SECTIONS.find((s) => s.key === "courier");
    const purchases = OPTIONAL_FEATURE_SECTIONS.find((s) => s.key === "purchases");
    assert.ok(courier); assert.ok(purchases);
    assert.equal(sectionEnabled(["courier"], courier), false);
    assert.equal(sectionEnabled(["courier"], purchases), true);
    assert.equal(sectionEnabled([], courier), true);
  });
  test("core capabilities stay available even when every optional group is off", () => {
    for (const s of CORE_FEATURE_SECTIONS) assert.equal(sectionEnabled(PLAN_FEATURES.map((f) => f.key), s), true);
  });
  test("demand order and online rates can be found individually", () => {
    assert.deepEqual(filterFeatureSections("Demand order").flatMap((s) => s.features), ["Demand order", "Demand purchase-order selection"]);
    assert.deepEqual(filterFeatureSections("Online wholesale").flatMap((s) => s.features), ["Online sale / wholesale rates"]);
    assert.deepEqual(filterFeatureSections("nonexistent feature"), []);
  });
  test("every listed feature can be independently switched off and back on", () => {
    for (const section of ALL_FEATURE_SECTIONS) for (const label of section.features) {
      const key = detailKey(section.key, label);
      const off = toggleDetail([], key, false);
      if (ALWAYS_ON_KEYS.includes(key)) { assert.deepEqual(off, []); assert.equal(detailEnabled(off, section, label), true); continue; }
      assert.deepEqual(normalizeOff(off), [key]);
      assert.equal(detailEnabled(off, section, label), false);
      for (const sibling of section.features.filter((f) => f !== label)) assert.equal(detailEnabled(off, section, sibling), true);
      assert.deepEqual(toggleDetail(off, key, true), []);
    }
  });
  test("detail keys are unique across all 223 features", () => {
    const keys = ALL_FEATURE_SECTIONS.flatMap((s) => s.features.map((f) => detailKey(s.key, f)));
    assert.equal(keys.length, 223);
    assert.equal(new Set(keys).size, 223);
  });
  test("enabling PostEx dashboard in a disabled courier group leaves other courier details off", () => {
    const courier = OPTIONAL_FEATURE_SECTIONS.find((s) => s.key === "courier");
    assert.ok(courier);
    const off = toggleDetail(["courier"], detailKey("courier", "PostEx dashboard"), true);
    assert.equal(detailEnabled(off, courier, "PostEx dashboard"), true);
    assert.equal(detailEnabled(off, courier, "Shipment booking"), false);
    assert.equal(navAllowed(off, "/shipments"), true);
  });
  test("switching a complete category off and on clears stale child overrides", () => {
    const off = toggleSection([], "billing", false);
    assert.equal(off.length, 19); // 23 billing features, 4 always on
    assert.deepEqual(toggleSection(off, "billing", true), []);
    const courier = toggleSection([], "courier", false);
    assert.equal(navAllowed(courier, "/shipments"), false);
    assert.deepEqual(toggleSection(courier, "courier", true), []);
  });
});