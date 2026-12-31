/** HB (owner) workspace — gets the built-in PostEx rate rules. */
export async function getOwnerWorkspaceId(): Promise<string | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // The owner is the first account in the trusted platform_owners list (no e-mail address is trusted).
  const { data: po } = await (supabaseAdmin as any).from("platform_owners").select("user_id").order("created_at", { ascending: true }).limit(1).maybeSingle();
  const uid = (po?.user_id as string | undefined) ?? null;
  if (!uid) return null;
  const { data: prof } = await supabaseAdmin.from("profiles").select("workspace_id").eq("id", uid).maybeSingle();
  return prof?.workspace_id ?? uid;
}
