import { expect, test } from "vitest";
import { courierTaxBreakdown } from "./courier-tax";
test("16% GST on delivery charges", () => { expect(courierTaxBreakdown(200).total).toBe(232); });
test("4% WHT on COD added to total", () => { const b = courierTaxBreakdown(200, 5000); expect(b.wht).toBe(200); expect(b.total).toBe(432); });
