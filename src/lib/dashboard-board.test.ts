import { test } from "node:test";
import { strict as assert } from "node:assert";
import { buildBoard, busiest, change, goalPlan, moved, oldestDay, quickSum, rangeWindow, readPrefs, shareReport, type BoardInput, type RangeId } from "./dashboard-board";
import { isLowStock } from "./low-stock";

const TZ = "Asia/Karachi";
/** A moment in Pakistan time. */
const pk = (s: string) => new Date(`${s}:00+05:00`).toISOString();
const NOW = Date.parse(pk("2027-01-15T15:00"));
const sale = (id: string, at: string, total: number, more: object = {}) => ({ id, doc_type: "sale", doc_number: id, status: "completed", payment_status: "paid", customer_id: "c1", customer_name: "Ali", grand_total: total, cost_total: total / 2, created_at: pk(at), ...more });
const board = (x: Partial<BoardInput>, range: RangeId = "today") => buildBoard({ now: NOW, timezone: TZ, range, sales: [], items: [], purchases: [], expenses: [], payments: [], products: [], isLow: (q, m) => isLowStock(q as number, m as number, 5), ...x });

test("the day starts at midnight in Pakistan, not at midnight UTC", () => {
  const b = board({ sales: [sale("a", "2027-01-15T00:30", 100), sale("b", "2027-01-14T23:30", 40)] });
  assert.equal(b.today, "2027-01-15"); assert.equal(b.cur.sales, 100); assert.equal(b.cur.bills, 1);
  assert.equal(b.points[0]!.sales, 100);
  const night = buildBoard({ now: Date.parse(pk("2027-01-15T02:00")), timezone: TZ, range: "today", sales: [sale("a", "2027-01-15T01:00", 100)], items: [], purchases: [], expenses: [], payments: [], products: [], isLow: () => false });
  assert.equal(night.cur.sales, 100);
});

test("today is compared with yesterday only up to the same time", () => {
  const b = board({ sales: [sale("a", "2027-01-15T10:00", 100), sale("b", "2027-01-14T14:59", 50), sale("c", "2027-01-14T18:00", 900)] });
  assert.equal(b.prev.sales, 50); assert.equal(change(b.cur.sales, b.prev.sales), 100);
  assert.equal(board({ sales: [sale("c", "2027-01-14T18:00", 900)] }, "yesterday").cur.sales, 900);
});

test("periods and what they are compared with", () => {
  const w = (id: RangeId, day: string) => { const x = rangeWindow(id, day); return [x.from, x.to, x.prevFrom, x.prevTo]; };
  assert.deepEqual(w("7d", "2027-01-15"), ["2027-01-09", "2027-01-15", "2027-01-02", "2027-01-08"]);
  assert.deepEqual(w("30d", "2027-01-15"), ["2026-12-17", "2027-01-15", "2026-11-17", "2026-12-16"]);
  assert.deepEqual(w("month", "2027-01-15"), ["2027-01-01", "2027-01-15", "2026-12-01", "2026-12-15"]);
  assert.deepEqual(w("month", "2027-03-31"), ["2027-03-01", "2027-03-31", "2027-02-01", "2027-02-28"]);
  assert.deepEqual(w("last_month", "2027-01-15"), ["2026-12-01", "2026-12-31", "2026-11-01", "2026-11-30"]);
  assert.equal(oldestDay(rangeWindow("today", "2027-01-15"), "2027-01-15"), "2026-12-17");
});

test("returns, expenses, cancelled bills and converted estimates", () => {
  const b = board({
    sales: [
      sale("a", "2027-01-15T10:00", 1000), sale("r", "2027-01-15T11:00", 200, { doc_type: "return" }), sale("x", "2027-01-15T11:00", 5000, { status: "cancelled" }),
      sale("q1", "2027-01-15T12:00", 300, { doc_type: "quotation", status: "draft" }), sale("q2", "2027-01-15T12:00", 300, { doc_type: "quotation", status: "converted" }), sale("h", "2027-01-15T12:00", 300, { doc_type: "held" }),
    ],
    expenses: [{ amount: 50, expense_date: "2027-01-15", created_at: pk("2027-01-15T12:00"), status: "completed" }, { amount: 70, expense_date: "2027-01-14", created_at: pk("2027-01-15T12:00"), status: "completed" }, { amount: 999, expense_date: "2027-01-15", created_at: pk("2027-01-15T12:00"), status: "cancelled" }],
  });
  assert.equal(b.cur.sales, 1000); assert.equal(b.cur.returns, 200); assert.equal(b.cur.expenses, 50);
  assert.equal(b.cur.profit, 500 - 100 - 50);
  assert.equal(b.cur.estimates, 2); assert.deepEqual(b.estimates, { open: 1, value: 300 });
  // The chart adds up to the headline.
  assert.equal(b.points.reduce((s, p) => s + p.sales, 0), 800); assert.equal(b.points.reduce((s, p) => s + p.profit, 0), b.cur.profit);
  assert.deepEqual(b.activity.map((a) => a.id).sort(), ["a", "q1", "r"]);
});

test("the earlier period is laid over the chosen one on the chart", () => {
  const b = board({ sales: [sale("a", "2027-01-15T10:00", 100), sale("b", "2027-01-08T10:00", 70), sale("c", "2027-01-02T10:00", 30)] }, "7d");
  assert.equal(b.points.length, 7); assert.equal(b.points[6]!.prev, 70); assert.equal(b.points[0]!.prev, 30); assert.equal(b.prev.sales, 100);
  const m = board({ sales: [sale("a", "2026-12-03T10:00", 10)] }, "month");
  assert.equal(m.points[2]!.key, "2027-01-03"); assert.equal(m.points[2]!.prev, 10);
});

test("money in and out, payment types and last payment of a customer", () => {
  const pay = (id: string, at: string, amount: number, more: object = {}) => ({ id, direction: "in", method: "Cash", amount, kind: "sale", customer_id: null, supplier_id: null, sale_id: "a", created_at: pk(at), ...more });
  const b = board({ payments: [pay("1", "2027-01-15T09:00", 100), pay("2", "2027-01-15T09:30", 40, { direction: "out", kind: "supplier_payment", sale_id: null, supplier_id: "s" }), pay("3", "2027-01-15T10:00", 60, { method: "JazzCash", kind: "receipt", sale_id: null, customer_id: "c1" }), pay("4", "2027-01-03T10:00", 60, { customer_id: "c1" })] });
  assert.equal(b.cur.moneyIn, 160); assert.equal(b.cur.moneyOut, 40); assert.deepEqual(b.methods.map((m) => [m.label, m.amount]), [["Cash", 100], ["JazzCash", 60]]);
  assert.equal(b.lastPaid["c1"], "2027-01-15"); assert.deepEqual(b.activity.map((a) => a.docType), ["Payment In", "Payment Out"]);
});

test("stock: days left, how much to buy, low, finished, not sold and without a cost", () => {
  const old = pk("2026-01-01T10:00");
  const p = (id: string, stock: number, more: object = {}) => ({ id, name: id, unit: "kg", stock, min_stock: null, purchase_price: 10, created_at: old, ...more });
  const line = (sale_id: string, product_id: string, qty: number) => ({ sale_id, product_id, name: product_id, qty, stock_qty: qty, line_total: qty * 20, cost: qty * 10 });
  const b = board({
    sales: [sale("s1", "2026-12-17T10:00", 600), sale("s2", "2027-01-15T10:00", 600)],
    items: [line("s1", "fast", 30), line("s2", "fast", 30), line("s2", "gone", 3), line("s2", "slow", 1)],
    products: [p("fast", 10), p("gone", 0), p("slow", 500), p("idle", 4), p("free", 50, { purchase_price: null })],
  });
  assert.deepEqual(b.running.map((r) => [r.id, r.daysLeft, r.order]), [["gone", 0, 3], ["fast", 5, 50]]);
  assert.equal(b.stock.out, 1); assert.equal(b.stock.low, 1); assert.equal(b.stock.idle, 2); assert.equal(b.stock.idleValue, 40);
  assert.equal(b.topItems[0]!.id, "fast"); assert.equal(b.topItems[0]!.qty, 30); assert.equal(b.topItems[0]!.profit, 300);
});

test("a shop that opened five days ago is not divided by thirty", () => {
  const b = board({ sales: [sale("s", "2027-01-11T10:00", 100)], items: [{ sale_id: "s", product_id: "p", name: "p", qty: 10, stock_qty: 10, line_total: 100, cost: 1 }], products: [{ id: "p", name: "p", stock: 10, purchase_price: 1, created_at: pk("2027-01-10T10:00") }] });
  assert.equal(b.running[0]!.perDay, 2); assert.equal(b.running[0]!.daysLeft, 5); assert.equal(b.stock.idle, 0);
});

test("bills below cost, goal, busiest hour", () => {
  const b = board({ sales: [sale("a", "2027-01-15T10:00", 100, { cost_total: 130 }), sale("b", "2027-01-15T11:00", 500)] });
  assert.deepEqual(b.lossBills.map((x) => [x.number, x.loss]), [["a", 30]]);
  assert.deepEqual(busiest(b.heat), { day: 5, hour: 11 }); assert.equal(busiest([[0]]), null);
  assert.deepEqual(goalPlan(3100, 1500, 15, 31), { percent: 48, left: 1600, daysLeft: 17, perDay: 94.12, forecast: 3100 });
  assert.equal(goalPlan(100, 200, 31, 31).left, 0); assert.equal(change(5, 0), null); assert.equal(change(50, 100), -50);
});

test("quick sums", () => {
  assert.equal(quickSum("1250*12+300"), 15300); assert.equal(quickSum("1,200 x 3"), 3600); assert.equal(quickSum("(5+5)*10%"), 1); assert.equal(quickSum("10/4"), 2.5); assert.equal(quickSum("-5+2"), -3);
  for (const t of ["03001234567", "INV-12", "1/0", "5+", "alert(1)", "0300-", ""]) assert.equal(quickSum(t), null, t);
});

test("saved arrangement survives damage and new sections", () => {
  const p = readPrefs({ pins: ["sale", "sale", 4], order: ["recent", "nope"], hidden: ["best", "x"], goals: { f: 5, g: -1, h: "x" } });
  assert.deepEqual(p.pins, ["sale"]); assert.equal(p.order[0], "recent"); assert.equal(p.order.length, 6); assert.deepEqual(p.hidden, ["best"]); assert.deepEqual(p.goals, { f: 5 });
  assert.equal(readPrefs(null).pins, null); assert.equal(readPrefs("x").order.length, 6);
  assert.deepEqual(moved(["a", "b", "c"], "b", -1), ["b", "a", "c"]); assert.deepEqual(moved(["a", "b"], "a", -1), ["a", "b"]);
});

test("the shared report leaves out what the person may not see", () => {
  const b = board({ sales: [sale("a", "2027-01-15T10:00", 1000)] });
  const no = { profit: false, balances: false, purchases: false, expenses: false, money: false };
  const rs = (n: number) => `Rs ${n}`;
  const t = shareReport({ shop: "HB", title: "Today", d: { ...b, see: no }, dues: null, rs });
  assert.match(t, /Sales: \*Rs 1000\* \(1 bill\)/); assert.doesNotMatch(t, /Profit|Money|To receive|Expenses/);
  assert.match(shareReport({ shop: "HB", title: "Today", d: { ...b, see: { ...no, profit: true } }, dues: { toReceive: 5, toPay: 6 }, rs }), /Profit after expenses: Rs 500[\s\S]*To receive: Rs 5/);
});
