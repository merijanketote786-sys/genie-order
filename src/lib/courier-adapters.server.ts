/**
 * Provider-independent courier adapter interface. Each adapter declares its capabilities; operations
 * that are not implemented throw UnsupportedOperation instead of pretending to work.
 */
import { bookShipment, trackShipment, hmacHex, safeEqual, postexOptions, postexAirwayBills, cancelPostex, type BookResult, type CourierId, type ShipmentInput, type TrackResult } from "./courier-booking.server";
import { capabilitiesFor, customSecretFields, getPath, renderPath, renderString, validateCustomConfig, type Capabilities, type CustomCourierConfig } from "./courier-config";
import { COURIER_FIELDS } from "./courier-ui";
import { describeFailure, safeFetch, type SafeFetchOptions } from "./safe-fetch.server";

export class UnsupportedOperation extends Error {
  constructor(op: string, courier: string) { super(`${op} is not available for ${courier}`); this.name = "UnsupportedOperation"; }
}

export interface AdapterContext { creds: Record<string, string>; config: CustomCourierConfig | null; fetchOpts?: Pick<SafeFetchOptions, "resolver" | "fetcher"> }
export interface TestResult { ok: boolean; message: string }

export interface CourierAdapter {
  id: string;
  capabilities(config: CustomCourierConfig | null): Capabilities;
  validateCredentials(ctx: AdapterContext): string[];
  testConnection(ctx: AdapterContext): Promise<TestResult>;
  getRates(ctx: AdapterContext, s: ShipmentInput): Promise<{ amount: number }>;
  createShipment(ctx: AdapterContext, s: ShipmentInput): Promise<BookResult>;
  trackShipment(ctx: AdapterContext, tracking: string): Promise<TrackResult>;
  cancelShipment(ctx: AdapterContext, tracking: string): Promise<void>;
  getLabel(ctx: AdapterContext, tracking: string): Promise<{ url: string }>;
  verifyWebhook(ctx: AdapterContext, rawBody: string, headers: Headers): Promise<boolean>;
}

const unsupported = (id: string) => ({
  getRates: async () => { throw new UnsupportedOperation("Rate lookup", id); },
  cancelShipment: async () => { throw new UnsupportedOperation("Cancellation", id); },
  getLabel: async () => { throw new UnsupportedOperation("Labels", id); },
  verifyWebhook: async () => { throw new UnsupportedOperation("Webhooks", id); },
  testConnection: async (): Promise<TestResult> => ({ ok: false, message: "This courier has no test endpoint; credentials are only checked for completeness." }),
});

function builtin(id: "postex" | "trax" | "leopards"): CourierAdapter {
  const required = (COURIER_FIELDS[id] ?? []).filter((f) => !/optional/i.test(f.label) && (id !== "postex" || f.key === "token")).map((f) => f.key);
  return {
    id, ...unsupported(id),
    ...(id === "postex" ? {
      testConnection: async ({ creds }: AdapterContext) => {
        const options = await postexOptions(creds);
        return { ok: true, message: `Connected to PostEx — ${options.cities.length} delivery cities, ${options.orderTypes.length} order types` };
      },
      cancelShipment: async ({ creds }: AdapterContext, tracking: string) => cancelPostex(creds, tracking),
      getLabel: async ({ creds }: AdapterContext, tracking: string) => ({ url: `data:application/pdf;base64,${await postexAirwayBills(creds, [tracking])}` }),
    } : {}),
    capabilities: () => capabilitiesFor(id),
    validateCredentials: ({ creds }) => required.filter((k) => !creds[k]).map((k) => `Missing ${k}`),
    createShipment: ({ creds }, s) => bookShipment(id as CourierId, creds, s),
    trackShipment: ({ creds }, t) => trackShipment(id as CourierId, creds, t),
  };
}

/** Auth headers for a custom courier, built only from its declared auth type. */
export function customAuthHeaders(config: CustomCourierConfig, creds: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = {};
  const a = config.auth;
  if (a.type === "api_key_header" && a.headerName && creds["apiKey"]) h[a.headerName] = creds["apiKey"];
  if (a.type === "bearer" && creds["token"]) h["Authorization"] = `Bearer ${creds["token"]}`;
  if (a.type === "basic" && creds["username"]) h["Authorization"] = `Basic ${btoa(`${creds["username"]}:${creds["password"] ?? ""}`)}`;
  if (a.type === "custom_headers") for (const n of a.customHeaderNames ?? []) if (creds[`header:${n}`]) h[n] = creds[`header:${n}`]!;
  return h;
}

/** Verifies an HMAC-SHA256 webhook signature per the courier's declared settings. */
export async function verifyHmacSignature(config: CustomCourierConfig, secret: string | undefined, rawBody: string, headers: Headers) {
  if (!config.webhook.enabled || !config.webhook.signatureHeader || !secret) return false;
  let sig = (headers.get(config.webhook.signatureHeader) ?? "").trim();
  if (config.webhook.prefix && sig.startsWith(config.webhook.prefix)) sig = sig.slice(config.webhook.prefix.length);
  if (!sig) return false;
  const hex = await hmacHex(secret, rawBody);
  const expected = config.webhook.encoding === "hex" ? hex : btoa(String.fromCharCode(...(hex.match(/../g) ?? []).map((x) => parseInt(x, 16))));
  return safeEqual(config.webhook.encoding === "hex" ? sig.toLowerCase() : sig, expected);
}

const customAdapter: CourierAdapter = {
  id: "custom",
  capabilities: (config) => capabilitiesFor("custom", config),
  validateCredentials: ({ config, creds }) => {
    if (!config) return ["Courier configuration is missing"];
    const v = validateCustomConfig(config);
    return [...v.errors, ...customSecretFields(config).filter((f) => !creds[f.key]).map((f) => `Missing ${f.label}`)];
  },
  async testConnection(ctx) {
    const cfg = ctx.config;
    const e = cfg?.endpoints.test;
    if (!cfg || !e?.enabled) return { ok: false, message: "Add and enable a test endpoint first" };
    const problems = customAdapter.validateCredentials(ctx);
    if (problems.length) return { ok: false, message: problems[0]! };
    const base = cfg.baseUrls[cfg.environment]!.replace(/\/$/, "");
    const secrets = Object.values(ctx.creds);
    const values = Object.fromEntries(Object.entries(ctx.creds).map(([k, v]) => [`secret.${k}`, v]));
    const headers: Record<string, string> = { Accept: "application/json", ...Object.fromEntries(Object.entries(e.headers).map(([k, v]) => [k, renderString(v, values)])), ...customAuthHeaders(cfg, ctx.creds) };
    try {
      const r = await safeFetch(`${base}${renderPath(e.path, {})}`, { method: e.method, headers, secrets, timeoutMs: 10000, maxBytes: 200_000, ...ctx.fetchOpts });
      if (!r.ok) return { ok: false, message: describeFailure(r, secrets) };
      if (e.successPath) {
        const got = getPath(r.json, e.successPath);
        if (e.successValue !== undefined && e.successValue !== "" ? String(got) !== e.successValue : !got) return { ok: false, message: `Connected, but "${e.successPath}" did not show success` };
      }
      return { ok: true, message: `Connected (${cfg.environment}, HTTP ${r.status})` };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Connection failed" };
    }
  },
  getRates: async () => { throw new UnsupportedOperation("Rate lookup (enabled in the next phase)", "custom couriers"); },
  createShipment: async () => { throw new UnsupportedOperation("Booking (enabled in the next phase)", "custom couriers"); },
  trackShipment: async () => { throw new UnsupportedOperation("Tracking (enabled in the next phase)", "custom couriers"); },
  cancelShipment: async () => { throw new UnsupportedOperation("Cancellation (enabled in the next phase)", "custom couriers"); },
  getLabel: async () => { throw new UnsupportedOperation("Labels (enabled in the next phase)", "custom couriers"); },
  verifyWebhook: async (ctx, raw, headers) => (ctx.config ? verifyHmacSignature(ctx.config, ctx.creds["webhookSecret"], raw, headers) : false),
};

const manualLike = (id: string): CourierAdapter => ({
  id, ...unsupported(id),
  capabilities: () => capabilitiesFor(id),
  validateCredentials: () => [],
  createShipment: async () => { throw new UnsupportedOperation("Automatic booking", id); },
  trackShipment: async () => { throw new UnsupportedOperation("Live tracking", id); },
});

export function adapterFor(courier: string): CourierAdapter {
  if (courier === "postex" || courier === "trax" || courier === "leopards") return builtin(courier);
  if (courier === "custom") return customAdapter;
  return manualLike(courier);
}
