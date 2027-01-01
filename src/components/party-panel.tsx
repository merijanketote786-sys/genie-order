// One party: balance, actions (one form open at a time) and every transaction.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDownLeft, ArrowLeft, ArrowUpDown, ArrowUpRight, BarChart3, FileText, MapPin, MessageCircle, Pencil, Phone, Scale, X } from "lucide-react";
import { AdjustForm, EditForm, PaymentForm, StatementForm } from "@/components/party-forms";
import { PartyAvatar, toneOf } from "@/components/party-parts";
import { PartyProductReport } from "@/components/party-product-report";
import { usePlanOn } from "@/components/plan-gate";
import { usePosAccess } from "@/components/pos-access";
import { rs } from "@/components/pos-subnav";
import type { usePrintCenter } from "@/components/print-center";
import { useTxActions } from "@/components/tx-actions";
import { Button } from "@/components/ui/button";
import { getSupplierLedger } from "@/lib/business.functions";
import { getCustomerLedger } from "@/lib/ledger.functions";
import { SIDE_LABEL, sideOf, type Party } from "@/lib/party-balance";
import { pf } from "@/lib/plan-gate";
import { refreshTxLists } from "@/lib/tx-edit";
import { ledgerTx } from "@/lib/tx-rules";
import { cn } from "@/lib/utils";
import { openWhatsApp } from "@/lib/whatsapp-open";

export type PartyAction = "in" | "out" | "adjust" | "statement" | "edit";
export type LedgerRow = { date: string; kind: string; ref: string; debit: number; credit: number; balance: number; id: string; entity: "sale" | "purchase" | "payment"; standalone: boolean };

const r2 = (x: number) => Math.round(x * 100) / 100;
const PAGE = 100;
const SHOW = [["all", "All"], ["bills", "Bills"], ["payments", "Payments"]] as const;
const TITLES: Record<PartyAction, string> = { in: "Payment In", out: "Payment Out", adjust: "Adjust balance", statement: "Statement", edit: "Edit details" };

export function PartyPanel({ party, enabled, pc, ask, onBack }: { party: Party; enabled: boolean; pc: ReturnType<typeof usePrintCenter>; ask: { action: PartyAction | null }; onBack: () => void }) {
  const qc = useQueryClient();
  const tx = useTxActions();
  const pfOn = usePlanOn();
  const { cfg, can } = usePosAccess();
  const [action, setAction] = useState<PartyAction | null>(ask.action);
  // The list's pencil asks for the edit form, also when this party is already open.
  useEffect(() => { if (ask.action) setAction(ask.action); }, [ask]);
  const [report, setReport] = useState(false);
  const [show, setShow] = useState<(typeof SHOW)[number][0]>("all");
  const [newest, setNewest] = useState(true);
  const [max, setMax] = useState(PAGE);
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (action) formRef.current?.scrollIntoView({ block: "nearest" }); }, [action]);

  const cl = useQuery({ queryKey: ["party-ledger-c", party.customerId], queryFn: () => getCustomerLedger({ data: { id: party.customerId! } }), enabled: enabled && !!party.customerId });
  const sl = useQuery({ queryKey: ["party-ledger-s", party.supplierId], queryFn: () => getSupplierLedger({ data: { id: party.supplierId! } }), enabled: enabled && !!party.supplierId });
  const loading = (!!party.customerId && cl.isLoading) || (!!party.supplierId && sl.isLoading);
  const failed = cl.isError || sl.isError;

  // Combined ledger: customer rows (receivable) minus supplier rows (payable).
  const opening = r2(Number(cl.data?.opening ?? 0) - Number(sl.data?.opening ?? 0));
  let run = opening;
  const rows: LedgerRow[] = [...(cl.data?.rows ?? []), ...(sl.data?.rows ?? [])].sort((a, b) => a.date.localeCompare(b.date)).map((r) => { run = r2(run + r.debit - r.credit); return { ...r, balance: run }; });
  const shown = rows.filter((r) => show === "all" || (show === "payments") === (r.entity === "payment"));
  if (newest) shown.reverse();
  const visible = shown.slice(0, max);
  const openingRow = show === "all" && !loading && !failed && (!newest || shown.length <= max);
  const limit = cl.data?.customer?.creditLimit ?? null;
  const txOn = pfOn("parties", "Party transaction details");

  const saved = async () => {
    // The form stays on "Saving…" until the new balance is on screen, so the next one never starts from the old figure.
    await Promise.all(["customer-balances", "suppliers", "party-ledger-c", "party-ledger-s"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    setAction(null);
    refreshTxLists(qc);
    for (const k of ["customers", "pos-customers"]) void qc.invalidateQueries({ queryKey: [k] });
  };
  const remind = () => {
    const tpl = cfg.customers.reminderText || "Assalam o Alaikum {name}, your outstanding balance is {balance}. Thank you.";
    openWhatsApp(party.phone, tpl.replace(/\{name\}/g, () => party.name).replace(/\{balance\}/g, () => rs(party.balance)));
  };

  const side = sideOf(party.balance);
  const act = (id: PartyAction, icon: ReactNode, gate: string) => (
    <button key={id} data-pf={pf("parties", gate)} type="button" aria-pressed={action === id} onClick={() => setAction(action === id ? null : id)} className={cn(tile, action === id && "border-primary bg-accent")}>{icon}<span>{TITLES[id]}</span></button>
  );

  return (
    <section aria-label={party.name} className="@container min-w-0 space-y-3 self-start rounded-xl border border-border bg-card p-3 @md:p-4">
      {tx.node}
      {report ? <PartyProductReport party={party} onClose={() => setReport(false)} /> : null}

      <header className="flex items-start gap-2.5">
        <Button type="button" size="icon-sm" variant="outline" className="shrink-0 @3xl/parties:hidden" onClick={onBack} aria-label="Back to parties"><ArrowLeft /></Button>
        <PartyAvatar name={party.name} className="size-10 text-sm" />
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-base font-bold leading-snug tracking-normal text-foreground">{party.name}</h2>
          <p className="text-xs text-muted-foreground">{party.kind || "Party"}</p>
        </div>
        <Button data-pf={pf("parties", "Add / edit party")} type="button" size="sm" variant="outline" className="shrink-0" aria-pressed={action === "edit"} onClick={() => setAction(action === "edit" ? null : "edit")}><Pencil /> Edit</Button>
      </header>

      {party.phone || party.address || party.city ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {party.phone ? <a href={`tel:${party.phone.replace(/[^\d+]/g, "")}`} className="inline-flex min-h-8 items-center gap-1.5 font-medium text-foreground hover:underline"><Phone className="size-4 text-muted-foreground" />{party.phone}</a> : null}
          {party.address || party.city ? <span className="inline-flex min-w-0 items-center gap-1.5"><MapPin className="size-4 shrink-0" /><span className="min-w-0 break-words">{[party.address, party.city].filter(Boolean).join(", ")}</span></span> : null}
        </div>
      ) : null}

      <div className={cn("flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 @md:p-4", side === "receive" ? "border-success/30 bg-success/10" : side === "pay" ? "border-destructive/30 bg-destructive/10" : "border-border bg-muted/60")}>
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{side === "settled" ? "Balance" : SIDE_LABEL[side]}</p>
          <p className={cn("break-all text-2xl font-bold leading-tight tabular-nums @md:text-3xl", toneOf(party.balance))}>{rs(Math.abs(party.balance))}</p>
          <p className="text-xs text-muted-foreground">{side === "settled" ? "Nothing to pay or receive" : side === "receive" ? "This party owes you" : "You owe this party"}{limit != null ? <span className={party.balance > limit ? "font-semibold text-destructive" : ""}> · Credit limit {rs(limit)}{party.balance > limit ? " (over)" : ""}</span> : null}</p>
        </div>
        {side === "receive" && party.phone && cfg.notify.paymentReminders ? <Button data-pf={pf("parties", "WhatsApp reminders")} type="button" size="sm" variant="outline" onClick={remind}><MessageCircle /> Send reminder</Button> : null}
      </div>

      <div className="grid grid-cols-2 gap-2 @md:grid-cols-3 @xl:grid-cols-5" role="group" aria-label="Actions">
        {act("in", <ArrowDownLeft className="size-5 text-success" />, "Payment In")}
        {act("out", <ArrowUpRight className="size-5 text-destructive" />, "Payment Out")}
        {act("adjust", <Scale className="size-5" />, "Party opening balance")}
        {act("statement", <FileText className="size-5" />, "Party statement")}
        {can("view_reports") ? <button type="button" className={tile} onClick={() => setReport(true)}><BarChart3 className="size-5" /><span>Product activity</span></button> : null}
      </div>

      {action ? (
        <div ref={formRef} className="scroll-my-3 space-y-3 rounded-xl border border-primary p-3">
          <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-bold tracking-normal">{TITLES[action]}</h3><Button type="button" size="icon-sm" variant="ghost" onClick={() => setAction(null)} aria-label={`Close ${TITLES[action]}`}><X /></Button></div>
          {action === "in" || action === "out" ? <PaymentForm key={action} party={party} dir={action} onSaved={(doc) => { pc.afterSave(doc, "receipt"); void saved(); }} /> : null}
          {action === "adjust" ? <AdjustForm party={party} onSaved={saved} /> : null}
          {action === "edit" ? <EditForm party={party} onSaved={saved} /> : null}
          {action === "statement" ? <StatementForm party={party} opening={opening} rows={rows} ready={!loading && !failed} onPreview={(doc) => { pc.preview(doc); setAction(null); }} /> : null}
        </div>
      ) : null}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold tracking-normal">Transactions{loading || failed ? "" : ` (${shown.length})`}</h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Show">
              {SHOW.map(([k, l]) => <button key={k} type="button" aria-pressed={show === k} onClick={() => { setShow(k); setMax(PAGE); }} className={cn("h-9 cursor-pointer rounded-md px-3 text-xs font-semibold", show === k ? "bg-sidebar text-sidebar-foreground" : "text-muted-foreground hover:bg-accent")}>{l}</button>)}
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => setNewest((n) => !n)} title="Change order"><ArrowUpDown /> {newest ? "Newest first" : "Oldest first"}</Button>
          </div>
        </div>

        {loading ? <div className="space-y-1">{Array.from({ length: 4 }, (_, i) => <div key={i} className="h-12 animate-pulse rounded-lg bg-muted" />)}</div> : null}
        {failed ? <div className="space-y-2 py-4 text-center text-sm text-muted-foreground"><p>Transactions could not be loaded.</p><Button size="sm" variant="outline" onClick={() => { if (party.customerId) void cl.refetch(); if (party.supplierId) void sl.refetch(); }}>Try again</Button></div> : null}
        {!loading && !failed && !shown.length ? <p className="rounded-lg border border-dashed border-border py-6 text-center text-sm text-muted-foreground">No {show === "payments" ? "payments" : show === "bills" ? "bills" : "transactions"} yet.</p> : null}

        {!loading && !failed && (visible.length || openingRow) ? (
          <>
            <ul className="divide-y divide-border @xl:hidden">
              {!newest && openingRow ? <OpeningItem value={opening} /> : null}
              {visible.map((r) => (
                <li key={`${r.entity}-${r.id}`} className="flex items-center gap-1 py-2" {...(txOn ? tx.rowProps(ledgerTx(r)) : {})}>
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-semibold text-foreground">{r.kind}</p>
                    <p className="break-words text-xs text-muted-foreground">{new Date(r.date).toLocaleDateString("en-PK")}{r.ref ? ` · ${r.ref}` : ""}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={cn("text-sm font-bold tabular-nums", r.debit ? "text-success" : "text-destructive")}>{r.debit ? "+" : "−"} {rs(r.debit || r.credit)}</p>
                    <Running value={r.balance} />
                  </div>
                  {txOn ? tx.menu(ledgerTx(r)) : null}
                </li>
              ))}
              {newest && openingRow ? <OpeningItem value={opening} /> : null}
            </ul>
            <div className="hidden max-w-full overflow-x-auto @xl:block">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-border text-left text-xs text-muted-foreground [&_th]:px-1.5 [&_th]:py-2 [&_th]:font-semibold"><th>Date</th><th>Detail</th><th>Ref</th><th className="text-right">Debit<span className="block text-[10px] font-normal">to receive</span></th><th className="text-right">Credit<span className="block text-[10px] font-normal">to pay</span></th><th className="text-right">Balance</th><th className="w-10" /></tr></thead>
                <tbody className="[&_td]:px-1.5 [&_td]:py-1">
                  {!newest && openingRow ? <OpeningRow value={opening} /> : null}
                  {visible.map((r) => (
                    <tr key={`${r.entity}-${r.id}`} className="border-b border-border hover:bg-accent/60" {...(txOn ? tx.rowProps(ledgerTx(r)) : {})}>
                      <td className="whitespace-nowrap text-xs">{new Date(r.date).toLocaleDateString("en-PK")}</td><td className="font-medium">{r.kind}</td><td className="break-words text-xs text-muted-foreground">{r.ref}</td>
                      <td className="whitespace-nowrap text-right tabular-nums">{r.debit ? rs(r.debit) : ""}</td><td className="whitespace-nowrap text-right tabular-nums">{r.credit ? rs(r.credit) : ""}</td>
                      <td className="whitespace-nowrap text-right"><Running value={r.balance} bold /></td>
                      <td className="text-right">{txOn ? tx.menu(ledgerTx(r)) : null}</td>
                    </tr>
                  ))}
                  {newest && openingRow ? <OpeningRow value={opening} /> : null}
                </tbody>
              </table>
            </div>
            {shown.length > max ? <Button type="button" variant="outline" className="w-full" onClick={() => setMax((m) => m + PAGE)}>Show more ({shown.length - max} left)</Button> : null}
          </>
        ) : null}
      </div>
    </section>
  );
}

const tile = "flex min-h-14 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border bg-background px-2 py-2 text-xs font-semibold text-foreground transition-colors hover:border-primary hover:bg-accent focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30 @xl:flex-col @xl:gap-1";

/** Balance after a transaction, with its side in words. */
function Running({ value, bold }: { value: number; bold?: boolean }) {
  const s = sideOf(value);
  return <span className="block"><span className={cn("block tabular-nums", bold ? "text-sm font-semibold text-foreground" : "text-xs text-muted-foreground")}>{rs(Math.abs(value))}{bold || s === "settled" ? "" : s === "pay" ? " to pay" : " to receive"}</span>{bold && s !== "settled" ? <span className="block text-[10px] text-muted-foreground">{SIDE_LABEL[s].toLowerCase()}</span> : null}</span>;
}
const OPENING = "Opening / adjusted balance";
const OpeningItem = ({ value }: { value: number }) => <li className="flex items-center justify-between gap-2 py-3 text-sm text-muted-foreground"><span>{OPENING}</span><Running value={value} /></li>;
const OpeningRow = ({ value }: { value: number }) => <tr className="border-b border-border"><td colSpan={5} className="text-muted-foreground">{OPENING}</td><td className="text-right"><Running value={value} bold /></td><td className="h-10" /></tr>;
