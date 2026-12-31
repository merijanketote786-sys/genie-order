import { createMiddleware } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { EXPECT_STORE, EXPECT_USER, EXPECT_WS, REPLAY_HEADER, IdentityMismatchError, verifyReplayIdentity, type ReplayDeps } from "@/lib/replay-identity";

/** The part of a Supabase client the replay check needs (so it can be unit-tested with a stand-in). */
export type ReplayClient = {
  auth: { getClaims(token: string): Promise<{ data: { claims?: { sub?: unknown } } | null; error: unknown }> };
  rpc(name: string, args?: Record<string, unknown>): Promise<{ data: unknown; error: unknown }>;
  activeStoreRow(storeId: string, workspaceId: string): Promise<{ data: unknown; error: unknown }>;
};

/**
 * The three database facts the identity rule needs, all taken as the verified caller:
 * - the user is the `sub` of the token as VERIFIED by auth.getClaims (signature check, or a getUser round trip for HS* tokens), never a header;
 * - the firm is current_workspace() for that token;
 * - the store must be allowed for that user (pos_store_allowed) AND be an active store of that firm.
 */
export function replayDepsFor(sb: ReplayClient, token: string): ReplayDeps {
  return {
    actualUser: async () => {
      const { data, error } = await sb.auth.getClaims(token);
      return error || !data?.claims?.sub ? null : String(data.claims.sub);
    },
    actualWorkspace: async () => {
      const { data, error } = await sb.rpc("current_workspace");
      return error || !data ? null : String(data);
    },
    storeAllowed: async (workspaceId, storeId) => {
      const allowed = await sb.rpc("pos_store_allowed", { _store: storeId });
      if (allowed.error || allowed.data !== true) return false;
      const row = await sb.activeStoreRow(storeId, workspaceId);
      return !row.error && !!row.data;
    },
  };
}

export type ReplayMiddlewareEnv = {
  getHeader(name: string): string | null;
  /** A client acting as the caller (bearer = the token), or null when the server is not configured. */
  clientFor(token: string): ReplayClient | null;
};

/**
 * Builds the global server-function middleware. Live requests (no replay headers) pass straight through with no database call.
 * A replayed entry is checked BEFORE next() is called, so no later middleware and no handler ever runs on a mismatch.
 * Fails closed: a missing/malformed token, missing server configuration, or any mismatch throws and the handler is never reached.
 */
export async function runReplayIdentityCheck<T>(env: ReplayMiddlewareEnv, next: () => T): Promise<Awaited<T>> {
  const h = (n: string) => env.getHeader(n);
  if (!h(REPLAY_HEADER) && !h(EXPECT_USER) && !h(EXPECT_WS) && !h(EXPECT_STORE)) return next() as Awaited<T>;

  const auth = h("authorization");
  const token = auth?.startsWith("Bearer ") ? auth.slice(7) : "";
  if (token.split(".").length !== 3) throw new IdentityMismatchError("not signed in");
  const sb = env.clientFor(token);
  if (!sb) throw new IdentityMismatchError("server not configured");

  await verifyReplayIdentity(h, replayDepsFor(sb, token));
  return next() as Awaited<T>;
}

export function createReplayIdentityMiddleware(env: ReplayMiddlewareEnv) {
  return createMiddleware({ type: "function" }).server(async ({ next }) => runReplayIdentityCheck(env, next));
}

/** Global server-function middleware (registered in src/start.ts). */
export const enforceReplayIdentity = createMiddleware({ type: "function" }).server(async ({ next }) => {
  // The server-only import lives INSIDE the server callback, so the browser build never sees it.
  const { getRequestHeader } = await import("@tanstack/react-start/server");
  return runReplayIdentityCheck(replayEnv((n) => getRequestHeader(n) ?? null), next);
});

function replayEnv(getHeader: (n: string) => string | null): ReplayMiddlewareEnv {
  return {
  getHeader,
  clientFor: (token) => {
    const url = process.env["SUPABASE_URL"];
    const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
    if (!url || !key) return null;
    const sb = createClient(url, key, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { storage: undefined, persistSession: false, autoRefreshToken: false } });
    return {
      auth: sb.auth as unknown as ReplayClient["auth"],
      rpc: (n, a) => sb.rpc(n, a) as unknown as Promise<{ data: unknown; error: unknown }>,
      activeStoreRow: async (storeId, workspaceId) => {
        const r = await sb.from("pos_stores").select("id").eq("id", storeId).eq("workspace_id", workspaceId).eq("is_active", true).maybeSingle();
        return { data: r.data, error: r.error };
      },
    };
  },
  };
}
