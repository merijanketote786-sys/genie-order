/**
 * Courier configuration rules shared by the browser and the server (pure, no network, no secrets).
 * Imported API documentation and configuration are treated as untrusted data: only declarative
 * fields are read, templates are JSON with {{placeholders}}, and nothing is ever executed.
 */
import { z } from "zod";
import { load as loadYaml, JSON_SCHEMA as YAML_JSON_SCHEMA } from "js-yaml";
import { checkHeaders, checkOutboundUrl } from "./outbound-guard";
import { COURIER_FIELDS } from "./courier-ui";

export const OPERATIONS = ["test", "book", "track", "cancel", "rates", "label"] as const;
export type Operation = (typeof OPERATIONS)[number];
export const RESPONSE_FIELDS = ["trackingNumber", "consignmentNumber", "trackingUrl", "status", "labelUrl", "rate", "message"] as const;
export const AUTH_TYPES = ["none", "api_key_header", "bearer", "basic", "custom_headers"] as const;
export const PLACEHOLDERS = [
  "shipment.reference", "shipment.name", "shipment.phone", "shipment.address", "shipment.city", "shipment.cityCode",
  "shipment.postalCode", "shipment.cod", "shipment.weightKg", "shipment.pieces", "shipment.items", "shipment.remarks",
  "shipment.shippingCharges", "shipment.tracking",
] as const;

const httpsUrl = z.string().trim().max(500).superRefine((v, ctx) => {
  const c = checkOutboundUrl(v);
  if (!c.ok) ctx.addIssue({ code: "custom", message: c.reason });
});
const optionalHttpsUrl = z.union([z.literal(""), httpsUrl]).optional();
export const RESPONSE_PATH = /^[A-Za-z_$][\w$-]*(\.[\w$-]+|\[\d{1,3}\])*$/;
const pathSchema = z.string().trim().max(200).regex(RESPONSE_PATH, "Use a dot path like data.tracking_number");
const ENDPOINT_PATH = /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%/{}]*(\?[A-Za-z0-9\-._~!$&'()*+,;=:@%/{}?]*)?$/;
const PATH_VARS = new Set(["tracking", "reference"]);
const NEEDS_TRACKING = ["track", "cancel", "label"] as const;

const endpointSchema = z.object({
  enabled: z.boolean(),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  path: z.string().trim().max(300).regex(ENDPOINT_PATH, "Path must start with / and contain only URL characters"),
  headers: z.record(z.string(), z.string().max(2000)).default({}),
  bodyTemplate: z.string().max(8000).default(""),
  response: z.partialRecord(z.enum(RESPONSE_FIELDS), pathSchema).default({}),
  successPath: z.union([z.literal(""), pathSchema]).optional(),
  successValue: z.string().max(100).optional(),
});
export type EndpointConfig = z.infer<typeof endpointSchema>;

export const customConfigSchema = z.object({
  logoUrl: optionalHttpsUrl,
  docsUrl: optionalHttpsUrl,
  environment: z.enum(["sandbox", "production"]).default("sandbox"),
  baseUrls: z.object({ sandbox: optionalHttpsUrl, production: optionalHttpsUrl }),
  auth: z.object({
    type: z.enum(AUTH_TYPES),
    headerName: z.string().trim().max(64).regex(/^[A-Za-z0-9-]*$/, "Header name may only use letters, numbers and -").optional(),
    customHeaderNames: z.array(z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9-]+$/)).max(10).default([]),
  }),
  endpoints: z.partialRecord(z.enum(OPERATIONS), endpointSchema).default({}),
  webhook: z.object({
    enabled: z.boolean().default(false),
    signatureHeader: z.string().trim().max(64).regex(/^[A-Za-z0-9-]*$/).optional(),
    encoding: z.enum(["hex", "base64"]).default("hex"),
    prefix: z.string().max(20).optional(),
    /** Where the courier puts these in its webhook message. */
    trackingPath: z.union([z.literal(""), pathSchema]).optional(),
    statusPath: z.union([z.literal(""), pathSchema]).optional(),
  }).default({ enabled: false, encoding: "hex" }),
});
export type CustomCourierConfig = z.infer<typeof customConfigSchema>;

/** Finds {{placeholders}} in a string. */
function placeholders(s: string) { return [...s.matchAll(/\{\{\s*([A-Za-z.]+)\s*\}\}/g)].map((m) => m[1]!); }
function allowedPlaceholder(p: string, secretFields: string[]) {
  return (PLACEHOLDERS as readonly string[]).includes(p) || (p.startsWith("secret.") && secretFields.includes(p.slice(7)));
}

/** Full validation (schema + templates + headers + base URL). Returns readable problems; empty = valid. */
export function validateCustomConfig(input: unknown): { config: CustomCourierConfig | null; errors: string[] } {
  const r = customConfigSchema.safeParse(input);
  if (!r.success) return { config: null, errors: r.error.issues.slice(0, 8).map((i) => `${i.path.join(".") || "config"}: ${i.message}`) };
  const c = r.data;
  const errors: string[] = [];
  const base = c.baseUrls[c.environment];
  if (!base) errors.push(`Add the ${c.environment} base URL`);
  if ((c.auth.type === "api_key_header") && !c.auth.headerName) errors.push("Enter the header name for the API key");
  const secretFields = customSecretFields(c).map((f) => f.key);
  for (const op of OPERATIONS) {
    const e = c.endpoints[op];
    if (!e?.enabled) continue;
    const hErr = checkHeaders(e.headers);
    if (hErr) errors.push(`${op}: ${hErr}`);
    for (const v of [...e.path.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]!)) if (!PATH_VARS.has(v)) errors.push(`${op}: unknown path variable {${v}}`);
    if (e.bodyTemplate.trim()) {
      if (e.method === "GET") errors.push(`${op}: GET requests cannot have a body`);
      const t = templateErrors(e.bodyTemplate, secretFields);
      if (t) errors.push(`${op}: ${t}`);
    }
    for (const v of Object.values(e.headers)) for (const p of placeholders(v)) if (!allowedPlaceholder(p, secretFields)) errors.push(`${op}: unknown placeholder {{${p}}} in a header`);
  }
  if ((c.endpoints.book?.enabled) && !c.endpoints.book.response.trackingNumber) errors.push("book: map where the tracking number is in the response");
  if ((c.endpoints.track?.enabled) && !c.endpoints.track.response.status) errors.push("track: map where the status is in the response");
  if (c.endpoints.label?.enabled && !c.endpoints.label.response.labelUrl) errors.push("label: map where the label link is in the response");
  if (c.endpoints.rates?.enabled && !c.endpoints.rates.response.rate) errors.push("rates: map where the rate is in the response");
  for (const op of NEEDS_TRACKING) {
    const e = c.endpoints[op];
    if (e?.enabled && !e.path.includes("{tracking}") && !/shipment\.tracking/.test(e.bodyTemplate + Object.values(e.headers).join(" "))) errors.push(`${op}: put {tracking} in the path, or {{shipment.tracking}} in the body, so the courier knows which parcel`);
  }
  if (c.webhook.enabled && !c.webhook.signatureHeader) errors.push("webhook: enter the signature header name");
  if (c.webhook.enabled && (!c.webhook.trackingPath || !c.webhook.statusPath)) errors.push("webhook: enter where the tracking number and the status are in the message");
  return { config: errors.length ? null : c, errors };
}

/** A body template must be JSON; placeholders may appear inside strings. */
export function templateErrors(tpl: string, secretFields: string[] = []): string | null {
  if (tpl.length > 8000) return "template is too long";
  for (const p of placeholders(tpl)) if (!allowedPlaceholder(p, secretFields)) return `unknown placeholder {{${p}}}`;
  try { JSON.parse(tpl); } catch { return "body template must be valid JSON (put placeholders inside quotes)"; }
  return null;
}

export type TemplateValues = Record<string, string | number | null | undefined>;

/** Renders a JSON template. A string that is exactly "{{x}}" becomes the typed value; partial strings are interpolated. */
export function renderTemplate(tpl: string, values: TemplateValues): unknown {
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      const whole = v.match(/^\{\{\s*([A-Za-z.]+)\s*\}\}$/);
      if (whole) return values[whole[1]!] ?? null;
      return v.replace(/\{\{\s*([A-Za-z.]+)\s*\}\}/g, (_, k: string) => String(values[k] ?? ""));
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(JSON.parse(tpl));
}

export function renderString(s: string, values: TemplateValues) {
  return s.replace(/\{\{\s*([A-Za-z.]+)\s*\}\}/g, (_, k: string) => String(values[k] ?? ""));
}

export function renderPath(path: string, vars: { tracking?: string; reference?: string }) {
  return path.replace(/\{(tracking|reference)\}/g, (_, k: "tracking" | "reference") => encodeURIComponent(vars[k] ?? ""));
}

/** Reads a value by dot path ("data.items[0].cn"). Never evaluates code. */
export function getPath(obj: unknown, path: string): unknown {
  if (!RESPONSE_PATH.test(path)) return undefined;
  let cur: unknown = obj;
  for (const part of path.match(/[^.[\]]+|\[\d+\]/g) ?? []) {
    if (cur == null) return undefined;
    const key = part.startsWith("[") ? Number(part.slice(1, -1)) : part;
    if (typeof key === "string" && (key === "__proto__" || key === "constructor" || key === "prototype")) return undefined;
    cur = (cur as Record<string | number, unknown>)[key];
  }
  return cur;
}

/** Secret fields a custom courier needs, derived from its auth type. */
export function customSecretFields(c: Pick<CustomCourierConfig, "auth" | "webhook">): { key: string; label: string }[] {
  const f: { key: string; label: string }[] = [];
  if (c.auth.type === "api_key_header") f.push({ key: "apiKey", label: `API key (${c.auth.headerName || "header"})` });
  if (c.auth.type === "bearer") f.push({ key: "token", label: "Bearer token" });
  if (c.auth.type === "basic") f.push({ key: "username", label: "Username" }, { key: "password", label: "Password" });
  if (c.auth.type === "custom_headers") for (const h of c.auth.customHeaderNames ?? []) f.push({ key: `header:${h}`, label: `Header ${h}` });
  if (c.webhook?.enabled) f.push({ key: "webhookSecret", label: "Webhook signing secret" });
  return f;
}

/** Which credential keys are secret (encrypted) for a courier. Everything else stays as plain settings. */
export function secretKeysFor(courier: string, config?: Pick<CustomCourierConfig, "auth" | "webhook"> | null): string[] {
  if (courier === "custom") return config ? customSecretFields(config).map((f) => f.key) : [];
  return (COURIER_FIELDS[courier] ?? []).filter((f) => f.secret).map((f) => f.key);
}

/** Splits submitted values into secret (to encrypt) and plain (non-secret settings). */
export function splitCredentials(courier: string, values: Record<string, string>, config?: Pick<CustomCourierConfig, "auth" | "webhook"> | null) {
  const secretKeys = new Set(secretKeysFor(courier, config));
  const secret: Record<string, string> = {};
  const plain: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) (secretKeys.has(k) || k.startsWith("header:") ? secret : plain)[k] = v;
  return { secret, plain };
}

/* ---------- Capability registry ---------- */

export type CapabilityState = "available" | "unavailable" | "pending";
export type Capabilities = Record<"testConnection" | "rates" | "book" | "track" | "cancel" | "label" | "webhook", CapabilityState>;

const NONE: Capabilities = { testConnection: "unavailable", rates: "unavailable", book: "unavailable", track: "unavailable", cancel: "unavailable", label: "unavailable", webhook: "unavailable" };

/** Built-in adapters only list operations that are actually implemented. */
export function capabilitiesFor(courier: string, config?: CustomCourierConfig | null): Capabilities {
  switch (courier) {
    case "postex": return { ...NONE, testConnection: "available", book: "available", track: "available", cancel: "available", label: "available" };
    case "trax": return { ...NONE, testConnection: "available", book: "available", track: "available", cancel: "available", label: "available" };
    case "leopards": return { ...NONE, testConnection: "available", book: "available", track: "available", cancel: "available", rates: "available" };
    case "tcs": return { ...NONE, testConnection: "available", book: "available", track: "available", cancel: "available", label: "available" };
    case "mnp": return { ...NONE, testConnection: "available", book: "available", track: "available", cancel: "available" };
    case "confirmflow": return { ...NONE, testConnection: "available", book: "available", webhook: "available" };
    case "custom": {
      const e = config?.endpoints ?? {};
      const st = (op: Operation): CapabilityState => (e[op]?.enabled ? "available" : "unavailable");
      return { testConnection: e.test?.enabled ? "available" : "unavailable", rates: st("rates"), book: st("book"), track: st("track"), cancel: st("cancel"), label: st("label"), webhook: config?.webhook.enabled ? "available" : "unavailable" };
    }
    default: return NONE;
  }
}

/* ---------- OpenAPI / Swagger import (data only) ---------- */

export interface ImportedSpec {
  title: string;
  servers: string[];
  auth: { type: (typeof AUTH_TYPES)[number]; headerName?: string } | null;
  operations: { method: EndpointConfig["method"]; path: string; summary: string }[];
}

/**
 * Parses JSON, or YAML restricted to the JSON schema (no custom tags, no code types), with alias and
 * nesting limits so a hostile document cannot blow up memory. Returns null when it cannot be read.
 */
export function parseApiDocument(text: string): unknown {
  const t = text.trim();
  if (t.startsWith("{") || t.startsWith("[")) {
    try { return JSON.parse(t); } catch { /* may still be YAML flow syntax */ }
  }
  try { return loadYaml(t, { schema: YAML_JSON_SCHEMA, maxAliases: 50, maxDepth: 64 }); } catch { return null; }
}

/** Reads an OpenAPI 3 / Swagger 2 document (JSON or YAML). Returns readable errors for anything else. */
export function importOpenApi(text: string): { spec: ImportedSpec | null; error: string | null } {
  if (text.length > 2_000_000) return { spec: null, error: "The document is too large (max 2 MB)" };
  const doc: any = parseApiDocument(text);
  if (doc === null || doc === undefined) return { spec: null, error: "The document could not be read. Use an OpenAPI/Swagger JSON or YAML file; for web pages or PDFs, configure the courier manually." };
  if (typeof doc !== "object" || Array.isArray(doc) || (!doc.openapi && !doc.swagger)) return { spec: null, error: "This is not an OpenAPI or Swagger document" };
  if (!doc.paths || typeof doc.paths !== "object") return { spec: null, error: "The document has no API paths" };
  const servers: string[] = [];
  if (Array.isArray(doc.servers)) for (const s of doc.servers.slice(0, 10)) if (typeof s?.url === "string" && checkOutboundUrl(s.url).ok) servers.push(s.url.replace(/\/$/, ""));
  if (doc.swagger && typeof doc.host === "string") {
    const u = `https://${doc.host}${typeof doc.basePath === "string" ? doc.basePath : ""}`.replace(/\/$/, "");
    if (checkOutboundUrl(u).ok) servers.push(u);
  }
  const schemes = doc.components?.securitySchemes ?? doc.securityDefinitions ?? {};
  let auth: ImportedSpec["auth"] = null;
  for (const s of Object.values(schemes) as any[]) {
    if (s?.type === "apiKey" && s.in === "header" && typeof s.name === "string" && /^[A-Za-z0-9-]{1,64}$/.test(s.name)) { auth = { type: "api_key_header", headerName: s.name }; break; }
    if (s?.type === "http" && s.scheme === "bearer") { auth = { type: "bearer" }; break; }
    if ((s?.type === "http" && s.scheme === "basic") || s?.type === "basic") { auth = { type: "basic" }; break; }
  }
  const operations: ImportedSpec["operations"] = [];
  for (const [path, item] of Object.entries(doc.paths as Record<string, any>)) {
    if (!ENDPOINT_PATH.test(path) || !item || typeof item !== "object") continue;
    for (const m of ["get", "post", "put", "patch", "delete"] as const) {
      if (!item[m]) continue;
      operations.push({ method: m.toUpperCase() as EndpointConfig["method"], path, summary: String(item[m].summary ?? item[m].operationId ?? "").slice(0, 120) });
      if (operations.length >= 300) break;
    }
  }
  if (!operations.length) return { spec: null, error: "No usable API operations were found" };
  return { spec: { title: String(doc.info?.title ?? "Imported API").slice(0, 80), servers, auth, operations }, error: null };
}

export function emptyCustomConfig(): CustomCourierConfig {
  return { logoUrl: "", docsUrl: "", environment: "sandbox", baseUrls: { sandbox: "", production: "" }, auth: { type: "none", headerName: "", customHeaderNames: [] }, endpoints: {}, webhook: { enabled: false, encoding: "hex", signatureHeader: "", prefix: "" } };
}
