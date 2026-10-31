import { test } from "node:test";
import assert from "node:assert/strict";
import { chromeIntentUrl } from "./usb-label-printer";

test("Open in Chrome link reopens the same page in Google Chrome on Android", () => {
  const url = chromeIntentUrl("https://www.hbpos.click/pos-labels?x=1");
  assert.ok(url.startsWith("intent://www.hbpos.click/pos-labels?x=1#Intent;scheme=https;package=com.android.chrome;"));
  assert.ok(url.endsWith(";end"));
});
