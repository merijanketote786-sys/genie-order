/**
 * The only way courier code reaches the network. HTTPS only, public destinations only (checked on the
 * literal host and on DNS answers), no automatic redirects (each hop is re-validated), timeouts,
 * response-size limits and secret redaction in errors.
 */
import { TEST_SITE } from "./test-site";
import { checkHeaders, checkOutboundUrl, isBlockedIp } from "./outbound-guard";
import { redactSecrets } from "./courier-crypto";

export class OutboundError extends Error {
  /** sent = the request had already left, so the other side may have acted on it. */
  constructor(message: string, readonly status?: number, readonly sent = false) { super(message); this.name = "OutboundError"; }
}

export interface SafeFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** Secret values to scrub from any error text. */
  secrets?: (string | undefined | null)[];
  /** Optional hostname allowlist (built-in couriers pin their official API hosts). */
  allowHosts?: string[];
  /** Injected for tests. */
  resolver?: (host: string) => Promise<string[]>;
  fetcher?: typeof fetch;
  /** Keep the raw bytes (PDF downloads); the text/json fields are still filled. */
  binary?: boolean;
}

/** Resolves A/AAAA records over DNS-over-HTTPS so private answers can be refused before connecting. */
export async function resolveHost(host: string): Promise<string[]> {
  const out: string[] = [];
  for (const type of ["A", "AAAA"]) {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new OutboundError("Could not check the courier address");
    const j = (await r.json()) as { Answer?: { type: number; data: string }[] };
    for (const a of j.Answer ?? []) if (a.type === 1 || a.type === 28) out.push(a.data);
  }
  return out;
}

export async function assertPublicDestination(raw: string, opts: Pick<SafeFetchOptions, "resolver" | "allowHosts"> = {}): Promise<URL> {
  const c = checkOutboundUrl(raw);
  if (!c.ok) throw new OutboundError(c.reason);
  const host = c.url.hostname.toLowerCase();
  if (opts.allowHosts && !opts.allowHosts.includes(host)) throw new OutboundError("This courier address is not on the allowed list");
  if (!/^[\d.]+$/.test(host) && !host.includes(":")) {
    const ips = await (opts.resolver ?? resolveHost)(host);
    if (!ips.length) throw new OutboundError("The courier address could not be found");
    if (ips.some(isBlockedIp)) throw new OutboundError("The courier address points to a private network");
  }
  return c.url;
}

async function readLimited(res: Response, maxBytes: number): Promise<Uint8Array> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new OutboundError("The courier response was too large");
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel(); throw new OutboundError("The courier response was too large"); }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.byteLength; }
  return buf;
}

export interface SafeResponse { status: number; ok: boolean; text: string; json: unknown; bytes?: Uint8Array; contentType?: string }

export async function safeFetch(url: string, o: SafeFetchOptions = {}): Promise<SafeResponse> {
  if (TEST_SITE) throw new OutboundError("This is the preview website: couriers and order services work only on www.hbpos.click");
  const method = (o.method ?? "GET").toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new OutboundError("HTTP method not allowed");
  const headers = o.headers ?? {};
  const hErr = checkHeaders(headers);
  if (hErr) throw new OutboundError(hErr);
  if (o.body && o.body.length > 256_000) throw new OutboundError("Request body is too large");
  const doFetch = o.fetcher ?? fetch;
  let current = url;
  let sent = false;
  const redirects = o.maxRedirects ?? 3;
  try {
    for (let hop = 0; hop <= redirects; hop++) {
      const target = await assertPublicDestination(current, o);
      sent = true;
      const res = await doFetch(target.toString(), {
        method: hop === 0 ? method : "GET", headers: hop === 0 ? headers : {}, body: hop === 0 && method !== "GET" ? o.body : undefined,
        redirect: "manual", signal: AbortSignal.timeout(o.timeoutMs ?? 15000),
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) throw new OutboundError("The courier sent a redirect without a destination");
        const next = new URL(loc, target);
        // Credentials are never forwarded to another host.
        if (next.hostname !== target.hostname) throw new OutboundError("The courier redirected to a different address, which is not allowed");
        current = next.toString();
        continue;
      }
      const buf = await readLimited(res, o.maxBytes ?? 1_000_000);
      const text = new TextDecoder().decode(buf);
      let json: unknown = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: res.status, ok: res.ok, text, json, ...(o.binary ? { bytes: buf, contentType: res.headers.get("content-type") ?? "" } : {}) };
    }
    throw new OutboundError("Too many redirects");
  } catch (e) {
    if (e instanceof OutboundError) throw new OutboundError(redactSecrets(e.message, o.secrets ?? []), e.status, sent);
    const msg = e instanceof Error && e.name === "TimeoutError" ? "The courier did not respond in time" : "Could not reach the courier";
    throw new OutboundError(msg, undefined, sent);
  }
}

/** Short, redacted description of a non-OK response, safe for the UI and logs. */
export function describeFailure(r: SafeResponse, secrets: (string | undefined | null)[] = []) {
  // The courier's own sentence when it sends one; the raw answer only when there is nothing better.
  const j = r.json as Record<string, unknown> | null;
  const said = j && typeof j === "object" ? [j["statusMessage"], j["message"], j["error"], j["Message"], j["ReturnMessage"]].find((x): x is string => typeof x === "string" && x.trim().length > 1) : undefined;
  const why = said ?? (/<html|<!doctype/i.test(r.text) ? "" : r.text);
  const hint = r.status === 401 || r.status === 403 ? " (check the keys)" : r.status === 429 ? " (too many requests, try again in a minute)" : "";
  return redactSecrets(`Courier responded ${r.status}${hint}${why.trim() ? `: ${why.replace(/\s+/g, " ").trim().slice(0, 200)}` : ""}`, secrets);
}
