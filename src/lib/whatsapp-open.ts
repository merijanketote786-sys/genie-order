import { toast } from "sonner";
import { shareId, waAppUrl, waWebUrl } from "@/lib/whatsapp-link";

/** Browser-only: call from click handlers. */
export function isMobileDevice() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "") || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent || ""));
}

let lastLaunch = 0;

/**
 * Opens the installed WhatsApp app straight away (phone, tablet or PC).
 * With a number the customer's chat opens; without one WhatsApp asks which chat to send to.
 * Must run directly inside a click — never after an await — or the browser blocks the app launch.
 */
export function openWhatsApp(phone: string | null | undefined, text: string) {
  const now = Date.now();
  if (now - lastLaunch < 500) return; // double-tap guard
  lastLaunch = now;
  const web = waWebUrl(phone, text);
  // Firefox on PC shows an error page for unknown app links, so it uses WhatsApp's own link page.
  if (!isMobileDevice() && /Firefox\//.test(navigator.userAgent || "")) {
    window.open(web, "_blank", "noopener");
    return;
  }
  let left = false;
  const mark = () => { left = true; };
  window.addEventListener("blur", mark, { once: true });
  window.addEventListener("pagehide", mark, { once: true });
  document.addEventListener("visibilitychange", mark, { once: true });
  window.location.href = waAppUrl(phone, text);
  window.setTimeout(() => {
    window.removeEventListener("blur", mark);
    window.removeEventListener("pagehide", mark);
    document.removeEventListener("visibilitychange", mark);
    if (left || document.visibilityState !== "visible" || !document.hasFocus()) return;
    toast("WhatsApp didn't open?", {
      description: "Use WhatsApp Web instead.",
      duration: 7000,
      action: { label: "Open WhatsApp Web", onClick: () => window.open(web, "_blank", "noopener") },
    });
  }, 2200);
}

/** Origin used in shared PDF links — the published app, never the editor preview. */
function shareOrigin() {
  const h = window.location.hostname;
  if (h === "localhost" || h.startsWith("127.") || h.startsWith("id-preview--") || h.startsWith("preview--") || h.endsWith(".lovableproject.com")) return "https://hbpos.lovable.app";
  return window.location.origin;
}

/** Uploads a PDF and returns a short link that opens it in any browser (no app, no sign-in). Null when it cannot be shared. */
export async function uploadSharedPdf(blob: Blob): Promise<string | null> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  const { supabase } = await import("@/integrations/supabase/client");
  const id = shareId(crypto.getRandomValues(new Uint8Array(18)));
  const up = supabase.storage.from("shared-docs").upload(`${id}.pdf`, blob, { contentType: "application/pdf", upsert: false, cacheControl: "31536000" });
  const timeout = new Promise<{ error: Error }>((r) => setTimeout(() => r({ error: new Error("timeout") }), 12000));
  const { error } = await Promise.race([up, timeout]);
  if (error) return null;
  return `${shareOrigin()}/d/${id}`;
}
