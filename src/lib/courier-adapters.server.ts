/**
 * Provider-independent courier adapter interface. Each adapter declares its capabilities; operations
 * that are not implemented throw UnsupportedOperation instead of pretending to work.
 */
import { BookingUncertain, bookShipment, trackShipment, hmacHex, safeEqual, postexAddresses, postexLoadSheet, postexOptions, postexAirwayBills, cancelPostex, type BookResult, type CourierAddress, type CourierId, type ShipmentInput, type TrackResult } from "./courier-booking.server";
import { capabilitiesFor, customSecretFields, getPath, renderPath, renderString, renderTemplate, validateCustomConfig, type Capabilities, type CustomCourierConfig, type Operation } from "./courier-config";
import { COURIER_FIELDS } from "./courier-ui";
import { redactSecrets } from "./courier-crypto";
import { mapCourierStatus } from "./courier-status";
import * as p from "./courier-providers.server";
import { describeFailure, OutboundError, safeFetch, type SafeFetchOptions } from "./safe-fetch.server";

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
  /** One or more parcels: a PDF (base64) from the courier, or a link to open. */
  getLabel(ctx: AdapterContext, trackings: string[]): Promise<{ pdf?: string; url?: string }>;
  /** Cities the courier delivers to, spelled (and coded) its own way. */
  cities?(ctx: AdapterContext): Promise<p.CourierCity[]>;
  /** The booking call wants the courier's city ID instead of the name. */
  needsCityCode?: boolean;
  pickups?(ctx: AdapterContext): Promise<CourierAddress[]>;
  /** Asks the courier to collect the parcels; returns its load sheet PDF. */
  requestPickup?(ctx: AdapterContext, trackings: string[]): Promise<string>;
  advise?(ctx: AdapterContext, tracking: string, a: Parameters<typeof p.mnpAdvise>[2]): Promise<void>;
  /** Read-only: has the courier paid the COD of these parcels? */
  payments?(ctx: AdapterContext, trackings: string[]): Promise<p.PaymentInfo[]>;
  verifyWebhook(ctx: AdapterContext, rawBody: string, headers: Headers): Promise<boolean>;
}

const unsupported = (id: string) => ({
  getRates: async () => { throw new UnsupportedOperation("Rate lookup", id); },
  cancelShipment: async () => { throw new UnsupportedOperation("Cancellation", id); },
  getLabel: async () => { throw new UnsupportedOperation("Labels", id); },
  verifyWebhook: async () => { throw new UnsupportedOperation("Webhooks", id); },
  testConnection: async (): Promise<TestResult> => ({ ok: false, message: "This courier has no test endpoint; credentials are only checked for completeness." }),
});

type Builtin = "postex" | "trax" | "leopards" | "tcs" | "mnp";
const each = async <T>(list: string[], f: (t: string) => Promise<T>) => { const out: T[] = []; for (const t of list) out.push(await f(t)); return out; };
const one = (t: string[], who: string) => { if (t.length !== 1) throw new Error(`${who} gives one label at a time`); return t[0]!; };
const connected = (who: string, cities: p.CourierCity[]): TestResult => {
  if (!cities.length) throw new Error(`${who} answered, but sent no delivery cities`);
  return { ok: true, message: `Connected to ${who} — ${cities.length} delivery cities` };
};

const BUILTIN: Record<Builtin, Partial<CourierAdapter>> = {
  postex: {
    testConnection: async ({ creds }) => {
      const options = await postexOptions(creds);
      return { ok: true, message: `Connected to PostEx — ${options.cities.length} delivery cities, ${options.orderTypes.length} order types` };
    },
    cancelShipment: ({ creds }, t) => cancelPostex(creds, t),
    getLabel: async ({ creds }, t) => ({ pdf: await postexAirwayBills(creds, t) }),
    cities: async ({ creds }) => (await postexOptions(creds)).cities.map((name) => ({ code: "", name })),
    pickups: ({ creds }) => postexAddresses(creds),
    requestPickup: ({ creds }, t) => postexLoadSheet(creds, t),
    payments: ({ creds }, t) => each(t, (x) => p.postexPayment(creds, x)),
  },
  trax: {
    needsCityCode: true,
    testConnection: async ({ creds }) => connected("Trax", await p.traxCities(creds)),
    cancelShipment: ({ creds }, t) => p.traxCancel(creds, t),
    getLabel: async ({ creds }, t) => ({ pdf: await p.traxLabel(creds, one(t, "Trax")) }),
    cities: ({ creds }) => p.traxCities(creds),
    pickups: ({ creds }) => p.traxPickups(creds),
    payments: ({ creds }, t) => each(t, (x) => p.traxPayment(creds, x)),
  },
  leopards: {
    needsCityCode: true,
    testConnection: async ({ creds }) => connected("Leopards", await p.leopardsCities(creds)),
    cancelShipment: ({ creds }, t) => p.leopardsCancel(creds, t),
    cities: ({ creds }) => p.leopardsCities(creds),
    payments: ({ creds }, t) => p.leopardsPayments(creds, t),
    getRates: async ({ creds }, s) => ({ amount: await p.leopardsRate(creds, s) }),
  },
  tcs: {
    testConnection: async ({ creds }) => connected("TCS", await p.tcsCities(creds)),
    createShipment: ({ creds }, s) => p.tcsBook(creds, s),
    trackShipment: ({ creds }, t) => p.tcsTrack(creds, t),
    cancelShipment: ({ creds }, t) => p.tcsCancel(creds, t),
    getLabel: async ({ creds }, t) => ({ pdf: await p.tcsLabel(creds, one(t, "TCS")) }),
    cities: ({ creds }) => p.tcsCities(creds),
    payments: ({ creds }, t) => each(t, (x) => p.tcsPayment(creds, x)),
  },
  mnp: {
    testConnection: async ({ creds }) => connected("M&P", await p.mnpCities(creds)),
    createShipment: ({ creds }, s) => p.mnpBook(creds, s),
    trackShipment: ({ creds }, t) => p.mnpTrack(creds, t),
    cancelShipment: ({ creds }, t) => p.mnpCancel(creds, t),
    cities: ({ creds }) => p.mnpCities(creds),
    pickups: ({ creds }) => p.mnpLocations(creds),
    payments: ({ creds }, t) => p.mnpPayments(creds, t),
    advise: ({ creds }, t, a) => p.mnpAdvise(creds, t, a),
  },
};

function builtin(id: Builtin): CourierAdapter {
  const fields = (COURIER_FIELDS[id] ?? []).filter((f) => !/optional/i.test(f.label));
  return {
    id, ...unsupported(id),
    createShipment: ({ creds }, s) => bookShipment(id as CourierId, creds, s),
    trackShipment: ({ creds }, t) => trackShipment(id as CourierId, creds, t),
    ...BUILTIN[id],
    capabilities: () => capabilitiesFor(id),
    validateCredentials: ({ creds }) => fields.filter((f) => !creds[f.key]).map((f) => `Missing: ${f.label}`),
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

/** Values a custom courier's templates may use. */
function shipmentValues(s: ShipmentInput | null, tracking: string, creds: Record<string, string>) {
  return {
    ...Object.fromEntries(Object.entries(creds).map(([k, v]) => [`secret.${k}`, v])),
    ...(s ? {
      "shipment.reference": s.docNumber, "shipment.name": s.name, "shipment.phone": s.phone, "shipment.address": s.address, "shipment.city": s.city, "shipment.cityCode": s.cityCode ?? "",
      "shipment.postalCode": s.postalCode ?? "", "shipment.cod": s.cod, "shipment.weightKg": s.weightKg, "shipment.pieces": s.pieces, "shipment.items": s.items, "shipment.remarks": s.remarks ?? "", "shipment.shippingCharges": s.shippingCharges ?? 0,
    } : {}),
    "shipment.tracking": tracking,
  };
}

/** Runs one declared operation of a custom courier. Only its own saved host is called; nothing in the setup is executed. */
async function runCustom(ctx: AdapterContext, op: Operation, label: string, s: ShipmentInput | null, tracking = "") {
  const cfg = ctx.config;
  const e = cfg?.endpoints[op];
  if (!cfg || !e?.enabled) throw new UnsupportedOperation(label, "this courier");
  const problems = customAdapter.validateCredentials(ctx);
  if (problems.length) throw new Error(problems[0]);
  const secrets = Object.values(ctx.creds);
  const values = shipmentValues(s, tracking, ctx.creds);
  const body = e.method !== "GET" && e.bodyTemplate.trim() ? JSON.stringify(renderTemplate(e.bodyTemplate, values)) : undefined;
  const headers: Record<string, string> = { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...Object.fromEntries(Object.entries(e.headers).map(([k, v]) => [k, renderString(v, values)])), ...customAuthHeaders(cfg, ctx.creds) };
  const base = cfg.baseUrls[cfg.environment]!.replace(/\/$/, "");
  const unclear = (m: string) => new BookingUncertain(`${m}. The courier may still have booked it — check the courier's portal first.`);
  let r;
  try { r = await safeFetch(`${base}${renderPath(e.path, { tracking, reference: s?.docNumber })}`, { method: e.method, headers, body, secrets, allowHosts: [new URL(base).hostname.toLowerCase()], timeoutMs: op === "test" ? 10000 : 20000, maxBytes: 1_000_000, ...ctx.fetchOpts }); }
  catch (err) { if (op === "book" && err instanceof OutboundError && err.sent) throw unclear(err.message); throw err; }
  const at = (f: keyof typeof e.response) => { const path = e.response[f]; const v = path ? getPath(r.json, path) : undefined; return v === null || v === undefined || typeof v === "object" ? "" : redactSecrets(String(v), secrets).trim().slice(0, 500); };
  const message = at("message").slice(0, 200);
  if (!r.ok) {
    if (op === "book" && r.status >= 500) throw unclear(describeFailure(r, secrets));
    throw new Error(message ? `${message} (${r.status})` : describeFailure(r, secrets));
  }
  if (e.successPath) {
    const got = getPath(r.json, e.successPath);
    if (e.successValue !== undefined && e.successValue !== "" ? String(got) !== e.successValue : !got) throw new Error(message || `The courier answered, but "${e.successPath}" did not show success`);
  }
  return { r, at, message };
}
const httpsOnly = (u: string) => (/^https:\/\//i.test(u) ? u : undefined);

const customAdapter: CourierAdapter = {
  id: "custom",
  capabilities: (config) => capabilitiesFor("custom", config),
  validateCredentials: ({ config, creds }) => {
    if (!config) return ["Courier configuration is missing"];
    const v = validateCustomConfig(config);
    return [...v.errors, ...customSecretFields(config).filter((f) => f.key !== "webhookSecret" && !creds[f.key]).map((f) => `Missing ${f.label}`)];
  },
  async testConnection(ctx) {
    if (!ctx.config?.endpoints.test?.enabled) return { ok: false, message: "Add and enable a test endpoint first" };
    try { const { r } = await runCustom(ctx, "test", "Connection test", null); return { ok: true, message: `Connected (${ctx.config.environment}, HTTP ${r.status})` }; }
    catch (err) { return { ok: false, message: err instanceof Error ? err.message : "Connection failed" }; }
  },
  async getRates(ctx, s) {
    const { at, message } = await runCustom(ctx, "rates", "Rate lookup", s);
    const amount = Number(at("rate").replace(/[,\s]/g, ""));
    if (!at("rate") || !Number.isFinite(amount)) throw new Error(message || "The courier did not return a rate");
    return { amount };
  },
  async createShipment(ctx, s) {
    const { r, at, message } = await runCustom(ctx, "book", "Booking", s);
    const tracking = at("trackingNumber").slice(0, 60);
    if (!tracking) throw new BookingUncertain(`${message || "The courier answered without a tracking number"}. Check the courier's portal first.`);
    return { tracking, consignment: at("consignmentNumber").slice(0, 60) || undefined, trackingUrl: httpsOnly(at("trackingUrl")), labelUrl: httpsOnly(at("labelUrl")), courierStatus: at("status").slice(0, 120) || undefined, raw: r.json };
  },
  async trackShipment(ctx, tracking) {
    const { r, at, message } = await runCustom(ctx, "track", "Live tracking", null, tracking);
    const detail = at("status").slice(0, 120);
    if (!detail) throw new Error(message || "The courier did not return a status");
    return { status: mapCourierStatus("custom", detail), detail, note: message, raw: r.json };
  },
  async cancelShipment(ctx, tracking) { await runCustom(ctx, "cancel", "Cancellation", null, tracking); },
  async getLabel(ctx, trackings) {
    const { at, message } = await runCustom(ctx, "label", "Labels", null, one(trackings, "This courier"));
    const url = httpsOnly(at("labelUrl"));
    if (!url) throw new Error(message || "The courier did not return a label link");
    return { url };
  },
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
  if (Object.hasOwn(BUILTIN, courier)) return builtin(courier as Builtin);
  if (courier === "custom") return customAdapter;
  return manualLike(courier);
}
