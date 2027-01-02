/** Pure rules of the Courier CRM, shared by the server functions, the screens and the tests. No network, no database. */
import { needsDecision } from "./courier-status";

export const DAY = 86_400_000;
/** No news from the courier for this long = "stuck". */
export const STUCK_DAYS = 3;
export const OPEN_STATUSES = ["booked", "in_transit", "out_for_delivery", "attempted", "returning"];
export const TO_BOOK_STATUSES = ["draft", "confirmed", "booking_failed"];

export const CRM_VIEWS = {
  all: null,
  to_book: TO_BOOK_STATUSES,
  waiting: ["awaiting_confirmation"],
  booked: ["booked"],
  moving: ["in_transit", "out_for_delivery"],
  problem: ["attempted"],
  returning: ["returning"],
  delivered: ["delivered"],
  returned: ["returned"],
  cancelled: ["cancelled"],
} as const satisfies Record<string, readonly string[] | null>;
export type CrmView = keyof typeof CRM_VIEWS;
export const CRM_VIEW_KEYS = Object.keys(CRM_VIEWS) as [CrmView, ...CrmView[]];
export const CRM_VIEW_LABEL: Record<CrmView, string> = {
  all: "All", to_book: "Not booked", waiting: "Waiting for customer", booked: "Booked", moving: "On the way", problem: "Not delivered yet", returning: "Coming back", delivered: "Delivered", returned: "Returned", cancelled: "Cancelled",
};
export const viewOf = (status: string): CrmView => (Object.entries(CRM_VIEWS).find(([, s]) => s && (s as readonly string[]).includes(status))?.[0] as CrmView | undefined) ?? "to_book";

/** Pakistani mobile the way couriers want it: 03001234567. Other numbers keep their digits. */
export function localPhone(raw: string | null | undefined): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("0092")) d = d.slice(4); else if (d.startsWith("92") && d.length === 12) d = d.slice(2);
  if (d.startsWith("0")) return d;
  return d.length === 10 && d.startsWith("3") ? `0${d}` : d;
}

/* ---------- Cities ---------- */

export const cityKey = (s: string | null | undefined) => String(s ?? "").toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]/g, "");

/** Finds the courier's own city entry. Only the same name counts: a wrong guess would send the parcel to another city. */
export function matchCity<T extends { name: string }>(list: T[], city: string): T | null {
  const k = cityKey(city);
  return k ? list.find((c) => cityKey(c.name) === k) ?? null : null;
}

export function similarCities(list: { name: string }[], city: string, max = 4): string[] {
  const k = cityKey(city);
  if (k.length < 3) return [];
  return list.map((c) => c.name).filter((n) => { const x = cityKey(n); return x.includes(k) || k.includes(x) && x.length > 3 || x.slice(0, 4) === k.slice(0, 4); }).slice(0, max);
}

export interface CrmAccount { id: string; courier: string; isActive: boolean; settings: Record<string, unknown> }
export const isCrmCourier = (courier: string) => courier !== "confirmflow";
const citiesOf = (a: CrmAccount) => (Array.isArray(a.settings["cities"]) ? (a.settings["cities"] as unknown[]).map((x) => cityKey(String(x))) : []);

/** Which courier a new parcel goes with: the one chosen for that city, then the CRM's main courier, then the first switched-on one. */
export function accountForCity<T extends CrmAccount>(accounts: T[], city: string): T | null {
  const on = accounts.filter((a) => a.isActive && isCrmCourier(a.courier));
  const k = cityKey(city);
  return (k ? on.find((a) => citiesOf(a).includes(k)) : undefined) ?? on.find((a) => a.settings["crmDefault"] === true) ?? on.find((a) => a.courier !== "manual") ?? on[0] ?? null;
}

/* ---------- Dashboard ---------- */

export interface CrmRow {
  id: string; status: string; courier: string; account_id: string | null; cod_amount: number | string | null; city: string | null; created_at: string; updated_at: string;
  booked_at: string | null; delivered_at: string | null; returned_at: string | null; return_received_at: string | null; settlement_id: string | null;
  courier_status: string | null; booking_uncertain?: boolean | null; follow_up_on?: string | null;
  cod_received?: number | string | null; courier_charge?: number | string | null; courier_tax?: number | string | null;
}
const n = (v: unknown) => Number(v) || 0;
const ms = (s: string | null | undefined) => (s ? new Date(s).getTime() : NaN);
/** Pakistan calendar day of a moment. */
export const pkDay = (t: number) => new Date(t + 5 * 3_600_000).toISOString().slice(0, 10);

export const isStuck = (r: Pick<CrmRow, "status" | "updated_at">, now: number) => ["booked", "in_transit", "out_for_delivery", "returning"].includes(r.status) && now - ms(r.updated_at) > STUCK_DAYS * DAY;
/** Delivered parcels whose COD the courier still owes the shop. */
export const codDue = (r: Pick<CrmRow, "status" | "settlement_id" | "cod_amount">) => (r.status === "delivered" && !r.settlement_id ? Math.max(0, n(r.cod_amount)) : 0);
/** Delivered out of finished parcels, in percent; null while nothing has finished. */
export const rate = (delivered: number, returned: number) => (delivered + returned ? Math.round((delivered / (delivered + returned)) * 1000) / 10 : null);

export function crmDashboard(rows: CrmRow[], o: { sinceDay: string; now: number }) {
  const inRange = (t: number) => Number.isFinite(t) && pkDay(t) >= o.sinceDay;
  const today = pkDay(o.now);
  const counts = Object.fromEntries(CRM_VIEW_KEYS.map((k) => [k, 0])) as Record<CrmView, number>;
  const perf = new Map<string, { courier: string; accountId: string | null; parcels: number; delivered: number; returned: number; days: number; timed: number; due: number }>();
  const back = new Map<string, { city: string; returned: number; finished: number }>();
  const days = new Map<string, { booked: number; delivered: number; returned: number }>();
  for (let t = ms(`${o.sinceDay}T00:00:00+05:00`); pkDay(t) <= today && days.size < 400; t += DAY) days.set(pkDay(t), { booked: 0, delivered: 0, returned: 0 });
  const bump = (t: number, k: "booked" | "delivered" | "returned") => { const d = Number.isFinite(t) ? days.get(pkDay(t)) : undefined; if (d) d[k]++; };
  const attention = { uncertain: 0, failed: 0, decision: 0, attempted: 0, stuck: 0, returnsToReceive: 0, followUps: 0 };
  let codBooked = 0, codOnTheWay = 0, codDueTotal = 0, codDueOld = 0, codReceived = 0, charges = 0, bookedToday = 0, deliveredToday = 0;
  for (const r of rows) {
    const cod = Math.max(0, n(r.cod_amount));
    const closedBack = r.status === "returned" || r.status === "returning";
    if (inRange(ms(r.created_at))) {
      counts.all++; counts[viewOf(r.status)]++;
      if (r.booked_at && r.status !== "cancelled") {
        codBooked += cod;
        const key = r.account_id ?? r.courier;
        const p = perf.get(key) ?? { courier: r.courier, accountId: r.account_id, parcels: 0, delivered: 0, returned: 0, days: 0, timed: 0, due: 0 };
        p.parcels++;
        if (r.status === "delivered") { p.delivered++; const d = ms(r.delivered_at) - ms(r.booked_at); if (d >= 0) { p.days += d / DAY; p.timed++; } }
        if (closedBack) p.returned++;
        perf.set(key, p);
        if (r.status === "delivered" || closedBack) {
          const c = back.get(cityKey(r.city)) ?? { city: (r.city ?? "").trim() || "—", returned: 0, finished: 0 };
          c.finished++; if (closedBack) c.returned++;
          back.set(cityKey(r.city), c);
        }
      }
    }
    bump(ms(r.booked_at), "booked"); bump(ms(r.delivered_at), "delivered"); bump(ms(r.returned_at), "returned");
    if (r.booked_at && pkDay(ms(r.booked_at)) === today) bookedToday++;
    if (r.delivered_at && pkDay(ms(r.delivered_at)) === today) deliveredToday++;
    if (["booked", "in_transit", "out_for_delivery", "attempted"].includes(r.status)) codOnTheWay += cod;
    const due = codDue(r);
    codDueTotal += due;
    if (due && o.now - ms(r.delivered_at ?? r.updated_at) > 7 * DAY) codDueOld += due;
    if (due) { const p = perf.get(r.account_id ?? r.courier); if (p) p.due += due; }
    if (r.settlement_id && inRange(ms(r.delivered_at ?? r.returned_at ?? r.updated_at))) { codReceived += n(r.cod_received); charges += n(r.courier_charge) + n(r.courier_tax); }
    if (r.booking_uncertain) attention.uncertain++;
    else if (r.status === "booking_failed") attention.failed++;
    if (OPEN_STATUSES.includes(r.status) && needsDecision(r.courier_status)) attention.decision++;
    else if (r.status === "attempted") attention.attempted++;
    else if (isStuck(r, o.now)) attention.stuck++;
    if (r.status === "returned" && !r.return_received_at) attention.returnsToReceive++;
    if (r.follow_up_on && r.follow_up_on <= today && OPEN_STATUSES.includes(r.status)) attention.followUps++;
  }
  const returnedAll = counts.returned + counts.returning;
  return {
    counts, attention, bookedToday, deliveredToday, deliveryRate: rate(counts.delivered, returnedAll),
    money: { codBooked, codOnTheWay, codDue: codDueTotal, codDueOld, codReceived, charges },
    couriers: [...perf.values()].map((p) => ({ courier: p.courier, accountId: p.accountId, parcels: p.parcels, delivered: p.delivered, returned: p.returned, rate: rate(p.delivered, p.returned), avgDays: p.timed ? Math.round((p.days / p.timed) * 10) / 10 : null, due: p.due })).sort((a, b) => b.parcels - a.parcels),
    returnCities: [...back.values()].filter((c) => c.returned).sort((a, b) => b.returned - a.returned || b.finished - a.finished).slice(0, 6),
    trend: [...days].map(([day, d]) => ({ day, ...d })),
  };
}
export type CrmDashboard = ReturnType<typeof crmDashboard>;

/* ---------- Customer history ---------- */

export function customerHistory(rows: { status: string; courier_status?: string | null }[]) {
  const delivered = rows.filter((r) => r.status === "delivered").length;
  const returned = rows.filter((r) => r.status === "returned" || r.status === "returning").length;
  const open = rows.filter((r) => ["booked", "in_transit", "out_for_delivery", "attempted"].includes(r.status)).length;
  const risk: "new" | "good" | "careful" | "risky" = delivered + returned === 0 ? "new" : returned === 0 ? "good" : returned >= 2 && returned >= delivered ? "risky" : "careful";
  return { total: delivered + returned + open, delivered, returned, open, risk };
}

/* ---------- Courier payout sheets ---------- */

export interface PayoutLine { tracking: string; cod: number | null; charge: number; tax: number }
const COLS: { key: "tracking" | "cod" | "charge" | "tax"; re: RegExp; not?: RegExp }[] = [
  { key: "tracking", re: /tracking|consignment|\bcn\b|cn ?(no|number|#)|shipment (no|number|id)|awb|airway/, not: /status|date/ },
  { key: "tax", re: /\b(gst|tax|sst|withholding|wht)\b/, not: /before tax|excl/ },
  { key: "charge", re: /charge|\bfee|freight|delivery cost|shipping cost|service cost/, not: /\b(gst|tax)\b/ },
  { key: "cod", re: /\bcod\b|collect|invoice (amount|payment)|order amount|amount paid|paid amount/, not: /charge|fee|tax|date|status/ },
];
const money = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = String(v).replace(/rs\.?|pkr|[,\s]/gi, "").replace(/^\((.*)\)$/, "-$1");
  return t !== "" && Number.isFinite(Number(t)) ? Number(t) : null;
};
/** Sheets show long tracking numbers as text, as numbers, or with spaces and dashes. */
export const trackingKey = (v: unknown) => String(typeof v === "number" ? v.toLocaleString("fullwide", { useGrouping: false }) : v ?? "").trim().replace(/^'/, "").replace(/[\s-]/g, "").replace(/\.0+$/, "").toUpperCase();

/** Reads a courier's payment sheet: finds the heading row, then one line per tracking number (repeated lines are added up). */
export function readPayoutSheet(rows: unknown[][]): { lines: PayoutLine[]; columns: Partial<Record<"tracking" | "cod" | "charge" | "tax", string[]>>; error: string | null } {
  for (let h = 0; h < Math.min(rows.length, 30); h++) {
    const head = (rows[h] ?? []).map((c) => String(c ?? "").toLowerCase().replace(/[_.]+/g, " ").replace(/\s+/g, " ").trim());
    const at: Record<string, number[]> = { tracking: [], cod: [], charge: [], tax: [] };
    head.forEach((c, i) => { const col = c ? COLS.find((x) => x.re.test(c) && !x.not?.test(c)) : undefined; if (col) at[col.key]!.push(i); });
    if (!at["tracking"]!.length || !(at["cod"]!.length || at["charge"]!.length)) continue;
    const t = at["tracking"]![0]!;
    // A "total" column already holds the other charge columns, so only the total is used.
    const sumCols = (k: "charge" | "tax") => { const cols = at[k]!, total = cols.filter((i) => /total|net/.test(head[i]!)); return total.length ? total.slice(0, 1) : cols; };
    const charge = sumCols("charge"), tax = sumCols("tax"), cod = at["cod"]!.slice(0, 1);
    const by = new Map<string, PayoutLine>();
    for (const r of rows.slice(h + 1)) {
      const tracking = trackingKey(r[t]);
      if (tracking.length < 5 || !/\d/.test(tracking)) continue;
      const add = (cols: number[]) => cols.reduce((s, i) => s + Math.abs(money(r[i]) ?? 0), 0);
      const c = cod.length ? money(r[cod[0]!]) : null;
      const had = by.get(tracking);
      if (had) { had.charge = round(had.charge + add(charge)); had.tax = round(had.tax + add(tax)); if (c !== null) had.cod = round((had.cod ?? 0) + c); }
      else by.set(tracking, { tracking, cod: c, charge: round(add(charge)), tax: round(add(tax)) });
    }
    const name = (i: number) => String(rows[h]![i]);
    if (!by.size) return { lines: [], columns: {}, error: "The sheet has headings but no tracking numbers under them" };
    return { lines: [...by.values()], columns: { tracking: [name(t)], cod: cod.map(name), charge: charge.map(name), tax: tax.map(name) }, error: null };
  }
  return { lines: [], columns: {}, error: "No tracking number column found. The sheet needs headings such as \"Tracking Number\" and \"COD Amount\"." };
}
const round = (v: number) => Math.round(v * 100) / 100;

export interface UnpaidParcel { id: string; tracking_number: string | null; status: string; cod_amount: number | string; settlement_id: string | null }
/** Pairs sheet lines with our parcels and says plainly what does not fit. */
export function matchPayout(lines: PayoutLine[], parcels: UnpaidParcel[]) {
  const by = new Map(parcels.filter((p) => p.tracking_number).map((p) => [trackingKey(p.tracking_number!), p]));
  const matched: { parcel: UnpaidParcel; cod: number; charge: number; tax: number; short: number }[] = [];
  const unknown: PayoutLine[] = [], already: PayoutLine[] = [];
  for (const l of lines) {
    const p = by.get(l.tracking);
    if (!p) { unknown.push(l); continue; }
    if (p.settlement_id) { already.push(l); continue; }
    const due = p.status === "delivered" ? n(p.cod_amount) : 0;
    const cod = Math.max(0, l.cod ?? due);
    matched.push({ parcel: p, cod, charge: l.charge, tax: l.tax, short: round(due - cod) });
  }
  return { matched, unknown, already };
}
export function payoutTotals(lines: { cod: number; charge: number; tax: number }[]) {
  const cod = round(lines.reduce((s, l) => s + l.cod, 0)), charge = round(lines.reduce((s, l) => s + l.charge, 0)), tax = round(lines.reduce((s, l) => s + l.tax, 0));
  return { cod, charge, tax, net: round(cod - charge - tax) };
}
