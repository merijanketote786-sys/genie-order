import test from "node:test";
import assert from "node:assert/strict";
import { mayReloadNow, TEST_LINK_RE, TEST_SITE } from "./test-site";

test("the test website is off unless the build turns it on", () => assert.equal(TEST_SITE, false));

test("only a complete private link signs in", () => {
  assert.equal(TEST_LINK_RE.exec("#kholo=ab-12_c")?.[1], "ab-12_c");
  assert.equal(TEST_LINK_RE.exec("#kholo="), null);
  assert.equal(TEST_LINK_RE.exec("#other=ab"), null);
});

test("a new build waits while someone is using the screen, not when they come back to it", () => {
  assert.equal(mayReloadNow(10_000, 5_000, false), false);
  assert.equal(mayReloadNow(20_000, 5_000, false), true);
  assert.equal(mayReloadNow(10_000, 9_999, true), true);
});
