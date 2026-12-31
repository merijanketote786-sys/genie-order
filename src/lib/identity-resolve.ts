/**
 * Resolves, from authoritative server data (the database, as the verified caller), the user's firm, their allowed active stores and
 * their concrete default store. Pure over a minimal client so it is unit-tested. Used by getMyIdentity.
 *
 * The default store is the same answer a live request would get when no store is chosen: pos_user_default_store(ws) for
 * non-admins, and the firm's default store for admins (the database function for that is not callable by users, so the
 * is_default row is read directly under RLS). It is then CONFIRMED: active, in the firm, and allowed for this user.
 */
export type IdentityClient = {
  rpc(name: string, args?: Record<string, unknown>): Promise<{ data: unknown; error: unknown }>;
  listStores(workspaceId: string): Promise<{ data: { id: string; is_default: boolean; name: string | null }[] | null; error: unknown }>;
};

export type ResolvedIdentity = { userId: string; workspaceId: string; defaultStoreId: string | null; stores: string[] };

export async function resolveIdentity(sb: IdentityClient, userId: string): Promise<ResolvedIdentity> {
  const ws = await sb.rpc("current_workspace");
  if (ws.error || !ws.data) throw new Error("Could not confirm your firm");
  const workspaceId = String(ws.data);

  const rows = await sb.listStores(workspaceId); // active stores in this firm only
  if (rows.error || !rows.data) return { userId, workspaceId, defaultStoreId: null, stores: [] };

  // Asked together, not one after another: each question is a full trip to the database.
  const [u, ...allowed] = await Promise.all([
    sb.rpc("pos_user_default_store", { _ws: workspaceId }),
    ...rows.data.map((r) => sb.rpc("pos_store_allowed", { _store: r.id })),
  ]);
  const stores = rows.data.filter((_, i) => !allowed[i]!.error && allowed[i]!.data === true).map((r) => r.id);

  let candidate: string | null = null;
  if (!u.error && typeof u.data === "string" && u.data) candidate = u.data;
  if (!candidate) {
    const d = rows.data.find((r) => r.is_default);
    candidate = d ? d.id : null;
  }
  const defaultStoreId = candidate && stores.includes(candidate) ? candidate : null;
  return { userId, workspaceId, defaultStoreId, stores };
}
