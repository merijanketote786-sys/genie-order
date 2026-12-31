import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { reauthenticateOwner, type ReauthSession } from "@/lib/firm-pin-recovery.core";

/**
 * Step 1 of a forgotten Firm PIN: the owner proves who they are again (password, plus authenticator code when MFA is on).
 * On success a 5-minute single-use ticket is stored; the owner then calls the pos_reset_firm_pin RPC with the new PIN.
 */
export const reauthForFirmPinRecovery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    firmId: z.string().uuid(),
    password: z.string().min(1).max(256),
    mfaCode: z.string().max(10).optional(),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const { createClient } = await import("@supabase/supabase-js");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    const userId = context.userId;

    const { data: u } = await admin.auth.admin.getUserById(userId);
    // Password account = an 'email' provider is attached. Google-only accounts are never treated as having a password,
    // and an ordinary signed-in session is never accepted as proof (see tools/staging/FIRM-PIN-RECOVERY-RUNBOOK.md).
    const providers: string[] = [
      ...((u?.user?.app_metadata?.providers as string[] | undefined) ?? []),
      ...((u?.user?.identities ?? []) as { provider?: string }[]).map((i) => i.provider ?? ""),
    ];
    const kind = providers.includes("email") ? "password" : "oauth_only";
    const email: string | null = kind === "password" ? (u?.user?.email ?? null) : null;

    const url = process.env["SUPABASE_URL"];
    const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
    if (!url || !key) throw new Error("Server is not configured");

    const res = await reauthenticateOwner({
      userId,
      email,
      kind,
      async signIn(mail, password): Promise<ReauthSession | null> {
        // A throwaway client: nothing is stored, and the user's real session is untouched.
        const c = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
        const { data: s, error } = await c.auth.signInWithPassword({ email: mail, password });
        if (error || !s.user) return null;
        return {
          userId: s.user.id,
          async factors() {
            const { data: f } = await c.auth.mfa.listFactors();
            return ((f?.all ?? []) as { id: string; factor_type: string; status: string }[])
              .filter((x) => x.status === "verified")
              .map((x) => ({ id: x.id, type: x.factor_type }));
          },
          async verifyTotp(factorId, code) {
            const { error: e } = await c.auth.mfa.challengeAndVerify({ factorId, code });
            return !e;
          },
        };
      },
      async throttle(event) {
        const { data: s, error } = await admin.rpc("pos_reauth_throttle", { _user: userId, _event: event });
        if (error) throw new Error("Could not verify right now");
        return Number(s ?? 0);
      },
      async issue() {
        const { data: exp, error } = await admin.rpc("pos_reauth_issue", { _user: userId, _purpose: "firm_pin_reset", _subject: data.firmId });
        if (error) throw new Error(error.message?.includes("Firm not found") ? "Firm not found" : "Could not verify right now");
        return String(exp);
      },
    }, { password: data.password, mfaCode: data.mfaCode });

    return res;
  });
