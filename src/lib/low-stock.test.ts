import { test } from "node:test";
import { strict as assert } from "node:assert";
import { isLowStock } from "./low-stock";
test("uses item minimum when set", () => { assert.equal(isLowStock(8, 10, 5), true); assert.equal(isLowStock(4, 2, 5), false); });
test("falls back to shop default", () => { assert.equal(isLowStock(5, null, 5), true); assert.equal(isLowStock(6, null, 5), false); });
test("out of stock is not low stock", () => { assert.equal(isLowStock(0, 10, 5), false); });
