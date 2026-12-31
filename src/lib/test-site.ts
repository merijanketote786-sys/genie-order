/**
 * The preview website (Worker hb-pos-test, build variable VITE_TEST_SITE=1): a change is shown here before it goes to www.hbpos.click.
 * The owner chose (31 Dec 2026) to run it on the REAL shop data, like Lovable's preview; pointing VITE_SUPABASE_URL at the staging
 * database turns it back into a made-up shop. It carries a mark on every page, shows each new build by itself (test-site-mark.tsx),
 * never contacts couriers or ConfirmFlow, and gives customers only www.hbpos.click links. On the live site every value here is off.
 */
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
export const TEST_SITE = env["VITE_TEST_SITE"] === "1";
/** Changes with every build; the same value is in /test-version.json (written by vite.config.ts). */
export const TEST_BUILD = env["VITE_TEST_BUILD"] ?? "";
/** What changed, in the owner's words (build variable VITE_TEST_NOTE). */
export const TEST_NOTE = env["VITE_TEST_NOTE"] ?? "";
const PROJECT = /^https:\/\/([a-z0-9]+)\./.exec(env["VITE_SUPABASE_URL"] ?? "")?.[1] ?? "";
export const REAL_DATA = PROJECT === "ljyhcttatsikdrowoicp";

/** Start of every link that leaves the app (bill PDF, order confirmation, password reset): never the preview's own address. */
export function publicOrigin(): string {
  return TEST_SITE ? "https://www.hbpos.click" : window.location.origin;
}

/** Show a new build at once, unless something was typed on this page or the screen was touched a moment ago. */
export function mayReloadNow(s: { now: number; lastTouch: number; justReturned: boolean; typed: boolean }): boolean {
  return !s.typed && (s.justReturned || s.now - s.lastTouch > 8000);
}

/** Saved sign-ins of another database (the preview's address was used with the staging one before). */
export function otherSignIns(keys: string[], project: string): string[] {
  return project ? keys.filter((k) => /^sb-.*-auth-token/.test(k) && !k.startsWith(`sb-${project}-auth-token`)) : [];
}

// Runs before the router reads the saved sign-in, which takes the first one it finds.
if (TEST_SITE && typeof window !== "undefined") {
  try { for (const k of otherSignIns(Object.keys(localStorage), PROJECT)) localStorage.removeItem(k); } catch { /* storage blocked */ }
}
