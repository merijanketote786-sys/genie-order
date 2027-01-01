import { createServerFn } from "@tanstack/react-start";
import { packTx } from "./tx-rules";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { friendlyDbError } from "./pos-errors";
import { byCreated, byName, fetchAll, fetchAllIn } from "./fetch-all";
import { customerDue, payloadCharges, planAdjust, supplierDues } from "./party-balance";

type Sb = any;
const r2 = (x: number) => Math.round(x * 100) / 100;

/* --------------------------- Customer balances --------------------------- */

async function customerFlows(sb: Sb, customerId?: string) {
  const saleQ = () => { const s = sb.from("pos_sales").select("id, customer_id, doc_type, doc_number, grand_total, payload, created_at").in("doc_type", ["sale", "return"]).neq("status", "cancelled").not("customer_id", "is", null); return customerId ? s.eq("customer_id", customerId) : s; };
  const payQ = () => { const p = sb.from("pos_payments").select("id, customer_id, kind, direction, method, amount, note, created_at, sale_id").eq("status", "completed").not("customer_id", "is", null); return customerId ? p.eq("customer_id", customerId) : p; };
  const [sales, pays] = await Promise.all([fetchAll(saleQ), fetchAll(payQ)]);
  return { sales, pays };
}

export type CustomerBal = { id: string; name: string; phone: string; city: string; address: string; opening: number; creditLimit: number | null; sales: number; paid: number; balance: number };

export const listCustomerBalances = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ posOnly: z.boolean().optional() }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const sb = context.supabase as Sb;
    const [custs, flows] = await Promise.all([
      fetchAll(() => sb.from("customers").select("id, name, phone, city, address, opening_balance, credit_limit, pos_scoped")),
      customerFlows(sb),
    ]);
    const agg = new Map<string, { sales: number; paid: number; bal: number }>();
    const g = (id: string) => agg.get(id) ?? (agg.set(id, { sales: 0, paid: 0, bal: 0 }), agg.get(id)!);
    for (const s of flows.sales) { const a = g(s.customer_id); const v = r2(Number(s.grand_total) - payloadCharges(s.payload)); if (s.doc_type === "sale") { a.sales += v; a.bal += v; } else a.bal -= v; }
    for (const p of flows.pays) { const a = g(p.customer_id); const v = Number(p.amount); if (p.direction === "in") { a.paid += v; a.bal -= v; } else a.bal += v; }
    // posOnly: sirf woh customers jo POS mein use hue (sale/return/payment) — baqi workspace customers chhupa do.
    const posIds = data.posOnly ? new Set<string>([...flows.sales.map((s) => s.customer_id), ...flows.pays.map((p) => p.customer_id)]) : null;
    const customers: CustomerBal[] = custs.sort(byName).filter((c) => !posIds || c.pos_scoped || posIds.has(c.id)).map((c) => {
      const a = agg.get(c.id) ?? { sales: 0, paid: 0, bal: 0 };
      return { id: c.id, name: c.name ?? "", phone: c.phone ?? "", city: c.city ?? "", address: c.address ?? "", opening: Number(c.opening_balance ?? 0), creditLimit: c.credit_limit == null ? null : Number(c.credit_limit), sales: r2(a.sales), paid: r2(a.paid), balance: r2(Number(c.opening_balance ?? 0) + a.bal) };
    });
    return { customers };
  });

export const getCustomerLedger = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const sb = context.supabase as Sb;
    const [{ data: c }, flows] = await Promise.all([
      sb.from("customers").select("name, phone, city, address, opening_balance, credit_limit").eq("id", data.id).maybeSingle(),
      customerFlows(sb, data.id),
    ]);
    type Row = { date: string; kind: string; ref: string; debit: number; credit: number; id: string; entity: "sale" | "payment"; standalone: boolean };
    const rows: Row[] = [];
    for (const s of flows.sales) { const v = r2(Number(s.grand_total) - payloadCharges(s.payload)); rows.push(s.doc_type === "sale" ? { date: s.created_at, kind: "Sale invoice", ref: s.doc_number, debit: v, credit: 0, id: s.id, entity: "sale", standalone: true } : { date: s.created_at, kind: "Sale return", ref: s.doc_number, debit: 0, credit: v, id: s.id, entity: "sale", standalone: true }); }
    for (const p of flows.pays) {
      const v = Number(p.amount);
      const standalone = !p.sale_id;
      if (p.direction === "in") rows.push({ date: p.created_at, kind: p.kind === "receipt" ? `Payment received (${p.method})` : `Paid on bill (${p.method})`, ref: p.note ?? "", debit: 0, credit: v, id: p.id, entity: "payment", standalone });
      else rows.push({ date: p.created_at, kind: `Payment out (${p.method})`, ref: p.note ?? "", debit: v, credit: 0, id: p.id, entity: "payment", standalone });
    }
    rows.sort((a, b) => a.date.localeCompare(b.date));
    let run = Number(c?.opening_balance ?? 0);
    return {
      customer: { name: (c?.name ?? "") as string, phone: (c?.phone ?? "") as string, city: (c?.city ?? "") as string, address: (c?.address ?? "") as string, creditLimit: c?.credit_limit == null ? null : Number(c.credit_limit) },
      opening: run,
      rows: rows.map((r) => { run = r2(run + r.debit - r.credit); return { ...r, balance: run }; }),
    };
  });

export const saveCustomerAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid(), openingBalance: z.number().min(-1e9).max(1e9), creditLimit: z.number().min(0).max(1e9).nullable() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).from("customers").update({ opening_balance: data.openingBalance, credit_limit: data.creditLimit }).eq("id", data.id);
    if (error) throw new Error(/permission/i.test(error.message) ? error.message : "Failed to save");
    return { ok: true };
  });

/**
 * Sets a party's balance to the figure the admin typed (+ = to receive, - = to pay), up or down.
 * Bills and payments stay as they are: the difference goes into the opening balance of one of the party's records.
 */
export const adjustPartyBalance = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ customerId: z.string().uuid().optional(), supplierId: z.string().uuid().optional(), target: z.number().finite().min(-1e9).max(1e9), expected: z.number().finite() }).refine((d) => Boolean(d.customerId || d.supplierId)).parse(d))
  .handler(async ({ data, context }) => {
    const sb = context.supabase as Sb;
    const opening = async (table: "customers" | "suppliers", id?: string) => {
      if (!id) return 0;
      const { data: row, error } = await sb.from(table).select("opening_balance").eq("id", id).maybeSingle();
      if (error || !row) throw new Error("Party not found");
      return Number(row.opening_balance ?? 0);
    };
    const [co, so, flows, purs, pays] = await Promise.all([
      opening("customers", data.customerId),
      opening("suppliers", data.supplierId),
      data.customerId ? customerFlows(sb, data.customerId) : { sales: [], pays: [] },
      data.supplierId ? fetchAll(() => sb.from("purchases").select("id, supplier_id, doc_type, grand_total, paid_total").eq("supplier_id", data.supplierId).neq("status", "cancelled").neq("doc_type", "order")) : [],
      data.supplierId ? fetchAll(() => sb.from("pos_payments").select("id, supplier_id, amount, kind, purchase_id").eq("supplier_id", data.supplierId).in("kind", ["supplier_payment", "purchase_refund"]).eq("status", "completed")) : [],
    ]);
    const current = r2(co + customerDue(flows) - so - (supplierDues(purs, pays).get(data.supplierId ?? "") ?? 0));
    // A bill or payment saved meanwhile would silently end up inside the adjustment.
    if (Math.abs(current - data.expected) > 0.009) throw new Error("This party's balance has changed since you opened it. Check the new balance and save again.");
    const plan = planAdjust({ hasCustomer: !!data.customerId, hasSupplier: !!data.supplierId, current, target: data.target });
    if (!plan.delta) return { ok: true, balance: current };
    const customer = plan.side === "customer";
    const old = customer ? co : so;
    // Only if the opening balance is still the one read above, so two people adjusting together cannot add up.
    const { data: saved, error } = await sb.from(customer ? "customers" : "suppliers").update({ opening_balance: r2(old + plan.delta) }).eq("id", customer ? data.customerId : data.supplierId).eq("opening_balance", old).select("id");
    if (error) throw new Error(/permission/i.test(error.message) ? error.message : friendlyDbError(error, "Could not save the balance."));
    if (!saved?.length) throw new Error("The balance was not saved. Open the party again and retry.");
    return { ok: true, balance: r2(data.target) };
  });

/* -------------------------------- Expenses -------------------------------- */

export const EXPENSE_CATEGORIES = ["Rent", "Electricity", "Gas", "Salary", "Transport", "Courier", "Marketing", "Other"];

export const listExpenses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ from: z.string().max(10), to: z.string().max(10), storeId: z.string().uuid().optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const sb = context.supabase as Sb;
    const expQ = () => { const q = sb.from("expenses").select("id, category, amount, expense_date, method, description, status, created_at, store_id").gte("expense_date", data.from).lte("expense_date", data.to); return data.storeId ? q.eq("store_id", data.storeId) : q; };
    const [rows, { data: cats }] = await Promise.all([
      fetchAll(expQ),
      sb.from("expenses").select("category").order("created_at", { ascending: false }).limit(1000),
    ]);
    const used = Array.from(new Set(((cats ?? []) as any[]).map((c) => String(c.category)))).filter((c) => !EXPENSE_CATEGORIES.includes(c)).sort();
    return {
      categories: [...EXPENSE_CATEGORIES, ...used],
      expenses: rows.sort((a, b) => b.expense_date.localeCompare(a.expense_date) || byCreated(b, a)).map((r) => ({ id: r.id as string, category: r.category as string, amount: Number(r.amount), date: r.expense_date as string, method: r.method as string, description: (r.description ?? "") as string, status: r.status as string, storeId: (r.store_id ?? null) as string | null })),
    };
  });

export const saveExpense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ category: z.string().trim().min(1).max(60), amount: z.number().positive().max(1e9), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), method: z.string().max(30), description: z.string().max(500).optional(), clientRef: z.string().uuid().optional(), storeId: z.string().uuid().optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const sb = context.supabase as Sb;
    const { data: row, error } = await sb.from("expenses").insert({ category: data.category, amount: data.amount, expense_date: data.date, method: data.method, description: data.description || null, client_ref: data.clientRef ?? null, store_id: data.storeId ?? null }).select("id").single();
    if (error?.code === "23505") return { ok: true, duplicate: true };
    if (error) throw new Error(friendlyDbError(error, "Failed to save expense."));
    await sb.from("audit_log").insert({ action: "create", entity: "expense", entity_id: row.id, details: { amount: data.amount, category: data.category, store_id: data.storeId ?? null } }).then(() => null, () => null);
    return { ok: true };
  });

/** Move an expense to another store of the same business (no accounting change). */
export const moveExpenseStore = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid(), storeId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const sb = context.supabase as Sb;
    const { data: cur } = await sb.from("expenses").select("store_id, status").eq("id", data.id).maybeSingle();
    if (!cur) throw new Error("Expense not found");
    if (cur.status === "cancelled") throw new Error("Cancelled expenses cannot be moved");
    if (cur.store_id === data.storeId) return { ok: true };
    const { error } = await sb.from("expenses").update({ store_id: data.storeId }).eq("id", data.id);
    if (error) throw new Error(friendlyDbError(error, "Could not move expense."));
    await sb.from("audit_log").insert({ action: "transfer", entity: "expense", entity_id: data.id, details: { from_store: cur.store_id, to_store: data.storeId } }).then(() => null, () => null);
    return { ok: true };
  });

export const cancelExpense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).from("expenses").update({ status: "cancelled" }).eq("id", data.id);
    if (error) throw new Error("Failed to cancel");
    return { ok: true };
  });

/* -------------------------------- Day book -------------------------------- */

export const getDayBook = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), tzOffsetMin: z.number().min(-840).max(840) }).parse(d))
  .handler(async ({ data, context }) => {
    const sb = context.supabase as Sb;
    // Local din ki shuruaat UTC me
    const start = new Date(Date.parse(`${data.date}T00:00:00Z`) + data.tzOffsetMin * 60000).toISOString();
    const end = new Date(Date.parse(start) + 86400000).toISOString();
    const [before, today, expBefore, expToday, manBefore, manToday, salesToday, purToday, { data: accs }] = await Promise.all([
      fetchAll(() => sb.from("pos_payments").select("id, direction, amount").eq("status", "completed").eq("method", "Cash").lt("created_at", start)),
      fetchAll(() => sb.from("pos_payments").select("id, direction, kind, method, amount, note, created_at, customer_id, supplier_id, sale_id, purchase_id").eq("status", "completed").gte("created_at", start).lt("created_at", end)),
      fetchAll(() => sb.from("expenses").select("id, amount").eq("status", "completed").eq("method", "Cash").lt("expense_date", data.date)),
      fetchAll(() => sb.from("expenses").select("id, category, amount, method, description, created_at").eq("status", "completed").eq("expense_date", data.date)),
      fetchAll(() => sb.from("pos_cash_entries").select("id, direction, amount").eq("status", "completed").eq("method", "Cash").lt("entry_date", data.date)),
      fetchAll(() => sb.from("pos_cash_entries").select("id, direction, method, category, party, amount, note, status, created_at, account_id").eq("entry_date", data.date)),
      fetchAll(() => sb.from("pos_sales").select("id, doc_type, doc_number, customer_name, grand_total, paid_total, balance, created_at").in("doc_type", ["sale", "return"]).neq("status", "cancelled").gte("created_at", start).lt("created_at", end)),
      fetchAll(() => sb.from("purchases").select("id, doc_type, doc_number, supplier_name, grand_total, paid_total, balance, created_at").in("doc_type", ["purchase", "return"]).neq("status", "cancelled").gte("created_at", start).lt("created_at", end)),
      sb.from("acc_accounts").select("id, code, name, type").eq("is_active", true).order("code"),
    ]);
    manToday.sort(byCreated);
    const manSum = manBefore.reduce((s, m) => s + (m.direction === "in" ? 1 : -1) * Number(m.amount), 0);
    const opening = r2(before.reduce((s, p) => s + (p.direction === "in" ? 1 : -1) * Number(p.amount), 0) - expBefore.reduce((s, e) => s + Number(e.amount), 0) + manSum);
    const LABEL: Record<string, string> = { sale: "Cash sale", receipt: "Customer payment", refund: "Sale refund", purchase: "Cash purchase", supplier_payment: "Supplier payment", purchase_refund: "Purchase refund", expense: "Expense" };
    const accName = new Map(((accs ?? []) as any[]).map((a) => [a.id, `${a.code} ${a.name}`]));
    type Row = { time: string; kind: string; method: string; note: string; cashIn: number; cashOut: number; amount: number; dir: string; manualId?: string; /** What the row's actions work on: its bill when that is of the same day, else the payment itself. */ tx: string };
    const bills = new Map<string, string>([
      ...salesToday.map((s) => [s.id, packTx({ kind: "sale", id: s.id, number: s.doc_number, docType: s.doc_type })] as [string, string]),
      ...purToday.map((p) => [p.id, packTx({ kind: "purchase", id: p.id, number: p.doc_number, docType: p.doc_type })] as [string, string]),
    ]);
    const payTx = (p: any) => bills.get(p.sale_id ?? p.purchase_id ?? "") ?? packTx({ kind: "payment", id: p.id, number: "this payment", standalone: !p.sale_id && !p.purchase_id });
    const rows: Row[] = [
      ...today.map((p) => ({ tx: payTx(p), time: p.created_at as string, kind: LABEL[p.kind] ?? p.kind, method: p.method as string, note: (p.note ?? "") as string, cashIn: p.method === "Cash" && p.direction === "in" ? Number(p.amount) : 0, cashOut: p.method === "Cash" && p.direction === "out" ? Number(p.amount) : 0, amount: Number(p.amount), dir: p.direction as string })),
      ...expToday.map((e) => ({ tx: packTx({ kind: "other", id: e.id, number: "this expense", docType: "expense" }), time: e.created_at as string, kind: `Expense: ${e.category}`, method: e.method as string, note: (e.description ?? "") as string, cashIn: 0, cashOut: e.method === "Cash" ? Number(e.amount) : 0, amount: Number(e.amount), dir: "out" })),
      ...manToday.filter((m) => m.status === "completed").map((m) => ({ tx: packTx({ kind: "other", id: m.id, number: "this entry", docType: "entry" }), time: m.created_at as string, kind: `Manual: ${m.category}`, method: m.method as string, note: [m.party, m.account_id ? accName.get(m.account_id) : null, m.note].filter(Boolean).join(" · "), cashIn: m.method === "Cash" && m.direction === "in" ? Number(m.amount) : 0, cashOut: m.method === "Cash" && m.direction === "out" ? Number(m.amount) : 0, amount: Number(m.amount), dir: m.direction as string, manualId: m.id as string })),
    ].sort((a, b) => a.time.localeCompare(b.time));
    const byKind: Record<string, number> = {};
    for (const r of rows) if (r.cashIn || r.cashOut) { const k = r.kind.startsWith("Expense") ? "Expenses" : r.kind.startsWith("Manual") ? "Manual entries" : r.kind; byKind[k] = r2((byKind[k] ?? 0) + r.cashIn - r.cashOut); }
    const cashIn = r2(rows.reduce((s, r) => s + r.cashIn, 0));
    const cashOut = r2(rows.reduce((s, r) => s + r.cashOut, 0));
    const byMethod: Record<string, number> = {};
    for (const r of rows) byMethod[r.method] = r2((byMethod[r.method] ?? 0) + (r.dir === "in" ? r.amount : -r.amount));
    const docs = [
      ...salesToday.map((s) => ({ tx: bills.get(s.id)!, time: s.created_at as string, type: s.doc_type === "sale" ? "Sale" : "Sale return", number: s.doc_number as string, party: (s.customer_name ?? "Walk-in") as string, total: Number(s.grand_total), paid: Number(s.paid_total), balance: Number(s.balance) })),
      ...purToday.map((p) => ({ tx: bills.get(p.id)!, time: p.created_at as string, type: p.doc_type === "purchase" ? "Purchase" : "Purchase return", number: p.doc_number as string, party: (p.supplier_name ?? "") as string, total: Number(p.grand_total), paid: Number(p.paid_total), balance: Number(p.balance) })),
    ].sort((a, b) => a.time.localeCompare(b.time));
    const sum = (t: string, f: "total" | "balance") => r2(docs.filter((d) => d.type === t).reduce((s, d) => s + d[f], 0));
    const summary = { sales: sum("Sale", "total"), creditSales: sum("Sale", "balance"), salesReturns: sum("Sale return", "total"), purchases: sum("Purchase", "total"), creditPurchases: sum("Purchase", "balance"), expenses: r2(expToday.reduce((s, e) => s + Number(e.amount), 0)) };
    const manual = manToday.map((m) => ({ id: m.id as string, direction: m.direction as string, method: m.method as string, category: m.category as string, party: (m.party ?? "") as string, amount: Number(m.amount), note: (m.note ?? "") as string, status: m.status as string, account: m.account_id ? accName.get(m.account_id) ?? "" : "" }));
    return { opening, cashIn, cashOut, closing: r2(opening + cashIn - cashOut), byKind, byMethod, rows, docs, summary, manual, accounts: ((accs ?? []) as any[]).map((a) => ({ id: a.id as string, label: `${a.code} ${a.name}`, type: a.type as string })) };
  });

export const saveCashEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), direction: z.enum(["in", "out"]), method: z.string().min(1).max(30), category: z.string().trim().min(1).max(60), party: z.string().max(120).optional(), accountId: z.string().uuid().optional(), amount: z.number().positive().max(1e10), note: z.string().max(500).optional(), clientRef: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).rpc("pos_save_cash_entry", { _p: { date: data.date, direction: data.direction, method: data.method, category: data.category, party: data.party ?? "", account_id: data.accountId ?? "", amount: data.amount, note: data.note ?? "", client_ref: data.clientRef } });
    if (error) throw new Error(error.message.includes("permission") ? "You don't have permission to add day book entries" : friendlyDbError(error, "Could not save entry"));
    return { ok: true };
  });

export const cancelCashEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid(), reason: z.string().max(300) }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).rpc("pos_cancel_cash_entry", { _id: data.id, _reason: data.reason });
    if (error) throw new Error(error.message.includes("permission") ? "You don't have permission" : "Could not cancel entry");
    return { ok: true };
  });

/** Line items per document number for a party statement (POS sales + purchases). */
export const getPartyStatementItems = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ customerId: z.string().uuid().optional(), supplierId: z.string().uuid().optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const sb = context.supabase as Sb;
    type It = { name: string; unit: string; qty: number; rate: number; total: number };
    const out: Record<string, It[]> = {};
    const add = (docs: { id: string; doc_number: string }[], items: { parent: string; name: string; unit: string | null; qty: number; rate: number; line_total: number }[]) => {
      const byId = new Map(docs.map((d) => [d.id, d.doc_number]));
      for (const i of items) { const n = byId.get(i.parent); if (!n) continue; (out[n] ??= []).push({ name: i.name, unit: i.unit ?? "", qty: Number(i.qty), rate: Number(i.rate), total: Number(i.line_total) }); }
    };
    if (data.customerId) {
      const s = await fetchAll(() => sb.from("pos_sales").select("id, doc_number").eq("customer_id", data.customerId));
      const ids = s.map((x: { id: string }) => x.id);
      if (ids.length) {
        const it = await fetchAllIn(ids, (part) => sb.from("pos_sale_items").select("id, sale_id, name, unit, qty, rate, line_total").in("sale_id", part));
        add(s, it.map((x: { sale_id: string; name: string; unit: string | null; qty: number; rate: number; line_total: number }) => ({ ...x, parent: x.sale_id })));
      }
    }
    if (data.supplierId) {
      const p = await fetchAll(() => sb.from("purchases").select("id, doc_number").eq("supplier_id", data.supplierId));
      const ids = p.map((x: { id: string }) => x.id);
      if (ids.length) {
        const it = await fetchAllIn(ids, (part) => sb.from("purchase_items").select("id, purchase_id, name, unit, qty, rate, line_total").in("purchase_id", part));
        add(p, it.map((x: { purchase_id: string; name: string; unit: string | null; qty: number; rate: number; line_total: number }) => ({ ...x, parent: x.purchase_id })));
      }
    }
    return { items: out };
  });
