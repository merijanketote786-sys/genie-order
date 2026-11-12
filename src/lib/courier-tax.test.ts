import { test } from "node:test";
import assert from "node:assert/strict";
import { courierTaxBreakdown } from "./courier-tax";
test("16% GST on delivery charges", () => { assert.equal(courierTaxBreakdown(200).total, 232); });
test("4% WHT on COD added to total", () => { const b = courierTaxBreakdown(200, 5000); assert.equal(b.wht, 200); assert.equal(b.total, 432); });
