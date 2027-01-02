import { useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Upload, AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { saveCourierAccount, testCourierConnection, fetchCourierAddresses, fetchPostexOptions, type listCourierAccounts } from "@/lib/courier.functions";
import { COURIER_FIELDS, COURIER_NAMES } from "@/lib/courier-ui";
import {
  AUTH_TYPES, OPERATIONS, PLACEHOLDERS, customSecretFields, emptyCustomConfig, importOpenApi, validateCustomConfig,
  type CustomCourierConfig, type EndpointConfig, type ImportedSpec, type Operation,
} from "@/lib/courier-config";

type Acc = Awaited<ReturnType<typeof listCourierAccounts>>["accounts"][number];
interface Draft {
  id?: string; courier: string; label: string; isActive: boolean;
  settings: { requireConfirmation: boolean; autoBookOnConfirm: boolean }; credentialSettings: Record<string, string>;
  secretChanges: Record<string, string>; savedSecrets: Record<string, boolean>; config: CustomCourierConfig;
}

const OP_LABEL: Record<Operation, string> = { test: "Test connection", book: "Book shipment", track: "Track shipment", cancel: "Cancel shipment", rates: "Rate lookup", label: "Shipping label" };
const OP_FIELDS: Record<Operation, string[]> = {
  test: [], book: ["trackingNumber", "consignmentNumber", "trackingUrl", "labelUrl", "message"], track: ["status", "trackingUrl", "message"],
  cancel: ["status", "message"], rates: ["rate"], label: ["labelUrl"],
};
const AUTH_LABEL: Record<(typeof AUTH_TYPES)[number], string> = { none: "No authentication", api_key_header: "API key in a header", bearer: "Bearer token", basic: "Basic (username + password)", custom_headers: "Custom headers" };

const sel = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base sm:h-9 sm:text-sm";

const draftOf = (courier: string, a: Acc | null): Draft => (a ? {
  id: a.id, courier, label: a.label, isActive: a.isActive, settings: { requireConfirmation: a.settings["requireConfirmation"] !== false, autoBookOnConfirm: !!a.settings["autoBookOnConfirm"] },
  credentialSettings: { ...a.credentialSettings }, secretChanges: {}, savedSecrets: Object.fromEntries(a.secretFields.map((f) => [f.key, f.saved])), config: (a.config as CustomCourierConfig | null) ?? emptyCustomConfig(),
} : { courier, label: COURIER_NAMES[courier] ?? courier, isActive: true, settings: { requireConfirmation: courier !== "confirmflow", autoBookOnConfirm: false }, credentialSettings: {}, secretChanges: {}, savedSecrets: {}, config: emptyCustomConfig() });

/** Connect or edit one account. Stays open after the first save, because addresses and the test need saved keys. */
export function AccountEditor({ courier, account, onClose, intro }: { courier: string; account: Acc | null; onClose: () => void; intro?: ReactNode }) {
  const qc = useQueryClient();
  const save = useServerFn(saveCourierAccount);
  const test = useServerFn(testCourierConnection);
  const [edit, setEdit] = useState<Draft>(() => draftOf(courier, account));
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(!account);
  const [result, setResult] = useState<{ ok: boolean | null; message: string } | null>(null);
  const tested = useRef(account?.lastTestAt ? new Date(account.lastTestAt).getTime() : 0);
  const change = (d: Draft) => { setEdit(d); setDirty(true); setResult(null); };
  const customCheck = useMemo(() => (courier === "custom" ? validateCustomConfig(edit.config) : null), [courier, edit.config]);
  const fields = COURIER_FIELDS[courier] ?? [];
  const secrets = courier === "custom" ? customSecretFields(edit.config) : fields.filter((f) => f.secret);
  const needKeys = secrets.filter((f) => f.key !== "webhookSecret");
  const missing = needKeys.filter((f) => !edit.savedSecrets[f.key] && !edit.secretChanges[f.key]?.trim());
  const canTest = courier !== "manual";
  // Codes that the address list fills in are kept out of the way.
  const byHand = PICKUP_KEYS[courier] ? [...PICKUP_KEYS[courier].map(([k]) => k), "orderType"] : [];
  const input = (fd: (typeof fields)[number]) => fd.secret
    ? <SecretInput key={fd.key} label={fd.label} help={fd.help} saved={!!edit.savedSecrets[fd.key]} value={edit.secretChanges[fd.key]} onChange={(v) => change({ ...edit, secretChanges: { ...edit.secretChanges, [fd.key]: v } })} />
    : <Field key={fd.key} label={fd.label} help={fd.help}><Input value={edit.credentialSettings[fd.key] ?? ""} onChange={(e) => change({ ...edit, credentialSettings: { ...edit.credentialSettings, [fd.key]: e.target.value } })} /></Field>;

  async function submit() {
    setBusy(true); setResult(null);
    try {
      const r = await save({ data: {
        id: edit.id, courier: courier as "manual", label: edit.label.trim() || COURIER_NAMES[courier] || courier,
        credentialSettings: edit.credentialSettings, secretChanges: Object.fromEntries(Object.entries(edit.secretChanges).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)),
        config: courier === "custom" ? edit.config : undefined, settings: edit.settings, isActive: edit.isActive, isDefault: account?.isDefault ?? false,
      } });
      setEdit((p) => ({ ...p, id: r.id, secretChanges: {}, savedSecrets: { ...p.savedSecrets, ...Object.fromEntries(Object.entries(p.secretChanges).filter(([, v]) => v.trim()).map(([k]) => [k, true])) } }));
      setDirty(false);
      if (canTest && !missing.length) { try {
        // The server allows one test in ten seconds.
        const wait = tested.current + 10_500 - Date.now();
        if (wait > 0) await new Promise((x) => setTimeout(x, wait));
        tested.current = Date.now();
        setResult(await test({ data: { id: r.id } }));
      } catch (e) { setResult({ ok: null, message: e instanceof Error ? e.message : "" }); } }
      await qc.invalidateQueries({ queryKey: ["courier-accounts"] });
      void qc.invalidateQueries({ queryKey: ["courier-cities"] }); void qc.invalidateQueries({ queryKey: ["confirmflow-crm"] });
      if (!canTest) { toast.success("Courier saved"); onClose(); } else toast.success("Saved");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Save failed"); } finally { setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && (!dirty || !edit.id && !Object.keys(edit.secretChanges).length || window.confirm("Close without saving your changes?")) && onClose()}>
      <DialogContent className="max-h-[90dvh] w-[min(42rem,calc(100%-2rem))] overflow-y-auto">
        <DialogHeader><DialogTitle>{edit.id ? `Edit ${edit.label || COURIER_NAMES[courier]}` : `Connect ${COURIER_NAMES[courier]}`}</DialogTitle><DialogDescription>Your own account with this courier. Keys are encrypted and are never shown again.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          {intro}
          <Field label="Name"><Input value={edit.label} onChange={(e) => change({ ...edit, label: e.target.value })} maxLength={60} /></Field>
          {courier === "custom" ? <CustomEditor draft={edit} setDraft={change} /> : fields.filter((fd) => !byHand.includes(fd.key)).map(input)}
          {PICKUP_KEYS[courier] ? <>
            <AddressPicker courier={courier} accountId={edit.id} keysSaved={needKeys.every((f) => edit.savedSecrets[f.key])} values={edit.credentialSettings} onPick={(key, code) => change({ ...edit, credentialSettings: { ...edit.credentialSettings, [key]: code } })} />
            <details className="rounded-lg border border-border p-2.5 text-sm"><summary className="cursor-pointer text-xs font-semibold text-muted-foreground">Or type the address codes yourself</summary><div className="mt-2 space-y-3">{fields.filter((fd) => byHand.includes(fd.key)).map(input)}</div></details>
          </> : null}
          {courier !== "confirmflow" ? <>
            <Toggle label="Ask the customer to confirm on WhatsApp before booking" checked={edit.settings.requireConfirmation} onChange={(v) => change({ ...edit, settings: { ...edit.settings, requireConfirmation: v } })} />
            {courier !== "manual" ? <Toggle label="Book by itself as soon as the customer confirms" checked={edit.settings.autoBookOnConfirm} onChange={(v) => change({ ...edit, settings: { ...edit.settings, autoBookOnConfirm: v } })} /> : null}
          </> : null}
          <Toggle label="Switched on" checked={edit.isActive} onChange={(v) => change({ ...edit, isActive: v })} />
          {customCheck?.errors.length ? <ul className="space-y-0.5 rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">{customCheck.errors.map((e) => <li key={e} className="flex gap-1"><AlertTriangle className="mt-0.5 size-3 shrink-0" />{e}</li>)}</ul> : null}
          {result ? <p role="status" ref={(el) => el?.scrollIntoView({ block: "nearest" })} className={`rounded-lg p-3 text-sm ${result.ok ? "bg-success/15" : result.ok === null ? "bg-muted" : "bg-destructive/10 text-destructive"}`}><b>{result.ok ? (result.message.startsWith("Connected") ? "" : "Connected.") : result.ok === null ? "Saved. Not tested yet." : "Saved, but the courier did not accept it."}</b> {result.message}</p> : null}
          <div className="flex gap-2"><Button variant="outline" disabled={busy} onClick={onClose}>{dirty ? "Cancel" : "Close"}</Button><Button className="flex-1" disabled={busy || !dirty && !result || !!customCheck?.errors.length || (!edit.id && missing.length > 0)} onClick={() => void submit()}>{busy ? "Please wait…" : canTest ? "Save and test" : "Save"}</Button></div>
          {!edit.id && missing.length ? <p className="text-xs text-muted-foreground">Still needed: {missing.map((f) => f.label).join(", ")}</p> : null}
        </div>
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
        <label className="flex items-center justify-between gap-2 text-sm"><b>Automatic status updates (webhook)</b><Switch checked={c.webhook.enabled} onCheckedChange={(v) => setC({ webhook: { ...c.webhook, enabled: v } })} /></label>
        {c.webhook.enabled ? (
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            <Field label="Signature header"><Input value={c.webhook.signatureHeader ?? ""} onChange={(e) => setC({ webhook: { ...c.webhook, signatureHeader: e.target.value } })} placeholder="X-Signature" /></Field>
            <Field label="Encoding (HMAC-SHA256)"><select className={sel} value={c.webhook.encoding} onChange={(e) => setC({ webhook: { ...c.webhook, encoding: e.target.value as "hex" | "base64" } })}><option value="hex">hex</option><option value="base64">base64</option></select></Field>
            <Field label="Prefix (optional)"><Input value={c.webhook.prefix ?? ""} onChange={(e) => setC({ webhook: { ...c.webhook, prefix: e.target.value } })} placeholder="sha256=" /></Field>
            <Field label="Where the tracking number is"><Input className="font-mono text-xs" value={c.webhook.trackingPath ?? ""} onChange={(e) => setC({ webhook: { ...c.webhook, trackingPath: e.target.value } })} placeholder="data.tracking_number" /></Field>
            <Field label="Where the status is"><Input className="font-mono text-xs" value={c.webhook.statusPath ?? ""} onChange={(e) => setC({ webhook: { ...c.webhook, statusPath: e.target.value } })} placeholder="data.status" /></Field>
          </div>
        ) : null}
        <p className="mt-1 text-xs text-muted-foreground">Optional: lets this courier send status changes by itself. Save first, then copy the webhook address from the courier's card.</p>
      </div>
      <p className="rounded-lg bg-muted p-2 text-xs">Start with <b>Sandbox</b> if the courier gives a test address. Press <b>Test</b> after saving, then book one real parcel and check it on the courier's own portal.</p>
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
  return <div className="space-y-1"><label className="block space-y-1"><span className="text-xs font-medium">{label}</span>{children}</label>{help ? <p className="text-xs text-muted-foreground">{help}</p> : null}</div>;
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-2.5 text-sm"><span>{label}</span><Switch checked={checked} onCheckedChange={onChange} /></label>;
}

/** Which saved setting each address of the courier fills. */
const PICKUP_KEYS: Record<string, [string, string][]> = {
  postex: [["pickupAddressCode", "Pickup address"], ["returnAddressCode", "Return address"], ["storeAddressCode", "Store address"]],
  trax: [["pickupAddressId", "Pickup address"]],
  mnp: [["locationId", "Pickup location"], ["returnLocationId", "Return location"]],
};

function AddressPicker({ courier, accountId, keysSaved, values, onPick }: { courier: string; accountId?: string; keysSaved: boolean; values: Record<string, string>; onPick: (key: string, code: string) => void }) {
  const fetchAddresses = useServerFn(fetchCourierAddresses);
  const fetchOptions = useServerFn(fetchPostexOptions);
  const [types, setTypes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<{ code: string; address: string; city: string; type: string }[] | null>(null);
  const who = COURIER_NAMES[courier];
  if (!accountId || !keysSaved) return <p className="rounded-lg bg-muted p-2 text-xs">Save the keys first. Then your pickup addresses can be fetched from {who} here.</p>;
  async function load() {
    if (!accountId) return;
    setBusy(true); setError("");
    try {
      const [r, options] = await Promise.all([fetchAddresses({ data: { id: accountId } }), courier === "postex" ? fetchOptions({ data: { id: accountId } }) : null]);
      setList(r.addresses); setTypes(options?.orderTypes ?? []);
      if (!r.addresses.length) setError(`${who} returned no pickup address. Add one on the ${who} portal first.`);
      else toast.success(`${r.addresses.length} address${r.addresses.length > 1 ? "es" : ""} found`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not fetch addresses"); }
    finally { setBusy(false); }
  }
  return (
    <div className="space-y-2 rounded-lg border border-border p-2.5">
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void load()}>{busy ? "Fetching…" : `Fetch addresses from ${who}`}</Button>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      {list?.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {(PICKUP_KEYS[courier] ?? []).map(([key, label]) => <Field key={key} label={label}><select className={sel} value={values[key] ?? ""} onChange={(e) => onPick(key, e.target.value)}><option value="">Not selected</option>{list.map((a) => <option key={a.code} value={a.code}>{a.code} — {[a.address, a.city, a.type].filter(Boolean).join(", ")}</option>)}</select></Field>)}
          {types.length ? <Field label="Default order type"><select className={sel} value={values["orderType"] ?? ""} onChange={(e) => onPick("orderType", e.target.value)}><option value="">Normal (default)</option>{types.map((t) => <option key={t} value={t}>{t}</option>)}</select></Field> : null}
        </div>
      ) : null}
    </div>
  );
}
