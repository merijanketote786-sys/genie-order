// Forms of the party screen. Each one asks for one thing and closes after saving.
import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { Amount, partyInput } from "@/components/party-parts";
import type { LedgerRow } from "@/components/party-panel";
import { usePosAccess } from "@/components/pos-access";
import { rs } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import { partyPayment } from "@/lib/business.functions";
import { adjustPartyBalance, getPartyStatementItems } from "@/lib/ledger.functions";
import { SIDE_LABEL, sideOf, type Party } from "@/lib/party-balance";
import { paymentReferenceNote } from "@/lib/payment-reference";
import { pf } from "@/lib/plan-gate";
import { newRef } from "@/lib/pos-errors";
import { editPosPartyDetails, getPosPartyDetails } from "@/lib/pos-party.functions";
import type { PrintDoc } from "@/lib/print/render";
import { cn } from "@/lib/utils";

const r2 = (x: number) => Math.round(x * 100) / 100;
/** Digits and one decimal point; pasted "20,000" works too. */
const money = (v: string) => v.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");
const label = "block min-w-0 text-xs font-medium text-muted-foreground";
const fail = (e: unknown, m: string) => toast.error(e instanceof Error ? e.message : m);

function BeforeAfter({ before, after }: { before: number; after: number }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-lg bg-muted/60 p-3" aria-live="polite">
      <div className="min-w-0"><p className="text-[11px] text-muted-foreground">Now</p><Amount value={before} className="break-all" /></div>
      <ArrowRight className="size-4 text-muted-foreground" />
      <div className="min-w-0 text-right"><p className="text-[11px] text-muted-foreground">After saving</p><Amount value={after} className="break-all" /></div>
    </div>
  );
}

/* ----------------------------- Adjust balance ----------------------------- */

export function AdjustForm({ party, onSaved }: { party: Party; onSaved: () => Promise<void> }) {
  const [dir, setDir] = useState<"receive" | "pay">(party.balance < 0 ? "pay" : "receive");
  const [amount, setAmount] = useState(party.balance ? String(Math.abs(party.balance)) : "");
  const [busy, setBusy] = useState(false);
  const typed = amount.trim() !== "" && Number.isFinite(Number(amount));
  const target = typed ? r2(dir === "receive" ? Number(amount) : -Number(amount)) || 0 : party.balance;
  const diff = r2(target - party.balance);

  const save = async () => {
    if (!typed) { toast.error("Enter the correct balance"); return; }
    if (!diff || busy) return;
    setBusy(true);
    try {
      await adjustPartyBalance({ data: { customerId: party.customerId, supplierId: party.supplierId, target, expected: party.balance } });
      toast.success(target ? `Balance is now ${rs(Math.abs(target))} ${SIDE_LABEL[sideOf(target)].toLowerCase()}` : "Balance is now settled");
      await onSaved();
    } catch (e) { fail(e, "Could not save balance"); setBusy(false); }
  };

  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="text-xs text-muted-foreground">Enter what the balance should be. It can go up or down. Bills and payments are not changed.</p>
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Balance side">
        {(["receive", "pay"] as const).map((d) => <Button key={d} type="button" variant="outline" aria-pressed={dir === d} onClick={() => setDir(d)} className={dir === d ? (d === "receive" ? "border-success bg-success/15 text-success hover:bg-success/15 hover:text-success" : "border-destructive bg-destructive/15 text-destructive hover:bg-destructive/15 hover:text-destructive") : ""}>{SIDE_LABEL[d]}</Button>)}
      </div>
      <label className={label}>Correct balance (Rs)
        <input autoFocus className={cn(partyInput, "h-12 font-bold sm:text-lg")} inputMode="decimal" maxLength={13} disabled={busy} value={amount} onFocus={(e) => e.target.select()} onChange={(e) => setAmount(money(e.target.value))} placeholder="0" />
      </label>
      <BeforeAfter before={party.balance} after={target} />
      <div className="flex flex-wrap gap-2">
        <Button className="flex-1" disabled={busy || !typed || !diff}>{busy ? "Saving…" : "Save balance"}</Button>
        {party.balance ? <Button type="button" variant="outline" className="grow sm:grow-0" disabled={busy} onClick={() => setAmount("0")}>Set to zero</Button> : null}
      </div>
    </form>
  );
}

/* -------------------------------- Payment -------------------------------- */

export function PaymentForm({ party, dir, onSaved }: { party: Party; dir: "in" | "out"; onSaved: (receipt: PrintDoc) => void }) {
  const { cfg } = usePosAccess();
  const methods = cfg.payMethods.filter((m) => m !== "Credit");
  const [pay, setPay] = useState({ amount: "", method: methods.includes("Cash") ? "Cash" : methods[0] ?? "Cash", note: "", invoice: "" });
  const [busy, setBusy] = useState(false);
  const ref = useRef(newRef());
  const a = Number(pay.amount) || 0;
  const after = r2(party.balance + (dir === "in" ? -a : a));
  const due = dir === "in" ? party.balance : -party.balance;
  const gate = pf("parties", dir === "in" ? "Payment In" : "Payment Out");

  const save = async () => {
    if (!(a > 0)) { toast.error("Enter a valid amount"); return; }
    if (busy) return;
    setBusy(true);
    try {
      const kind = dir === "in" ? (party.customerId ? "receipt" : "supplier_receipt") : party.supplierId ? "supplier_payment" : "customer_payment_out";
      const partyId = (kind === "receipt" || kind === "customer_payment_out" ? party.customerId : party.supplierId)!;
      const note = paymentReferenceNote(pay.invoice, pay.note);
      await partyPayment({ data: { kind, partyId, amount: a, method: pay.method, note, clientRef: ref.current } });
      ref.current = newRef();
      toast.success(`${dir === "in" ? "Payment In" : "Payment Out"} ${rs(a)} saved`);
      onSaved({
        kind: "receipt", title: dir === "in" ? "Payment In Receipt" : "Payment Out Voucher",
        number: `${dir === "in" ? "PIN" : "POUT"}-${Date.now().toString().slice(-6)}`, date: new Date(),
        party: { label: dir === "in" ? "Received from" : "Paid to", name: party.name, phone: party.phone },
        payments: [{ method: pay.method, amount: a }],
        totals: [{ label: dir === "in" ? "Amount received" : "Amount paid", value: a, bold: true }, { label: after >= 0 ? "Balance (receivable)" : "Balance (payable)", value: Math.abs(after) }],
        notes: note,
      });
    } catch (e) { fail(e, "Payment could not be saved. Please try again."); setBusy(false); }
  };

  return (
    <form data-pf={gate} className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="grid min-w-0 gap-3 @md:grid-cols-2">
        <div className="min-w-0">
          <label className={label}>{dir === "in" ? "Amount received (Rs)" : "Amount paid (Rs)"}
            <input autoFocus className={cn(partyInput, "font-bold")} inputMode="decimal" maxLength={13} disabled={busy} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: money(e.target.value) })} placeholder="0" />
          </label>
          {due > 0.009 ? <Button type="button" variant="link" className="h-9 px-0 text-xs text-foreground underline" disabled={busy} onClick={() => setPay({ ...pay, amount: String(due) })}>Full balance {rs(due)}</Button> : null}
        </div>
        <label className={label}>Method<select className={partyInput} disabled={busy} value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>{methods.map((m) => <option key={m}>{m}</option>)}</select></label>
        <label data-pf={pf("parties", "Optional payment invoice reference")} className={label}>Invoice no. (optional)<input disabled={busy} maxLength={100} className={partyInput} value={pay.invoice} onChange={(e) => setPay({ ...pay, invoice: e.target.value })} /></label>
        <label className={label}>Note (optional)<input maxLength={180} disabled={busy} className={partyInput} value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} /></label>
      </div>
      {a > 0 ? <BeforeAfter before={party.balance} after={after} /> : null}
      <Button className="w-full" disabled={busy || !(a > 0)}>{busy ? "Saving…" : dir === "in" ? "Save Payment In" : "Save Payment Out"}</Button>
    </form>
  );
}

/* ------------------------------ Edit details ------------------------------ */

type Details = { name: string; phone: string; address: string; city: string; email: string; courier: string; adda: string; creditLimit: string };

export function EditForm({ party, onSaved }: { party: Party; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState<Details | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  // Waits for the saved details: saving a half-loaded form would clear the city, email and credit limit.
  const load = () => { setFailed(false); getPosPartyDetails({ data: { customerId: party.customerId, supplierId: party.supplierId } }).then((d) => (d.name || d.phone ? setForm({ ...d, name: d.name || party.name }) : setFailed(true))).catch(() => setFailed(true)); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [party.customerId, party.supplierId]);
  if (failed) return <div className="space-y-2 py-2 text-center text-sm text-muted-foreground"><p>Details could not be loaded.</p><Button type="button" size="sm" variant="outline" onClick={load}>Try again</Button></div>;
  if (!form) return <p className="py-4 text-center text-sm text-muted-foreground">Loading details…</p>;

  const save = async () => {
    if (!form.name.trim()) { toast.error("Party name is required"); return; }
    if (busy) return;
    setBusy(true);
    try {
      await editPosPartyDetails({ data: { customerId: party.customerId, supplierId: party.supplierId, ...form, creditLimit: form.creditLimit.trim() ? Number(form.creditLimit) : null } });
      toast.success("Party details saved");
      await onSaved();
    } catch (e) { fail(e, "Could not save party details"); setBusy(false); }
  };
  const field = (k: keyof Details, text: string, max: number, props: React.InputHTMLAttributes<HTMLInputElement> = {}, wide = false) => (
    <label className={cn(label, wide && "@md:col-span-2")}>{text}<input className={partyInput} disabled={busy} maxLength={max} value={form[k]} onChange={(e) => setForm({ ...form, [k]: k === "creditLimit" ? money(e.target.value) : e.target.value })} {...props} /></label>
  );
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="grid gap-3 @md:grid-cols-2">
        {field("name", "Name *", 120)}
        {field("phone", "Phone", 30, { inputMode: "tel" })}
        {field("address", "Address", 300, {}, true)}
        {party.customerId ? <>
          {field("city", "City / Area", 80)}
          {field("email", "Email", 160, { type: "email" })}
          {field("courier", "Courier service", 120)}
          {field("adda", "Goods adda", 120)}
          {field("creditLimit", "Credit limit (blank = none)", 13, { inputMode: "decimal" })}
        </> : null}
      </div>
      <Button className="w-full" disabled={busy}>{busy ? "Saving…" : "Save details"}</Button>
    </form>
  );
}

/* ------------------------------- Statement ------------------------------- */

const OPTS = [
  ["sale", "Sales"], ["saleReturn", "Sale returns"], ["purchase", "Purchases"], ["purchaseReturn", "Purchase returns"],
  ["received", "Amount received"], ["paid", "Amount paid"], ["items", "Item details"], ["qty", "Quantity"], ["unit", "Unit"], ["rate", "Price per unit"], ["lineTotal", "Item amount"],
] as const;
type Opt = (typeof OPTS)[number][0];
const ITEM_OPTS: readonly Opt[] = ["qty", "unit", "rate", "lineTotal"];
const ALL_ON = Object.fromEntries(OPTS.map(([k]) => [k, true])) as Record<Opt, boolean>;
const cat = (kind: string): Opt => {
  if (kind === "Sale invoice") return "sale";
  if (kind === "Sale return") return "saleReturn";
  if (kind === "Purchase") return "purchase";
  if (kind === "Purchase return") return "purchaseReturn";
  if (/^(Payment received|Paid on bill|Refund received)/.test(kind)) return "received";
  return "paid";
};
const rowLabel = (kind: string, c: Opt) => {
  const m = kind.match(/\(([^)]*)\)/)?.[1];
  const base = c === "received" ? (kind.startsWith("Refund") ? "Refund received" : "Amount received") : c === "paid" ? (kind.startsWith("Refund") ? "Refund paid" : "Amount paid") : kind;
  return m ? `${base} (${m})` : base;
};
/** Local calendar day, yyyy-mm-dd. */
const day = (d: Date) => d.toLocaleDateString("en-CA");

export function StatementForm({ party, opening, rows, ready, onPreview }: { party: Party; opening: number; rows: LedgerRow[]; ready: boolean; onPreview: (doc: PrintDoc) => void }) {
  const now = new Date();
  const today = day(now);
  const y = now.getFullYear(), m = now.getMonth();
  const first = rows.length ? day(new Date(rows[0]!.date)) : today;
  const ranges = [["This month", day(new Date(y, m, 1)), today], ["Last month", day(new Date(y, m - 1, 1)), day(new Date(y, m, 0))], ["This year", day(new Date(y, 0, 1)), today], ["All", first, today]] as const;
  const [from, setFrom] = useState<string>(ranges[0][1]);
  const [to, setTo] = useState(today);
  const [inc, setInc] = useState(ALL_ON);
  const [busy, setBusy] = useState(false);

  const preview = async () => {
    if (!from || !to || from > to) { toast.error("From date must be before To date"); return; }
    setBusy(true);
    try {
      const items = inc.items ? await getPartyStatementItems({ data: { customerId: party.customerId, supplierId: party.supplierId } }) : null;
      let run = opening, dr = 0, cr = 0;
      const out: (string | number)[][] = [];
      for (const r of rows) {
        const d = day(new Date(r.date));
        if (d > to) break;
        run = r.balance;
        if (d < from) continue;
        dr += r.debit; cr += r.credit;
        const k = cat(r.kind);
        if (!inc[k]) continue;
        out.push([new Date(r.date).toLocaleDateString("en-PK"), rowLabel(r.kind, k), r.ref, r.debit || "", r.credit || "", run]);
        for (const it of items?.items[r.ref] ?? []) {
          const parts = [`• ${it.name}`];
          if (inc.qty) parts.push(`${it.qty}${inc.unit && it.unit ? " " + it.unit : ""}`);
          else if (inc.unit && it.unit) parts.push(it.unit);
          if (inc.rate) parts.push(`@ ${rs(it.rate)}`);
          if (inc.lineTotal) parts.push(`= ${rs(it.total)}`);
          out.push(["", parts.join("  "), "", "", "", ""]);
        }
      }
      const fmt = (x: string) => new Date(`${x}T00:00:00`).toLocaleDateString("en-PK");
      onPreview({
        kind: "statement", title: "Party Statement", number: party.name, date: new Date(),
        party: { label: "Party", name: party.name, phone: party.phone, address: party.address ?? "" },
        meta: [["Period", `${fmt(from)} to ${fmt(to)}`]],
        table: { head: ["Date", "Detail", "Ref", "Debit", "Credit", "Balance"], align: ["l", "l", "l", "r", "r", "r"], rows: [["", "Opening balance", "", "", "", r2(run - dr + cr)], ...out] },
        totals: [
          { label: "Total debit", value: r2(dr) },
          { label: "Total credit", value: r2(cr) },
          { label: run >= 0 ? "Closing balance (receivable)" : "Closing balance (payable)", value: Math.abs(run), bold: true },
        ],
      });
    } catch (e) { fail(e, "Statement could not be loaded"); setBusy(false); }
  };

  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void preview(); }}>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Period">
        {ranges.map(([l, a, b]) => <Button key={l} type="button" size="sm" variant="outline" aria-pressed={from === a && to === b} className={from === a && to === b ? "border-primary bg-accent" : ""} onClick={() => { setFrom(a); setTo(b); }}>{l}</Button>)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className={label}>From<input type="date" className={partyInput} value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className={label}>To<input type="date" className={partyInput} value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <details className="rounded-lg border border-border px-3">
        <summary className="flex min-h-11 cursor-pointer items-center text-xs font-semibold text-foreground">Choose what to show in the statement</summary>
        <div className="grid grid-cols-2 gap-x-2 pb-2 @md:grid-cols-3">
          {OPTS.map(([k, l]) => {
            const off = ITEM_OPTS.includes(k) && !inc.items;
            return <label key={k} className={cn("flex min-h-10 items-center gap-2 text-xs", off && "opacity-50")}><input type="checkbox" className="size-4 accent-primary" checked={inc[k]} disabled={off} onChange={(e) => setInc({ ...inc, [k]: e.target.checked })} />{l}</label>;
          })}
        </div>
      </details>
      <Button className="w-full" disabled={busy || !ready}>{busy || !ready ? "Loading…" : "Preview · Print / PDF / Share"}</Button>
    </form>
  );
}
