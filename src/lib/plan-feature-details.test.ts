import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { PLAN_FEATURES } from "./plan-features";
import { REPORT_IDS, reportTitle } from "./report-catalog";
import { CORE_FEATURE_SECTIONS, OPTIONAL_FEATURE_SECTIONS, filterFeatureSections, sectionEnabled } from "./plan-feature-details";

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
});