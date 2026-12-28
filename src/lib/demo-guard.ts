/**
 * The public demo login (seeded by migration 0079) is a shared, publicly known account. Migration 0133 keeps it disabled in every
 * database unless an operator turns it on. Even when it is on, it must never manage accounts: create users, set passwords,
 * send resets, change roles, delete or move users.
 */
export const DEMO_USER_ID = "11111111-1111-4111-8111-111111111111";
export const DEMO_WORKSPACE_ID = DEMO_USER_ID;

export function isDemoUser(userId: string | null | undefined): boolean {
  return (userId ?? "").toLowerCase() === DEMO_USER_ID;
}

/** The demo button is shown only when the build explicitly enables it AND supplies the credentials (names: VITE_DEMO_ENABLED, VITE_DEMO_EMAIL, VITE_DEMO_PASSWORD). */
export function demoConfig(env: Record<string, string | undefined>): { email: string; password: string } | null {
  if (env["VITE_DEMO_ENABLED"] !== "true") return null;
  const email = env["VITE_DEMO_EMAIL"]?.trim();
  const password = env["VITE_DEMO_PASSWORD"];
  if (!email || !password) return null;
  return { email, password };
}
