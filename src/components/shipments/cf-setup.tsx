// ConfirmFlow connection: key, test, updates address, and the "Push" button. Courier accounts are not touched here.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Circle, Pencil, PlugZap, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AccountEditor } from "@/components/courier-settings";
import { usePlanOn } from "@/components/plan-gate";
import { ShippingMethodPicker } from "@/components/shipping-method-picker";
import { Button } from "@/components/ui/button";
import { deleteCourierAccount, testCourierConnection } from "@/lib/courier.functions";
import { KeyState, WebhookBox } from "./crm-couriers";
import { card, errText, Failed, fmtTime, Loading, type useAccounts } from "./parts";

export function CfSetup({ acc }: { acc: ReturnType<typeof useAccounts> }) {
  const qc = useQueryClient();
  const on = usePlanOn();
  const test = useServerFn(testCourierConnection), del = useServerFn(deleteCourierAccount);
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const a = acc.confirmflow;
  const keySaved = !!a?.secretFields.find((f) => f.key === "apiKey")?.saved && a.credentialsStatus !== "error";
  if (!acc.q.data) return acc.q.isError ? <Failed error={acc.q.error} retry={() => void acc.q.refetch()} /> : <Loading />;
  const run = async (f: () => Promise<unknown>) => { setBusy(true); try { await f(); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); void qc.invalidateQueries({ queryKey: ["courier-accounts"] }); void qc.invalidateQueries({ queryKey: ["confirmflow-crm"] }); } };
  const usable = acc.all.filter((x) => x.isActive && x.courier !== "manual");
  const pushTo = usable.find((x) => x.isDefault) ?? usable.find((x) => x.courier === "confirmflow");
  const steps: [boolean, string, string][] = [
    [keySaved, "Save your ConfirmFlow key", "In ConfirmFlow open Settings → Integrations → CRM / Order API, press “Generate / rotate key” and copy it. Then press the button here and paste it. Never send the key in a chat."],
    [keySaved && !!a?.lastValidatedAt, "Test the connection", "The test makes no order in ConfirmFlow."],
    [pushTo?.courier === "confirmflow", "Let the Push button use ConfirmFlow", "Then “Push to ConfirmFlow” shows in Billing and Invoices."],
  ];
  return (
    <div className="max-w-3xl space-y-3">
      <section className={card} aria-label="Steps">
        <h3 className="text-sm font-bold text-foreground">Set up in three steps</h3>
        <ol className="mt-2 space-y-2">{steps.map(([ok, t, d]) => <li key={t} className="flex gap-2.5 text-sm">{ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}<span><b>{t}</b>{ok ? <span className="sr-only"> (done)</span> : <span className="block text-xs text-muted-foreground">{d}</span>}</span></li>)}</ol>
      </section>
      <section className={card} aria-label="Connection">
        <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-bold text-foreground">{a?.label ?? "ConfirmFlow"}</h3>{a ? <KeyState a={a} /> : null}{a && !a.isActive ? <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">Off</span> : null}</div>
        {a ? <>
          <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{a.lastTestResult ? `Last test ${fmtTime(a.lastTestAt)}: ${a.lastTestResult}` : "Not tested yet."}</p>
          <p className="text-xs text-muted-foreground">Order numbers in ConfirmFlow start with <b>{a.credentialSettings["orderPrefix"] || "HBPOS-"}</b></p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Button size="sm" disabled={busy || !keySaved} onClick={() => void run(async () => { const r = await test({ data: { id: a.id } }); if (r.ok) toast.success(r.message); else toast.error(r.message); })}><PlugZap className="size-4" /> {busy ? "Testing…" : "Test"}</Button>
            <Button size="sm" variant="outline" onClick={() => setEdit(true)}><Pencil className="size-4" /> {keySaved ? "Change key or settings" : "Enter the key"}</Button>
            <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} aria-label="Delete the ConfirmFlow connection" onClick={() => { if (window.confirm("Delete the ConfirmFlow connection? Its key is deleted too. Orders already sent stay in the list.")) void run(async () => { await del({ data: { id: a.id } }); toast.success("ConfirmFlow disconnected"); }); }}><Trash2 className="size-4" /></Button>
          </div>
        </> : <div className="mt-2"><Button onClick={() => setEdit(true)}><PlugZap className="size-4" /> Connect ConfirmFlow</Button></div>}
      </section>
      {on("courier", "Default shipping method") ? <ShippingMethodPicker currentId={pushTo?.id ?? null} canEdit={acc.isAdmin} accounts={usable} /> : null}
      {a?.webhookToken ? <section className={card} aria-label="Updates from ConfirmFlow"><h3 className="text-sm font-bold text-foreground">Updates from ConfirmFlow (optional)</h3><WebhookBox a={a} path="confirmflow" help="If ConfirmFlow can send status updates, give it this webhook address. Answers and tracking then appear in Orders by themselves." /></section> : null}
      <section className={`${card} text-xs text-muted-foreground`} aria-label="Good to know"><h3 className="text-sm font-bold text-foreground">Good to know</h3><ul className="mt-1 list-disc space-y-1 pl-4"><li>Sending the same bill twice never makes a second order.</li><li>ConfirmFlow takes 60 orders a minute, so many orders are sent one after another.</li><li>An order that is already in ConfirmFlow can only be changed or cancelled there.</li><li>Your own courier accounts are in <b>Courier CRM</b>. Nothing here changes them.</li></ul></section>
      {edit ? <AccountEditor courier="confirmflow" account={a} onClose={() => setEdit(false)} /> : null}
    </div>
  );
}
