import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { fetchAll } from "./fetch-all";

type Sb = any;
export type PosStore = { id: string; name: string; kind: "store" | "godown"; isDefault: boolean; isActive: boolean };

export const listStores = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await (context.supabase as Sb).rpc("pos_list_stores");
    if (error) throw new Error("Failed to load stores");
    return data as { stores: PosStore[]; commonProducts: boolean; restricted?: boolean; myDefault?: string | null };
  });

export const saveStore = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid().nullable(), name: z.string().trim().min(1).max(80), kind: z.enum(["store", "godown"]), active: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: id, error } = await (context.supabase as Sb).rpc("pos_save_store", { _id: data.id, _name: data.name, _kind: data.kind, _active: data.active });
    if (error) throw new Error(error.message || "Failed to save store");
    return { id: id as string };
  });

export const setCommonProducts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ on: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).rpc("pos_set_common_products", { _on: data.on });
    if (error) throw new Error(error.message || "Failed to save");
    return { ok: true };
  });

/** Active stores of another firm owned by the same user (for firm-to-firm transfer). */
export const listFirmStores = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ firmId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: stores, error } = await (context.supabase as Sb).rpc("pos_list_firm_stores", { _firm: data.firmId });
    if (error) throw new Error(error.message || "Failed to load firm stores");
    return (stores ?? []) as PosStore[];
  });

/** Per-store stock + product visibility (when products are not common between stores). */
export const getStoreStock = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ storeId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const sb = context.supabase as Sb;
    const [st, prods, { data: store }, { data: allowed }] = await Promise.all([
      fetchAll(() => sb.from("pos_store_stock").select("product_id, qty").eq("store_id", data.storeId), "product_id"),
      fetchAll(() => sb.from("products").select("id, name, store_id").eq("scope", "pos").eq("is_active", true)),
      sb.from("pos_stores").select("is_default").eq("id", data.storeId).maybeSingle(),
      sb.rpc("pos_store_allowed", { _store: data.storeId }),
    ]);
    if (allowed === false) throw new Error("You do not have access to this store");
    const qty = new Map<string, number>(st.map((r) => [r.product_id, Number(r.qty)]));
    const byId: Record<string, number> = {};
    const byName: Record<string, number> = {};
    const visibleIds: string[] = [];
    for (const p of prods) {
      const q = qty.get(p.id) ?? 0;
      byId[p.id] = q;
      byName[p.name] = q;
      if (p.store_id === data.storeId || (!p.store_id && store?.is_default) || q !== 0) visibleIds.push(p.id);
    }
    const visible = new Set(visibleIds);
    const visibleNames = prods.filter((p) => visible.has(p.id)).map((p) => p.name as string);
    return { byId, byName, visibleIds, visibleNames };
  });

/** Combined stock across every active store/godown. This is a read-only overview. */
export const getAllStoresStock = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase as Sb;
    // Only the stores this user may use (admins: all), so "All stores" never shows a blocked store.
    const [{ data: list, error: storesError }, prods] = await Promise.all([
      sb.rpc("pos_list_stores"),
      fetchAll<{ id: string; name: string }>(() => sb.from("products").select("id, name").eq("scope", "pos").eq("is_active", true)),
    ]);
    if (storesError) throw new Error("Failed to load all-store stock");
    const storeIds = (((list as { stores?: PosStore[] } | null)?.stores ?? []) as PosStore[]).filter((s) => s.isActive).map((store) => store.id);
    // Store by store: product_id is unique only within one store.
    const rows = (await Promise.all(storeIds.map((id) => fetchAll<{ product_id: string; qty: number | string }>(() => sb.from("pos_store_stock").select("product_id, qty").eq("store_id", id), "product_id")))).flat();
    const byId: Record<string, number> = {};
    for (const row of rows) {
      byId[row.product_id] = (byId[row.product_id] ?? 0) + Number(row.qty ?? 0);
    }
    const byName: Record<string, number> = {};
    const visibleIds: string[] = [];
    const visibleNames: string[] = [];
    for (const product of prods) {
      const qty = byId[product.id] ?? 0;
      byId[product.id] = qty;
      byName[product.name] = (byName[product.name] ?? 0) + qty;
      visibleIds.push(product.id);
      visibleNames.push(product.name);
    }
    return { byId, byName, visibleIds, visibleNames };
  });
