import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { z } from "zod";
import * as businessDay from "./business-day";
import * as fetchAllModule from "./fetch-all";
import * as customerBalanceModule from "./customer-balance";

// Runs the real server handlers against an in-memory Data API.
function handlers(file: string) {
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: Record<string, (args: unknown) => Promise<any>> = {};
  const builder = { middleware: () => builder, validator: () => builder, handler: (fn: unknown) => fn };
  const stubs: Record<string, unknown> = {
    "@tanstack/react-start": { createServerFn: () => builder }, zod: { z },
    "./business-day": businessDay, "./customer-balance": customerBalanceModule, "./fetch-all": fetchAllModule,
  };
  new Function("require", "exports", code)((id: string) => stubs[id] ?? {}, exports);
  return exports;
}
function database(tables: Record<string, any[]>, perms: string[] = []) {
  return {
    rpc: async (_name: string, a: { _perm: string }) => ({ data: perms.includes(a._perm) }),
    from(table: string) {
      let rows = (tables[table] ?? []).map((r, i) => ({ id: `${table}-${String(i).padStart(5, "0")}`, ...r }));
      const keep = (f: (r: any) => boolean) => { rows = rows.filter(f); return q; };
      let cap = Infinity;
      const q: any = {
        select: () => q,
        order: (k: string) => { rows.sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0)); return q; },
        limit: (n: number) => { cap = n; return q; },
        range: (a: number, b: number) => { rows = rows.slice(a, b + 1); return q; },
        in: (k: string, v: unknown[]) => keep((r) => v.includes(r[k])),
        eq: (k: string, v: unknown) => keep((r) => k.includes(".") || r[k] === v),
        neq: (k: string, v: unknown) => keep((r) => k.includes(".") || r[k] !== v),
        gt: (k: string, v: any) => keep((r) => r[k] > v),
        not: (k: string) => keep((r) => r[k] != null),
        gte: () => q,
        maybeSingle: async () => ({ data: rows[0] ?? null }),
        then: (done: (v: unknown) => unknown) => Promise.resolve({ data: rows.slice(0, Math.min(cap, 1000)) }).then(done),
      };
      return q;
    },
  };
}

const sale = (id: string, created_at: string, more = {}) => ({ id, doc_type: "sale", doc_number: id, status: "completed", customer_name: "Ali", grand_total: 100, cost_total: 60, balance: 0, created_at, ...more });
const shop = {
  pos_settings: [{ config: {} }],
  pos_sales: [
    sale("yesterday-11pm", "2026-12-29T18:00:00Z"), // 29 Dec, 11 PM in Pakistan
    sale("today-1am", "2026-12-29T20:00:00Z"), // 30 Dec, 1 AM in Pakistan
    sale("today-3pm", "2026-12-30T10:00:00Z"),
    sale("est", "2026-12-30T10:00:00Z", { doc_type: "quotation", status: "draft" }),
    sale("est-billed", "2026-12-29T20:30:00Z", { doc_type: "quotation", status: "converted" }),
    sale("est-old", "2026-12-29T18:00:00Z", { doc_type: "quotation", status: "draft" }),
    sale("held", "2026-12-30T10:00:00Z", { doc_type: "held", status: "draft" }),
  ],
  purchases: [{ doc_type: "purchase", status: "completed", grand_total: 40, balance: 0, created_at: "2026-12-29T20:00:00Z" }],
  expenses: [{ amount: 10, expense_date: "2026-12-30", created_at: "2026-12-29T20:00:00Z", status: "completed" }],
  pos_payments: [{ direction: "in", method: "Cash", amount: 70, status: "completed", created_at: "2026-12-29T20:00:00Z" }],
  products: [{ name: "Soap", scope: "pos", is_active: true, stock: 2, min_stock: 0, purchase_price: 25 }],
};
const dashboard = (tables: Record<string, any[]>, perms: string[]) => handlers("./pos-dashboard.functions.ts").getPosDashboard({ context: { supabase: database(tables, perms) } });

test("dashboard day starts at Pakistan midnight, not 5 AM", async (t) => {
  // 30 Dec 2026, 4 PM in Pakistan.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T11:00:00Z") });
  const d = await dashboard(shop, ["view_profit"]);
  assert.equal(d.today.sales, 200); assert.equal(d.today.bills, 2);
  assert.equal(d.today.purchases, 40); assert.equal(d.today.cashIn, 70); assert.equal(d.today.expenses, 10);
  assert.equal(d.today.profit, 70);
  assert.equal(d.series.length, 14);
  assert.deepEqual(d.series.slice(-2).map((p: any) => [p.date, p.sales, p.profit]), [["2026-12-29", 100, 40], ["2026-12-30", 200, 70]]);
});
test("dashboard already shows the new day between midnight and 5 AM in Pakistan", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-29T21:00:00Z") }); // 30 Dec, 2 AM
  const d = await dashboard({ ...shop, pos_sales: shop.pos_sales.slice(0, 2) }, []);
  assert.equal(d.today.bills, 1); assert.equal(d.series.at(-1).date, "2026-12-30");
});
test("dashboard follows the firm's own timezone and falls back when it is invalid", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T11:00:00Z") });
  const bills = async (timezone: string) => (await dashboard({ ...shop, pos_settings: [{ config: { business: { timezone } } }] }, [])).today.bills;
  assert.equal(await bills("UTC"), 1); assert.equal(await bills("Not/AZone"), 2);
});
test("today's estimates are counted, held bills are not", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T11:00:00Z") });
  assert.equal((await dashboard(shop, [])).today.estimates, 2);
});
test("profit and stock cost never reach people without the View profit permission", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T11:00:00Z") });
  const d = await dashboard(shop, ["view_pos", "view_reports"]);
  assert.equal(d.today.profit, null); assert.equal(d.month.profit, null); assert.equal(d.stock.value, null);
  assert.ok(d.series.every((p: any) => p.profit === null));
  assert.equal(d.today.sales, 200);
  assert.equal((await dashboard(shop, ["view_profit"])).stock.value, 50);
});

test("khata list, khata detail and billing show the same balance, extra charges included", async () => {
  const at = "2026-12-30T10:00:00Z";
  const bill = (id: string, more: object) => ({ id, customer_id: "c1", doc_type: "sale", doc_number: id, status: "completed", created_at: at, ...more });
  const charge = { customFields: [{ label: "Shipping", value: "250", addToTotal: true }] };
  const pay = (id: string, more: object) => ({ id, customer_id: "c1", status: "completed", method: "Cash", created_at: at, sale_id: null, ...more });
  const supabase = database({
    customers: [{ id: "c1", name: "Ali", phone: "03001234567", opening_balance: 500, credit_limit: null, pos_scoped: true }],
    pos_sales: [
      bill("INV-1", { grand_total: 1250, paid_total: 300, balance: 950, payload: charge }),
      bill("INV-2", { grand_total: 250, paid_total: 250, balance: 0, payload: charge }),
      bill("RET-1", { doc_type: "return", grand_total: 100, paid_total: 0, balance: 0, payload: null }),
      bill("INV-3", { grand_total: 9999, paid_total: 0, balance: 9999, status: "cancelled" }),
    ],
    pos_payments: [
      pay("p1", { direction: "in", kind: "sale", amount: 300, sale_id: "INV-1" }),
      pay("p2", { direction: "in", kind: "sale", amount: 250, sale_id: "INV-2" }),
      pay("p3", { direction: "in", kind: "receipt", amount: 400 }),
      pay("p4", { direction: "out", kind: "refund", amount: 50 }),
    ],
  });
  const context = { supabase };
  const ledger = handlers("./ledger.functions.ts");
  const list = await ledger.listCustomerBalances({ data: {}, context });
  const detail = await ledger.getCustomerLedger({ data: { id: "c1" }, context });
  const billing = await handlers("./pos.functions.ts").getCustomerBalance({ data: { phone: "0300-1234567" }, context });
  // 500 + 1250 + 250 − 100 − 950 + 50
  assert.equal(list.customers[0].balance, 1000);
  assert.equal(detail.rows.at(-1).balance, 1000);
  assert.equal(billing.balance, 1000);
  assert.equal(detail.rows.find((r: any) => r.ref === "INV-1").debit, 1250);
});

test("khata and billing agree past Supabase's 1000-row limit", async () => {
  const pos_sales = Array.from({ length: 1501 }, (_, i) => ({ id: String(i).padStart(5, "0"), customer_id: "c1", doc_type: "sale", doc_number: `INV-${i}`, status: "completed", grand_total: 10, created_at: "2026-12-30T10:00:00Z" }));
  const supabase = database({ customers: [{ id: "c1", name: "Ali", phone: "03001234567", opening_balance: 0, credit_limit: null, pos_scoped: true }], pos_sales });
  const list = await handlers("./ledger.functions.ts").listCustomerBalances({ data: {}, context: { supabase } });
  const billing = await handlers("./pos.functions.ts").getCustomerBalance({ data: { phone: "03001234567" }, context: { supabase } });
  assert.equal(list.customers[0].balance, 15010); assert.equal(billing.balance, 15010);
});
