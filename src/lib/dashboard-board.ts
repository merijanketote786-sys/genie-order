// Dashboard figures: pure rules, so every number on the dashboard is testable without a server.
import { dayBefore } from "./business-day";

type R = Record<string, any>;
const num = (v: unknown) => Number(v) || 0;
const r2 = (x: number) => Math.round(x * 100) / 100 || 0;

export const RANGES = [
  { id: "today", label: "Today", against: "yesterday by this time" },
  { id: "yesterday", label: "Yesterday", against: "the day before" },
  { id: "7d", label: "7 days", against: "the 7 days before" },
  { id: "30d", label: "30 days", against: "the 30 days before" },
  { id: "month", label: "This month", against: "last month by this day" },
  { id: "last_month", label: "Last month", against: "the month before" },
] as const;
export type RangeId = (typeof RANGES)[number]["id"];
export const RANGE_IDS = RANGES.map((r) => r.id) as [RangeId, ...RangeId[]];

const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
export const daysInMonth = (day: string) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();
export const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export type Window = { from: string; to: string; prevFrom: string; prevTo: string; /** The period includes now, so the earlier one stops at the same time of day. */ live: boolean; hourly: boolean };

/** The days of a period and of the period it is compared with. */
export function rangeWindow(id: RangeId, today: string): Window {
  const back = (n: number) => dayBefore(today, n);
  if (id === "today") return { from: today, to: today, prevFrom: back(1), prevTo: back(1), live: true, hourly: true };
  if (id === "yesterday") return { from: back(1), to: back(1), prevFrom: back(2), prevTo: back(2), live: false, hourly: true };
  if (id === "7d") return { from: back(6), to: today, prevFrom: back(13), prevTo: back(7), live: true, hourly: false };
  if (id === "30d") return { from: back(29), to: today, prevFrom: back(59), prevTo: back(30), live: true, hourly: false };
  const first = monthStart(today);
  const lastEnd = dayBefore(first, 1);
  const lastFirst = monthStart(lastEnd);
  if (id === "month") {
    const d = Math.min(Number(today.slice(8)), daysInMonth(lastEnd));
    return { from: first, to: today, prevFrom: lastFirst, prevTo: `${lastEnd.slice(0, 8)}${String(d).padStart(2, "0")}`, live: true, hourly: false };
  }
  const beforeEnd = dayBefore(lastFirst, 1);
  return { from: lastFirst, to: lastEnd, prevFrom: monthStart(beforeEnd), prevTo: beforeEnd, live: false, hourly: false };
}

/** The oldest day the dashboard reads: the compared period, and always the last 30 days for stock speed and busy hours. */
export const oldestDay = (w: Window, today: string) => [w.prevFrom, dayBefore(today, 29), monthStart(today)].sort()[0]!;

/** Day, hour and minute of a moment in the firm's own timezone (the server itself runs in UTC). */
export function clockIn(timezone: string): (at: string | number) => { day: string; hour: number; minute: number } {
  const make = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  let fmt: Intl.DateTimeFormat;
  try { fmt = make(timezone); } catch { fmt = make("Asia/Karachi"); }
  return (at) => {
    const p: Record<string, string> = {};
    for (const x of fmt.formatToParts(new Date(at))) p[x.type] = x.value;
    return { day: `${p["year"]}-${p["month"]}-${p["day"]}`, hour: Number(p["hour"]), minute: Number(p["minute"]) };
  };
}

export type Totals = { sales: number; bills: number; returns: number; profit: number; purchases: number; expenses: number; moneyIn: number; moneyOut: number; avgBill: number; estimates: number };
const zero = (): Totals => ({ sales: 0, bills: 0, returns: 0, profit: 0, purchases: 0, expenses: 0, moneyIn: 0, moneyOut: 0, avgBill: 0, estimates: 0 });

export type Point = { key: string; sales: number; prev: number; profit: number; purchases: number; expenses: number; /** Hour or day still to come. */ ahead: boolean };
export type Rank = { id: string; label: string; qty: number; amount: number; profit: number | null };
export type Activity = { id: string; kind: "sale" | "purchase" | "payment"; docType: string; number: string; party: string; amount: number; status: string; direction: "in" | "out"; at: string; standalone: boolean; customerId?: string; supplierId?: string };
export type Running = { id: string; name: string; unit: string; stock: number; perDay: number; daysLeft: number; order: number };

/** Items sold in the last 30 days that will finish within this many days are listed. */
export const RUN_OUT_DAYS = 14;
const SPEED_DAYS = 30;

export type BoardInput = {
  now: number; timezone: string; range: RangeId;
  sales: R[]; items: R[]; purchases: R[]; expenses: R[]; payments: R[]; products: R[];
  isLow: (stock: unknown, min: unknown) => boolean;
};

export function buildBoard(x: BoardInput) {
  const clock = clockIn(x.timezone);
  const today = clock(x.now).day;
  const nowMin = (() => { const c = clock(x.now); return c.hour * 60 + c.minute; })();
  const w = rangeWindow(x.range, today);
  const month = monthStart(today);
  const speedFrom = dayBefore(today, SPEED_DAYS - 1);

  const cur = zero(), prev = zero();
  const monthSales = { sales: 0, bills: 0 };
  const points = new Map<string, Point>();
  const order: string[] = [];
  const addPoint = (key: string, ahead: boolean) => { order.push(key); points.set(key, { key, sales: 0, prev: 0, profit: 0, purchases: 0, expenses: 0, ahead }); };
  if (w.hourly) for (let h = 0; h < 24; h++) addPoint(String(h), w.live && h > Math.floor(nowMin / 60));
  else for (let i = dayDiff(w.from, w.to); i >= 0; i--) addPoint(dayBefore(w.to, i), false);

  const inCur = (day: string) => day >= w.from && day <= w.to;
  const inPrev = (c: { day: string; hour: number; minute: number }) => c.day >= w.prevFrom && c.day <= w.prevTo && !(w.live && c.day === w.prevTo && c.hour * 60 + c.minute > nowMin);
  /** Hour or day of the chart a moment falls on; the compared period is laid over the chosen one. */
  const slot = (c: { day: string; hour: number }) => points.get(w.hourly ? String(c.hour) : c.day);
  const prevSlot = (c: { day: string; hour: number }) => points.get(w.hourly ? String(c.hour) : dayBefore(c.day, -dayDiff(w.prevFrom, w.from)));

  const customers = new Map<string, Rank>(), salesmen = new Map<string, Rank>(), methods = new Map<string, Rank>(), goods = new Map<string, Rank>();
  const bump = (m: Map<string, Rank>, id: string, label: string, qty: number, amount: number, profit: number) => {
    const r = m.get(id) ?? { id, label, qty: 0, amount: 0, profit: 0 };
    r.qty += qty; r.amount += amount; r.profit = (r.profit ?? 0) + profit; m.set(id, r);
  };
  const heat = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  const activity: Activity[] = [];
  const saleDay = new Map<string, { day: string; sign: number }>();
  const lossBills: { id: string; number: string; party: string; loss: number }[] = [];
  let openEstimates = 0, openEstimateValue = 0;
  let firstSale = today;

  for (const s of x.sales) {
    if (s.status === "cancelled") continue;
    const c = clock(s.created_at);
    const total = num(s.grand_total), margin = total - num(s.cost_total);
    const party = s.customer_name || "Walk-in";
    if (s.doc_type === "sale" || s.doc_type === "return" || (s.doc_type === "quotation" && s.status !== "converted"))
      activity.push({ id: s.id, kind: "sale", docType: s.doc_type, number: s.doc_number, party, amount: total, status: s.doc_type === "sale" ? s.payment_status || s.status : s.status, direction: s.doc_type === "return" ? "out" : "in", at: s.created_at, standalone: false });
    if (s.doc_type === "quotation") {
      if (inCur(c.day)) cur.estimates++;
      if (inPrev(c)) prev.estimates++;
      if (s.status !== "converted" && c.day >= speedFrom) { openEstimates++; openEstimateValue += total; }
      continue;
    }
    if (s.doc_type !== "sale" && s.doc_type !== "return") continue;
    const sign = s.doc_type === "sale" ? 1 : -1;
    saleDay.set(s.id, { day: c.day, sign });
    const count = (t: Totals) => { if (sign > 0) { t.sales += total; t.bills++; } else t.returns += total; t.profit += sign * margin; };
    if (sign > 0) {
      if (c.day < firstSale) firstSale = c.day;
      if (c.day >= speedFrom) heat[new Date(`${c.day}T00:00:00Z`).getUTCDay()]![c.hour]! += total;
    }
    if (c.day >= month) { monthSales.sales += sign * total; if (sign > 0) monthSales.bills++; }
    if (inCur(c.day)) {
      count(cur);
      const p = slot(c); if (p) { p.sales += sign * total; p.profit += sign * margin; }
      bump(customers, s.customer_id || `n:${party.toLowerCase()}`, party, sign > 0 ? 1 : 0, sign * total, sign * margin);
      if (s.salesman_name) bump(salesmen, s.salesman_id || s.salesman_name, s.salesman_name, sign > 0 ? 1 : 0, sign * total, sign * margin);
      if (sign > 0 && margin < -0.009 && num(s.cost_total) > 0) lossBills.push({ id: s.id, number: s.doc_number, party, loss: r2(-margin) });
    }
    if (inPrev(c)) { count(prev); const p = prevSlot(c); if (p) p.prev += sign * total; }
  }

  for (const p of x.purchases) {
    if (p.status === "cancelled" || (p.doc_type !== "purchase" && p.doc_type !== "return")) continue;
    const c = clock(p.created_at), v = num(p.grand_total) * (p.doc_type === "return" ? -1 : 1);
    activity.push({ id: p.id, kind: "purchase", docType: p.doc_type, number: p.doc_number ?? "", party: p.supplier_name || "Supplier", amount: num(p.grand_total), status: p.payment_status || p.status, direction: p.doc_type === "return" ? "in" : "out", at: p.created_at, standalone: false });
    if (inCur(c.day)) { cur.purchases += v; const s = slot(c); if (s) s.purchases += v; }
    if (inPrev(c)) prev.purchases += v;
  }

  for (const e of x.expenses) {
    if (e.status === "cancelled") continue;
    const v = num(e.amount), made = clock(e.created_at);
    // expense_date is already a calendar day: reading it as a moment would move it across midnight.
    const day = e.expense_date ? String(e.expense_date).slice(0, 10) : made.day;
    if (inCur(day)) { cur.expenses += v; cur.profit -= v; const s = slot({ day, hour: made.day === day ? made.hour : 0 }); if (s) { s.expenses += v; s.profit -= v; } }
    if (made.day === day ? inPrev(made) : day >= w.prevFrom && day <= w.prevTo) { prev.expenses += v; prev.profit -= v; }
  }

  const lastPaid: Record<string, string> = {};
  for (const p of x.payments) {
    const c = clock(p.created_at), v = num(p.amount), into = p.direction === "in";
    if (inCur(c.day)) {
      if (into) { cur.moneyIn += v; bump(methods, p.method || "Other", p.method || "Other", 1, v, 0); } else cur.moneyOut += v;
    }
    if (inPrev(c)) { if (into) prev.moneyIn += v; else prev.moneyOut += v; }
    if (into && p.customer_id && c.day > (lastPaid[p.customer_id] ?? "")) lastPaid[p.customer_id] = c.day;
    // Money taken on a bill is already on that bill's own line.
    if (!p.sale_id && !p.purchase_id && p.kind !== "expense") activity.push({ id: p.id, kind: "payment", docType: into ? "Payment In" : "Payment Out", number: p.method || "", party: "", amount: v, status: "", direction: into ? "in" : "out", at: p.created_at, standalone: true, ...(p.customer_id ? { customerId: p.customer_id } : {}), ...(p.supplier_id ? { supplierId: p.supplier_id } : {}) });
  }

  for (const t of [cur, prev]) {
    t.avgBill = t.bills ? t.sales / t.bills : 0;
    for (const k of Object.keys(t) as (keyof Totals)[]) t[k] = r2(t[k]);
  }

  // Items: what sold in the period, and how fast each one goes over the last 30 days.
  const sold = new Map<string, number>();
  const soldInRange = new Set<string>();
  for (const it of x.items) {
    const doc = saleDay.get(it.sale_id);
    if (!doc) continue;
    if (inCur(doc.day)) {
      bump(goods, it.product_id || `n:${String(it.name).toLowerCase()}`, it.name, doc.sign * num(it.qty), doc.sign * num(it.line_total), doc.sign * (num(it.line_total) - num(it.cost)));
      if (it.product_id && doc.sign > 0) soldInRange.add(it.product_id);
    }
    if (it.product_id && doc.day >= speedFrom) sold.set(it.product_id, (sold.get(it.product_id) ?? 0) + doc.sign * (num(it.stock_qty) || num(it.qty)));
  }
  // A new shop has no 30 days yet: dividing by 30 would make every item look slow.
  const span = Math.max(1, Math.min(SPEED_DAYS, dayDiff(firstSale < speedFrom ? speedFrom : firstSale, today) + 1));
  const stock = { products: 0, value: 0, low: 0, out: 0, idle: 0, idleValue: 0, noCost: 0 };
  const running: Running[] = [];
  const lowList: { id: string; name: string; stock: number }[] = [];
  for (const p of x.products) {
    const q = num(p.stock), cost = num(p.purchase_price), s = sold.get(p.id) ?? 0;
    stock.products++;
    stock.value += Math.max(0, q) * cost;
    if (q <= 0) stock.out++;
    else if (x.isLow(p.stock, p.min_stock)) { stock.low++; lowList.push({ id: p.id, name: p.name, stock: q }); }
    if (q > 0 && s <= 0 && clock(p.created_at).day < speedFrom && span >= SPEED_DAYS) { stock.idle++; stock.idleValue += q * cost; }
    if (!(cost > 0) && soldInRange.has(p.id)) stock.noCost++;
    if (s > 0) {
      const perDay = s / span, daysLeft = Math.max(0, q) / perDay;
      if (daysLeft <= RUN_OUT_DAYS) running.push({ id: p.id, name: p.name, unit: p.unit ?? "", stock: r2(q), perDay: r2(perDay), daysLeft: Math.floor(daysLeft), order: Math.ceil(perDay * SPEED_DAYS - Math.max(0, q)) });
    }
  }
  // The soonest to finish first; among equals the one that sells most.
  running.sort((a, b) => Number(a.stock > 0) - Number(b.stock > 0) || a.daysLeft - b.daysLeft || b.perDay - a.perDay);
  lowList.sort((a, b) => a.stock - b.stock);
  stock.value = r2(stock.value); stock.idleValue = r2(stock.idleValue);

  const top = (m: Map<string, Rank>): Rank[] => [...m.values()].filter((r) => r.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 6).map((r) => ({ ...r, qty: r2(r.qty), amount: r2(r.amount), profit: r2(r.profit ?? 0) }));
  activity.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const pick = (f: (a: Activity) => boolean, n: number) => activity.filter(f).slice(0, n);
  // Enough of each kind for the filter, without sending the whole history to the screen.
  const shown = new Set([...activity.slice(0, 12), ...pick((a) => a.kind === "sale" && a.docType === "sale", 12), ...pick((a) => a.docType === "return", 12), ...pick((a) => a.docType === "quotation", 12), ...pick((a) => a.kind === "purchase", 12), ...pick((a) => a.kind === "payment", 12)]);

  return {
    today, window: w, cur, prev,
    points: order.map((k) => { const p = points.get(k)!; return { ...p, sales: r2(p.sales), prev: r2(p.prev), profit: r2(p.profit), purchases: r2(p.purchases), expenses: r2(p.expenses) }; }),
    month: { sales: r2(monthSales.sales), bills: monthSales.bills, day: Number(today.slice(8)), days: daysInMonth(today) },
    heat: heat.map((row) => row.map(r2)),
    topItems: top(goods), topCustomers: top(customers), salesmen: top(salesmen), methods: top(methods),
    stock, running: running.slice(0, 30), runningCount: running.length, lowList: lowList.slice(0, 30),
    lossBills: lossBills.sort((a, b) => b.loss - a.loss).slice(0, 20), lossCount: lossBills.length,
    estimates: { open: openEstimates, value: r2(openEstimateValue) },
    lastPaid,
    activity: activity.filter((a) => shown.has(a)),
  };
}
export type Board = ReturnType<typeof buildBoard>;

/** Change against the compared period in whole percent; null when there is nothing to compare with. */
export function change(now: number, before: number): number | null {
  if (!(Math.abs(before) > 0.009)) return null;
  return Math.round(((now - before) / Math.abs(before)) * 100);
}

/** Where the month is heading at the speed so far, and what each remaining day needs for the goal. */
export function goalPlan(goal: number, soFar: number, day: number, days: number) {
  const left = Math.max(0, r2(goal - soFar)), daysLeft = days - day + 1; // today still counts
  return { percent: goal > 0 ? Math.max(0, Math.round((soFar / goal) * 100)) : 0, left, daysLeft, perDay: r2(left / daysLeft), forecast: r2((soFar / Math.max(1, day)) * days) };
}

/** Busiest hour of the week from the 30-day heat table. */
export function busiest(heat: number[][]): { day: number; hour: number } | null {
  let best: { day: number; hour: number } | null = null, top = 0;
  heat.forEach((row, day) => row.forEach((v, hour) => { if (v > top) { top = v; best = { day, hour }; } }));
  return best;
}

/* ------------------------------- Search box ------------------------------- */

/** "1250*12+300" typed in the search box shows its answer. Only + - * / ( ) . % and numbers; null for anything else. */
export function quickSum(text: string): number | null {
  const t = text.replace(/[,\s]/g, "").replace(/[x×]/gi, "*").replace(/÷/g, "/");
  if (!/^[\d.+\-*/()%]+$/.test(t) || !/\d[+\-*/%]/.test(t) || t.length > 80) return null;
  let i = 0;
  const unit = (): number => {
    if (t[i] === "-") { i++; return -unit(); }
    if (t[i] === "(") { i++; const v = sum(); if (t[i] !== ")") throw 0; i++; return v; }
    const m = /^\d*\.?\d+|^\d+\.?/.exec(t.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return Number(m[0]);
  };
  const part = (): number => { let v = unit(); while (t[i] === "%") { i++; v /= 100; } return v; };
  const product = (): number => { let v = part(); while (t[i] === "*" || t[i] === "/") { const op = t[i++]; const n = part(); v = op === "*" ? v * n : v / n; } return v; };
  const sum = (): number => { let v = product(); while (t[i] === "+" || t[i] === "-") { const op = t[i++]; const n = product(); v = op === "+" ? v + n : v - n; } return v; };
  try { const v = sum(); return i === t.length && Number.isFinite(v) ? Math.round(v * 10000) / 10000 : null; } catch { return null; }
}

/* ------------------------- What each person arranged ------------------------- */

export const SECTIONS = [
  { id: "actions", label: "Quick actions" },
  { id: "numbers", label: "Main numbers" },
  { id: "attention", label: "Needs attention & monthly goal" },
  { id: "stock", label: "Stock finishing & money to collect" },
  { id: "best", label: "Best sellers & busy hours" },
  { id: "recent", label: "Recent activity" },
] as const;
export type SectionId = (typeof SECTIONS)[number]["id"];
export type Prefs = { pins: string[] | null; order: SectionId[]; hidden: SectionId[]; goals: Record<string, number> };
export const MAX_PINS = 11;

/** Saved choices can be from an older version or damaged: keep what is still valid and add what is new. */
export function readPrefs(raw: unknown): Prefs {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const ids = SECTIONS.map((s) => s.id) as SectionId[];
  const known = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).filter((x): x is SectionId => ids.includes(x as SectionId)))];
  const order = known(o["order"]);
  const goals: Record<string, number> = {};
  if (o["goals"] && typeof o["goals"] === "object") for (const [k, v] of Object.entries(o["goals"] as object)) if (Number(v) > 0) goals[k] = Number(v);
  return {
    pins: Array.isArray(o["pins"]) ? [...new Set((o["pins"] as unknown[]).filter((x): x is string => typeof x === "string"))].slice(0, MAX_PINS) : null,
    order: [...order, ...ids.filter((i) => !order.includes(i))],
    hidden: known(o["hidden"]), goals,
  };
}

/** The list with one entry moved a step; unchanged at the ends. */
export function moved<T>(list: T[], item: T, step: -1 | 1): T[] {
  const i = list.indexOf(item), j = i + step;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const n = [...list];
  [n[i], n[j]] = [n[j]!, n[i]!];
  return n;
}

/* ------------------------------ Report to share ------------------------------ */

/** The chosen period as a short WhatsApp message. Only figures this person may see are in it. */
export function shareReport(x: { shop: string; title: string; d: Pick<Board, "cur" | "stock" | "topItems" | "today" | "window"> & { see: { profit: boolean; balances: boolean; purchases: boolean; expenses: boolean; money: boolean } }; dues: { toReceive: number; toPay: number } | null; rs: (n: number) => string }): string {
  const { d, rs } = x, { cur, see } = d;
  const day = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
  const line = (on: boolean, label: string, v: string) => (on ? `${label}: ${v}` : null);
  return [
    `*${x.shop}*`,
    `${x.title}: ${d.window.from === d.window.to ? day(d.window.from) : `${day(d.window.from)} to ${day(d.window.to)}`}`,
    "",
    `Sales: *${rs(cur.sales - cur.returns)}* (${cur.bills} bill${cur.bills === 1 ? "" : "s"})`,
    line(cur.returns > 0, "Returns taken off", rs(cur.returns)),
    line(see.profit, "Profit after expenses", rs(cur.profit)),
    line(see.money, "Money in", rs(cur.moneyIn)),
    line(see.money, "Money out", rs(cur.moneyOut)),
    line(see.purchases, "Purchases", rs(cur.purchases)),
    line(see.expenses, "Expenses", rs(cur.expenses)),
    ...(x.dues ? ["", `To receive: ${rs(x.dues.toReceive)}`, `To pay: ${rs(x.dues.toPay)}`] : []),
    ...(d.topItems.length ? ["", "Best items:", ...d.topItems.slice(0, 3).map((r, i) => `${i + 1}. ${r.label} - ${rs(r.amount)}`)] : []),
    ...(d.stock.out + d.stock.low ? ["", `Stock: ${d.stock.out} finished, ${d.stock.low} low`] : []),
  ].filter((l) => l !== null).join("\n");
}
