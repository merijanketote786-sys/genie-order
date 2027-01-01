// Send: the store that holds the stock opens an order by its reference, checks the quantities and releases it.
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRightLeft, Ban, CheckCircle2, ChevronRight, KeyRound, Printer, Search } from "lucide-react";
import { toast } from "sonner";
import { ScanButton } from "@/components/barcode-scanner";
import type { usePrintCenter } from "@/components/print-center";
import { Button } from "@/components/ui/button";
import { pf } from "@/lib/plan-gate";
import { fmtQty, parseQty, sumQty, waitingFor, type toSend } from "@/lib/transfer-board";
import { transferDoc } from "@/lib/transfer-doc";
import { fulfilTransferOrder, openTransferOrder, type OpenedTransfer } from "@/lib/transfer-orders.functions";
import { cn } from "@/lib/utils";
import { card, Empty, errText, field, fmtDate, QtyBox, refreshTransfers, RouteLine, StatusBadge, type CloseAsk } from "./parts";

export function SendOrders({ waiting, loading, openRef, onOpened, pc, askClose }: {
  waiting: ReturnType<typeof toSend>; loading: boolean; /** Reference to open at once (from the Orders list). */ openRef: string | null; onOpened: () => void;
  pc: ReturnType<typeof usePrintCenter>; askClose: (a: CloseAsk) => void;
}) {
  const [ref, setRef] = useState("");
  const [order, setOrder] = useState<OpenedTransfer | null>(null);
  const [busy, setBusy] = useState(false);
  const refInput = useRef<HTMLInputElement>(null);

  const open = async (value: string) => {
    if (!value.trim()) { toast.error("Enter the reference number"); refInput.current?.focus(); return; }
    setBusy(true);
    try { const o = await openTransferOrder({ data: { ref: value } }); setOrder(o); setRef(""); }
    catch (e) { toast.error(errText(e, "Order could not be opened")); }
    finally { setBusy(false); }
  };
  useEffect(() => { if (openRef) { onOpened(); void open(openRef); } }, [openRef]);

  if (order) return <SendCard key={order.id} order={order} pc={pc} askClose={askClose} onBack={() => setOrder(null)} />;
  return (
    <div className="grid min-w-0 gap-3 @4xl:grid-cols-[minmax(0,1fr)_20rem] @4xl:items-start">
      <section className={cn(card, "space-y-3 @4xl:order-2")} aria-label="Open by reference">
        <div><h2 className="flex items-center gap-2 text-sm font-semibold text-foreground"><KeyRound className="size-4 text-muted-foreground" /> Have a reference?</h2><p className="mt-0.5 text-xs text-muted-foreground">The store that needs stock gives you this number.</p></div>
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void open(ref); }}>
          <div className="flex gap-2">
            <input ref={refInput} className={cn(field, "font-semibold uppercase tracking-wide placeholder:normal-case placeholder:font-normal placeholder:tracking-normal")} placeholder="STO-00012 or 12" value={ref} onChange={(e) => setRef(e.target.value)} aria-label="Transfer order reference number" autoComplete="off" />
            <ScanButton label="Scan reference" className="shrink-0" onCode={(c) => void open(c)} />
          </div>
          <Button type="submit" className="w-full" disabled={busy}><Search /> {busy ? "Opening…" : "Open order"}</Button>
        </form>
      </section>

      <section className="min-w-0 space-y-2" aria-label="Orders waiting at your stores">
        <h2 className="text-sm font-semibold text-foreground">Waiting for you to send ({waiting.length})</h2>
        {loading ? <div className="h-20 animate-pulse rounded-xl bg-muted" /> : null}
        {!loading && !waiting.length ? <Empty icon={<CheckCircle2 />} title="Nothing to send">When another store asks your store for stock, the order shows here.</Empty> : null}
        <ul className="space-y-2">
          {waiting.map((o) => {
            const inside = (
              <>
                <span className="min-w-0 flex-1 space-y-0.5">
                  <RouteLine from={o.fromStore} to={o.otherFirm ? `${o.toStore} (${o.toFirm})` : o.toStore} />
                  <span className="block text-xs text-muted-foreground">{o.knownRef ? `${o.knownRef} · ` : ""}{o.itemCount} {o.itemCount === 1 ? "item" : "items"} · waiting {waitingFor(o.createdAt)}{o.editedAt ? " · edited" : ""}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-foreground">{o.knownRef ? "Open" : "Needs reference"}<ChevronRight className="size-4 text-muted-foreground" /></span>
              </>
            );
            return <li key={o.id}><button type="button" disabled={busy} className={cn(card, "flex min-h-16 w-full cursor-pointer items-center gap-3 text-left hover:border-primary focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30")} onClick={() => { if (o.knownRef) void open(o.knownRef); else { refInput.current?.focus(); toast.info(`Ask ${o.toFirm} for the reference number of this order`); } }}>{inside}</button></li>;
          })}
        </ul>
      </section>
    </div>
  );
}

function SendCard({ order, pc, askClose, onBack }: { order: OpenedTransfer; pc: ReturnType<typeof usePrintCenter>; askClose: (a: CloseAsk) => void; onBack: () => void }) {
  const qc = useQueryClient();
  const lock = useRef(false);
  const canSend = (l: OpenedTransfer["items"][number]) => (l.found === false ? 0 : Math.max(0, Math.min(Number(l.qty), Number(l.available ?? 0))));
  const [qty, setQty] = useState<Record<number, string>>(() => Object.fromEntries(order.items.map((l) => [l.line, fmtQty(canSend(l))])));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const open = order.status === "open";
  const to = order.otherFirm ? `${order.toStore} (${order.toFirm})` : order.toStore;
  const rows = order.items.map((l) => { const n = parseQty(qty[l.line] ?? ""); return { ...l, n, bad: Number.isNaN(n) || n > canSend(l) }; });
  const sending = rows.reduce((a, r) => a + (r.n > 0 ? r.n : 0), 0), asked = sumQty(order.items);
  const fill = (f: (l: OpenedTransfer["items"][number]) => number) => setQty(Object.fromEntries(order.items.map((l) => [l.line, fmtQty(f(l))])));

  const send = async () => {
    if (lock.current) return;
    const bad = rows.find((r) => r.bad);
    if (bad) { toast.error(Number.isNaN(bad.n) ? `Check the quantity of ${bad.name}` : bad.n > bad.qty ? `${bad.name}: only ${fmtQty(Number(bad.qty))} ${bad.unit} was asked for` : `${bad.name}: only ${fmtQty(canSend(bad))} ${bad.unit} in stock`); return; }
    if (!(sending > 0)) { toast.error("Enter a quantity for at least one item"); return; }
    lock.current = true; setBusy(true);
    try {
      const r = await fulfilTransferOrder({ data: { ref: order.refNo, note, items: rows.map((l) => ({ line: l.line, qty: l.n })) } });
      toast.success(`${r.refNo}: ${r.count} ${r.count === 1 ? "item" : "items"} transferred to ${to}`);
      onBack();
    } catch (e) { toast.error(errText(e, "Transfer failed")); }
    finally { lock.current = false; setBusy(false); void refreshTransfers(qc); }
  };

  return (
    <section className={cn(card, "mx-auto max-w-4xl space-y-4")} aria-label={`Order ${order.refNo}`}>
      <div className="flex flex-wrap items-start gap-3">
        <Button size="icon-sm" variant="outline" aria-label="Back to waiting orders" onClick={onBack}><ArrowLeft /></Button>
        <div className="min-w-0 flex-1 space-y-0.5">
          <h2 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold text-foreground">{order.refNo} <StatusBadge s={order.status} /></h2>
          <RouteLine from={order.fromStore} to={to} />
          <p className="text-xs text-muted-foreground">Asked on {fmtDate(order.createdAt)}</p>
        </div>
        <Button data-pf={pf("stock_transfer", "Transfer print / PDF / WhatsApp")} size="sm" variant="outline" onClick={() => pc.preview(transferDoc({ id: order.id, refNo: order.refNo, status: order.status, createdAt: order.createdAt, from: order.fromStore, to, note: order.note, closeNote: order.closeNote, items: order.items }))}><Printer /> Print</Button>
      </div>
      {order.note ? <p className="rounded-lg bg-accent px-3 py-2 text-sm text-accent-foreground">Note: {order.note}</p> : null}

      {open ? (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-semibold tabular-nums text-foreground">Sending {fmtQty(sending)} of {fmtQty(asked)}</span>
            <span className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => fill(canSend)}>Send all in stock</Button><Button size="sm" variant="ghost" onClick={() => fill(() => 0)}>Set all to 0</Button></span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-success transition-[width]" style={{ width: `${asked ? Math.min(100, (sending / asked) * 100) : 0}%` }} /></div>
        </div>
      ) : null}

      <ul className="divide-y divide-border">
        {rows.map((l) => {
          const have = Math.max(0, Number(l.available ?? 0)), short = have < Number(l.qty);
          return (
            <li key={l.line} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
              <div className="min-w-0 flex-1 basis-52">
                <p className="text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{l.name}</p>
                <p className="text-xs tabular-nums text-muted-foreground">Asked <b className="text-foreground">{fmtQty(Number(l.qty))} {l.unit}</b>{open ? <> · <span className={short ? "font-semibold text-destructive" : ""}>{l.found === false ? "This item is not in your firm" : `In stock ${fmtQty(have)}`}</span></> : <> · Sent <b className="text-foreground">{fmtQty(Number(l.sent_qty))}</b></>}</p>
              </div>
              {open ? <span className="ml-auto"><QtyBox value={qty[l.line] ?? ""} onChange={(v) => setQty((x) => ({ ...x, [l.line]: v }))} label={l.name} unit={l.unit} max={canSend(l)} bad={l.bad} disabled={l.found === false} /></span> : null}
            </li>
          );
        })}
      </ul>

      {open ? (
        <div className="space-y-2">
          <input className={field} placeholder="Note for the other store (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} aria-label="Transfer note" />
          {sending > 0 && sending < asked ? <p className="text-xs text-muted-foreground">You are sending less than asked. The order closes; the other store can ask for the rest with one press.</p> : null}
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
            <Button data-pf={pf("stock_transfer", "Cancel / reject transfer order")} variant="outline" disabled={busy} onClick={() => askClose({ id: order.id, refNo: order.refNo, reject: true, done: onBack })}><Ban /> Reject</Button>
            <Button data-pf={pf("stock_transfer", "Fulfil transfer order")} disabled={busy} onClick={() => void send()}><ArrowRightLeft /> {busy ? "Sending…" : "Transfer stock"}</Button>
          </div>
        </div>
      ) : <p className="text-sm text-muted-foreground">This order is already closed{order.closeNote ? `: ${order.closeNote}` : ""}.</p>}
    </section>
  );
}
