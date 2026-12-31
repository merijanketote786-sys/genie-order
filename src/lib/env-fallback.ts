/**
 * On Cloudflare, every deploy from GitHub replaces the plain (non-secret) runtime variables that were typed into the dashboard,
 * so SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY can vanish and every page then fails with a 500.
 * Both values are public (they are shipped to every browser as VITE_*), and the build always has them, so the server falls back to
 * the build-time copies when the runtime ones are missing. Secrets (service role key, courier key) are never given a fallback.
 */
export function applyEnvFallback(): void {
  const meta = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {});
  const pairs: [string, string | undefined][] = [
    ["SUPABASE_URL", meta["VITE_SUPABASE_URL"]],
    ["SUPABASE_PUBLISHABLE_KEY", meta["VITE_SUPABASE_PUBLISHABLE_KEY"]],
  ];
  for (const [name, value] of pairs) {
    if (!process.env[name] && value) process.env[name] = value;
  }
}
