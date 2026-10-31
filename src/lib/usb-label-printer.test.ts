import { describe, expect, it } from "vitest";
import { chromeIntentUrl } from "./usb-label-printer";

describe("chromeIntentUrl", () => {
  it("opens the same page in Google Chrome on Android", () => {
    const url = chromeIntentUrl("https://www.hbpos.click/pos-labels?x=1");
    expect(url.startsWith("intent://www.hbpos.click/pos-labels?x=1#Intent;scheme=https;package=com.android.chrome;")).toBe(true);
    expect(url.endsWith(";end")).toBe(true);
  });
});
