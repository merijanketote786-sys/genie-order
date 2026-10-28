/** Pure checks for outbound courier requests (SSRF protection). Used by safe-fetch.server.ts and tests. */

const BLOCKED_HOSTS = [/^localhost$/i, /\.localhost$/i, /\.local$/i, /\.internal$/i, /\.lan$/i, /\.home$/i, /^metadata$/i, /^metadata\.google\.internal$/i, /\.svc$/i, /\.cluster\.local$/i];

function ipv4Parts(h: string): number[] | null {
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.every((n) => n >= 0 && n <= 255) ? p : null;
}

/** Private, loopback, link-local, CGNAT, multicast, reserved and cloud-metadata addresses. */
export function isBlockedIp(ip: string): boolean {
  const h = ip.replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = ipv4Parts(h);
  if (v4) {
    const [a, b] = v4 as [number, number, number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19))
      || a >= 224;
  }
  if (h.includes(":")) {
    if (h === "::" || h === "::1") return true;
    const mapped = h.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isBlockedIp(mapped[1]!);
    if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(h)) return true; // hex-mapped IPv4: block rather than decode
    return /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || /^ff/.test(h) || /^64:ff9b:/.test(h) || /^2001:db8:/.test(h) || h.startsWith("fec0:");
  }
  return false;
}

/** Hostnames that look numeric in non-standard ways (e.g. 2130706433, 0x7f.1) are refused outright. */
function isObfuscatedNumericHost(h: string) {
  return /^[0-9.]+$/.test(h) ? !ipv4Parts(h) : /^(0x[0-9a-f]+\.?)+$/i.test(h);
}

export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: string };

/** Shape checks that need no network: HTTPS only, default port, no credentials in URL, no private hosts. */
export function checkOutboundUrl(raw: string): UrlCheck {
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, reason: "Not a valid URL" }; }
  if (u.protocol !== "https:") return { ok: false, reason: "Only HTTPS URLs are allowed" };
  if (u.username || u.password) return { ok: false, reason: "URLs must not contain a username or password" };
  if (u.port && u.port !== "443") return { ok: false, reason: "Only the standard HTTPS port is allowed" };
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".") && !host.includes(":")) return { ok: false, reason: "Use a full public domain name" };
  if (BLOCKED_HOSTS.some((r) => r.test(host))) return { ok: false, reason: "This address is not allowed" };
  if (isObfuscatedNumericHost(host)) return { ok: false, reason: "This address is not allowed" };
  if (isBlockedIp(host)) return { ok: false, reason: "Private or internal addresses are not allowed" };
  return { ok: true, url: u };
}

export const SAFE_HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const FORBIDDEN_HEADERS = new Set(["host", "content-length", "connection", "transfer-encoding", "cookie", "proxy-authorization", "x-forwarded-for", "x-real-ip", "forwarded"]);

/** Validates user-configured header names/values. Values may not contain line breaks. */
export function checkHeaders(h: Record<string, string>): string | null {
  for (const [k, v] of Object.entries(h)) {
    if (!SAFE_HEADER_NAME.test(k)) return `Header name "${k.slice(0, 40)}" is not allowed`;
    if (FORBIDDEN_HEADERS.has(k.toLowerCase())) return `Header "${k}" cannot be set`;
    if (/[\r\n\0]/.test(v) || v.length > 2000) return `Header "${k}" has an invalid value`;
  }
  return null;
}
