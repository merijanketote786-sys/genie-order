import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { DEFAULT_TIMEZONE, dayBefore, dayKeyIn } from "./business-day";
import { RANGE_IDS, buildBoard, oldestDay, rangeWindow, type Board } from "./dashboard-board";
import { fetchAll } from "./fetch-all";
import { isLowStock } from "./low-stock";

/** What this person may see. A figure they may not see is sent as 0, never its real value. */
export type DashSee = { profit: boolean; balances: boolean; purchases: boolean; expenses: boolean; money: boolean };
export type PosDashboard = Board & { see: DashSee; firm: string; at: number };

/** Every dashboard figure of one period, its compared period, and the last 30 days for stock speed and busy hours. */
export const getPosDashboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ range: z.enum(RANGE_IDS).default("today") }).parse(d ?? {}))
  .handler(async ({ context, data }): Promise<PosDashboard> => {
    const sb = context.supabase as any;
    const now = Date.now();
    const [{ data: settings, error: settingsError }, { data: access, error: accessError }, { data: firm }] = await Promise.all([
      sb.from("pos_settings").select("config").maybeSingle(),
      sb.rpc("pos_my_access"),
      sb.rpc("current_workspace"),
    ]);
    if (settingsError || accessError) throw new Error("Dashboard could not be loaded. Please retry.");
    const perms: string[] = access?.perms ?? [];
    const any = (...p: string[]) => p.some((k) => perms.includes(k));
    const see: DashSee = {
      profit: any("view_profit"), balances: any("view_balances"),
      purchases: any("manage_purchases", "view_reports"), expenses: any("manage_expenses", "view_reports"),
      money: any("view_reports", "manage_expenses", "view_accounting"),
    };
    const config = settings?.config ?? {};
    const timezone: string = config.business?.timezone || DEFAULT_TIMEZONE;
    const today = dayKeyIn(timezone)(now);
    const day = oldestDay(rangeWindow(data.range, today), today);
    // One day earlier than needed covers every timezone; the exact day of each record is decided in buildBoard.
    const since = `${dayBefore(day, 1)}T00:00:00Z`;

    const [sales, items, purchases, expenses, payments, products] = await Promise.all([
      fetchAll(() => sb.from("pos_sales").select("id, doc_type, doc_number, status, payment_status, customer_id, customer_name, salesman_id, salesman_name, grand_total, cost_total, created_at").gte("created_at", since)),
      fetchAll(() => sb.from("pos_sale_items").select("id, sale_id, product_id, name, qty, stock_qty, line_total, cost, pos_sales!inner(created_at, doc_type, status)").gte("pos_sales.created_at", since).in("pos_sales.doc_type", ["sale", "return"]).neq("pos_sales.status", "cancelled")),
      see.purchases ? fetchAll(() => sb.from("purchases").select("id, doc_type, doc_number, status, payment_status, supplier_name, grand_total, created_at").in("doc_type", ["purchase", "return"]).gte("created_at", since).neq("status", "cancelled")) : [],
      see.expenses || see.profit ? fetchAll(() => sb.from("expenses").select("id, amount, expense_date, created_at, status").gte("expense_date", day).neq("status", "cancelled")) : [],
      see.money || see.balances ? fetchAll(() => sb.from("pos_payments").select("id, direction, method, amount, kind, customer_id, supplier_id, sale_id, purchase_id, created_at").eq("status", "completed").gte("created_at", since)) : [],
      fetchAll(() => sb.from("products").select("id, name, unit, stock, min_stock, purchase_price, created_at").eq("scope", "pos").eq("is_active", true)),
    ]);
    const lowDefault = Number(config.inventory?.lowStockThreshold ?? config.lowStockDefault ?? 5);
    const b = buildBoard({ now, timezone, range: data.range, sales, items, purchases, expenses, payments, products, isLow: (q, min) => isLowStock(q as number, min as number, lowDefault) });
    return { ...hideFrom(b, see), see, firm: String(firm ?? ""), at: now };
  });

/** Removes the figures this person may not see before anything leaves the server. */
function hideFrom(b: Board, see: DashSee): Board {
  const totals = (t: Board["cur"]) => ({ ...t, ...(see.profit ? {} : { profit: 0 }), ...(see.expenses ? {} : { expenses: 0 }), ...(see.money ? {} : { moneyIn: 0, moneyOut: 0 }) });
  const ranks = (r: Board["topItems"]) => (see.profit ? r : r.map((x) => ({ ...x, profit: null })));
  return {
    ...b, cur: totals(b.cur), prev: totals(b.prev),
    points: b.points.map((p) => ({ ...p, ...(see.profit ? {} : { profit: 0 }), ...(see.expenses ? {} : { expenses: 0 }) })),
    topItems: ranks(b.topItems), topCustomers: ranks(b.topCustomers), salesmen: ranks(b.salesmen), methods: see.money ? b.methods : [],
    stock: see.profit ? b.stock : { ...b.stock, value: 0, idleValue: 0, noCost: 0 },
    lossBills: see.profit ? b.lossBills : [], lossCount: see.profit ? b.lossCount : 0,
    lastPaid: see.balances ? b.lastPaid : {},
    activity: see.money ? b.activity : b.activity.filter((a) => a.kind !== "payment"),
  };
}
