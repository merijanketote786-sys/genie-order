/** HB (owner) workspace — gets the built-in PostEx rate rules. */
export async function getOwnerWorkspaceId(): Promise<string | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 });
  const owner = data?.users.find((u) => (u.email ?? "").toLowerCase() === "hhtraders008@gmail.com");
  return owner?.id ?? null;
}
