import { test } from "node:test";
import { strict as assert } from "node:assert";
import { daysLeft, subStatus } from "./sub-status";

const now = new Date("2026-12-21T12:00:00Z").getTime();
const inDays = (d: number) => new Date(now + d * 86_400_000).toISOString();

test("no expiry date is unlimited and active", () => {
  assert.equal(subStatus(null, now), "active");
  assert.equal(daysLeft(null, now), null);
});

test("a past or current expiry is inactive", () => {
  assert.equal(subStatus(inDays(-1), now), "inactive");
  assert.equal(subStatus(new Date(now).toISOString(), now), "inactive");
});

test("ending within 7 days is expiring, later is active", () => {
  assert.equal(subStatus(inDays(7), now), "expiring");
  assert.equal(subStatus(inDays(8), now), "active");
  assert.equal(daysLeft(inDays(3), now), 3);
});
