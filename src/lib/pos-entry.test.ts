import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { hasSavedSignIn, shouldEnterPos } from "./pos-entry";

const browser = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36";

describe("who skips the public home page", () => {
  test("a new visitor in a normal browser sees the home page", () => {
    assert.equal(shouldEnterPos({ userAgent: browser, standalone: false, storageKeys: ["theme"] }), false);
  });
  test("a signed-in normal browser still sees the home page, with its sign-in recognised", () => {
    const env = { userAgent: browser, standalone: false, storageKeys: ["sb-abc-auth-token"] };
    assert.equal(shouldEnterPos(env), false);
    assert.equal(hasSavedSignIn(env), true);
    assert.equal(hasSavedSignIn({ ...env, storageKeys: ["theme"] }), false);
  });
  test("the Android app and the Windows app go straight into the POS", () => {
    assert.equal(shouldEnterPos({ userAgent: `${browser} HBPOSApp/1.0`, standalone: false, storageKeys: [] }), true);
    assert.equal(shouldEnterPos({ userAgent: "Mozilla/5.0 Chrome/126 Electron/31.0 Safari/537.36", standalone: false, storageKeys: [] }), true);
  });
  test("an installed home-screen app goes straight into the POS", () => {
    assert.equal(shouldEnterPos({ userAgent: browser, standalone: true, storageKeys: [] }), true);
  });
});
