import { withStore } from "@/lib/pos-store.server";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

type Sb = any;
export type RecipeMaterial = { product_id: string; qty: number; cost?: number | null };
export type RecipeExpense = { name: string; amount: number };
/** outputs = other products that may be taken from the same batch (product ids). */
export type Recipe = { productId: string; outputQty: number; materials: RecipeMaterial[]; expenses: RecipeExpense[]; outputs: string[] };

export const listRecipes = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase as Sb;
    const [{ data, error }, { data: st }] = await Promise.all([
      sb.from("pos_recipes").select("product_id, output_qty, materials, expenses, outputs"),
      sb.rpc("pos_mfg_status"),
    ]);
    if (error) throw new Error("Could not load manufacturing setups");
    const full = !!(st as any)?.canSettings;
    const recipes: Recipe[] = ((data ?? []) as any[]).map((r) => ({ productId: r.product_id, outputQty: Number(r.output_qty), materials: full ? r.materials ?? [] : [], expenses: full ? r.expenses ?? [] : [], outputs: Array.isArray(r.outputs) ? (r.outputs as unknown[]).map(String) : [] }));
    return { recipes };
  });

export const saveRecipe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    productId: z.string().uuid(), outputQty: z.number().positive().max(1e7),
    materials: z.array(z.object({ product_id: z.string().uuid(), qty: z.number().positive().max(1e7), cost: z.number().min(0).max(1e9).nullish() })).max(100),
    expenses: z.array(z.object({ name: z.string().max(100), amount: z.number().min(0).max(1e9) })).max(50),
    outputs: z.array(z.string().uuid()).max(50).default([]),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).rpc("pos_save_recipe", { _p: { product_id: data.productId, output_qty: data.outputQty, materials: data.materials, expenses: data.expenses, outputs: data.outputs } });
    if (error) throw new Error(error.message || "Save failed");
    return { ok: true };
  });

export const deleteRecipe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ productId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).rpc("pos_delete_recipe", { _product: data.productId });
    if (error) throw new Error(error.message || "Delete failed");
    return { ok: true };
  });

/** qty = what was actually obtained (batch minus loss); mainQty = the part kept as the main product. */
export type MfgResult = { qty: number; batch: number; loss: number; mainQty: number; materialCost: number; expenses: number; unitCost: number; hidden?: boolean };

export const manufactureProduct = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    productId: z.string().uuid(), qty: z.number().positive().max(1e7), note: z.string().max(300).default(""),
    loss: z.number().min(0).max(1e7).default(0),
    outputs: z.array(z.object({ productId: z.string().uuid(), qty: z.number().min(0).max(1e7) })).max(50).default([]),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: res, error } = await withStore((context.supabase as Sb).rpc("pos_manufacture_v2", { _product: data.productId, _qty: data.qty, _loss: data.loss, _outputs: data.outputs.map((o) => ({ product_id: o.productId, qty: o.qty })), _note: data.note }));
    if (error) throw new Error(error.message || "Manufacturing failed");
    const { data: st } = await (context.supabase as Sb).rpc("pos_mfg_status");
    if (!(st as any)?.canSettings) return { ...(res as any), materialCost: 0, expenses: 0, unitCost: 0, hidden: true } as MfgResult;
    return res as MfgResult;
  });

export const getMfgStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await (context.supabase as Sb).rpc("pos_mfg_status");
    const d = (data ?? {}) as { isAdmin?: boolean; hasPin?: boolean; canManufacture?: boolean; canSettings?: boolean; unlocked?: boolean };
    return { isAdmin: !!d.isAdmin, hasPin: !!d.hasPin, unlocked: !!d.unlocked, canManufacture: !!d.canManufacture, canSettings: !!d.canSettings };
  });

export const verifyMfgPin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ pin: z.string().max(8) }).parse(d))
  .handler(async ({ data, context }) => {
    // pos_mfg_pin_check counts wrong attempts on the server and locks the user after too many.
    const { data: r } = await (context.supabase as Sb).rpc("pos_mfg_pin_check", { _pin: data.pin });
    const res = (r ?? {}) as { ok?: boolean; locked?: boolean; retry_after?: number };
    return { ok: !!res.ok, ...(res.locked ? { locked: true, retryAfter: Number(res.retry_after ?? 60) } : {}) };
  });

export const setMfgPin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ pin: z.string().regex(/^\d{4,8}$/).nullable() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).rpc("pos_set_mfg_pin", { _pin: data.pin });
    if (error) throw new Error(error.message.includes("admin") ? "Only admin can change the manufacturing PIN" : "Could not save PIN");
    return { ok: true };
  });
