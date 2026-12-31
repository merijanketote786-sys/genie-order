import test from "node:test";
import assert from "node:assert/strict";
import { mayReloadNow, otherSignIns, TEST_SITE } from "./test-site";

test("the preview website is off unless the build turns it on", () => assert.equal(TEST_SITE, false));

test("a new build never throws away something typed, and waits while the screen is in use", () => {
  const s = { now: 10_000, lastTouch: 5_000, justReturned: false, typed: false };
  assert.equal(mayReloadNow(s), false);
  assert.equal(mayReloadNow({ ...s, now: 20_000 }), true);
  assert.equal(mayReloadNow({ ...s, justReturned: true }), true);
  assert.equal(mayReloadNow({ ...s, now: 99_000, justReturned: true, typed: true }), false);
});

test("only sign-ins of another database are dropped", () => {
  assert.deepEqual(otherSignIns(["sb-old-auth-token", "sb-new-auth-token", "hbpos-x"], "new"), ["sb-old-auth-token"]);
  assert.deepEqual(otherSignIns(["sb-old-auth-token"], ""), []);
});
