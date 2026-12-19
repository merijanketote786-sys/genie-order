import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { menuPlacement } from "./menu-placement";

describe("actions menu placement", () => {
  test("opens below the button when there is room", () => {
    const p = menuPlacement({ top: 100, bottom: 130, right: 380 }, 300, 400, 800);
    assert.equal(p.side, "down");
    assert.equal(p.top, 134);
    assert.equal(p.right, 20);
  });
  test("opens upwards when the button is near the bottom of the screen", () => {
    const p = menuPlacement({ top: 700, bottom: 730, right: 380 }, 300, 400, 800);
    assert.equal(p.side, "up");
    assert.equal(p.top, 396);
    assert.ok(p.top + 300 <= 700);
  });
  test("never leaves the screen when the menu is taller than either side", () => {
    const p = menuPlacement({ top: 300, bottom: 330, right: 380 }, 900, 400, 500);
    assert.equal(p.side, "up");
    assert.equal(p.top, 8);
    assert.equal(p.maxHeight, 288);
  });
  test("keeps a margin from the screen edge", () => {
    assert.equal(menuPlacement({ top: 10, bottom: 40, right: 399 }, 100, 400, 800).right, 8);
  });
});
