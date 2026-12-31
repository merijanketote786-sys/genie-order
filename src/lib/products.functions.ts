import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { byName, fetchAll, fetchAllIn } from "./fetch-all";

export type DbProduct = {
  /** Database id of the product; lines picked from the list carry it so the server never has to guess from the name. */
  id?: string;
  name: string;
  unit: string;
  p100: number | null;
  p250: number | null;
  p500: number | null;
  sale: number | null;
  purchase?: number | null;
  stock: number | null;
  /** manual overrides (null = auto) */
  customSale: number | null;
  customP100: number | null;
  customP250: number | null;
  customP500: number | null;
  sku?: string;
  barcode?: string;
  taxPercent?: number | null;
  category?: string;
  /** Other names this item is searched by, comma separated */
  tags?: string;
  /** Wholesale rate aur us par lagne wali kam az kam quantity */
  wholesale?: number | null;
  wholesaleMinQty?: number | null;
  /** Cashier is se kam rate par nahi bech sakta */
  minSalePrice?: number | null;
  minStock?: number | null;
  /** Online customers ke liye alag rates (khali = regular rate) */
  onlineSale?: number | null;
  onlineWholesale?: number | null;
  /** Discount sale (date range, inclusive) */
  promoSale?: number | null;
  promoOnlineSale?: number | null;
  promoFrom?: string | null;
  promoTo?: string | null;
};

const num = (v: unknown) => (v == null ? null : Number(v));

async function blocked(context: { supabase: unknown; userId: string }) {
  const { isActiveProfile } = await import("@/lib/access.server");
  return !(await isActiveProfile(context.supabase as never, context.userId));
}

/** Har user apni rate list dekhta hai; kuch accounts aik shared workspace me hote hain. */
async function workspaceOf(userId: string): Promise<string> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("profiles")
    .select("workspace_id")
    .eq("id", userId)
    .maybeSingle();
  return data?.workspace_id ?? userId;
}

/** Shared prices may only be changed by members holding the Edit price permission. */
async function canEditPrice(context: { supabase: unknown }) {
  const sb = context.supabase as { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
  const { data, error } = await sb.rpc("pos_can", { _perm: "edit_price" });
  return !error && data === true;
}

/** POS product data needs the plan's POS module plus the caller's own POS access. */
async function posAllowed(context: { supabase: unknown }) {
  const sb = context.supabase as { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
  const [sub, can] = await Promise.all([sb.rpc("my_subscription"), sb.rpc("pos_can", { _perm: "view_pos" })]);
  if (sub.error || can.error) return false;
  const s = (sub.data ?? {}) as { pos?: boolean };
  return s.pos !== false && can.data === true;
}

export const getProducts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ scope: z.enum(["rates", "pos"]).optional() }).optional().parse(d ?? undefined))
  .handler(async ({ context, data: input }) => {
    if (await blocked(context)) return { products: [] as DbProduct[], ok: false };
    if (input?.scope === "pos" && !(await posAllowed(context))) return { products: [] as DbProduct[], ok: false };
  const { supabaseAdmin: supabase } = await import("@/integrations/supabase/client.server");
  const ws = await workspaceOf(context.userId);
  const data = await fetchAll(() => supabase
    .from("products")
    .select(
      "id, name, unit, sale_price, purchase_price, p100_staff_price, p250_staff_price, p500_staff_price, stock, custom_sale_price, custom_p100_price, custom_p250_price, custom_p500_price, sku, barcode, category, tags, wholesale_price, wholesale_min_qty, min_sale_price, tax_percent, min_stock, online_sale_price, online_wholesale_price, promo_sale_price, promo_online_sale_price, promo_from, promo_to",
    )
    .eq("is_active", true)
    .eq("scope", input?.scope ?? "rates")
    .eq("workspace_id", ws)).catch(() => null);

  if (!data) return { products: [] as DbProduct[], ok: false };

  return {
    ok: true,
    products: data.sort(byName).map((r: Record<string, unknown>) => {
      const customSale = num(r["custom_sale_price"]);
      const customP100 = num(r["custom_p100_price"]);
      const customP250 = num(r["custom_p250_price"]);
      const customP500 = num(r["custom_p500_price"]);
      return {
        id: r["id"] ? String(r["id"]) : undefined,
        name: String(r["name"]),
        unit: String(r["unit"]),
        p100: customP100 ?? num(r["p100_staff_price"]),
        p250: customP250 ?? num(r["p250_staff_price"]),
        p500: customP500 ?? num(r["p500_staff_price"]),
        sale: customSale ?? num(r["sale_price"]),
        purchase: num(r["purchase_price"]),
        stock: num(r["stock"]),
        customSale,
        customP100,
        customP250,
        customP500,
        sku: r["sku"] ? String(r["sku"]) : undefined,
        barcode: r["barcode"] ? String(r["barcode"]) : undefined,
        taxPercent: num(r["tax_percent"]),
        category: r["category"] ? String(r["category"]) : undefined,
        tags: r["tags"] ? String(r["tags"]) : undefined,
        wholesale: num(r["wholesale_price"]),
        wholesaleMinQty: num(r["wholesale_min_qty"]),
        minSalePrice: num(r["min_sale_price"]),
        minStock: num(r["min_stock"]),
        onlineSale: num(r["online_sale_price"]),
        onlineWholesale: num(r["online_wholesale_price"]),
        promoSale: num(r["promo_sale_price"]),
        promoOnlineSale: num(r["promo_online_sale_price"]),
        promoFrom: r["promo_from"] ? String(r["promo_from"]) : null,
        promoTo: r["promo_to"] ? String(r["promo_to"]) : null,
      };
    }) as DbProduct[],
  };
});

const priceField = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  });

export const saveProductPrices = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z
      .object({
        name: z.string().min(1),
        sale: priceField,
        p100: priceField,
        p250: priceField,
        p500: priceField,
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    if (await blocked(context)) return { ok: false, message: "Access blocked" };
    if (!(await canEditPrice(context))) return { ok: false, message: "You do not have permission to change prices" };
    const { supabaseAdmin: supabase } = await import("@/integrations/supabase/client.server");
    const { error } = await supabase
      .from("products")
      .update({
        custom_sale_price: data.sale,
        custom_p100_price: data.p100,
        custom_p250_price: data.p250,
        custom_p500_price: data.p500,
      })
      .eq("workspace_id", await workspaceOf(context.userId))
      .eq("scope", "rates")
      .eq("name", data.name);

    if (error) return { ok: false, message: error.message };
    return { ok: true, message: "Saved" };
  });

export const saveProductPricesBulk = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z
      .object({
        items: z
          .array(
            z.object({
              name: z.string().min(1),
              sale: priceField,
              p100: priceField,
              p250: priceField,
              p500: priceField,
            }),
          )
          .min(1)
          .max(500),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    if (await blocked(context)) return { ok: false, saved: 0, message: "Access blocked" };
    if (!(await canEditPrice(context))) return { ok: false, saved: 0, message: "You do not have permission to change prices" };
    const { supabaseAdmin: supabase } = await import("@/integrations/supabase/client.server");

    const ws = await workspaceOf(context.userId);
    let saved = 0;
    let failed = 0;
    for (const item of data.items) {
      const { error } = await supabase
        .from("products")
        .update({
          custom_sale_price: item.sale,
          custom_p100_price: item.p100,
          custom_p250_price: item.p250,
          custom_p500_price: item.p500,
        })
        .eq("workspace_id", ws)
        .eq("scope", "rates")
        .eq("name", item.name);
      if (error) failed += 1;
      else saved += 1;
    }

    return {
      ok: failed === 0,
      saved,
      failed,
      message: failed === 0 ? `${saved} products saved` : `${saved} saved, ${failed} failed`,
    };
  });

/** Is customer ko har item par pichle bill/estimate mein jo rate lagi thi (naya pehle). Key = item name (lowercase). */
export const getCustomerLastRates = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ phone: z.string().regex(/^\d{0,15}$/), ref: z.string().trim().max(40).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const sb = context.supabase as any;
    // Reference number given: match by the customer's allotted reference only (any phone).
    // No reference: old rule, match by phone.
    const ref = (data.ref ?? "").trim();
    let q = sb.from("pos_sales").select("id, created_at")
      .in("doc_type", ["sale", "quotation"]).neq("status", "cancelled");
    if (ref) q = q.ilike("payload->>customerRef", ref.replace(/[%_\\]/g, (c: string) => "\\" + c));
    else if (data.phone.length >= 10) q = q.ilike("customer_phone", `%${data.phone.slice(-10)}`);
    else return { rates: {} as Record<string, number> };
    const { data: sales } = await q.order("created_at", { ascending: false }).limit(60);
    const ids = ((sales ?? []) as { id: string }[]).map((s) => s.id);
    if (!ids.length) return { rates: {} as Record<string, number> };
    const order = new Map(ids.map((id, i) => [id, i]));
    const items = await fetchAllIn(ids, (part) => sb.from("pos_sale_items").select("id, sale_id, name, rate").in("sale_id", part));
    const best: Record<string, { rate: number; at: number }> = {};
    for (const it of items as { sale_id: string; name: string; rate: number }[]) {
      const k = String(it.name ?? "").trim().toLowerCase();
      const r = Number(it.rate);
      if (!k || !Number.isFinite(r) || r <= 0) continue;
      const at = order.get(it.sale_id) ?? 999;
      if (!best[k] || at < best[k].at) best[k] = { rate: r, at };
    }
    return { rates: Object.fromEntries(Object.entries(best).map(([k, v]) => [k, v.rate])) as Record<string, number> };
  });
