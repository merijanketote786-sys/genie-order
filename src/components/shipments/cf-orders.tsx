// Every order sent to ConfirmFlow, with its answer, and a way to send the failed ones again.
import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, ListOrdered, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { rs } from "@/components/pos-subnav";
import { usePosAccess } from "@/components/pos-access";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { listConfirmFlowOrders, resendConfirmFlowOrder } from "@/lib/confirmflow-crm.functions";
import { pushSent } from "@/lib/confirmflow-overview";
import { cn } from "@/lib/utils";
import type { CfSender, CfState } from "./cf-area";
import { Chips, downloadCsv, Empty, errText, Failed, field, fmtTime, Loading, Pager, Row, SearchBox } from "./parts";

const SIZE = 25;
const label = (s: string) => (pushSent(s) ? "In ConfirmFlow" : s === "sending" ? "Sending" : s === "conflict" ? "Different order there" : s === "retry" ? "Not sent, try again" : "Not sent");
const Pill = ({ s }: { s: string }) => <span className={cn("inline-block rounded-full px-2 py-0.5 text-xs font-semibold", pushSent(s) ? "bg-success/15 text-success" : s === "sending" ? "bg-accent text-accent-foreground" : "bg-destructive/10 text-destructive")}>{label(s)}</span>;

export function CfOrders({ initial, sender }: { initial: CfState; sender: CfSender }) {
  const list = useServerFn(listConfirmFlowOrders), again = useServerFn(resendConfirmFlowOrder);
  const { can } = usePosAccess();
  const [state, setState] = useState<CfState>(initial);
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => setTerm(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => setPage(1), [term, state, from, to]);
  const filters = { search: term, state, from: from || undefined, to: to || undefined };
  const q = useQuery({ queryKey: ["confirmflow-crm", "orders", filters, page], queryFn: () => list({ data: { ...filters, page, pageSize: SIZE } }), placeholderData: keepPreviousData });
  const rows = q.data?.orders ?? [];
  const num = (r: any) => (r.order_number || r.external_id) as string;
  // A message from a timeout can stay on "sending"; after a minute it may be sent again (ConfirmFlow never makes it twice).
  const canResend = (r: any) => can("create_sale") && !pushSent(r.status) && (r.status !== "sending" || Date.now() - new Date(r.updated_at).getTime() > 60_000);

  async function resend(r: any) {
    setBusy(true);
    try {
      const x = await again({ data: { id: r.id } });
      if (x.ok) { toast.success(`${num(r)}: ${x.message}`); setOpen(null); }
      else if ("needs" in x) { setOpen(null); sender.ask(r.sale_id ? { saleId: r.sale_id } : { shipmentId: r.shipment_id }, num(r), x.needs); }
      else toast.error(`${num(r)}: ${x.error}`);
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); sender.refresh(); }
  }
  async function exportAll() {
    setBusy(true);
    try {
      const out: any[] = [];
      for (let p = 1; p <= 40; p++) { const r = await list({ data: { ...filters, page: p, pageSize: 500 } }); out.push(...r.orders); if (out.length >= r.total || !r.orders.length) break; }
      downloadCsv("confirmflow-orders", ["Order", "ConfirmFlow number", "State", "ConfirmFlow status", "Customer", "Phone", "City", "Address", "Total", "COD", "Courier", "Tracking", "Tries", "Message", "Sent"], out.map((r) => [num(r), r.confirmflow_order_id ?? "", label(r.status), r.confirmflow_status ?? "", r.payload?.customer_name ?? "", r.payload?.customer_phone ?? "", r.payload?.customer_city ?? "", r.payload?.customer_address ?? "", Number(r.payload?.order_total ?? 0), Number(r.payload?.cod_amount ?? 0), r.courier_name ?? "", r.tracking_number ?? "", r.attempts, r.message ?? "", fmtTime(r.created_at)]));
    } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1 basis-60"><SearchBox value={search} onChange={setSearch} placeholder="Order, customer, phone, city or tracking" /></div>
        <label className="min-w-32 flex-1 text-xs text-muted-foreground @2xl:max-w-40">From<input type="date" className={field} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="min-w-32 flex-1 text-xs text-muted-foreground @2xl:max-w-40">To<input type="date" className={field} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <Button variant="outline" disabled={busy || !q.data?.total} onClick={() => void exportAll()}><Download className="size-4" /> Excel file</Button>
      </div>
      <Chips label="State" value={state} onChange={setState} items={[{ id: "all", label: "All" }, { id: "sent", label: "In ConfirmFlow" }, { id: "problem", label: "Not sent" }, { id: "sending", label: "Sending" }]} />
      {q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : !q.data ? <Loading /> : !rows.length ? <Empty icon={ListOrdered} title={term || from || to || state !== "all" ? "No order matches" : "No order sent yet"}>Send bills from <b>Ready to send</b>, or with the Push button in Billing and Invoices.</Empty> : (
        <>
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">{rows.map((r) => (
            <li key={r.id}><button type="button" onClick={() => setOpen(r)} className="flex w-full cursor-pointer items-start gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted/50">
              <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><b>{num(r)}</b><Pill s={r.status} />{r.confirmflow_status ? <span className="text-xs text-muted-foreground">{r.confirmflow_status}</span> : null}</span>
                <span className="block [overflow-wrap:anywhere]">{r.payload?.customer_name} · {r.payload?.customer_city}</span>
                <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.payload?.customer_phone} · {fmtTime(r.created_at)}{r.confirmflow_order_id ? ` · ConfirmFlow #${r.confirmflow_order_id}` : ""}{r.tracking_number ? ` · ${r.courier_name ?? ""} ${r.tracking_number}` : ""}</span>
                {!pushSent(r.status) && r.message ? <span className="block text-xs text-destructive [overflow-wrap:anywhere]">{r.message}</span> : null}</span>
              <b className="shrink-0 tabular-nums">{rs(Number(r.payload?.cod_amount ?? 0))}</b>
            </button></li>))}</ul>
          <Pager page={page} pageSize={SIZE} total={q.data.total} onPage={setPage} />
        </>
      )}
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(null)}>
          <DialogContent className="max-h-[90dvh] w-[min(34rem,calc(100%-2rem))] overflow-y-auto">
            <DialogHeader><DialogTitle>{num(open)}</DialogTitle><DialogDescription>{label(open.status)}{open.confirmflow_status ? ` · ${open.confirmflow_status}` : ""}</DialogDescription></DialogHeader>
            {!pushSent(open.status) && open.message ? <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-2.5 text-sm text-destructive">{open.message}</p> : null}
            <div>
              <Row k="Customer" v={`${open.payload?.customer_name ?? ""}\n${open.payload?.customer_phone ?? ""}`} />
              <Row k="Address" v={`${open.payload?.customer_address ?? ""}, ${open.payload?.customer_city ?? ""}`} />
              <Row k="Total" v={rs(Number(open.payload?.order_total ?? 0))} />
              <Row k="COD" v={<b>{rs(Number(open.payload?.cod_amount ?? 0))}</b>} />
              {open.payload?.items?.length ? <Row k="Items" v={open.payload.items.map((i: any) => `${i.name} × ${i.qty}`).join("\n")} /> : null}
              {open.confirmflow_order_id ? <Row k="ConfirmFlow no." v={`#${open.confirmflow_order_id}`} /> : null}
              {open.tracking_number ? <Row k="Tracking" v={`${open.courier_name ?? ""} ${open.tracking_number}`.trim()} /> : null}
              <Row k="Sent as" v={open.external_id} />
              <Row k="First sent" v={fmtTime(open.created_at)} />
              <Row k="Last change" v={`${fmtTime(open.updated_at)} · ${open.attempts} ${open.attempts === 1 ? "try" : "tries"}`} />
            </div>
            {pushSent(open.status) ? <p className="text-xs text-muted-foreground">To change or cancel this order, open it in ConfirmFlow.</p> : canResend(open) ? <Button disabled={busy} onClick={() => void resend(open)}><RefreshCw className={cn("size-4", busy && "animate-spin")} /> {busy ? "Sending…" : "Send again"}</Button> : null}
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
