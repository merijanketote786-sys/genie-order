import { plainNote } from "./pos-saved-invoice";
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { z } from "zod";
import * as paging from "./fetch-all";
import * as txRules from "./tx-rules";
import * as partyBalance from "./party-balance";
import * as board from "./dashboard-board";
import * as businessDay from "./business-day";
import * as lowStock from "./low-stock";

const { fetchAll, fetchAllIn, fetchNewest } = paging;
type R = Record<string, any>;

/** In-memory Data API that, like Supabase, silently returns at most `cap` rows per request. */
function api(tables: Record<string, R[]>, { cap = 1000, onRequest }: { cap?: number; onRequest?: (table: string, n: number) => void } = {}) {
  let requests = 0;
  const at = (r: R, path: string) => path.split(".").reduce((v: any, k) => v?.[k], r);
  return {
    rpc: async (fn: string) => ({ data: fn === "pos_list_stores" ? { stores: tables["pos_stores"] } : fn === "acc_balances" ? [] : fn === "pos_my_access" ? { perms: ["view_profit", "view_balances", "view_reports"] } : true, error: null }),
    from(table: string) {
      let rows = tables[table] ?? [];
      const orders: [string, boolean][] = [];
      let from = 0, max = Infinity, cols = "";
      const keep = (f: (r: R) => boolean) => { rows = rows.filter(f); return q; };
      const run = () => {
        onRequest?.(table, ++requests);
        // Without an explicit order a database may return rows in any order: use the stored one.
        const out = [...rows].sort((a, b) => { for (const [k, asc] of orders) { const d = at(a, k) < at(b, k) ? -1 : at(a, k) > at(b, k) ? 1 : 0; if (d) return asc ? d : -d; } return 0; }).slice(from, from + Math.min(max, cap));
        const names = cols === "*" || cols.includes("(") ? null : cols.split(",").map((c) => c.trim());
        // Only the selected columns come back, so a missing page key is caught here.
        return { data: names ? out.map((r) => Object.fromEntries(names.map((n) => [n, r[n]]))) : out, error: null };
      };
      const q: any = {
        select: (c: string) => { cols = c; return q; },
        eq: (k: string, v: unknown) => keep((r) => at(r, k) === v), neq: (k: string, v: unknown) => keep((r) => at(r, k) !== v),
        in: (k: string, v: unknown[]) => { assert.ok(v.length <= 150, "ids travel in the URL and must be split"); return keep((r) => v.includes(at(r, k))); },
        gt: (k: string, v: any) => keep((r) => at(r, k) > v), gte: (k: string, v: any) => keep((r) => at(r, k) >= v),
        lt: (k: string, v: any) => keep((r) => at(r, k) < v), lte: (k: string, v: any) => keep((r) => at(r, k) <= v),
        not: (k: string, op: string) => (op === "is" ? keep((r) => at(r, k) != null) : q), or: () => q,
        order: (k: string, o?: { ascending?: boolean }) => { orders.push([k, o?.ascending !== false]); return q; },
        limit: (n: number, o?: unknown) => { if (!o) max = n; return q; }, range: (a: number, b: number) => { from = a; max = b - a + 1; return q; },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (ok: any, no: any) => Promise.resolve().then(run).then(ok, no),
      };
      return q;
    },
  };
}

/** The real server handlers, with only auth and server plumbing replaced. */
function handlers(file: string): Record<string, (a: unknown) => Promise<any>> {
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: any = {};
  const builder: any = { middleware: () => builder, validator: () => builder, handler: (fn: unknown) => fn };
  const req = (id: string) => {
    if (id === "@tanstack/react-start") return { createServerFn: () => builder };
    if (id === "zod") return { z };
    if (id === "./fetch-all") return paging;
    if (id === "./tx-rules") return txRules;
    if (id === "./party-balance") return partyBalance;
    if (id === "./dashboard-board") return board;
    if (id === "./business-day") return businessDay;
    if (id === "./low-stock") return lowStock;
    if (id === "./shift-calc") return { shiftSummary: (_f: number, pays: R[]) => ({ n: pays.length }) };
    return { requireSupabaseAuth: {}, withStore: (q: unknown) => q, friendlyDbError: (_e: unknown, m: string) => m, cleanTags: (t: string) => t, plainNote };
  };
  new Function("require", "exports", code)(req, exports);
  return exports;
}
const call = (file: string, fn: string, tables: Record<string, R[]>, data: R = {}, userId = "u") => handlers(file)[fn]!({ data, context: { supabase: api(tables), userId } });

const N = 2345;
/** Ids whose sort order differs from creation order, as with real uuids. */
const id = (p: string, i: number) => `${p}${String((i * 7919) % 100003).padStart(6, "0")}`;
const many = (n: number, f: (i: number) => R) => Array.from({ length: n }, (_, i) => f(i));
const when = (i: number) => new Date(Date.UTC(2026, 9, 1) + i * 1000).toISOString();
const DAY = { date: "2026-10-01", from: "2026-10-01", to: "2026-10-01", today: "2026-10-01", tzOffsetMin: 0 };

const sales = many(N, (i) => ({ id: id("s", i), customer_id: "c1", doc_type: "sale", status: "completed", doc_number: `INV-${i}`, customer_name: "Ali", grand_total: 10, paid_total: 0, balance: 10, discount_total: 0, tax_total: 0, payload: null, created_at: when(i), created_by: "u" }));
const receipts = many(N, (i) => ({ id: id("p", i), customer_id: "c1", supplier_id: null, sale_id: null, purchase_id: null, kind: "receipt", direction: "in", method: "Cash", status: "completed", amount: 4, note: "", created_at: when(i), created_by: "u" }));
const purchases = many(N, (i) => ({ id: id("b", i), supplier_id: "v1", supplier_name: "Mill", doc_type: "purchase", status: "completed", doc_number: `PUR-${i}`, grand_total: 5, paid_total: 0, balance: 5, created_at: when(i) }));
const paidOut = many(N, (i) => ({ id: id("o", i), customer_id: null, supplier_id: "v1", sale_id: null, purchase_id: null, kind: "supplier_payment", direction: "out", method: "Cash", status: "completed", amount: 2, note: "", created_at: when(i) }));
const products = many(N, (i) => ({ id: id("i", i), name: `Item ${i}`, unit: "pcs", scope: "pos", is_active: true, stock: 1, purchase_price: 3, sale_price: 4, min_stock: null, store_id: null }));
const customer = { id: "c1", name: "Ali", phone: "03001234567", opening_balance: 100, credit_limit: null, pos_scoped: true, created_at: when(0) };
const supplier = { id: "v1", name: "Mill", phone: "", opening_balance: 50, is_active: true, created_at: when(0) };

test("the fake API really stops at 1000 rows, as Supabase does", async () => {
  const { data } = await api({ t: many(N, (i) => ({ id: id("t", i) })) }).from("t").select("id").limit(20000);
  assert.equal(data.length, 1000);
});

test("fetchAll returns every row once at page edges and under a different server limit", async () => {
  for (const n of [0, 1, 999, 1000, 1001, 2000, N]) for (const cap of [1000, 500, 5000]) {
    const sb = api({ t: many(n, (i) => ({ id: id("t", i) })) }, { cap });
    const rows = await fetchAll<R>(() => sb.from("t").select("id"));
    assert.equal(rows.length, n); assert.equal(new Set(rows.map((r) => r["id"])).size, n);
  }
});

test("a bill saved and another cancelled while pages load do not repeat or drop other bills", async () => {
  const t = many(N, (i) => ({ id: id("t", i), status: "completed" }));
  const original = t.map((r) => r.id);
  const first = [...original].sort()[0]!;
  const sb = api({ t }, { onRequest: (_t, n) => { if (n === 1) queueMicrotask(() => { t.push({ id: "a-new", status: "completed" }); t.find((r) => r.id === first)!.status = "cancelled"; }); } });
  const got = (await fetchAll<R>(() => sb.from("t").select("id, status").neq("status", "cancelled"))).map((r) => r["id"]);
  assert.equal(new Set(got).size, got.length);
  for (const x of original) assert.ok(got.includes(x) || x === first);
});

test("a failed page is an error, never a partial total", async () => {
  let n = 0;
  const make = () => { const q: any = { order: () => q, limit: () => q, gt: () => q, then: (ok: any) => Promise.resolve(++n === 1 ? { data: many(1000, (i) => ({ id: i })), error: null } : { data: null, error: { code: "57014" } }).then(ok) }; return q; };
  await assert.rejects(fetchAll(make), /could not be loaded/);
  assert.equal(n, 2);
});

test("a query that forgets its page key is refused instead of looping", async () => {
  const sb = api({ t: many(N, (i) => ({ id: id("t", i), v: 1 })) });
  await assert.rejects(fetchAll(() => sb.from("t").select("v")), /needs "id"/);
});

test("fetchAllIn splits ids and pages each part; fetchNewest is newest first and says when more exist", async () => {
  const lines = many(400, (i) => many(8, (k) => ({ id: id("l", i * 8 + k), sale_id: `s${i}` }))).flat();
  const sb = api({ lines, sales });
  assert.equal((await fetchAllIn(many(400, (i) => `s${i}` as any) as any, (part) => sb.from("lines").select("id, sale_id").in("sale_id", part))).length, 3200);
  const a = await fetchNewest<R>(() => sb.from("sales").select("*"), 1500);
  assert.equal(a.rows.length, 1500); assert.equal(a.more, true); assert.equal(a.rows[0]!["doc_number"], `INV-${N - 1}`); assert.equal(a.rows[1499]!["doc_number"], `INV-${N - 1500}`);
  const b = await fetchNewest<R>(() => sb.from("sales").select("*"), N);
  assert.equal(b.rows.length, N); assert.equal(b.more, false);
});

test("customer balance, ledger and billing balance count every bill and receipt", async () => {
  const t = { customers: [customer], pos_sales: sales, pos_payments: receipts };
  const want = 100 + N * 10 - N * 4;
  assert.equal((await call("./ledger.functions.ts", "listCustomerBalances", t)).customers[0].balance, want);
  const led = await call("./ledger.functions.ts", "getCustomerLedger", t, { id: "c1" });
  assert.equal(led.rows.length, 2 * N); assert.equal(led.rows.at(-1).balance, want);
  assert.equal((await call("./pos.functions.ts", "getCustomerBalance", t, { phone: "03001234567" })).balance, want);
});

test("the customer list itself is complete and in name order", async () => {
  const customers = many(N, (i) => ({ ...customer, id: id("c", i), name: `P${String(i).padStart(5, "0")}` }));
  const r = await call("./ledger.functions.ts", "listCustomerBalances", { customers });
  assert.equal(r.customers.length, N); assert.equal(r.customers[0].name, "P00000"); assert.equal(r.customers.at(-1).name, "P02344");
});

test("supplier balance and ledger count every purchase and payment", async () => {
  const t = { suppliers: [supplier], purchases, pos_payments: paidOut };
  const want = 50 + N * 5 - N * 2;
  assert.equal((await call("./business.functions.ts", "listSuppliers", t)).suppliers[0].balance, want);
  const led = await call("./business.functions.ts", "getSupplierLedger", t, { id: "v1" });
  assert.equal(led.rows.length, 2 * N); assert.equal(led.rows.at(-1).balance, want);
});

test("receivables and payables count every document", async () => {
  const ar = await call("./accounting.functions.ts", "getReceivables", { customers: [customer], pos_sales: sales, pos_payments: receipts }, DAY);
  assert.equal(ar.total, 100 + N * 6);
  const ap = await call("./accounting.functions.ts", "getPayables", { suppliers: [supplier], purchases, pos_payments: paidOut }, DAY);
  assert.equal(ap.total, 50 + N * 3);
});

test("day book opening cash includes every earlier payment, and the day shows every bill", async () => {
  const t = { pos_payments: receipts, pos_sales: sales, purchases };
  assert.equal((await call("./ledger.functions.ts", "getDayBook", t, { ...DAY, date: "2026-10-02" })).opening, N * 4);
  const d = await call("./ledger.functions.ts", "getDayBook", t, DAY);
  assert.equal(d.cashIn, N * 4); assert.equal(d.summary.sales, N * 10); assert.equal(d.summary.purchases, N * 5); assert.equal(d.docs.length, 2 * N);
});

test("bill, purchase and return lists go past 1000 and keep every bill's items", async () => {
  const pos_sale_items = sales.flatMap((s, i) => many(3, (k) => ({ id: id("l", i * 3 + k), sale_id: s.id, name: `n${k}`, qty: 1, rate: 1, line_total: 1 })));
  const t = { pos_sales: sales, pos_sale_items, pos_payments: [] };
  const first = await call("./pos.functions.ts", "listPosSales", t);
  assert.equal(first.sales.length, 200); assert.equal(first.more, true);
  const all = await call("./pos.functions.ts", "listPosSales", t, { limit: 5000 });
  assert.equal(all.sales.length, N); assert.equal(all.more, false); assert.ok(all.sales.every((s: R) => s["items"].length === 3));
  assert.equal((await call("./business.functions.ts", "listPurchases", { purchases }, { limit: 5000 })).purchases.length, N);
  assert.equal((await call("./business.functions.ts", "listReturns", { pos_sales: sales.map((s) => ({ ...s, doc_type: "return" })) }, { limit: 5000 })).returns.length, N);
});

test("party statement keeps the items of every bill", async () => {
  const pos_sale_items = sales.map((s, i) => ({ id: id("l", i), sale_id: s.id, name: "x", unit: "pcs", qty: 1, rate: 1, line_total: 1 }));
  assert.equal(Object.keys((await call("./ledger.functions.ts", "getPartyStatementItems", { pos_sales: sales, pos_sale_items }, { customerId: "c1" })).items).length, N);
});

test("inventory, purchase item list and store stock include every product", async () => {
  assert.equal((await call("./inventory.functions.ts", "listInventory", { products })).products.length, N);
  assert.equal((await call("./business.functions.ts", "listProductsLite", { products })).products.length, N);
  const stores = [{ id: "A", isActive: true }, { id: "B", isActive: true }];
  const pos_store_stock = stores.flatMap((s) => products.map((p) => ({ store_id: s.id, product_id: p.id, qty: 2 })));
  const one = await call("./stores.functions.ts", "getStoreStock", { products, pos_store_stock, pos_stores: stores }, { storeId: "A" });
  assert.equal(one.visibleNames.length, N); assert.ok(Object.values(one.byId).every((q) => q === 2));
  const every = await call("./stores.functions.ts", "getAllStoresStock", { products, pos_store_stock, pos_stores: stores });
  assert.equal(every.visibleIds.length, N); assert.ok(Object.values(every.byId).every((q) => q === 4));
});

test("report totals, dashboard dues and stock value count every row", async () => {
  const pos_sale_items = sales.map((s, i) => ({ id: id("l", i), sale_id: s.id, product_id: products[0]!.id, name: "x", qty: 1, stock_qty: 1, cost: 3, line_total: 10 }));
  const r = (await call("./inventory.functions.ts", "getReport", { pos_sales: sales, pos_sale_items, purchases, products }, DAY)).summary;
  assert.equal(r.bills, N); assert.equal(r.grossSales, N * 10); assert.equal(r.cost, N * 3); assert.equal(r.purchases, N * 5); assert.equal(r.stockValue, N * 3);
  const recent = sales.map((s, i) => ({ ...s, cost_total: 0, created_at: new Date(Date.now() - i * 1000).toISOString() }));
  const d = await call("./pos-dashboard.functions.ts", "getPosDashboard", { pos_sales: recent, products: products.map((p) => ({ ...p, created_at: when(0) })) }, { range: "7d" });
  assert.equal(d.cur.bills, N); assert.equal(d.cur.sales, N * 10); assert.equal(d.stock.products, N);
  assert.equal(d.activity[0].number, "INV-0");
});

test("cash and bank balances and the shift count every line", async () => {
  const acc_accounts = [{ id: "cash", code: "1", name: "Cash", system_key: "cash", is_active: true, opening_balance: 0 }];
  const acc_journal_lines = many(N, (i) => ({ id: id("j", i), account_id: "cash", debit: 1, credit: 0, acc_journals: { status: "posted" } }));
  assert.equal((await call("./money-accounts.functions.ts", "listMoneyAccounts", { acc_accounts, acc_journal_lines })).accounts[0].balance, N);
  const pos_shifts = [{ id: "h", user_id: "u", status: "open", opened_at: when(0), closed_at: null, opening_float: 0 }];
  assert.equal((await call("./shift.functions.ts", "getShiftState", { pos_shifts, pos_payments: receipts.map((p) => ({ ...p })) })).open.summary.n, N);
});

test("exports contain every record, without the internal id", async () => {
  const r = await call("./print-admin.functions.ts", "exportData", { pos_sales: sales }, { what: "sales" });
  assert.equal(r.rows.length, N); assert.equal(r.rows[0].doc_number, "INV-0"); assert.ok(!("id" in r.rows[0]));
});

test("the backup holds every row of every table, including stock shared between stores", async () => {
  const pos_stores = [{ id: "A" }, { id: "B" }];
  const pos_store_stock = pos_stores.flatMap((s) => products.map((p) => ({ store_id: s.id, product_id: p.id, qty: 1 })));
  const { json } = await call("./pos-access.functions.ts", "exportPosBackup", { pos_stores, pos_store_stock, products, pos_sales: sales, acc_settings: [{ workspace_id: "w" }] });
  const t = JSON.parse(json).tables;
  assert.equal(t.pos_store_stock.length, 2 * N); assert.equal(t.pos_sales.length, N); assert.equal(t.products.length, N); assert.equal(t.acc_settings.length, 1);
});
