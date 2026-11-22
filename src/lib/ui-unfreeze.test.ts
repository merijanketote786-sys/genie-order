import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { isStuck } from "./ui-unfreeze";
describe("isStuck", () => {
  test("locked page with no popup is stuck", () => assert.equal(isStuck(true, 0), true));
  test("locked page with an open popup is not stuck", () => assert.equal(isStuck(true, 1), false));
  test("unlocked page is never stuck", () => assert.equal(isStuck(false, 0), false));
});
