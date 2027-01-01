/** Party balance rules. Sign everywhere: + = we receive from the party, - = we pay the party. */
import type { CustomerBal } from "./ledger.functions";

type R = Record<string, any>;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Invoice ke custom charges (shipping waghera) ka total — statement/balance mein shamil nahi hote. */
export function payloadCharges(payload: unknown): number {
  const fields = (payload as { customFields?: { addToTotal?: boolean; value?: string }[] } | null)?.customFields;
  if (!Array.isArray(fields)) return 0;
  return fields.reduce((s, f) => { if (!f?.addToTotal) return s; const v = Number(String(f.value ?? "").replace(/,/g, "").trim()); return Number.isFinite(v) && v > 0 ? s + v : s; }, 0);
}

/** What one customer owes from bills and payments, without the opening balance. */
export function customerDue({ sales, pays }: { sales: R[]; pays: R[] }): number {
  let due = 0;
  for (const s of sales) { const v = r2(Number(s.grand_total) - payloadCharges(s.payload)); due += s.doc_type === "sale" ? v : -v; }
  for (const p of pays) due += p.direction === "in" ? -Number(p.amount) : Number(p.amount);
  return r2(due);
}

/** What we owe each supplier from purchases and payments (+ = to pay), without the opening balance. */
export function supplierDues(purs: R[], pays: R[]): Map<string, number> {
  const bal = new Map<string, number>();
  const add = (id: string, v: number) => bal.set(id, (bal.get(id) ?? 0) + v);
  for (const p of purs) {
    if (!p.supplier_id) continue;
    const due = Number(p.grand_total) - Number(p.paid_total);
    add(p.supplier_id, p.doc_type === "purchase" ? due : -due);
  }
  for (const p of pays) {
    if (!p.supplier_id) continue;
    if (p.kind === "supplier_payment") add(p.supplier_id, -Number(p.amount));
    else if (!p.purchase_id) add(p.supplier_id, Number(p.amount));
  }
  return bal;
}

/** Which record's opening balance changes, and by how much, so that the balance becomes `target`. */
export function planAdjust({ hasCustomer, hasSupplier, current, target }: { hasCustomer: boolean; hasSupplier: boolean; current: number; target: number }): { side: "customer" | "supplier"; delta: number } {
  const diff = r2(target - current);
  const payable = target < 0 || (target === 0 && current < 0);
  const side = !hasCustomer || (hasSupplier && payable) ? "supplier" : "customer";
  // A supplier's opening balance counts what we pay, so it moves the other way. `|| 0` avoids -0.
  return { side, delta: (side === "customer" ? diff : -diff) || 0 };
}

/* ------------------------------- Parties list ------------------------------- */

export type Party = { key: string; name: string; phone: string; kind: string; balance: number; customerId?: string; supplierId?: string; address?: string; city?: string };
type Sup = { id: string; name: string; phone: string; address: string; balance: number };

const digits = (p: string) => p.replace(/\D/g, "");
const tail = (p: string) => digits(p).slice(-10);

/** One row per party: a customer and the only supplier with the same phone are shown together. */
export function mergeParties(customers: Pick<CustomerBal, "id" | "name" | "phone" | "balance" | "address" | "city">[], suppliers: Sup[]): Party[] {
  const map = new Map<string, Party>();
  for (const x of customers) {
    const phoneKey = `p${tail(x.phone)}`;
    const k = digits(x.phone).length >= 7 && !map.has(phoneKey) ? phoneKey : `c${x.id}`;
    map.set(k, { key: k, name: x.name || x.phone || "No name", phone: x.phone, kind: "Customer", balance: x.balance, customerId: x.id, address: x.address, city: x.city });
  }
  const count = new Map<string, number>();
  for (const x of suppliers) if (digits(x.phone).length >= 7) count.set(tail(x.phone), (count.get(tail(x.phone)) ?? 0) + 1);
  for (const x of suppliers) {
    const k = count.get(tail(x.phone)) === 1 && digits(x.phone).length >= 7 ? `p${tail(x.phone)}` : `s${x.id}`;
    const e = map.get(k);
    if (e) { e.balance = r2(e.balance - x.balance); e.kind = "Customer · Supplier"; e.supplierId = x.id; }
    else map.set(k, { key: k, name: x.name, phone: x.phone, kind: "Supplier", balance: r2(-x.balance), supplierId: x.id, address: x.address ?? "" });
  }
  return [...map.values()];
}

export type Side = "receive" | "pay" | "settled";
export const sideOf = (balance: number): Side => (balance > 0.009 ? "receive" : balance < -0.009 ? "pay" : "settled");
export const SIDE_LABEL: Record<Side, string> = { receive: "To receive", pay: "To pay", settled: "Settled" };

export type PartyFilter = "all" | Side;
export type PartySort = "name" | "high" | "low";

export function filterParties(list: Party[], { q = "", filter = "all", sort = "name" }: { q?: string; filter?: PartyFilter; sort?: PartySort }): Party[] {
  const t = q.trim().toLowerCase();
  // 0300-123 and +92 300 123 find the same number.
  const num = /^[\d\s+()-]+$/.test(t) ? digits(t).replace(/^(0092|92|0)/, "") : "";
  const by = (a: Party, b: Party) => a.name.localeCompare(b.name);
  return list
    .filter((p) => (filter === "all" || sideOf(p.balance) === filter) && (!t || `${p.name} ${p.phone} ${p.city ?? ""} ${p.address ?? ""}`.toLowerCase().includes(t) || (!!num && digits(p.phone).includes(num))))
    .sort((a, b) => (sort === "name" ? by(a, b) : (sort === "high" ? 1 : -1) * (Math.abs(b.balance) - Math.abs(a.balance)) || by(a, b)));
}

export function partyTotals(list: Party[]) {
  const t = { all: list.length, receive: 0, pay: 0, settled: 0, toReceive: 0, toPay: 0 };
  for (const p of list) { t[sideOf(p.balance)]++; if (p.balance > 0) t.toReceive += p.balance; else t.toPay -= p.balance; }
  return { ...t, toReceive: r2(t.toReceive), toPay: r2(t.toPay) };
}
