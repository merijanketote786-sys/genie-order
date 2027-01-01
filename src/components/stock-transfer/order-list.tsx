// Orders: every transfer order with its history, filters, export and follow-up actions.
import { useMemo, useState } from "react";
import { ChevronDown, ClipboardList, Copy, Download, MessageCircle, Pencil, Printer, Repeat2, Search, Send, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { usePlanOn } from "@/components/plan-gate";
import type { usePrintCenter } from "@/components/print-center";
import { Button } from "@/components/ui/button";
import { pf } from "@/lib/plan-gate";
import { boardOrders, filterOrders, fmtQty, ordersCsv, shortLines, sumQty, type BoardOrder, type OrderFilter, type StatusFilter } from "@/lib/transfer-board";
import { transferDoc, transferShareText } from "@/lib/transfer-doc";
import type { TransferRequest } from "@/lib/transfer-orders.functions";
import { cn } from "@/lib/utils";
import { openWhatsApp } from "@/lib/whatsapp-open";
import type { Seed } from "./new-transfer";
import { card, copyText, Empty, field, fmtDate, RouteLine, StatusBadge, type CloseAsk, type DocInput } from "./parts";

const TABS: [StatusFilter, string][] = [["all", "All"], ["open", "Waiting"], ["completed", "Transferred"], ["closed", "Cancelled"]];

export function OrderList({ orders, loading, failed, retry, capped, filter, setFilter, pc, askClose, onEdit, onSeed, onSend }: {
  orders: ReturnType<typeof boardOrders>; loading: boolean; failed: boolean; retry: () => void; /** The database gives the latest 100 only. */ capped: boolean;
  filter: OrderFilter; setFilter: (f: OrderFilter) => void; pc: ReturnType<typeof usePrintCenter>; askClose: (a: CloseAsk) => void;
  onEdit: (o: TransferRequest) => void; onSeed: (s: Seed) => void; onSend: (ref: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = useMemo(() => filterOrders(orders, filter), [orders, filter]);
  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob(["\ufeff" + ordersCsv(rows)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = `stock-transfers-${new Date().toLocaleDateString("en-CA")}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast.success(`${rows.length} ${rows.length === 1 ? "order" : "orders"} exported`);
  };
  return (
    <div className="min-w-0 space-y-3">
      <div className={cn(card, "space-y-2")}>
        <div className="flex flex-wrap gap-2">
          <label className="flex h-11 min-w-0 flex-1 basis-56 items-center gap-2 rounded-lg border border-border bg-background px-3 focus-within:border-primary">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input className="min-w-0 flex-1 bg-transparent text-base text-foreground shadow-none! outline-none sm:text-sm" placeholder="Reference, store or item" aria-label="Search orders" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} onKeyDown={(e) => { if (e.key === "Escape" && filter.q) { e.stopPropagation(); setFilter({ ...filter, q: "" }); } }} />
            {filter.q ? <button type="button" onClick={() => setFilter({ ...filter, q: "" })} aria-label="Clear search" className="-mr-2 grid size-9 shrink-0 cursor-pointer place-items-center text-muted-foreground"><X className="size-4" /></button> : null}
          </label>
          <select className={cn(field, "w-auto cursor-pointer")} value={filter.days} onChange={(e) => setFilter({ ...filter, days: Number(e.target.value) })} aria-label="Period">
            <option value={0}>Any time</option><option value={1}>Last 24 hours</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option>
          </select>
          <Button data-pf={pf("stock_transfer", "Transfer history export")} variant="outline" disabled={!rows.length} onClick={exportCsv}><Download /> Excel</Button>
        </div>
        <div className="flex max-w-full gap-1 overflow-x-auto rounded-lg border border-border p-1 @xl:w-fit" role="group" aria-label="Status">
          {TABS.map(([id, label]) => <button key={id} type="button" aria-pressed={filter.status === id} onClick={() => setFilter({ ...filter, status: id })} className={cn("h-9 shrink-0 flex-1 cursor-pointer rounded-md px-3 text-xs font-semibold", filter.status === id ? "bg-sidebar text-sidebar-foreground" : "text-muted-foreground hover:text-foreground")}>{label}</button>)}
        </div>
      </div>

      {loading ? <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="h-20 animate-pulse rounded-xl bg-muted" />)}</div>
        : failed ? <Empty icon={<X />} title="Orders did not load"><Button size="sm" variant="outline" onClick={retry}>Try again</Button></Empty>
        : !rows.length ? <Empty icon={<ClipboardList />} title={orders.length ? "No order matches" : "No transfer orders yet"}>{orders.length ? <Button size="sm" variant="outline" onClick={() => setFilter({ q: "", status: "all", days: 0 })}>Show all orders</Button> : "Every transfer you make is kept here with its items and dates."}</Empty>
        : <ul className="space-y-2">{rows.map((o) => <OrderCard key={o.id} o={o} open={openId === o.id} toggle={() => setOpenId(openId === o.id ? null : o.id)} pc={pc} askClose={askClose} onEdit={onEdit} onSeed={onSeed} onSend={onSend} />)}</ul>}
      {capped && !loading ? <p className="text-center text-xs text-muted-foreground">Only the latest 100 orders are listed. Older ones are safe; their stock movements are in Inventory history.</p> : null}
    </div>
  );
}

function OrderCard({ o, open, toggle, pc, askClose, onEdit, onSeed, onSend }: {
  o: BoardOrder; open: boolean; toggle: () => void; pc: ReturnType<typeof usePrintCenter>; askClose: (a: CloseAsk) => void;
  onEdit: (o: TransferRequest) => void; onSeed: (s: Seed) => void; onSend: (ref: string) => void;
}) {
  const fulfilOn = usePlanOn()("stock_transfer", "Fulfil transfer order");
  const done = o.status === "completed", items = o.items ?? [];
  const asked = sumQty(items), sent = items.reduce((a, i) => a + Number(i.sent_qty), 0);
  const rest = done ? shortLines(items) : [];
  const doc: DocInput | null = o.refNo && o.items ? { id: o.id, refNo: o.refNo, status: o.status, createdAt: o.createdAt, from: o.from, to: o.to, note: o.note, closeNote: o.closeNote, items } : null;
  const stores = { from: o.fromStoreId ?? undefined, to: o.toStoreId ?? undefined };
  const share = pf("stock_transfer", "Transfer print / PDF / WhatsApp");
  const steps = [
    { label: "Requested", at: o.createdAt, tone: "bg-sidebar" },
    ...(o.editedAt ? [{ label: "Edited", at: o.editedAt, tone: "bg-warning" }] : []),
    o.status === "open" ? { label: "Waiting for the sender", at: null, tone: "bg-muted-foreground/40" }
      : { label: done ? (rest.length ? "Transferred, short" : "Transferred") : o.status === "rejected" ? "Rejected" : "Cancelled", at: o.closedAt, tone: done ? "bg-success" : "bg-destructive" },
  ];
  return (
    <li className={cn("rounded-xl border bg-card", open ? "border-primary" : "border-border")}>
      <button type="button" aria-expanded={open} onClick={toggle} className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30 sm:px-4">
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex flex-wrap items-center gap-2"><b className="font-display text-sm font-bold text-foreground">{o.refNo ?? "Reference hidden"}</b><StatusBadge s={o.status} edited={!!o.editedAt} />{rest.length ? <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">Short</span> : null}</span>
          <RouteLine from={o.from} to={o.to} />
          <span className="block text-xs tabular-nums text-muted-foreground">{fmtDate(o.createdAt)} · {o.itemCount} {o.itemCount === 1 ? "item" : "items"}{items.length ? ` · ${done ? `${fmtQty(sent)} of ${fmtQty(asked)} sent` : `total ${fmtQty(asked)}`}` : ""}</span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <div className="space-y-3 border-t border-border p-3 sm:px-4">
          <ol className="flex flex-wrap gap-x-6 gap-y-2" aria-label="History of this order">
            {steps.map((s) => <li key={s.label} className="flex items-start gap-2 text-xs"><span aria-hidden className={cn("mt-1 size-2.5 shrink-0 rounded-full", s.tone)} /><span><b className="block text-foreground">{s.label}</b><span className="text-muted-foreground">{s.at ? fmtDate(s.at) : "No stock has moved"}</span></span></li>)}
          </ol>
          {o.items ? (
            <table className="w-full text-sm">
              <thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-1.5 font-medium">Item</th><th className="py-1.5 text-right font-medium">Asked</th>{done ? <th className="py-1.5 pl-3 text-right font-medium">Sent</th> : null}</tr></thead>
              <tbody>{items.map((l) => <tr key={l.line} className="border-b border-border last:border-0"><td className="py-2 pr-2 text-foreground [overflow-wrap:anywhere]">{l.name}</td><td className="whitespace-nowrap py-2 text-right tabular-nums text-muted-foreground">{fmtQty(Number(l.qty))} {l.unit}</td>{done ? <td className={cn("whitespace-nowrap py-2 pl-3 text-right font-semibold tabular-nums", Number(l.sent_qty) < Number(l.qty) ? "text-destructive" : "text-foreground")}>{fmtQty(Number(l.sent_qty))}</td> : null}</tr>)}</tbody>
            </table>
          ) : o.status === "open" ? <p className="text-sm text-muted-foreground">Open it in Send with the reference number to see the items.</p>
            : o.refNo ? <Button size="sm" variant="outline" onClick={() => onSend(o.refNo!)}>Show items</Button> : null}
          {o.note ? <p className="text-sm text-muted-foreground">Note: <span className="text-foreground">{o.note}</span></p> : null}
          {o.closeNote ? <p className="text-sm text-muted-foreground">Remarks: <span className="text-foreground">{o.closeNote}</span></p> : null}
          <div className="flex flex-wrap gap-1.5">
            {o.status === "open" && o.side === "inside" && o.refNo && fulfilOn ? <Button data-pf={pf("stock_transfer", "Fulfil transfer order")} size="sm" onClick={() => onSend(o.refNo!)}><Send /> Send stock</Button> : null}
            {rest.length && o.request ? <Button size="sm" onClick={() => onSeed({ ...stores, note: `Rest of ${o.refNo}`, items: rest.map((r) => ({ ...r, qty: fmtQty(r.qty) })) })}><Repeat2 /> Ask for the rest</Button> : null}
            {o.status === "open" && o.request ? <Button data-pf={pf("stock_transfer", "Edit open transfer order")} size="sm" variant="outline" onClick={() => onEdit(o.request!)}><Pencil /> Edit</Button> : null}
            {doc ? <><Button data-pf={share} size="sm" variant="outline" onClick={() => openWhatsApp(null, transferShareText(doc))}><MessageCircle /> WhatsApp</Button><Button data-pf={share} size="sm" variant="outline" onClick={() => pc.preview(transferDoc(doc))}><Printer /> Print</Button></> : null}
            {o.status === "open" && o.refNo ? <Button size="sm" variant="outline" onClick={() => void copyText(o.refNo!)}><Copy /> Copy reference</Button> : null}
            {o.status !== "open" && o.request ? <Button size="sm" variant="outline" onClick={() => onSeed({ ...stores, items: items.map((i) => ({ id: i.product_id, name: i.name, unit: i.unit, qty: fmtQty(Number(i.qty)) })) })}><Repeat2 /> Repeat</Button> : null}
            {done && o.side === "inside" && o.request ? <Button size="sm" variant="outline" onClick={() => onSeed({ from: stores.to, to: stores.from, note: `Return of ${o.refNo}`, items: items.filter((i) => Number(i.sent_qty) > 0).map((i) => ({ id: i.product_id, name: i.name, unit: i.unit, qty: fmtQty(Number(i.sent_qty)) })) })}><Undo2 /> Send back</Button> : null}
            {o.status === "open" && o.request ? <Button data-pf={pf("stock_transfer", "Cancel / reject transfer order")} size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => askClose({ id: o.id, refNo: o.refNo!, reject: false })}><X /> Cancel</Button> : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}
