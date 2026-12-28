import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { resolveIdentity, type IdentityClient } from "@/lib/identity-resolve";

/**
 * The signed-in user (from the verified token), the firm the database says they are in right now, their allowed active stores and
 * their concrete default store. Used by the offline outbox to bind and verify entries. Never returns a symbolic "default".
 */
export const getMyIdentity = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase as unknown as {
      rpc: IdentityClient["rpc"];
      from(t: string): { select(c: string): { eq(c: string, v: unknown): { eq(c: string, v: unknown): PromiseLike<{ data: unknown; error: unknown }> } } };
    };
    const client: IdentityClient = {
      rpc: (n, a) => sb.rpc(n, a) as unknown as Promise<{ data: unknown; error: unknown }>,
      listStores: async (workspaceId) => {
        const r = await sb.from("pos_stores").select("id,is_default,name").eq("workspace_id", workspaceId).eq("is_active", true);
        return { data: (r.data as { id: string; is_default: boolean; name: string | null }[] | null) ?? null, error: r.error };
      },
    };
    return resolveIdentity(client, context.userId as string);
  });
