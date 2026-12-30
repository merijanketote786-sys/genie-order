/**
 * H4 server-side identity rule for replayed offline entries (pure, no server imports, so it is unit-tested).
 *
 * A replayed entry carries the identity it was queued under. The server NEVER trusts those headers to know who the caller is:
 * the real user comes from the verified sign-in token, the real firm from the database, the real store permission from the database.
 * The headers only state what the entry EXPECTS; any difference refuses the request with a non-retryable IDENTITY_MISMATCH error.
 */
export const REPLAY_HEADER = "x-pos-replay";
export const EXPECT_USER = "x-pos-expect-user";
export const EXPECT_WS = "x-pos-expect-ws";
export const EXPECT_STORE = "x-pos-expect-store";
export const STORE_HEADER = "x-pos-store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nonEmpty = (v: string | null | undefined): v is string => typeof v === "string" && v.trim() !== "";

export class IdentityMismatchError extends Error {
  constructor(why: string) {
    super(`IDENTITY_MISMATCH: ${why}`);
    this.name = "IdentityMismatchError";
  }
}
const REFUSED = "This entry was made under a different account, firm or store, so it was not sent. It stays held on the device until the original account and firm are active.";

export type ReplayDeps = {
  /** The user the sign-in token really belongs to (verified), or null. */
  actualUser(): Promise<string | null>;
  /** The firm that user is in right now, from the database. */
  actualWorkspace(): Promise<string | null>;
  /** Whether that user may use this store in that firm, from the database (store exists in the firm, is active, and is allowed). */
  storeAllowed(workspaceId: string, storeId: string): Promise<boolean>;
};

/**
 * No marker and no expectation headers = an ordinary live request by the signed-in user: nothing to check.
 * Marker present = ALL expectation headers are required (omitting one is refused, never skipped).
 * Expectation headers WITHOUT the marker = refused as a malformed replay.
 */
export async function verifyReplayIdentity(h: (name: string) => string | null | undefined, deps: ReplayDeps): Promise<void> {
  const marker = h(REPLAY_HEADER);
  const user = h(EXPECT_USER), ws = h(EXPECT_WS), store = h(EXPECT_STORE);
  const any = nonEmpty(marker) || nonEmpty(user) || nonEmpty(ws) || nonEmpty(store);
  if (!any) return;
  if (marker !== "1") throw new IdentityMismatchError(REFUSED);
  if (!nonEmpty(user) || !UUID.test(user) || !nonEmpty(ws) || !UUID.test(ws) || !nonEmpty(store) || !UUID.test(store)) {
    throw new IdentityMismatchError(REFUSED);
  }
  const actualUser = await deps.actualUser();
  if (!actualUser || actualUser.toLowerCase() !== user.toLowerCase()) throw new IdentityMismatchError(REFUSED);
  const actualWs = await deps.actualWorkspace();
  if (!actualWs || actualWs.toLowerCase() !== ws.toLowerCase()) throw new IdentityMismatchError(REFUSED);
  const sent = h(STORE_HEADER);
  // The store is always the exact one stored with the entry: the header must carry it, and the server never falls back to a default.
  if (!nonEmpty(sent) || sent.toLowerCase() !== store.toLowerCase()) throw new IdentityMismatchError(REFUSED);
  if (!(await deps.storeAllowed(actualWs, store))) throw new IdentityMismatchError(REFUSED);
}
