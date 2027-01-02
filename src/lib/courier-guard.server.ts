type Ctx = { supabase: any; userId: string };

/** Courier pages: checks the permission, then gives the server-side database client and the signed-in user's firm. */
export async function guard(ctx: Ctx, perm: "view_pos" | "create_sale" | "admin") {
  const sb = ctx.supabase;
  const ok = perm === "admin"
    ? (await sb.rpc("pos_is_admin")).data
    : (await sb.rpc("pos_can", { _perm: perm })).data;
  if (!ok) throw new Error("You do not have permission for courier booking");
  const { admin } = await import("./courier-core.server");
  const a = await admin();
  // Firm = the signed-in user's current workspace (same source as the database's current_workspace()).
  const { data } = await a.from("profiles").select("workspace_id").eq("id", ctx.userId).maybeSingle();
  const ws = data?.workspace_id as string | undefined;
  if (!ws) throw new Error("No firm is selected for this account");
  return { a, ws };
}

/** Writes one line to the firm's audit log. Names, counts and flags only: never keys or customer details. */
export async function audit(a: any, ws: string, userId: string, action: string, entity: string, id: string | null, details: Record<string, unknown>) {
  try { await a.from("audit_log").insert({ workspace_id: ws, action, entity, entity_id: id, details, created_by: userId }); } catch { /* audit must not block */ }
}
