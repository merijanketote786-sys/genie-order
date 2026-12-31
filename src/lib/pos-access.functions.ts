import { withStore } from "@/lib/pos-store.server";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { fetchAll } from "./fetch-all";
import { weightBarcodeError } from "@/lib/weight-barcode";
import type { WeightBarcodeConfig } from "@/lib/weight-barcode";

type Sb = any;

export const POS_ROLES = ["manager", "cashier", "salesman", "staff"] as const;
export type PosPerm =
  | "view_pos" | "create_sale" | "quick_pos" | "edit_price" | "apply_discount" | "cancel_invoice" | "view_reports" | "view_profit"
  | "edit_stock" | "edit_products" | "view_balances" | "manage_expenses" | "manage_purchases" | "manage_users" | "settings"
  | "edit_sale" | "return_sale" | "manage_customers" | "manage_suppliers" | "manage_printers"
  | "view_accounting" | "create_journal" | "post_journal" | "view_ledger" | "view_trial_balance" | "view_pnl"
  | "view_balance_sheet" | "view_ar_ap" | "manage_accounts" | "close_period" | "manufacture" | "mfg_settings";

export type { PosConfig } from "./pos-config";
import type { PosConfig } from "./pos-config";

export const getPosAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase as Sb;
    const [{ data: acc }, { data: st }, { data: ws }] = await Promise.all([
      sb.rpc("pos_my_access"),
      sb.from("pos_settings").select("config").maybeSingle(),
      sb.from("workspace_settings").select("business_name").maybeSingle(),
    ]);
    const a = (acc ?? {}) as { role?: string; perms?: string[]; hasPin?: boolean };
    const config = ((st?.config ?? {}) as PosConfig);
    // Printouts use the shop's own name: POS business name, else the workspace business name.
    const wsName = String(ws?.business_name ?? "").trim();
    if (!config.business?.name?.trim() && !config.receiptBusiness?.trim() && wsName) config.business = { ...(config.business ?? {}), name: wsName } as PosConfig["business"];
    return { role: a.role ?? "staff", perms: (a.perms ?? []) as PosPerm[], hasPin: !!a.hasPin, config };
  });

export const verifyPosPin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ pin: z.string().max(8) }).parse(d))
  .handler(async ({ data, context }) => {
    // pos_pin_check counts wrong attempts on the server and locks the user after too many.
    const { data: r } = await (context.supabase as Sb).rpc("pos_pin_check", { _pin: data.pin });
    const res = (r ?? {}) as { ok?: boolean; locked?: boolean; retry_after?: number };
    // The approval audit row is written by pos_pin_check itself, only when the server accepted the PIN.
    return { ok: !!res.ok, ...(res.locked ? { locked: true, retryAfter: Number(res.retry_after ?? 60) } : {}) };
  });

/** Set, change or clear the manager PIN. The owner/admin needs nothing more; anyone else must give the CURRENT PIN. */
export const setManagerPin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ pin: z.string().regex(/^(\d{4,8})?$/), currentPin: z.string().regex(/^\d{0,8}$/).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: res, error } = await (context.supabase as Sb).rpc("pos_set_manager_pin", { _new: data.pin, _current: data.currentPin ?? "" });
    if (error) throw new Error(error.message.includes("first manager PIN") ? "Only the owner/admin can set the first manager PIN" : error.message.includes("PIN 4-8") ? "PIN must be 4 to 8 digits" : error.message.includes("Ijazat") ? "Not allowed to change settings" : "Could not save PIN");
    const refused = res as { pin_rejected?: boolean; error?: string } | null;
    if (refused?.pin_rejected) throw new Error(refused.error || "Incorrect manager PIN");
    return { ok: true };
  });

export const savePosSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    config: z.record(z.string(), z.unknown()).refine((c) => JSON.stringify(c).length < 600_000, "Settings are too large (shrink the logo)"),
    pin: z.string().max(8).nullable(),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const pos = data.config.pos as { weightBarcode?: WeightBarcodeConfig } | undefined;
    if (pos?.weightBarcode) {
      const error = weightBarcodeError(pos.weightBarcode);
      if (error) throw new Error(error);
    }
    const { error } = await (context.supabase as Sb).rpc("pos_save_settings", { _config: data.config, _pin: data.pin });
    if (error) throw new Error(error.message.includes("PIN") ? "PIN must be 4 to 8 digits" : error.message.includes("permission") ? "Not allowed to change settings" : "Settings could not be saved. Try again.");
    return { ok: true };
  });

export const listPosMembers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase as Sb;
    const [{ data: profs }, { data: roles }, { data: admins }, { data: stores }, { data: rates }] = await Promise.all([
      sb.from("profiles").select("id, full_name, is_active"),
      sb.from("pos_member_roles").select("user_id, role, perms, store_ids, default_store_id"),
      sb.from("user_roles").select("user_id, role").eq("role", "admin"),
      sb.from("pos_stores").select("id, name, kind, is_active, is_default").order("is_default", { ascending: false }).order("name").limit(500),
      // Commission percentages come only through the permission-checked database function.
      sb.rpc("pos_commission_rates"),
    ]);
    const pct = new Map<string, number>((Array.isArray(rates) ? (rates as any[]) : []).map((r) => [String(r.id), Number(r.pct) || 0]));
    const rm = new Map<string, any>(((roles ?? []) as any[]).map((r) => [r.user_id, r]));
    const am = new Set(((admins ?? []) as any[]).map((r) => r.user_id));
    return {
      stores: ((stores ?? []) as any[]).map((s) => ({ id: s.id as string, name: s.name as string, kind: s.kind as string, active: !!s.is_active, main: !!s.is_default })),
      members: ((profs ?? []) as any[]).map((p) => {
        const r = rm.get(p.id);
        const admin = am.has(p.id);
        const role = admin ? "admin" : (r?.role ?? "staff");
        return {
          id: p.id as string, name: (p.full_name || "User") as string, active: !!p.is_active, role,
          perms: (admin ? null : (r?.perms ?? null)) as string[] | null,
          /** null = every store (also new ones). */
          storeIds: (admin ? null : (r?.store_ids ?? null)) as string[] | null,
          defaultStoreId: (admin ? null : (r?.default_store_id ?? null)) as string | null,
          /** Share of bill profit this person earns as salesman (0 = none). */
          commissionPct: pct.get(p.id) ?? 0,
        };
      }),
    };
  });

export const setPosMemberPerms = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ userId: z.string().uuid(), perms: z.array(z.string().max(40)).max(60) }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).rpc("pos_set_member_perms", { _user: data.userId, _perms: data.perms });
    if (error) throw new Error("Could not save POS access");
    return { ok: true };
  });

/** Which stores a user may work in (null = all) and the store their POS opens in. */
export const setPosMemberStores = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    userId: z.string().uuid(),
    storeIds: z.array(z.string().uuid()).min(1).max(500).nullable(),
    defaultStoreId: z.string().uuid().nullable(),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).rpc("pos_set_member_stores", { _user: data.userId, _stores: data.storeIds, _default: data.defaultStoreId });
    if (error) {
      const m = error.message || "";
      if (m.includes("Kam az kam")) throw new Error("Keep at least one store on for this user.");
      if (m.includes("Default store ki access")) throw new Error("Turn on access to the default store first.");
      if (m.includes("Admin")) throw new Error("Admins always have every store.");
      if (m.includes("Ijazat")) throw new Error("You do not have permission to manage users.");
      throw new Error("Could not save store access");
    }
    return { ok: true };
  });

/** Default permissions per POS role (mirrors database pos_perms). */
export const ROLE_PERMS: Record<string, PosPerm[]> = {
  manager: ["view_pos","create_sale","quick_pos","edit_sale","return_sale","edit_price","apply_discount","cancel_invoice","view_reports","view_profit","edit_stock","edit_products","view_balances","manage_customers","manage_suppliers","manage_expenses","manage_purchases","manage_printers","view_accounting","create_journal","view_ledger","view_trial_balance","view_pnl","view_balance_sheet","view_ar_ap"],
  salesman: ["view_pos","create_sale","quick_pos","return_sale","apply_discount","view_balances","manage_customers"],
  cashier: ["view_pos","create_sale","quick_pos","return_sale","view_balances","manage_expenses","manage_customers"],
  staff: ["view_pos","create_sale","quick_pos"],
};

export const POS_PERM_GROUPS: { title: string; items: { key: PosPerm; label: string }[] }[] = [
  { title: "Billing", items: [
    { key: "view_pos", label: "Open POS" }, { key: "create_sale", label: "Create sale / estimate" }, { key: "quick_pos", label: "Quick POS screen" }, { key: "edit_sale", label: "Edit saved bills" },
    { key: "return_sale", label: "Sale returns" }, { key: "edit_price", label: "Change item price" }, { key: "apply_discount", label: "Give discount" },
    { key: "cancel_invoice", label: "Cancel invoices" },
  ] },
  { title: "Stock and products", items: [
    { key: "edit_stock", label: "Adjust stock / transfer" }, { key: "edit_products", label: "Add / edit products" }, { key: "manage_purchases", label: "Purchases" },
  ] },
  { title: "Manufacturing", items: [
    { key: "manufacture", label: "Manufacture items (icon on items)" }, { key: "mfg_settings", label: "Manufacturing settings and raw material details" },
  ] },
  { title: "Parties and money", items: [
     { key: "manage_customers", label: "Parties (sales)" }, { key: "manage_suppliers", label: "Parties (purchases)" }, { key: "view_balances", label: "See party balances" },
    { key: "manage_expenses", label: "Expenses" },
  ] },
  { title: "Reports", items: [ { key: "view_reports", label: "Reports and Day Book" }, { key: "view_profit", label: "See profit" } ] },
  { title: "Accounting", items: [
    { key: "view_accounting", label: "Open accounting" }, { key: "create_journal", label: "Create journals" }, { key: "post_journal", label: "Post journals" },
    { key: "view_ledger", label: "General ledger" }, { key: "view_trial_balance", label: "Trial balance" }, { key: "view_pnl", label: "Profit and loss" },
    { key: "view_balance_sheet", label: "Balance sheet" }, { key: "view_ar_ap", label: "Receivable / payable" }, { key: "manage_accounts", label: "Chart of accounts" },
    { key: "close_period", label: "Lock periods" },
  ] },
  { title: "Settings", items: [
    { key: "manage_printers", label: "Printers" }, { key: "settings", label: "POS settings" }, { key: "manage_users", label: "Manage user roles" },
  ] },
];

export const setPosMemberRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ userId: z.string().uuid(), role: z.enum(POS_ROLES) }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).rpc("pos_set_member_role", { _user: data.userId, _role: data.role });
    if (error) {
      const m = error.message || "";
      if (m.includes("not in workspace")) throw new Error("This user has their own separate account, not a staff member of your workspace. Add staff from \"Create new user\" instead.");
      if (m.toLowerCase().includes("subscription")) throw new Error("Subscription inactive — renew it to change roles.");
      if (m.includes("Ijazat")) throw new Error("You do not have permission to manage user roles.");
      throw new Error("Could not save role: " + m);
    }
    return { ok: true };
  });

/** Salesman commission: percentage of bill profit, set by whoever manages users. */
export const setPosMemberCommission = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ userId: z.string().uuid(), pct: z.number().min(0).max(100) }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).rpc("pos_set_salesman_commission", { _user: data.userId, _pct: data.pct });
    if (error) {
      const m = error.message || "";
      if (m.includes("Ijazat")) throw new Error("You do not have permission to set commission.");
      if (m.includes("not in workspace")) throw new Error("This user is not a staff member of this business.");
      if (m.includes("bad percent")) throw new Error("Commission must be between 0 and 100.");
      throw new Error("Could not save commission");
    }
    return { ok: true };
  });

/** Pay a salesman's commission for a period: the payment and its expense are saved together, once per clientRef. */
export const payCommission = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    salesmanId: z.string().uuid(), amount: z.number().positive().max(1e9),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    method: z.string().trim().min(1).max(30), note: z.string().max(300).optional(), clientRef: z.string().uuid(), storeId: z.string().uuid().optional(),
  }).refine((v) => v.from <= v.to, "From date must not follow To date").parse(d))
  .handler(async ({ data, context }) => {
    const { data: res, error } = await (context.supabase as Sb).rpc("pos_pay_commission", { _p: {
      salesman_id: data.salesmanId, amount: data.amount, period_from: data.from, period_to: data.to, pay_date: data.date,
      method: data.method, note: data.note ?? "", client_ref: data.clientRef, store_id: data.storeId ?? "",
    } });
    if (error) {
      const m = error.message || "";
      if (m.includes("Ijazat") || m.includes("ijazat")) throw new Error("You need permission to see profit and to manage expenses to pay commission.");
      if (m.toLowerCase().includes("subscription")) throw new Error("Subscription inactive — renew it to record payments.");
      if (m.includes("not in workspace")) throw new Error("This salesman is not a staff member of this business.");
      if (m.includes("Store not found")) throw new Error("Store not found in this business.");
      throw new Error("Could not save the commission payment. Please retry.");
    }
    return { ok: true, duplicate: !!(res as { duplicate?: boolean } | null)?.duplicate };
  });

/** Staff names for the billing Salesman box; `enabled` follows the admin's on/off switch. Never returns percentages. */
export const listSalesmen = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await (context.supabase as Sb).rpc("pos_list_salesmen");
    const r = (error ? {} : (data ?? {})) as { me?: string; enabled?: boolean; canCustom?: boolean; canSwitch?: boolean; members?: { id: string; name: string }[] };
    return { me: r.me ?? "", enabled: !!r.enabled, canCustom: !!r.canCustom, canSwitch: !!r.canSwitch, members: (r.members ?? []).map((m) => ({ id: String(m.id), name: String(m.name) })) };
  });

/** Admin switch: salesman commission on or off for the whole business. */
export const setSalesmanCommissionOn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ on: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).rpc("pos_set_salesman_commission_on", { _on: data.on });
    if (error) throw new Error(error.message.includes("Ijazat") ? "Only an admin can turn salesman commission on or off." : "Could not change salesman commission. Please retry.");
    return { ok: true };
  });

/** The custom % typed on a saved bill, for an admin/manager reopening it; null when the bill uses the usual %. */
export const getSaleCustomCommission = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: pct, error } = await (context.supabase as Sb).rpc("pos_sale_custom_commission", { _id: data.id });
    return { pct: error || pct == null ? null : Number(pct) };
  });

export const cancelWithPin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid(), reason: z.string().max(300), pin: z.string().max(8) }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: res, error } = await withStore((context.supabase as Sb).rpc("pos_cancel_sale_with_pin", { _id: data.id, _reason: data.reason, _pin: data.pin }));
    if (error) throw new Error(error.message.includes("PIN") ? "Incorrect PIN" : "Could not cancel");
    const refused = res as { pin_rejected?: boolean; error?: string } | null;
    if (refused?.pin_rejected) throw new Error(refused.error || "Incorrect PIN");
    return { ok: true };
  });

const BACKUP_TABLES = ["pos_stores", "customers", "suppliers", "products", "pos_store_stock", "pos_recipes", "pos_sales", "pos_sale_items", "purchases", "purchase_items", "pos_payments", "expenses", "stock_movements", "acc_accounts", "acc_journals", "acc_journal_lines", "acc_settings", "att_labour", "att_days", "att_payments"];

/** Admin backup: POS ke tamam records JSON me (restore ke qabil). */
export const exportPosBackup = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase as Sb;
    const { data: ok } = await sb.rpc("pos_can", { _perm: "settings" });
    if (!ok) throw new Error("Not allowed");
    const out: Record<string, unknown[]> = {};
    for (const t of BACKUP_TABLES) {
      const all = () => { const q = sb.from(t).select("*"); return t === "customers" ? q.eq("pos_scoped", true) : q; };
      try {
        if (t === "pos_store_stock") {
          // Product ids repeat between stores, so read this one store by store.
          out[t] = [];
          for (const s of out["pos_stores"] as { id: string }[]) for (const r of await fetchAll(() => all().eq("store_id", s.id), "product_id")) out[t].push(r);
        } else out[t] = await fetchAll(all, t === "acc_settings" ? "workspace_id" : "id");
      } catch { throw new Error(`Backup failed (${t})`); }
    }
    const { data: st } = await sb.from("pos_settings").select("config").maybeSingle();
    await sb.rpc("pos_log_event", { _action: "backup", _entity: "pos", _entity_id: null, _details: { tables: BACKUP_TABLES.length } });
    return { json: JSON.stringify({ app: "hb-pos", version: 2, exportedAt: new Date().toISOString(), tables: out, pos_settings_config: st?.config ?? null }) };
  });

/** Backup file wapas POS me: merge (sirf missing records) ya replace (transactions badal do). */
export const restorePosBackup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ mode: z.enum(["merge", "replace"]), json: z.string().min(2).max(80_000_000) }).parse(d))
  .handler(async ({ data, context }) => {
    let parsed: any;
    try { parsed = JSON.parse(data.json); } catch { throw new Error("This is not a valid backup file"); }
    if (!parsed || typeof parsed.tables !== "object") throw new Error("This is not a POS backup file");
    const ALLOWED = ["pos_stores","customers","suppliers","products","pos_store_stock","pos_recipes","pos_sales","pos_sale_items","purchases","purchase_items","pos_payments","expenses","stock_movements","acc_accounts","acc_journals","acc_journal_lines","acc_settings","att_labour","att_days","att_payments"];
    const payload: Record<string, unknown> = {};
    for (const k of ALLOWED) {
      const rows = parsed.tables[k];
      if (rows == null) continue;
      if (!Array.isArray(rows)) throw new Error(`Backup table ${k} is invalid`);
      payload[k] = rows.map((r: unknown) => {
        if (!r || typeof r !== "object" || Array.isArray(r)) throw new Error(`Backup table ${k} has an invalid row`);
        const { workspace_id: _w, ...rest } = r as Record<string, unknown>;
        return rest;
      });
    }
    const cfg = parsed.pos_settings_config;
    payload.pos_settings_config = cfg && typeof cfg === "object" && !Array.isArray(cfg) ? cfg : null;
    const sbUser = context.supabase as Sb;
    const { data: allowed } = await sbUser.rpc("pos_can", { _perm: "settings" });
    const { data: ws } = await sbUser.rpc("current_workspace");
    if (allowed !== true || !ws) throw new Error("Only admins can restore a backup");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: res, error } = await (supabaseAdmin as any).rpc("pos_restore_backup_ws", { _ws: ws, _actor: context.userId, _data: payload, _mode: data.mode });
    if (error) { console.error("restore failed", error); throw new Error("Restore failed. Please check the backup file."); }
    return { counts: (res ?? {}) as Record<string, number> };
  });
