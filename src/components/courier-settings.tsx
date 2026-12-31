import { publicOrigin } from "@/lib/test-site";
import { pf } from "@/lib/plan-gate";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Copy, KeyRound, Trash2, PlugZap, ShieldCheck, ShieldAlert, Upload, AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { deleteCourierAccount, listCourierAccounts, rotateWebhookToken, saveCourierAccount, testCourierConnection, verifyCourierCredentials, fetchCourierAddresses, fetchPostexOptions } from "@/lib/courier.functions";
import { COURIER_FIELDS, COURIER_NAMES } from "@/lib/courier-ui";
import {
  AUTH_TYPES, OPERATIONS, PLACEHOLDERS, customSecretFields, emptyCustomConfig, importOpenApi, validateCustomConfig,
  type Capabilities, type CustomCourierConfig, type EndpointConfig, type ImportedSpec, type Operation,
} from "@/lib/courier-config";

type Acc = Awaited<ReturnType<typeof listCourierAccounts>>["accounts"][number];
interface Draft {
  id?: string; courier: string; label: string; isActive: boolean; isDefault: boolean;
  settings: Record<string, boolean | string>; credentialSettings: Record<string, string>;
  secretChanges: Record<string, string>; savedSecrets: Record<string, boolean>; config: CustomCourierConfig;
}

const OP_LABEL: Record<Operation, string> = { test: "Test connection", book: "Book shipment", track: "Track shipment", cancel: "Cancel shipment", rates: "Rate lookup", label: "Shipping label" };
const OP_FIELDS: Record<Operation, string[]> = {
  test: [], book: ["trackingNumber", "consignmentNumber", "trackingUrl", "labelUrl", "message"], track: ["status", "trackingUrl", "message"],
  cancel: ["status", "message"], rates: ["rate"], label: ["labelUrl"],
};
const AUTH_LABEL: Record<(typeof AUTH_TYPES)[number], string> = { none: "No authentication", api_key_header: "API key in a header", bearer: "Bearer token", basic: "Basic (username + password)", custom_headers: "Custom headers" };
const CAP_LABEL: Record<keyof Capabilities, string> = { testConnection: "Test", rates: "Rates", book: "Book", track: "Track", cancel: "Cancel", label: "Labels", webhook: "Webhook" };

const sel = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

export function CourierSettings({ onClose, provider }: { onClose: () => void; provider?: "postex" | "other" }) {
  const qc = useQueryClient();
  const list = useServerFn(listCourierAccounts);
  const save = useServerFn(saveCourierAccount);
  const del = useServerFn(deleteCourierAccount);
  const rotate = useServerFn(rotateWebhookToken);
  const test = useServerFn(testCourierConnection);
  const verify = useServerFn(verifyCourierCredentials);
  const q = useQuery({ queryKey: ["courier-accounts"], queryFn: () => list() });
  const [edit, setEdit] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState<Awaited<ReturnType<typeof verifyCourierCredentials>> | null>(null);
  const reload = () => qc.invalidateQueries({ queryKey: ["courier-accounts"] });

  async function runVerify() {
    setChecking(true);
    try { const r = await verify(); setReport(r); r.results.every((x) => x.ok) ? toast.success("All courier keys are encrypted and readable") : toast.error("Some courier keys need attention"); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Check failed"); }
    finally { setChecking(false); reload(); }
  }
  const origin = typeof window !== "undefined" ? publicOrigin() : "";

  const startNew = (courier: string) => setEdit({ courier, label: COURIER_NAMES[courier] ?? courier, isActive: true, isDefault: false, settings: { requireConfirmation: true }, credentialSettings: {}, secretChanges: {}, savedSecrets: {}, config: emptyCustomConfig() });
  const startEdit = (a: Acc) => setEdit({
    id: a.id, courier: a.courier, label: a.label, isActive: a.isActive, isDefault: a.isDefault, settings: { ...a.settings },
    credentialSettings: { ...a.credentialSettings }, secretChanges: {}, savedSecrets: Object.fromEntries(a.secretFields.map((f) => [f.key, f.saved])),
    config: (a.config as CustomCourierConfig | null) ?? emptyCustomConfig(),
  });

  const customCheck = useMemo(() => (edit?.courier === "custom" ? validateCustomConfig(edit.config) : null), [edit]);

  async function submit() {
    if (!edit) return;
    if (customCheck && customCheck.errors.length) return toast.error(customCheck.errors[0]!);
    setBusy(true);
    try {
      await save({ data: {
        id: edit.id, courier: edit.courier as any, label: edit.label.trim() || COURIER_NAMES[edit.courier] || edit.courier,
        credentialSettings: edit.credentialSettings, secretChanges: edit.secretChanges,
        config: edit.courier === "custom" ? edit.config : undefined,
        settings: { autoBookOnConfirm: !!edit.settings["autoBookOnConfirm"], requireConfirmation: edit.settings["requireConfirmation"] !== false },
        isActive: edit.isActive, isDefault: edit.isDefault,
      } });
      toast.success("Courier account saved — keys are stored encrypted"); setEdit(null); reload();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Save failed"); } finally { setBusy(false); }
  }

  async function runTest(id: string) {
    setTesting(id);
    try { const r = await test({ data: { id } }); r.ok ? toast.success(r.message) : toast.error(r.message); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Test failed"); }
    finally { setTesting(null); reload(); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{provider === "postex" ? "PostEx Settings" : "Courier Settings"}</DialogTitle><DialogDescription>Only admins can change courier accounts. Saved tokens remain private.</DialogDescription></DialogHeader>
        {q.data?.notices.length ? <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">{q.data.notices.map((n) => <div key={n}>{n}</div>)}</div> : null}
        {!edit ? (
          <div className="space-y-2">
            {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
            {(q.data?.accounts ?? []).filter((a) => !provider || (provider === "postex" ? a.courier === "postex" : a.courier !== "postex")).map((a) => (
              <div key={a.id} className="rounded-lg border border-border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  {a.config?.logoUrl ? <img src={a.config.logoUrl} alt="" className="size-6 rounded object-contain" referrerPolicy="no-referrer" /> : null}
                  <b>{a.label}</b><span className="text-xs text-muted-foreground">{COURIER_NAMES[a.courier] ?? a.courier}{a.courier === "custom" && a.config ? ` · ${a.config.environment}` : ""}</span>
                  {a.isDefault ? <span className="rounded bg-primary/15 px-1.5 text-xs">Default</span> : null}
                  {!a.isActive ? <span className="text-xs text-destructive">Off</span> : null}
                  <CredBadge status={a.credentialsStatus} />
                  <div className="ml-auto flex gap-1">
                    <Button size="sm" variant="outline" disabled={testing === a.id} onClick={() => void runTest(a.id)}><PlugZap className="size-4" /> {testing === a.id ? "Testing…" : "Test"}</Button>
                    <Button size="sm" variant="outline" onClick={() => startEdit(a)}>Edit</Button>
                    <Button size="sm" variant="outline" aria-label={`Delete ${a.label}`} onClick={() => { if (confirm(`Delete ${a.label}? Its saved keys are deleted too.`)) void del({ data: { id: a.id } }).then(reload).catch((e) => toast.error(e instanceof Error ? e.message : "Delete failed")); }}><Trash2 className="size-4" /></Button>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-1">{(Object.keys(CAP_LABEL) as (keyof Capabilities)[]).map((k) => <CapChip key={k} label={CAP_LABEL[k]} state={a.capabilities[k]} />)}</div>
                {a.secretFields.length ? <div className="mt-1 text-xs text-muted-foreground">Keys: {a.secretFields.map((f) => `${f.key} ${f.saved ? "✓ saved" : "— missing"}`).join(" · ")}</div> : null}
                {a.lastTestResult ? <div className="mt-1 text-xs text-muted-foreground">Last test{a.lastTestAt ? ` (${new Date(a.lastTestAt).toLocaleString("en-GB")})` : ""}: {a.lastTestResult}{a.lastValidatedAt ? ` · last OK ${new Date(a.lastValidatedAt).toLocaleString("en-GB")}` : ""}</div> : null}
                {a.courier === "confirmflow" && a.webhookToken ? (
                  <div className="mt-2 space-y-1 rounded bg-muted p-2 text-xs">
                    <div>Webhook URL — give this to the ConfirmFlow developer:</div>
                    <div className="flex items-center gap-1"><code className="flex-1 break-all">{origin}/api/public/confirmflow/{a.webhookToken}</code>
                      <Button size="sm" variant="outline" aria-label="Copy webhook URL" onClick={() => { void navigator.clipboard.writeText(`${origin}/api/public/confirmflow/${a.webhookToken}`); toast.success("Copied"); }}><Copy className="size-3" /></Button>
                      <Button size="sm" variant="outline" aria-label="New webhook URL" title="Generate new URL" onClick={() => void rotate({ data: { id: a.id } }).then(reload)}><KeyRound className="size-3" /></Button></div>
                  </div>
                ) : null}
              </div>
            ))}
            <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-3">
              {Object.keys(COURIER_NAMES).filter((c) => !provider || (provider === "postex" ? c === "postex" : c !== "postex")).map((c) => <Button key={c} data-pf={c === "custom" ? pf("courier", "Custom courier API configuration") : undefined} variant="outline" size="sm" onClick={() => startNew(c)}>+ {COURIER_NAMES[c]}</Button>)}
            </div>
            {q.data?.isAdmin && (q.data?.accounts.length ?? 0) > 0 ? (
              <div className="rounded-lg border border-border p-3 text-xs">
                <div className="flex items-center gap-2">
                  <b className="text-sm">Key security check</b>
                  <Button size="sm" variant="outline" className="ml-auto" disabled={checking} onClick={() => void runVerify()}><ShieldCheck className="size-4" /> {checking ? "Checking…" : "Check now"}</Button>
                </div>
                {report ? (
                  <ul className="mt-2 space-y-1">
                    {report.results.map((r) => (
                      <li key={r.id} className={r.ok ? "" : "text-destructive"}>
                        <b>{r.label}</b>: {r.ok ? "keys encrypted, none left unprotected" : "needs attention"}
                        {r.problems.length ? <span className="block text-muted-foreground">{r.problems.join(" · ")}</span> : null}
                      </li>
                    ))}
                    <li className="text-muted-foreground">Checked {new Date(report.checkedAt).toLocaleString("en-GB")}</li>
                  </ul>
                ) : <p className="mt-1 text-muted-foreground">Confirms every saved key is encrypted, opens with the server key and no copy is left unprotected. Key values are never shown.</p>}
              </div>
            ) : null}
            {provider !== "postex" ? <ConfirmFlowDocs /> : null}
          </div>
        ) : (
          <div className="space-y-3">
            <Field label="Name"><Input value={edit.label} onChange={(e) => setEdit({ ...edit, label: e.target.value })} maxLength={60} /></Field>
            {edit.courier === "custom" ? <CustomEditor draft={edit} setDraft={setEdit} /> : (
              (COURIER_FIELDS[edit.courier] ?? []).map((fd) => fd.secret
                ? <SecretInput key={fd.key} label={fd.label} help={fd.help} saved={!!edit.savedSecrets[fd.key]} value={edit.secretChanges[fd.key]} onChange={(v) => setEdit({ ...edit, secretChanges: { ...edit.secretChanges, [fd.key]: v } })} />
                : <Field key={fd.key} label={fd.label} help={fd.help}><Input value={edit.credentialSettings[fd.key] ?? ""} onChange={(e) => setEdit({ ...edit, credentialSettings: { ...edit.credentialSettings, [fd.key]: e.target.value } })} /></Field>)
            )}
            {edit.courier === "postex" ? (
              <PostexAddressPicker accountId={edit.id} tokenSaved={!!edit.savedSecrets["token"]} values={edit.credentialSettings} onPick={(key, code) => setEdit({ ...edit, credentialSettings: { ...edit.credentialSettings, [key]: code } })} />
            ) : null}
            {edit.courier !== "confirmflow" ? <>
              <Toggle label="Ask customer to confirm before booking (default)" checked={edit.settings["requireConfirmation"] !== false} onChange={(v) => setEdit({ ...edit, settings: { ...edit.settings, requireConfirmation: v } })} />
              {!["manual", "custom"].includes(edit.courier) ? <Toggle label="Book automatically when customer confirms" checked={!!edit.settings["autoBookOnConfirm"]} onChange={(v) => setEdit({ ...edit, settings: { ...edit.settings, autoBookOnConfirm: v } })} /> : null}
            </> : null}
            <Toggle label="Default courier" checked={edit.isDefault} onChange={(v) => setEdit({ ...edit, isDefault: v })} />
            <Toggle label="Active" checked={edit.isActive} onChange={(v) => setEdit({ ...edit, isActive: v })} />
            {customCheck?.errors.length ? <ul className="space-y-0.5 rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">{customCheck.errors.map((e) => <li key={e} className="flex gap-1"><AlertTriangle className="mt-0.5 size-3 shrink-0" />{e}</li>)}</ul> : null}
            <div className="flex gap-2"><Button variant="outline" disabled={busy} onClick={() => setEdit(null)}>Back</Button><Button className="flex-1" disabled={busy || !!customCheck?.errors.length} onClick={() => void submit()}>{busy ? "Saving…" : "Save"}</Button></div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CustomEditor({ draft, setDraft }: { draft: Draft; setDraft: (d: Draft) => void }) {
  const c = draft.config;
  const setC = (patch: Partial<CustomCourierConfig>) => setDraft({ ...draft, config: { ...c, ...patch } });
  const [spec, setSpec] = useState<ImportedSpec | null>(null);
  const [specText, setSpecText] = useState("");
  const [showImport, setShowImport] = useState(false);
  const secretFields = customSecretFields(c);

  function applyImport(text: string) {
    const r = importOpenApi(text);
    if (r.error || !r.spec) return toast.error(r.error ?? "Could not import");
    setSpec(r.spec);
    const config: CustomCourierConfig = {
      ...c,
      baseUrls: { ...c.baseUrls, [c.environment]: c.baseUrls[c.environment] || r.spec.servers[0] || "" },
      auth: r.spec.auth ? { ...c.auth, type: r.spec.auth.type, headerName: r.spec.auth.headerName ?? c.auth.headerName } : c.auth,
    };
    setDraft({ ...draft, config, label: !draft.label || draft.label === COURIER_NAMES["custom"] ? r.spec.title : draft.label });
    toast.success(`Imported ${r.spec.operations.length} operations — pick them for each action below`);
    setShowImport(false);
  }

  const setOp = (op: Operation, patch: Partial<EndpointConfig> | null) => {
    const cur: EndpointConfig = c.endpoints[op] ?? { enabled: true, method: op === "test" || op === "track" || op === "label" ? "GET" : "POST", path: "/", headers: {}, bodyTemplate: "", response: {} };
    const endpoints = { ...c.endpoints };
    if (patch === null) delete endpoints[op]; else endpoints[op] = { ...cur, ...patch };
    setC({ endpoints });
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Logo URL (optional, https)"><Input value={c.logoUrl ?? ""} onChange={(e) => setC({ logoUrl: e.target.value })} placeholder="https://" /></Field>
        <Field label="API documentation URL (optional)"><Input value={c.docsUrl ?? ""} onChange={(e) => setC({ docsUrl: e.target.value })} placeholder="https://" /></Field>
      </div>
      <div className="rounded-lg border border-border p-3">
        <div className="mb-2 flex items-center gap-2"><b className="text-sm">API documentation import</b><Button size="sm" variant="outline" className="ml-auto" onClick={() => setShowImport(!showImport)}><Upload className="size-4" /> Import OpenAPI / Swagger</Button></div>
        {showImport ? (
          <div className="space-y-2">
            <input type="file" accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml" className="text-xs" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 2_000_000) return toast.error("File is too large (max 2 MB)"); applyImport(await f.text()); }} />
            <textarea className="min-h-24 w-full rounded-md border border-input bg-background p-2 font-mono text-xs" placeholder="…or paste the OpenAPI / Swagger document (JSON or YAML) here" value={specText} onChange={(e) => setSpecText(e.target.value)} />
            <Button size="sm" disabled={!specText.trim()} onClick={() => applyImport(specText)}>Read document</Button>
            <p className="text-xs text-muted-foreground">JSON and YAML documents are read only as data — nothing in them is run or fetched. If the courier only has a web page or PDF, fill in the fields below by hand.</p>
          </div>
        ) : <p className="text-xs text-muted-foreground">{spec ? `${spec.title}: ${spec.operations.length} operations available below.` : "Optional — or configure manually."}</p>}
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Environment"><select className={sel} value={c.environment} onChange={(e) => setC({ environment: e.target.value as "sandbox" | "production" })}><option value="sandbox">Sandbox (testing)</option><option value="production">Production (live)</option></select></Field>
        <Field label="Sandbox base URL"><Input value={c.baseUrls.sandbox ?? ""} onChange={(e) => setC({ baseUrls: { ...c.baseUrls, sandbox: e.target.value } })} placeholder="https://sandbox.example.com/api" /></Field>
        <Field label="Production base URL"><Input value={c.baseUrls.production ?? ""} onChange={(e) => setC({ baseUrls: { ...c.baseUrls, production: e.target.value } })} placeholder="https://api.example.com" /></Field>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Authentication"><select className={sel} value={c.auth.type} onChange={(e) => setC({ auth: { ...c.auth, type: e.target.value as CustomCourierConfig["auth"]["type"] } })}>{AUTH_TYPES.map((t) => <option key={t} value={t}>{AUTH_LABEL[t]}</option>)}</select></Field>
        {c.auth.type === "api_key_header" ? <Field label="Header name"><Input value={c.auth.headerName ?? ""} onChange={(e) => setC({ auth: { ...c.auth, headerName: e.target.value } })} placeholder="X-API-Key" /></Field> : null}
        {c.auth.type === "custom_headers" ? <Field label="Header names (comma separated)"><Input value={(c.auth.customHeaderNames ?? []).join(", ")} onChange={(e) => setC({ auth: { ...c.auth, customHeaderNames: e.target.value.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 10) } })} placeholder="X-Merchant-Id, X-Api-Secret" /></Field> : null}
      </div>
      {secretFields.map((f) => <SecretInput key={f.key} label={f.label} saved={!!draft.savedSecrets[f.key]} value={draft.secretChanges[f.key]} onChange={(v) => setDraft({ ...draft, secretChanges: { ...draft.secretChanges, [f.key]: v } })} />)}

      {OPERATIONS.map((op) => {
        const e = c.endpoints[op];
        return (
          <div key={op} className="rounded-lg border border-border p-3">
            <label className="flex items-center justify-between gap-2 text-sm"><b>{OP_LABEL[op]}</b><Switch checked={!!e?.enabled} onCheckedChange={(v) => (v ? setOp(op, { enabled: true }) : setOp(op, null))} /></label>
            {e?.enabled ? (
              <div className="mt-2 space-y-2">
                {spec ? (
                  <select className={sel} value="" onChange={(ev) => { const o = spec.operations[Number(ev.target.value)]; if (o) setOp(op, { method: o.method, path: o.path }); }}>
                    <option value="">Pick from imported document…</option>
                    {spec.operations.map((o, i) => <option key={i} value={i}>{o.method} {o.path}{o.summary ? ` — ${o.summary}` : ""}</option>)}
                  </select>
                ) : null}
                <div className="grid grid-cols-[6rem_1fr] gap-2">
                  <select className={sel} value={e.method} onChange={(ev) => setOp(op, { method: ev.target.value as EndpointConfig["method"] })}>{["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => <option key={m}>{m}</option>)}</select>
                  <Input value={e.path} onChange={(ev) => setOp(op, { path: ev.target.value })} placeholder="/v1/shipments/{tracking}" className="font-mono text-xs" />
                </div>
                <Field label='Extra headers (JSON, e.g. {"Accept-Language":"en"})'>
                  <JsonObjectInput value={e.headers} onChange={(h) => setOp(op, { headers: h })} />
                </Field>
                {e.method !== "GET" && op !== "test" ? (
                  <Field label="Request body template (JSON)" help={`Placeholders: ${PLACEHOLDERS.map((p) => `{{${p}}}`).join(" ")}${secretFields.length ? ` and ${secretFields.map((f) => `{{secret.${f.key}}}`).join(" ")}` : ""}`}>
                    <textarea className="min-h-24 w-full rounded-md border border-input bg-background p-2 font-mono text-xs" value={e.bodyTemplate} onChange={(ev) => setOp(op, { bodyTemplate: ev.target.value })} placeholder={'{ "order_ref": "{{shipment.reference}}", "cod": "{{shipment.cod}}" }'} />
                  </Field>
                ) : null}
                {OP_FIELDS[op].length ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {OP_FIELDS[op].map((f) => <Field key={f} label={`Response: ${f}`}><Input className="font-mono text-xs" value={(e.response as Record<string, string>)[f] ?? ""} onChange={(ev) => { const r = { ...e.response } as Record<string, string>; if (ev.target.value) r[f] = ev.target.value; else delete r[f]; setOp(op, { response: r }); }} placeholder="data.tracking_number" /></Field>)}
                  </div>
                ) : null}
                {op === "test" ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="Success path (optional)"><Input className="font-mono text-xs" value={e.successPath ?? ""} onChange={(ev) => setOp(op, { successPath: ev.target.value })} placeholder="status" /></Field>
                    <Field label="Success value (optional)"><Input value={e.successValue ?? ""} onChange={(ev) => setOp(op, { successValue: ev.target.value })} placeholder="ok" /></Field>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}

      <div className="rounded-lg border border-border p-3">
        <label className="flex items-center justify-between gap-2 text-sm"><b>Webhook signature check</b><Switch checked={c.webhook.enabled} onCheckedChange={(v) => setC({ webhook: { ...c.webhook, enabled: v } })} /></label>
        {c.webhook.enabled ? (
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            <Field label="Signature header"><Input value={c.webhook.signatureHeader ?? ""} onChange={(e) => setC({ webhook: { ...c.webhook, signatureHeader: e.target.value } })} placeholder="X-Signature" /></Field>
            <Field label="Encoding (HMAC-SHA256)"><select className={sel} value={c.webhook.encoding} onChange={(e) => setC({ webhook: { ...c.webhook, encoding: e.target.value as "hex" | "base64" } })}><option value="hex">hex</option><option value="base64">base64</option></select></Field>
            <Field label="Prefix (optional)"><Input value={c.webhook.prefix ?? ""} onChange={(e) => setC({ webhook: { ...c.webhook, prefix: e.target.value } })} placeholder="sha256=" /></Field>
          </div>
        ) : null}
        <p className="mt-1 text-xs text-muted-foreground">The webhook receiver for custom couriers is switched on in the next phase.</p>
      </div>
      <p className="rounded-lg bg-muted p-2 text-xs">Booking, tracking, labels and cancellation through custom couriers are saved now and switched on in the next phase, after a real test with the courier. Until then use <b>Test</b> and enter tracking numbers by hand.</p>
    </div>
  );
}

function JsonObjectInput({ value, onChange }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const [text, setText] = useState(() => (Object.keys(value).length ? JSON.stringify(value) : ""));
  const [err, setErr] = useState("");
  return (
    <div>
      <Input className="font-mono text-xs" value={text} placeholder="{}" onChange={(e) => {
        setText(e.target.value);
        if (!e.target.value.trim()) { setErr(""); return onChange({}); }
        try {
          const o = JSON.parse(e.target.value);
          if (!o || typeof o !== "object" || Array.isArray(o) || Object.values(o).some((v) => typeof v !== "string")) throw new Error();
          setErr(""); onChange(o);
        } catch { setErr("Must be a JSON object with text values"); }
      }} />
      {err ? <p className="text-xs text-destructive">{err}</p> : null}
    </div>
  );
}

function SecretInput({ label, help, saved, value, onChange }: { label: string; help?: string; saved: boolean; value: string | undefined; onChange: (v: string) => void }) {
  return (
    <Field label={label} help={help}>
      <Input type="password" autoComplete="new-password" value={value ?? ""} onChange={(e) => onChange(e.target.value)} placeholder={saved ? "Saved securely — type a new value to replace it" : "Not saved yet"} />
      {saved && value === undefined ? <p className="text-xs text-muted-foreground">Leave blank to keep the saved key.</p> : null}
    </Field>
  );
}

function Field({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return <div className="space-y-1"><Label className="text-xs">{label}</Label>{children}{help ? <p className="text-xs text-muted-foreground">{help}</p> : null}</div>;
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-2.5 text-sm"><span>{label}</span><Switch checked={checked} onCheckedChange={onChange} /></label>;
}

function CredBadge({ status }: { status: string }) {
  if (status === "encrypted") return <span className="inline-flex items-center gap-1 rounded bg-primary/15 px-1.5 text-xs"><ShieldCheck className="size-3" /> Keys encrypted</span>;
  if (status === "error") return <span className="inline-flex items-center gap-1 rounded bg-destructive/10 px-1.5 text-xs text-destructive"><ShieldAlert className="size-3" /> Re-enter keys</span>;
  if (status === "needs_migration") return <span className="inline-flex items-center gap-1 rounded bg-accent px-1.5 text-xs"><ShieldAlert className="size-3" /> Securing keys…</span>;
  return null;
}

function CapChip({ label, state }: { label: string; state: "available" | "unavailable" | "pending" }) {
  const cls = state === "available" ? "border-primary/50 bg-primary/10" : state === "pending" ? "border-border bg-accent text-accent-foreground" : "border-border text-muted-foreground line-through opacity-60";
  return <span title={state === "pending" ? "Configured — switched on in the next phase" : state} className={`rounded-full border px-2 py-0.5 text-[11px] ${cls}`}>{label}{state === "pending" ? " (soon)" : ""}</span>;
}

function ConfirmFlowDocs() {
  return (
    <details className="rounded-lg border border-border p-3 text-xs">
      <summary className="cursor-pointer font-medium">ConfirmFlow setup</summary>
      <div className="mt-2 space-y-2">
        <p><b>1. Connect:</b> in ConfirmFlow open <b>Settings → Integrations → CRM / Order API</b> and press <b>Generate / rotate key</b>. Press <b>+ ConfirmFlow</b> above, paste the key into “ConfirmFlow Order API key” and Save. Press <b>Test</b> — it sends a dry run that creates no order.</p>
        <p><b>2. Push orders:</b> use <b>Push to ConfirmFlow</b> after saving a bill, in <b>Invoices → ⋮</b>, or in <b>Shipments</b> (one shipment or many selected). Each order goes to ConfirmFlow as <i>Pending Confirmation</i> with the invoice items, total (incl. delivery), advance paid and COD. Pushing again never creates a second order.</p>
        <p><b>3. Limits from ConfirmFlow:</b> 60 orders per minute; an order already in ConfirmFlow cannot be changed from here — edit it in the ConfirmFlow portal. ConfirmFlow v1 does not send status back, so tracking still comes from the courier.</p>
        <p className="text-muted-foreground">Optional: the Webhook URL above can receive status updates if ConfirmFlow adds them later.</p>
      </div>
    </details>
  );
}

function PostexAddressPicker({ accountId, tokenSaved, values, onPick }: { accountId?: string; tokenSaved: boolean; values: Record<string, string>; onPick: (key: string, code: string) => void }) {
  const fetchAddresses = useServerFn(fetchCourierAddresses);
  const fetchOptions = useServerFn(fetchPostexOptions);
  const [types, setTypes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<{ code: string; address: string; city: string; type: string }[] | null>(null);
  if (!accountId || !tokenSaved) return <p className="text-xs text-muted-foreground">Save the PostEx API token first, then open Edit again to fetch your pickup addresses.</p>;
  async function load() {
    if (!accountId) return;
    setBusy(true);
    setError("");
    try {
      const [r, options] = await Promise.all([fetchAddresses({ data: { id: accountId } }), fetchOptions({ data: { id: accountId } })]);
      setList(r.addresses);
      setTypes(options.orderTypes);
      if (!r.addresses.length) toast.error("PostEx returned no pickup addresses. Add one in the PostEx merchant portal first.");
      else toast.success(`Loaded ${r.addresses.length} addresses and ${options.orderTypes.length} order types`);
    } catch (e) { const message = e instanceof Error ? e.message : "Could not fetch addresses"; setError(message); toast.error(message); }
    finally { setBusy(false); }
  }
  return (
    <div className="space-y-2 rounded-lg border border-border p-2.5">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>{busy ? "Fetching…" : "Fetch from PostEx"}</Button>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      {list?.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {[["pickupAddressCode", "Pickup address"], ["returnAddressCode", "Return address"], ["storeAddressCode", "Store address"]].map(([key, label]) => key && label ? <Field key={key} label={label}><select className={sel} value={values[key] ?? ""} onChange={(e) => onPick(key, e.target.value)}><option value="">Not selected</option>{list.map((a) => <option key={a.code} value={a.code}>{a.code} — {[a.address, a.city, a.type].filter(Boolean).join(", ")}</option>)}</select></Field> : null)}
          <Field label="Default order type"><select className={sel} value={values["orderType"] ?? ""} onChange={(e) => onPick("orderType", e.target.value)}><option value="">Normal (default)</option>{types.map((t) => <option key={t} value={t}>{t}</option>)}</select></Field>
        </div>
      ) : null}
    </div>
  );
}
