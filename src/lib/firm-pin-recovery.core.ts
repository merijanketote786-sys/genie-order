/**
 * Fresh owner re-authentication for Firm PIN recovery.
 * Pure logic with injected dependencies so it can be tested without a network.
 *
 * Rules:
 *  - the password is checked by a brand-new, non-persisting sign-in (never by the existing session token);
 *  - the signed-in identity must be the same user that is asking;
 *  - if the account has a verified MFA factor, a valid code is mandatory; an unsupported factor type fails closed;
 *  - wrong passwords / codes are throttled (5 failures -> 15 minutes);
 *  - only after all of that a single-use ticket is written (service role only); the database function that resets the
 *    PIN consumes the ticket.
 */
export type ReauthSession = {
  userId: string;
  factors(): Promise<{ id: string; type: string }[]>;
  verifyTotp(factorId: string, code: string): Promise<boolean>;
};

export type ReauthDeps = {
  userId: string;
  email: string | null;
  /** How this account signs in. Never assume an OAuth (Google) account has a password. */
  kind: "password" | "oauth_only";
  signIn(email: string, password: string): Promise<ReauthSession | null>;
  throttle(event: "check" | "fail" | "ok"): Promise<number>;
  issue(): Promise<string>;
};

export type ReauthResult =
  | { ok: true; expiresAt: string }
  | { ok: false; error: string; code?: "no_password"; needMfa?: boolean; locked?: boolean; retryAfter?: number };

/** Shown to Google-only owners. Their existing session is NOT accepted as proof; they use the operator-assisted procedure. */
export const OAUTH_ONLY_RECOVERY_MESSAGE =
  "This account signs in with Google only, so the Firm PIN cannot be reset from inside the app. Ask the Genie Order administrator for assisted Firm PIN recovery (identity is checked outside the app).";

const lockedResult = (s: number): ReauthResult => ({
  ok: false, locked: true, retryAfter: s,
  error: `Too many failed attempts. Try again in ${Math.ceil(s / 60)} minute(s).`,
});

export async function reauthenticateOwner(d: ReauthDeps, input: { password: string; mfaCode?: string }): Promise<ReauthResult> {
  // Checked first: no password prompt, no sign-in attempt, no ticket, no counter for an account that has no password.
  if (d.kind === "oauth_only") return { ok: false, code: "no_password", error: OAUTH_ONLY_RECOVERY_MESSAGE };
  if (!input.password) return { ok: false, error: "Enter your account password" };
  const wait = await d.throttle("check");
  if (wait > 0) return lockedResult(wait);
  if (!d.email) return { ok: false, error: "Password sign-in is not available for this account" };

  const session = await d.signIn(d.email, input.password);
  if (!session || session.userId !== d.userId) {
    const s = await d.throttle("fail");
    return s > 0 ? lockedResult(s) : { ok: false, error: "Password is incorrect" };
  }

  const factors = await session.factors();
  if (factors.some((f) => f.type !== "totp")) {
    return { ok: false, error: "This account uses an MFA method that is not supported for Firm PIN recovery" };
  }
  if (factors.length > 0) {
    const code = (input.mfaCode ?? "").trim();
    if (!code) return { ok: false, needMfa: true, error: "Enter the 6-digit code from your authenticator app" };
    if (!/^\d{6}$/.test(code) || !(await session.verifyTotp(factors[0].id, code))) {
      const s = await d.throttle("fail");
      return s > 0 ? lockedResult(s) : { ok: false, needMfa: true, error: "Authenticator code is incorrect" };
    }
  }
  await d.throttle("ok");
  return { ok: true, expiresAt: await d.issue() };
}
