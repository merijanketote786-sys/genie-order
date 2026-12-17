// Rules for the Android/iOS shell around the published POS. Pure, so they are tested without a phone.

export const POS_URL = "https://www.hbpos.click/";

const POS_HOSTS = new Set(["www.hbpos.click", "hbpos.click", "hbpos.lovable.app"]);

/** Largest print document the shell accepts from the POS page. */
export const MAX_PRINT_HTML = 8_000_000;

function hostOf(url: string): string | null {
  const match = /^https:\/\/([^/?#]+)/i.exec(url.trim());
  if (!match?.[1]) return null;
  const authority = match[1].toLowerCase();
  // "user@host" would let a foreign address look like the POS.
  if (authority.includes("@")) return null;
  return authority.replace(/:443$/, "");
}

/** True only for HTTPS pages of the POS itself; everything else leaves the app. */
export function isPosUrl(url: string): boolean {
  const host = hostOf(url);
  return host !== null && POS_HOSTS.has(host);
}

/** Pages the POS draws inside itself (print frames, generated files) rather than visits. */
export function isInlineUrl(url: string): boolean {
  return /^(about:blank|about:srcdoc|blob:|data:)/i.test(url.trim());
}

export type ShellMessage = { type: "print"; html: string };

/** Reads a message from the page; only a POS page may ask the phone to print. */
export function parseShellMessage(raw: string, pageUrl: string): ShellMessage | null {
  if (!isPosUrl(pageUrl)) return null;
  if (raw.length > MAX_PRINT_HTML + 200) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (typeof data !== "object" || data === null) return null;
    const { type, html } = data as { type?: unknown; html?: unknown };
    if (type !== "hb-print" || typeof html !== "string" || html.length === 0 || html.length > MAX_PRINT_HTML) return null;
    return { type: "print", html };
  } catch {
    return null;
  }
}

/** Printed pages load outside the POS page, so relative pictures need the POS address. */
export function withPosBase(html: string): string {
  if (/<base\s/i.test(html)) return html;
  const base = `<base href="${POS_URL}">`;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (head) => `${head}${base}`);
  return `${base}${html}`;
}

/** Runs in the POS page before it loads: gives it a print button that reaches the phone's printers. */
export const SHELL_SCRIPT = `(function () {
  if (window.hbNativePrint) return;
  window.hbNativePrint = function (html) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: "hb-print", html: String(html) }));
  };
})(); true;`;
