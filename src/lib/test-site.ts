/**
 * The test website (Worker hb-pos-test, build variable VITE_TEST_SITE=1): made-up data on the staging database.
 * It shows a TEST mark, opens from a private link without typing a password, shows each new build by itself (test-site-live.tsx),
 * and never contacts couriers or ConfirmFlow. On the live site every value here is off.
 */
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
export const TEST_SITE = env["VITE_TEST_SITE"] === "1";
/** Changes with every build; the same value is in /test-version.json (written by vite.config.ts). */
export const TEST_BUILD = env["VITE_TEST_BUILD"] ?? "";
/** What changed, in the owner's words (build variable VITE_TEST_NOTE). */
export const TEST_NOTE = env["VITE_TEST_NOTE"] ?? "";
export const TEST_EMAIL = "owner.test@hbpos-staging.test";
/** The private link is https://…/#kholo=<password>. A part after # is never sent to the server, and the password is not in the code. */
export const TEST_LINK_RE = /^#kholo=([\w-]+)$/;

/** Show a new build at once, unless the person touched the screen a moment ago (they may be typing a bill). */
export function mayReloadNow(now: number, lastTouch: number, justReturned: boolean): boolean {
  return justReturned || now - lastTouch > 8000;
}
