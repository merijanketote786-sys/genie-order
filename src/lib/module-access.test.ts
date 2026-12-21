import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { accessGateReady, moduleEntryAllowed, moduleRedirect, routeModule } from "./module-access";

describe("POS-only app access", () => {
  test("every page belongs to POS; Admin is shared", () => {
    for (const path of ["/", "/pos", "/pos-dashboard", "/reports", "/settings", "/labels"]) assert.equal(routeModule(path), "pos", path);
    assert.equal(routeModule("/admin"), "shared");
    assert.equal(routeModule("/super-admin"), "shared");
  });
  test("Workspace access no longer matters; POS revocation blocks pages", () => {
    assert.equal(moduleEntryAllowed("/pos", { pos: true, workspace: false }), true);
    assert.equal(moduleEntryAllowed("/pos", { pos: false, workspace: true }), false);
    assert.equal(moduleEntryAllowed("/admin", { pos: false }), true);
    assert.equal(moduleRedirect("/pos", { pos: false, workspace: true }), null);
  });
  test("a failed background access check keeps the page mounted once data is known", () => {
    assert.equal(accessGateReady(true, false, true), true);
    assert.equal(accessGateReady(true, true, true), true);
    assert.equal(accessGateReady(false, false, true), false);
  });
  test("recently saved access opens pages instantly; old saved access waits for the server", () => {
    assert.equal(accessGateReady(true, false, false, 9 * 60_000), true);
    assert.equal(accessGateReady(true, false, false, 11 * 60_000), false);
    assert.equal(accessGateReady(false, false, false, 0), false);
  });
});
