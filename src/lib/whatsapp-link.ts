/** Pure WhatsApp link helpers (no browser globals) — shared by every WhatsApp button. */

/** Phone → international digits for WhatsApp (Pakistani 03xx → 923xx). Returns "" when not a usable number. */
export function waDigits(raw?: string | null): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = "92" + d.slice(1);
  else if (d.length === 10 && d.startsWith("3")) d = "92" + d;
  return d.length >= 10 && d.length <= 15 ? d : "";
}

/** Installed-app deep link: with a number it opens that chat, without one WhatsApp asks which chat to send to. */
export function waAppUrl(phone: string | null | undefined, text: string): string {
  const num = waDigits(phone);
  return `whatsapp://send?${num ? `phone=${num}&` : ""}text=${encodeURIComponent(text)}`;
}

/** Web fallback (WhatsApp Web / store page) when the app is not installed. */
export function waWebUrl(phone: string | null | undefined, text: string): string {
  const num = waDigits(phone);
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
}

/** Adds the PDF link to a message, right after the heading lines so it is visible in the chat preview. */
export function withPdfLink(text: string, link: string | null | undefined): string {
  if (!link) return text;
  const lines = text.split("\n");
  const at = Math.min(lines.length, Math.max(0, lines.findIndex((l) => l.trim() === "")) || lines.length);
  const head = lines.slice(0, at);
  const rest = lines.slice(at);
  return [...head, `PDF: ${link}`, ...rest].join("\n");
}

/** Random, unguessable id for a shared PDF link (base64url, 24 chars). */
export function shareId(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const SHARE_ID_RE = /^[A-Za-z0-9_-]{22,40}$/;
