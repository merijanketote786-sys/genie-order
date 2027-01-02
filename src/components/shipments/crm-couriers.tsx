// Connect and look after the shop's own courier accounts (admin only). ConfirmFlow is set up in its own area.
import { useState } from "react";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Copy, KeyRound, Pencil, PlugZap, Plus, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AccountEditor } from "@/components/courier-settings";
import { Button } from "@/components/ui/button";
import { deleteCourierAccount, rotateWebhookToken, testCourierConnection, verifyCourierCredentials, type listCourierAccounts } from "@/lib/courier.functions";
import type { Capabilities } from "@/lib/courier-config";
import { COURIER_FIELDS, COURIER_NAMES } from "@/lib/courier-ui";
import { pf } from "@/lib/plan-gate";
import { publicOrigin } from "@/lib/test-site";
import { cn } from "@/lib/utils";
import { useCrm } from "./crm-context";
import { card, errText, Failed, fmtTime, Loading, type Account } from "./parts";

const CAP: [keyof Capabilities, string][] = [["book", "Booking"], ["track", "Tracking"], ["cancel", "Cancelling"], ["label", "Courier label"], ["rates", "Charge check"], ["webhook", "Automatic updates"]];
const CONNECT: { courier: string; text: string }[] = [
  { courier: "postex", text: "Needs the API token from the PostEx merchant portal." },
  { courier: "tcs", text: "Needs the API token, username and password from TCS." },
  { courier: "leopards", text: "Needs the API key and API password from the Leopards portal." },
  { courier: "trax", text: "Needs the API key from the Trax (Sonic) portal." },
  { courier: "mnp", text: "Needs the API username and password from M&P." },
  { courier: "custom", text: "Any other courier that has an API. Needs its API document." },
  { courier: "manual", text: "No API. You type the tracking number and status yourself." },
];

/** Keys state in words, for admins. */
export function KeyState({ a }: { a: Account }) {
  if (a.courier === "manual") return null;
  const need = a.secretFields.filter((f) => f.key !== "webhookSecret" && !f.saved);
  if (a.credentialsStatus === "error") return <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive"><ShieldAlert className="size-3" /> Enter the keys again</span>;
  if (need.length) return <span className="inline-flex items-center gap-1 rounded-full bg-warning/35 px-2 py-0.5 text-xs font-semibold"><ShieldAlert className="size-3" /> Keys missing</span>;
  return a.credentialsStatus === "encrypted" ? <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-xs font-semibold text-success"><ShieldCheck className="size-3" /> Keys saved safely</span> : null;
}
export function WebhookBox({ a, path, help }: { a: Account; path: string; help: string }) {
  const qc = useQueryClient();
  const rotate = useServerFn(rotateWebhookToken);
  const url = `${publicOrigin()}/api/public/${path}/${a.webhookToken}`;
  return (
    <div className="mt-2 rounded-lg bg-muted p-2.5 text-xs">
      <p>{help}</p>
      <div className="mt-1 flex flex-wrap items-center gap-1.5"><code className="min-w-0 flex-1 basis-56 break-all">{url}</code>
        <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(url).then(() => toast.success("Copied"), () => toast.error("Copy failed"))}><Copy className="size-3.5" /> Copy</Button>
        <Button size="sm" variant="outline" onClick={() => { if (window.confirm("Make a new address? The old one stops working at once.")) rotate({ data: { id: a.id } }).then(() => { toast.success("New address made"); return qc.invalidateQueries({ queryKey: ["courier-accounts"] }); }).catch((e) => toast.error(errText(e))); }}><KeyRound className="size-3.5" /> New address</Button></div>
    </div>
  );
}

export function CrmCouriers({ q }: { q: UseQueryResult<Awaited<ReturnType<typeof listCourierAccounts>>> }) {
  const crm = useCrm();
  const qc = useQueryClient();
  const test = useServerFn(testCourierConnection), del = useServerFn(deleteCourierAccount), verify = useServerFn(verifyCourierCredentials);
  const [edit, setEdit] = useState<{ courier: string; account: Account | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [report, setReport] = useState<Awaited<ReturnType<typeof verifyCourierCredentials>> | null>(null);
  const reload = () => qc.invalidateQueries({ queryKey: ["courier-accounts"] });
  const run = async (key: string, f: () => Promise<unknown>) => { setBusy(key); try { await f(); } catch (e) { toast.error(errText(e)); } finally { setBusy(null); void reload(); } };
  if (!q.data) return q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : <Loading />;

  return (
    <div data-pf={pf("courier", "Courier accounts")} className="space-y-3">
      {q.data.notices.length ? <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{q.data.notices.map((n) => <p key={n}>{n}</p>)}</div> : null}
      {crm.accounts.length ? <ul className="grid gap-2 @4xl:grid-cols-2">{crm.accounts.map((a) => (
        <li key={a.id} className={card}>
          <div className="flex flex-wrap items-center gap-2">{a.config?.logoUrl ? <img src={a.config.logoUrl} alt="" className="size-6 rounded object-contain" referrerPolicy="no-referrer" /> : null}<b className="[overflow-wrap:anywhere]">{a.label}</b>{a.label !== COURIER_NAMES[a.courier] ? <span className="text-xs text-muted-foreground">{COURIER_NAMES[a.courier]}</span> : null}{a.config?.environment === "sandbox" ? <span className="rounded-full bg-warning/35 px-2 py-0.5 text-xs font-semibold">Test mode</span> : null}{a.isActive ? null : <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">Off</span>}<KeyState a={a} /></div>
          <p className="mt-1 text-xs text-muted-foreground">{a.courier === "manual" ? "Tracking number and status are typed by hand." : `Works here: ${CAP.filter(([k]) => a.capabilities[k] === "available").map(([, l]) => l).join(", ") || "nothing switched on yet"}`}</p>
          {a.lastTestResult ? <p className="mt-1 text-xs [overflow-wrap:anywhere]"><span className="text-muted-foreground">Last test {fmtTime(a.lastTestAt)}:</span> {a.lastTestResult}</p> : a.courier !== "manual" ? <p className="mt-1 text-xs text-muted-foreground">Not tested yet.</p> : null}
          {a.courier === "custom" && a.webhookToken && a.config?.webhook.enabled ? <WebhookBox a={a} path="courier" help="Give this webhook address to the courier:" /> : null}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {a.courier !== "manual" ? <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void run(a.id, async () => { const r = await test({ data: { id: a.id } }); if (r.ok) toast.success(r.message); else toast.error(r.message); })}><PlugZap className="size-4" /> {busy === a.id ? "Testing…" : "Test"}</Button> : null}
            <Button size="sm" variant="outline" onClick={() => setEdit({ courier: a.courier, account: a })}><Pencil className="size-4" /> Edit</Button>
            <Button size="sm" variant="ghost" className="text-destructive" disabled={!!busy} aria-label={`Delete ${a.label}`} onClick={() => { if (window.confirm(`Delete ${a.label}? Its saved keys are deleted too. Old parcels stay in the list.`)) void run(`del${a.id}`, async () => { await del({ data: { id: a.id } }); toast.success("Courier deleted"); }); }}><Trash2 className="size-4" /></Button>
          </div>
        </li>))}</ul> : null}

      <section className={card} aria-label="Connect a courier">
        <h3 className="text-sm font-bold text-foreground">Connect a courier</h3>
        <p className="text-xs text-muted-foreground">Use your own account. You can connect several couriers, or two accounts of the same courier.</p>
        <ul className="mt-2 grid gap-2 @2xl:grid-cols-2 @5xl:grid-cols-3">{CONNECT.map((c) => <li key={c.courier} data-pf={c.courier === "custom" ? pf("courier", "Custom courier API configuration") : undefined}><button type="button" onClick={() => setEdit({ courier: c.courier, account: null })} className="flex h-full w-full cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 text-left hover:border-primary focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30"><Plus className="mt-0.5 size-4 shrink-0 text-primary" /><span><b className="block text-sm">{COURIER_NAMES[c.courier]}</b><span className="block text-xs text-muted-foreground">{c.text}</span></span></button></li>)}</ul>
      </section>

      <section className={cn(card, "text-xs")} aria-label="Key safety check">
        <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-bold text-foreground">Are my keys safe?</h3><Button size="sm" variant="outline" className="ml-auto" disabled={!!busy} onClick={() => void run("verify", async () => setReport(await verify()))}><ShieldCheck className="size-4" /> {busy === "verify" ? "Checking…" : "Check now"}</Button></div>
        {report ? <ul className="mt-2 space-y-1">{report.results.map((r) => <li key={r.id} className={r.ok ? "" : "text-destructive"}><b>{r.label}</b>: {r.ok ? "keys are encrypted and can be used" : "needs attention"}{r.problems.length ? <span className="block text-muted-foreground">{r.problems.join(" · ")}</span> : null}</li>)}{report.results.length ? null : <li>No account to check.</li>}</ul> : <p className="mt-1 text-muted-foreground">Checks that every key is encrypted and that none is stored unprotected. Keys are never shown.</p>}
      </section>
      {edit ? <AccountEditor courier={edit.courier} account={edit.account} onClose={() => setEdit(null)} intro={!edit.account && COURIER_FIELDS[edit.courier]?.length ? <p className="rounded-lg bg-muted p-2.5 text-xs">{CONNECT.find((c) => c.courier === edit.courier)?.text} Paste the keys here only. Never send them in a chat or message.</p> : undefined} /> : null}
    </div>
  );
}
