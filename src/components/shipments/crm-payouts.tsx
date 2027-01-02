// Money from couriers: which parcels are still unpaid, recording a payout (by hand, from the sheet, or asked from the courier), and old payouts.
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Banknote, CircleHelp, FileSpreadsheet, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PAY_OPTS, rs } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { checkCourierPayments, deletePayout, findByTracking, getPayout, listPayoutParcels, listPayouts, savePayout } from "@/lib/courier-crm.functions";
import { matchPayout, payoutTotals, pkDay, readPayoutSheet, type PayoutLine } from "@/lib/courier-crm";
import { pf } from "@/lib/plan-gate";
import { cn } from "@/lib/utils";
import { useCrm } from "./crm-context";
import { accountName, card, Chips, downloadCsv, Empty, errText, Failed, field, fmtDay, Loading, StatusPill } from "./parts";

type Parcel = { id: string; doc_number: string; tracking_number: string | null; status: string; courier_status: string | null; cod_amount: number | string; city: string; consignee_name: string; delivered_at: string | null; returned_at: string | null; settlement_id: string | null };
type Line = { cod: string; charge: string; tax: string };
const num = (v: string) => { const n = Number(String(v).replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };
const bad = (v: string) => v.trim() !== "" && !(Number(v.replace(/,/g, "")) >= 0);
const lineOf = (p: Parcel): Line => ({ cod: p.status === "delivered" ? String(Number(p.cod_amount)) : "0", charge: "0", tax: "0" });

export function CrmPayouts({ accountId }: { accountId?: string }) {
  const crm = useCrm();
  const [tab, setTab] = useState<"new" | "old">("new");
  const [acc, setAcc] = useState(accountId ?? "");
  const current = crm.accounts.find((a) => a.id === acc) ?? crm.accounts.find((a) => a.isActive) ?? crm.accounts[0];
  return (
    <div data-pf={pf("courier", "COD payouts")} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Chips label="COD payments" value={tab} onChange={setTab} items={[{ id: "new", label: "Not paid yet" }, { id: "old", label: "Payouts received" }]} />
        {tab === "new" && crm.accounts.length ? <select aria-label="Courier" className={`${field} max-w-60`} value={current?.id ?? ""} onChange={(e) => setAcc(e.target.value)}>{crm.accounts.map((a) => <option key={a.id} value={a.id}>{accountName(a)}</option>)}</select> : null}
      </div>
      {tab === "old" ? <OldPayouts /> : current ? <NewPayout key={current.id} accountId={current.id} courier={current.courier} name={accountName(current)} onSaved={() => setTab("old")} /> : <Empty icon={Banknote} title="No courier connected yet">Connect a courier first. Its delivered parcels then appear here until it pays you.</Empty>}
    </div>
  );
}

function NewPayout({ accountId, courier, name, onSaved }: { accountId: string; courier: string; name: string; onSaved: () => void }) {
  const crm = useCrm();
  const list = useServerFn(listPayoutParcels), find = useServerFn(findByTracking), save = useServerFn(savePayout), check = useServerFn(checkCourierPayments);
  const q = useQuery({ queryKey: ["crm", "unpaid", accountId], queryFn: () => list({ data: { accountId } }) });
  const [extra, setExtra] = useState<Parcel[]>([]);
  const [lines, setLines] = useState<Map<string, Line>>(new Map());
  const [notes, setNotes] = useState<{ unknown: PayoutLine[]; already: PayoutLine[]; odd: Parcel[]; columns: string } | null>(null);
  const [form, setForm] = useState({ reference: "", receivedOn: pkDay(Date.now()), method: "Bank", note: "", net: "" });
  const [charge, setCharge] = useState("");
  const [busy, setBusy] = useState("");
  const [onlyPicked, setOnlyPicked] = useState(false);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  // The same key is sent again after a slow answer, so one payout is never saved twice.
  const ref = useRef(crypto.randomUUID());
  const parcels = useMemo(() => { const own = (q.data ?? []) as Parcel[]; const ids = new Set(own.map((p) => p.id)); return [...own, ...extra.filter((p) => !ids.has(p.id))]; }, [q.data, extra]);
  const picked = parcels.filter((p) => lines.has(p.id));
  const totals = payoutTotals(picked.map((p) => { const l = lines.get(p.id)!; return { cod: num(l.cod), charge: num(l.charge), tax: num(l.tax) }; }));
  const invalid = picked.some((p) => { const l = lines.get(p.id)!; return bad(l.cod) || bad(l.charge) || bad(l.tax); });
  const net = form.net.trim() === "" ? totals.net : Number(form.net.replace(/,/g, ""));
  const diff = Math.round((net - totals.net) * 100) / 100;
  const due = parcels.filter((p) => p.status === "delivered").reduce((s, p) => s + Number(p.cod_amount), 0);
  const delivered = parcels.filter((p) => p.status === "delivered").length;
  const shown = onlyPicked ? picked : parcels;
  const all = parcels.length > 0 && picked.length === parcels.length;
  const set = (id: string, patch: Partial<Line>) => setLines((m) => { const n = new Map(m); const p = parcels.find((x) => x.id === id)!; n.set(id, { ...(n.get(id) ?? lineOf(p)), ...patch }); return n; });
  const toggle = (p: Parcel) => setLines((m) => { const n = new Map(m); if (!n.delete(p.id)) n.set(p.id, lineOf(p)); return n; });

  async function readSheet(file: File) {
    if (file.size > 10_000_000) { toast.error("The file is too large (10 MB at most)"); return; }
    setBusy("Reading the sheet…");
    try {
      const X = await import("xlsx");
      const book = X.read(await file.arrayBuffer(), { type: "array" });
      let best = readPayoutSheet([]);
      for (const n of book.SheetNames) { const r = readPayoutSheet(X.utils.sheet_to_json(book.Sheets[n]!, { header: 1, raw: true, defval: "" }) as unknown[][]); if (r.lines.length > best.lines.length) best = r; else if (!best.lines.length && r.error) best = r; }
      if (best.error || !best.lines.length) throw new Error(best.error ?? "No tracking numbers found in this file");
      if (best.lines.length > 3000) throw new Error("This sheet has more than 3000 parcels. Split it into smaller files.");
      const ours = (await find({ data: { accountId, trackings: best.lines.map((l) => l.tracking) } })) as Parcel[];
      const m = matchPayout(best.lines, ours);
      const byId = new Map(ours.map((p) => [p.id, p]));
      const fit = m.matched.filter((x) => ["delivered", "returned"].includes(x.parcel.status));
      setExtra(fit.map((x) => byId.get(x.parcel.id)!));
      setLines(new Map(fit.map((x) => [x.parcel.id, { cod: String(x.cod), charge: String(x.charge), tax: String(x.tax) }])));
      setNotes({ unknown: m.unknown, already: m.already, odd: m.matched.filter((x) => !fit.includes(x)).map((x) => byId.get(x.parcel.id)!), columns: Object.entries(best.columns).filter(([, v]) => v?.length).map(([k, v]) => `${{ tracking: "tracking", cod: "COD", charge: "charges", tax: "tax" }[k as "cod"]}: ${v!.join(" + ")}`).join(" · ") });
      setOnlyPicked(true);
      setForm((f) => ({ ...f, net: "", reference: f.reference || file.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 80) }));
      toast.success(`${fit.length} of ${best.lines.length} parcels found`);
    } catch (e) { toast.error(errText(e, "This file could not be read")); } finally { setBusy(""); }
  }

  async function askCourier() {
    const ids = parcels.slice(0, 200).map((p) => p.id);
    const next = new Map(lines); let paid = 0;
    stop.current = false;
    try {
      for (let i = 0; i < ids.length && !stop.current; i += 5) {
        setBusy(`Asking ${name}… ${i} of ${ids.length}`);
        for (const r of await check({ data: { accountId, ids: ids.slice(i, i + 5) } })) if (r.info?.paid) { paid++; next.set(r.id, { cod: String(r.info.cod ?? lineOf(parcels.find((p) => p.id === r.id)!).cod), charge: String(r.info.charges ?? 0), tax: String(r.info.tax ?? 0) }); }
      }
      if (paid) { setLines(next); setOnlyPicked(true); toast.success(`${name} shows ${paid} parcel${paid === 1 ? "" : "s"} as paid. Check them, then save.`); } else toast.info(`${name} shows no new payment for these parcels`);
    } catch (e) { toast.error(errText(e)); } finally { setBusy(""); }
  }

  async function submit() {
    setBusy("Saving…");
    try {
      await save({ data: { clientRef: ref.current, accountId, reference: form.reference, receivedOn: form.receivedOn, method: form.method, note: form.note, netReceived: net, lines: picked.map((p) => { const l = lines.get(p.id)!; return { id: p.id, cod: num(l.cod), charge: num(l.charge), tax: num(l.tax) }; }) } });
      toast.success("Payout saved"); crm.refresh(); onSaved();
    } catch (e) { toast.error(errText(e)); setBusy(""); }
  }

  if (!q.data) return q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : <Loading />;
  const canAsk = !["manual", "custom"].includes(courier);
  const small = "h-10 w-20 rounded-lg border border-border bg-background px-2 text-right text-base tabular-nums outline-none focus:border-primary sm:h-9 sm:text-sm";
  return (
    <div className="grid items-start gap-3 @5xl:grid-cols-[1fr_20rem]">
      <div className="min-w-0 space-y-3">
        <section className={card}>
          <p className="text-sm"><b>{name}</b> still has to pay <b className="tabular-nums">{rs(due)}</b> for {delivered} delivered parcel{delivered === 1 ? "" : "s"}.</p>
          <p className="mt-1 text-xs text-muted-foreground">Upload the payment sheet from the courier, ask the courier, or tick the parcels yourself.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!!busy} asChild><label className="cursor-pointer"><FileSpreadsheet className="size-4" /> Upload payment sheet<input type="file" className="sr-only" accept=".xlsx,.xls,.csv" disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void readSheet(f); }} /></label></Button>
            {canAsk ? <Button size="sm" variant="outline" disabled={!!busy || !parcels.length} onClick={() => void askCourier()}><RefreshCw className={cn("size-4", busy.startsWith("Asking") && "animate-spin")} /> Ask {name}</Button> : null}
            {busy ? <span className="self-center text-xs text-muted-foreground" role="status">{busy}</span> : null}
          </div>
          {notes ? <div className="mt-3 space-y-1 rounded-lg bg-muted p-2.5 text-xs">
            <p>Columns used: {notes.columns}</p>
            {notes.unknown.length ? <p><b className="text-destructive">{notes.unknown.length} not found here:</b> {notes.unknown.slice(0, 12).map((l) => l.tracking).join(", ")}{notes.unknown.length > 12 ? "…" : ""}</p> : null}
            {notes.already.length ? <p><b className="text-destructive">{notes.already.length} already in an earlier payout:</b> {notes.already.slice(0, 12).map((l) => l.tracking).join(", ")}{notes.already.length > 12 ? "…" : ""}</p> : null}
            {notes.odd.length ? <p><b className="text-destructive">{notes.odd.length} not finished here yet:</b> {notes.odd.slice(0, 12).map((p) => `${p.doc_number} (${p.status.replace(/_/g, " ")})`).join(", ")}{notes.odd.length > 12 ? "…" : ""}. Update their tracking, then upload the sheet again.</p> : null}
            {!notes.unknown.length && !notes.already.length && !notes.odd.length ? <p>Every parcel of the sheet was found.</p> : null}
          </div> : null}
        </section>
        {!parcels.length ? <Empty icon={Banknote} title="Nothing to be paid">Delivered and returned parcels of {name} appear here until they are in a payout.</Empty> : (
          <section className="rounded-xl border border-border bg-card" aria-label="Parcels to be paid">
            <div className="flex flex-wrap items-center gap-3 border-b border-border px-3 py-2 text-xs text-muted-foreground">
              <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={all} onChange={() => setLines(all ? new Map() : new Map(parcels.map((p) => [p.id, lines.get(p.id) ?? lineOf(p)])))} />All {parcels.length}</label>
              <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={onlyPicked} onChange={(e) => setOnlyPicked(e.target.checked)} />Only chosen</label>
              {picked.length ? <span className="ml-auto flex items-center gap-1.5">Charge for each<input className={small} inputMode="decimal" aria-label="Charge for each chosen parcel" value={charge} onChange={(e) => setCharge(e.target.value)} /><Button size="sm" variant="outline" disabled={!charge || bad(charge)} onClick={() => setLines((m) => new Map([...m].map(([k, l]) => [k, { ...l, charge: String(num(charge)) }])))}>Fill</Button></span> : null}
            </div>
            <ul className="max-h-[32rem] overflow-y-auto">{shown.slice(0, 500).map((p) => { const l = lines.get(p.id); const short = l && p.status === "delivered" ? Number(p.cod_amount) - num(l.cod) : 0; return (
              <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-2 text-sm last:border-0">
                <input type="checkbox" className="size-4" aria-label={`Choose ${p.doc_number}`} checked={!!l} onChange={() => toggle(p)} />
                <div className="min-w-0 flex-1 basis-40"><div className="flex flex-wrap items-center gap-1.5"><button type="button" className="cursor-pointer font-semibold hover:underline" onClick={() => crm.open(p.id)}>{p.doc_number}</button><StatusPill r={p} /></div><div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{p.tracking_number ?? "no tracking"} · {p.consignee_name} · {fmtDay(p.delivered_at ?? p.returned_at)}</div>{short > 0.01 ? <div className="text-xs text-destructive">{rs(short)} less than the COD</div> : null}</div>
                {l ? <div className="flex gap-1.5">{([["cod", "COD"], ["charge", "Charges"], ["tax", "Tax"]] as const).map(([k, t]) => <label key={k} className="text-[11px] text-muted-foreground">{t}<input className={cn(small, "block", bad(l[k]) && "border-destructive")} inputMode="decimal" value={l[k]} onChange={(e) => set(p.id, { [k]: e.target.value })} /></label>)}</div> : <b className="tabular-nums">{rs(p.status === "delivered" ? Number(p.cod_amount) : 0)}</b>}
              </li>); })}</ul>
            {shown.length > 500 ? <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">The first 500 are shown. All {shown.length} are counted.</p> : null}
          </section>
        )}
      </div>
      <form className={cn(card, "space-y-2 @5xl:sticky @5xl:top-2")} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <h3 className="text-sm font-bold text-foreground">Record the payout</h3>
        <dl className="text-sm">{([["Parcels", String(picked.length)], ["COD", rs(totals.cod)], ["Courier charges", `− ${rs(totals.charge)}`], ["Tax", `− ${rs(totals.tax)}`]] as const).map(([k, v]) => <div key={k} className="flex justify-between py-0.5"><dt className="text-muted-foreground">{k}</dt><dd className="tabular-nums">{v}</dd></div>)}<div className="flex justify-between border-t border-border py-1 font-bold"><dt>Should arrive</dt><dd className="tabular-nums">{rs(totals.net)}</dd></div></dl>
        <label className="block text-xs text-muted-foreground">Amount you really received<input className={field} inputMode="decimal" placeholder={String(totals.net)} value={form.net} onChange={(e) => setForm({ ...form, net: e.target.value })} /></label>
        {picked.length && Number.isFinite(diff) && Math.abs(diff) > 0.009 ? <p className="text-xs font-semibold text-destructive">{diff < 0 ? `${rs(-diff)} less than it should be` : `${rs(diff)} more than it should be`}</p> : null}
        <div className="grid grid-cols-2 gap-2"><label className="min-w-0 text-xs text-muted-foreground">Date<input type="date" required className={field} value={form.receivedOn} onChange={(e) => setForm({ ...form, receivedOn: e.target.value })} /></label><label className="min-w-0 text-xs text-muted-foreground">Received in<select className={field} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>{PAY_OPTS.map((p) => <option key={p}>{p}</option>)}</select></label></div>
        <label className="block text-xs text-muted-foreground">Invoice or reference number<input className={field} maxLength={80} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></label>
        <label className="block text-xs text-muted-foreground">Note<input className={field} maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
        <Button type="submit" className="w-full" disabled={!picked.length || !!busy || invalid || !Number.isFinite(net) || !form.receivedOn}>{busy === "Saving…" ? busy : `Save payout${picked.length ? ` of ${rs(net)}` : ""}`}</Button>
        <p className="flex gap-1.5 text-[11px] leading-4 text-muted-foreground"><CircleHelp className="mt-0.5 size-3 shrink-0" />This only marks the parcels as paid by the courier. It does not change accounts or customer balances: receive the customer's payment on the invoice as usual.</p>
      </form>
    </div>
  );
}

function OldPayouts() {
  const crm = useCrm();
  const list = useServerFn(listPayouts), get = useServerFn(getPayout), del = useServerFn(deletePayout);
  const q = useQuery({ queryKey: ["crm", "payouts"], queryFn: () => list() });
  const [open, setOpen] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const det = useQuery({ queryKey: ["crm", "payout", open?.id], queryFn: () => get({ data: { id: open.id } }), enabled: !!open });
  if (!q.data) return q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : <Loading />;
  const name = (p: any) => accountName(crm.accounts.find((a) => a.id === p.account_id), p.courier);
  const rows = (det.data ?? []) as any[];
  return (
    <>
      {!q.data.rows.length ? <Empty icon={Banknote} title="No payout recorded yet">When a courier sends your COD money, record it under “Not paid yet”.</Empty> : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">{(q.data.rows as any[]).map((p) => { const diff = Number(p.net_received) - Number(p.net_expected); return (
          <li key={p.id}><button type="button" onClick={() => setOpen(p)} className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted/50"><span className="min-w-0 flex-1"><b className="block">{name(p)} · {fmtDay(p.received_on)}</b><span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{p.parcels} parcels{p.reference ? ` · ${p.reference}` : ""}{p.method ? ` · ${p.method}` : ""}</span>{Math.abs(diff) > 0.009 ? <span className="block text-xs text-destructive">{diff < 0 ? `${rs(-diff)} short` : `${rs(diff)} extra`}</span> : null}</span><b className="tabular-nums">{rs(Number(p.net_received))}</b></button></li>); })}
          {q.data.more ? <li className="px-3 py-2 text-xs text-muted-foreground">Only the newest 300 are listed.</li> : null}</ul>)}
      {open ? (
        <Dialog open onOpenChange={(o) => !o && !busy && setOpen(null)}>
          <DialogContent className="max-h-[90dvh] w-[min(42rem,calc(100%-2rem))] overflow-y-auto">
            <DialogHeader><DialogTitle>{name(open)} payout, {fmtDay(open.received_on)}</DialogTitle><DialogDescription>{[open.reference, open.method, open.note].filter(Boolean).join(" · ") || "No reference"}</DialogDescription></DialogHeader>
            <div className="grid grid-cols-2 gap-x-4 text-sm sm:grid-cols-4">{([["COD", open.cod_total], ["Charges", open.charge_total], ["Tax", open.tax_total], ["Received", open.net_received]] as const).map(([k, v]) => <div key={k}><div className="text-xs text-muted-foreground">{k}</div><b className="tabular-nums">{rs(Number(v))}</b></div>)}</div>
            {det.isError ? <Failed error={det.error} retry={() => void det.refetch()} /> : !det.data ? <Loading /> : <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border text-sm">{rows.map((r) => <li key={r.id} className="flex items-center gap-3 px-3 py-1.5"><span className="min-w-0 flex-1"><b>{r.doc_number}</b> <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.tracking_number ?? "no tracking"} · {r.consignee_name}</span></span><span className="text-right text-xs tabular-nums text-muted-foreground">{rs(Number(r.cod_received ?? 0))}<br />− {rs(Number(r.courier_charge ?? 0) + Number(r.courier_tax ?? 0))}</span></li>)}</ul>}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={!rows.length} onClick={() => downloadCsv("payout", ["Order", "Tracking", "Customer", "Status", "COD", "COD received", "Charges", "Tax"], rows.map((r) => [r.doc_number, r.tracking_number ?? "", r.consignee_name, r.status, Number(r.cod_amount), Number(r.cod_received ?? 0), Number(r.courier_charge ?? 0), Number(r.courier_tax ?? 0)]))}><FileSpreadsheet className="size-4" /> Excel file</Button>
              {crm.isAdmin ? <Button variant="outline" className="text-destructive" disabled={busy} onClick={() => { if (!window.confirm("Remove this payout? Its parcels become unpaid again.")) return; setBusy(true); del({ data: { id: open.id } }).then((r) => { toast.success(`Payout removed. ${r.parcels} parcels are unpaid again.`); setOpen(null); crm.refresh(); }).catch((e) => toast.error(errText(e))).finally(() => setBusy(false)); }}><Trash2 className="size-4" /> Remove payout</Button> : null}
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
