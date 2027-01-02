// Parcels coming back: see them, and scan them in when they reach the shop.
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PackageCheck, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { ScanButton } from "@/components/barcode-scanner";
import { rs } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import { listReturns, receiveReturn } from "@/lib/courier-crm.functions";
import { pf } from "@/lib/plan-gate";
import { useCrm } from "./crm-context";
import { accountName, card, Chips, daysAgo, Empty, errText, Failed, field, fmtTime, Loading, StatusPill } from "./parts";

export function CrmReturns() {
  const crm = useCrm();
  const list = useServerFn(listReturns), receive = useServerFn(receiveReturn);
  const [tab, setTab] = useState<"open" | "done">("open");
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<{ ok: boolean; text: string }[]>([]);
  const box = useRef<HTMLInputElement>(null);
  const q = useQuery({ queryKey: ["crm", "returns", tab], queryFn: () => list({ data: { received: tab === "done" } }) });

  async function take(x: { id: string } | { code: string }) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await receive({ data: { ...x, note } });
      const text = r.already ? `${r.doc} (${r.name}) was already received` : `${r.doc} (${r.name}) received`;
      setLog((l) => [{ ok: !r.already, text }, ...l].slice(0, 8));
      if (r.already) toast.info(text); else toast.success(text);
      setCode("");
      crm.refresh();
    } catch (e) { const text = errText(e); setLog((l) => [{ ok: false, text }, ...l].slice(0, 8)); toast.error(text); }
    finally { setBusy(false); setTimeout(() => { box.current?.focus(); box.current?.select(); }, 0); }
  }

  return (
    <div data-pf={pf("courier", "Courier returns")} className="space-y-3">
      <section className={card} aria-label="Receive a return">
        <h3 className="text-sm font-bold text-foreground">Receive returned parcels</h3>
        <p className="text-xs text-muted-foreground">Scan the tracking number of each parcel that came back. Stock does not change here: make the sale return from the invoice.</p>
        <form className="mt-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim().length >= 3) void take({ code: code.trim() }); }}>
          <div className="flex min-w-56 flex-1 gap-2"><input ref={box} className={field} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Tracking or invoice number" aria-label="Tracking or invoice number" autoComplete="off" /><ScanButton onCode={(c) => void take({ code: c })} /></div>
          <input className={`${field} @2xl:w-56`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Note, e.g. box is damaged" aria-label="Note" />
          <Button type="submit" disabled={busy || code.trim().length < 3}>{busy ? "Saving…" : "Receive"}</Button>
        </form>
        {log.length ? <ul className="mt-2 space-y-0.5 text-xs" role="status">{log.map((l, i) => <li key={i} className={l.ok ? "" : "text-destructive"}>{l.text}</li>)}</ul> : null}
      </section>
      <Chips label="Returns" value={tab} onChange={setTab} items={[{ id: "open", label: "Not received yet", count: tab === "open" ? q.data?.rows.length : undefined }, { id: "done", label: "Received" }]} />
      {q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : !q.data ? <Loading /> : !q.data.rows.length ? <Empty icon={tab === "open" ? PackageCheck : Undo2} title={tab === "open" ? "No returns to receive" : "No return received yet"} /> : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">{(q.data.rows as any[]).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-sm">
            <div className="min-w-0 flex-1 basis-56"><div className="flex flex-wrap items-center gap-2"><button type="button" className="cursor-pointer font-bold hover:underline" onClick={() => crm.open(r.id)}>{r.doc_number}</button><StatusPill r={r} /></div><div className="[overflow-wrap:anywhere]">{r.consignee_name} · {r.city}</div><div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{accountName(crm.accounts.find((a) => a.id === r.account_id), r.courier)} · {r.tracking_number ?? "no tracking"} · {tab === "done" ? `received ${fmtTime(r.return_received_at)}${r.return_note ? ` · ${r.return_note}` : ""}` : r.status === "returned" ? `courier says returned ${daysAgo(r.returned_at)}${daysAgo(r.returned_at) === "today" ? "" : " ago"}` : "on its way back"}</div></div>
            <b className="tabular-nums">{rs(Number(r.cod_amount))}</b>
            {tab === "open" ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void take({ id: r.id })}>Received</Button> : null}
          </li>))}
          {q.data.more ? <li className="px-3 py-2 text-xs text-muted-foreground">Only the newest 300 are listed.</li> : null}
        </ul>
      )}
    </div>
  );
}
