import { test, expect } from "bun:test";
import { isLowStock } from "./low-stock";
test("uses item minimum when set", () => { expect(isLowStock(8, 10, 5)).toBe(true); expect(isLowStock(4, 2, 5)).toBe(false); });
test("falls back to shop default", () => { expect(isLowStock(5, null, 5)).toBe(true); expect(isLowStock(6, null, 5)).toBe(false); });
test("out of stock is not low stock", () => { expect(isLowStock(0, 10, 5)).toBe(false); });
