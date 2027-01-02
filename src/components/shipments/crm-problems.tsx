// Parcels that need a person: call the customer, tell the courier what to do, set a reminder.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, MessageCircle, Phone } from "lucide-react";
import { toast } from "sonner";
import { rs } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { bookShipmentNow } from "@/lib/courier.functions";
import { adviseCourier, listFollowUps } from "@/lib/courier-crm.functions";
import { STUCK_DAYS } from "@/lib/courier-crm";
import { pf } from "@/lib/plan-gate";
import { openWhatsApp } from "@/lib/whatsapp-open";
import { useCrm } from "./crm-context";
import { FollowUpForm } from "./follow-up-form";
import { accountName, Chips, daysAgo, Empty, errText, Failed, field, fmtDay, Loading, StatusPill } from "./parts";

const KINDS = { uncertain: "Booking not sure", failed: "Booking failed", decision: "Courier is waiting", attempted: "Not delivered", stuck: "No news" } as const;
type Kind = keyof typeof KINDS | "due" | "all";
const HELP: Record<Kind, string> = {
  all: "Work from the top: reminders first, then the parcels that wait longest.",
  uncertain: "The courier did not answer clearly. Look on its portal before booking again.",
  failed: "Correct the address or city, then book again.",
  decision: "The courier is holding these. Ask the customer, then tell the courier to deliver again or send it back.",
  attempted: "Call the customer so the next try works.",
  stuck: `No change for more than ${STUCK_DAYS} days. Ask the courier.`,
  due: "Parcels you wanted to be reminded of today.",
};

export function CrmProblems() {
  const crm = useCrm();
  const list = useServerFn(listFollowUps), book = useServerFn(bookShipmentNow);
  const q = useQuery({ queryKey: ["crm", "problems"], queryFn: () => list() });
  const [kind, setKind] = useState<Kind>("all");
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [advise, setAdvise] = useState<any | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!q.data) return q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : <Loading />;
  const all = q.data as any[];
  const n = (k: Kind) => all.filter((r) => k === "all" || (k === "due" ? r.due : r.kind === k)).length;
  const rows = all.filter((r) => kind === "all" || (kind === "due" ? r.due : r.kind === kind));
  const retry = async (r: any) => { setBusy(r.id); try { await book({ data: { id: r.id } }); toast.success(`${r.doc_number} booked`); } catch (e) { toast.error(errText(e)); } finally { setBusy(null); crm.refresh(); } };

  return (
    <div data-pf={pf("courier", "Delivery follow-up")} className="space-y-3">
      <Chips label="Problem" value={kind} onChange={setKind} items={(["all", "due", ...Object.keys(KINDS)] as Kind[]).filter((k) => k === "all" || k === kind || n(k)).map((k) => ({ id: k, label: k === "all" ? "All" : k === "due" ? "Reminders" : KINDS[k], count: n(k) }))} />
      <p className="text-xs text-muted-foreground">{HELP[kind]}</p>
      {!rows.length ? <Empty icon={CheckCircle2} title="No problem parcels">Parcels appear here when a booking fails, a delivery does not work, or the courier goes quiet.</Empty> : (
        <ul className="grid gap-2 @5xl:grid-cols-2">{rows.map((r) => {
          const acc = crm.accounts.find((a) => a.id === r.account_id), who = accountName(acc, r.courier);
          const withCourier = !!r.tracking_number;
          return (
            <li key={r.id} className="min-w-0 rounded-xl border border-border bg-card p-3">
              <div className="flex flex-wrap items-center gap-2"><button type="button" className="cursor-pointer font-bold hover:underline" onClick={() => crm.open(r.id)}>{r.doc_number}</button><StatusPill r={r} />{r.due ? <span className="rounded-full bg-primary/20 px-2 py-0.5 text-xs font-semibold">Reminder</span> : null}<span className="ml-auto text-sm font-semibold tabular-nums">{rs(Number(r.cod_amount))}</span></div>
              <div className="mt-1 text-sm [overflow-wrap:anywhere]">{r.consignee_name} · {r.consignee_phone} · {r.city}</div>
              <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{who}{r.tracking_number ? ` · ${r.tracking_number}` : ""} · {daysAgo(r.updated_at) === "today" ? "changed today" : `no change for ${daysAgo(r.updated_at)}`}{r.attempt_count ? ` · tried ${r.attempt_count}×` : ""}</div>
              {r.last_error && !withCourier ? <p className="mt-1 text-xs text-destructive [overflow-wrap:anywhere]">{r.last_error}</p> : null}
              {r.staff_note ? <p className="mt-1 rounded-lg bg-muted px-2 py-1 text-xs [overflow-wrap:anywhere]">{r.staff_note}{r.follow_up_on ? ` (remind ${fmtDay(r.follow_up_on)})` : ""}</p> : null}
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" asChild><a href={`tel:${r.consignee_phone}`}><Phone className="size-4" /> Call</a></Button>
                <Button size="sm" variant="outline" onClick={() => openWhatsApp(r.consignee_phone, `Assalam o Alaikum ${r.consignee_name},\nYour order ${r.doc_number} from ${crm.business}${withCourier ? ` is with ${who} (tracking ${r.tracking_number}) and could not be delivered yet` : " is waiting to be sent"}.\nPlease tell us when and where you can receive it.`)}><MessageCircle className="size-4" /> WhatsApp</Button>
                {r.kind === "uncertain" ? <Button size="sm" onClick={() => crm.open(r.id)}>Check booking</Button> : r.kind === "failed" ? <><Button size="sm" onClick={() => crm.open(r.id)}>Correct it</Button><Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => void retry(r)}>{busy === r.id ? "Booking…" : "Book again"}</Button></> : withCourier ? <Button size="sm" onClick={() => setAdvise(r)}>Tell the courier</Button> : null}
                <Button size="sm" variant="ghost" aria-expanded={noteFor === r.id} onClick={() => setNoteFor(noteFor === r.id ? null : r.id)}>Note / remind</Button>
              </div>
              {noteFor === r.id ? <div className="mt-2 border-t border-border pt-2"><FollowUpForm row={r} onSaved={() => { setNoteFor(null); crm.refresh(); }} /></div> : null}
            </li>);
        })}</ul>
      )}
      {advise ? <AdviseDialog r={advise} who={accountName(crm.accounts.find((a) => a.id === advise.account_id), advise.courier)} onClose={() => setAdvise(null)} onDone={() => { setAdvise(null); crm.refresh(); }} /> : null}
    </div>
  );
}

function AdviseDialog({ r, who, onClose, onDone }: { r: any; who: string; onClose: () => void; onDone: () => void }) {
  const send = useServerFn(adviseCourier);
  const api = r.courier === "mnp";
  const [advice, setAdvice] = useState<"reattempt" | "return" | "hold">("reattempt");
  const [remarks, setRemarks] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const text = `Tracking ${r.tracking_number} (${r.consignee_name}, ${r.city}): ${{ reattempt: "please deliver again", return: "please send it back to us", hold: "please hold it for now" }[advice]}.${remarks ? ` ${remarks}` : ""}${phone ? ` New phone: ${phone}.` : ""}${address ? ` New address: ${address}.` : ""}`;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[min(28rem,calc(100%-2rem))]">
        <DialogHeader><DialogTitle>{r.doc_number}: tell {who}</DialogTitle><DialogDescription>{api ? "This goes to the courier directly." : `${who} does not take this from another app. Copy the message and give it on the courier's portal or by phone.`}</DialogDescription></DialogHeader>
        <form className="space-y-2 text-sm" onSubmit={(e) => {
          e.preventDefault();
          if (!api) { void navigator.clipboard?.writeText(text).then(() => { toast.success("Message copied"); onClose(); }, () => toast.error("Copy failed")); return; }
          setBusy(true);
          send({ data: { id: r.id, advice, remarks, address: address || undefined, phone: phone || undefined } }).then(() => { toast.success("Sent to the courier"); onDone(); }).catch((x) => { toast.error(errText(x)); setBusy(false); });
        }}>
          <label className="block text-xs text-muted-foreground">What should they do?<select className={field} value={advice} onChange={(e) => setAdvice(e.target.value as typeof advice)}><option value="reattempt">Deliver again</option><option value="return">Send it back to us</option><option value="hold">Hold for now</option></select></label>
          {advice === "reattempt" ? <><label className="block text-xs text-muted-foreground">New phone (only if changed)<input className={field} inputMode="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} /></label><label className="block text-xs text-muted-foreground">New address (only if changed)<input className={field} maxLength={255} value={address} onChange={(e) => setAddress(e.target.value)} /></label></> : null}
          <label className="block text-xs text-muted-foreground">Remarks<input className={field} maxLength={200} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. Customer is home after 5 pm" /></label>
          {!api ? <p className="rounded-lg bg-muted p-2 text-xs [overflow-wrap:anywhere]">{text}</p> : null}
          <div className="flex gap-2 pt-1"><Button type="button" variant="outline" onClick={onClose}>Close</Button><Button type="submit" className="flex-1" disabled={busy}>{api ? (busy ? "Sending…" : "Send to courier") : "Copy message"}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
