import { usePlanOn } from "@/components/plan-gate";
import { pf } from "@/lib/plan-gate";
import { Button } from "@/components/ui/button";
import { usePosAccess } from "@/components/pos-access";
import { buildPdfBlob, pdfFileName } from "@/lib/print/dispatch";
import type { ResolvedCfg } from "@/lib/pos-config";
import type { PrintDoc } from "@/lib/print/render";
import { Download, FileText, Loader2, Mail, MessageCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { waDigits, withPdfLink } from "@/lib/whatsapp-link";
import { waMessage } from "@/lib/whatsapp-message";
import { isMobileDevice, openWhatsApp, uploadSharedPdf } from "@/lib/whatsapp-open";
import { toast } from "sonner";

/** Pakistani numbers → international digits (03xx → 923xx). */
export function waNumber(raw?: string) {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = "92" + d.slice(1);
  else if (d.length === 10 && d.startsWith("3")) d = "92" + d;
  return d;
}

/** Opens the installed WhatsApp app instantly (any device); without a valid number WhatsApp asks which chat. */
export function openWhatsAppApp(num: string, text: string) {
  openWhatsApp(num, text);
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Email share: PDF banata hai. Mobile: share sheet (PDF attached). Desktop: PDF download + email app.
 * Returns false agar user ne share sheet cancel kar di.
 */
export async function sharePdf(doc: PrintDoc, cfg: ResolvedCfg, o: { via: "email"; email?: string }): Promise<boolean> {
  const blob = await buildPdfBlob(doc, cfg);
  const name = pdfFileName(doc);
  const title = `${doc.title} ${doc.number}`.trim();
  const file = new File([blob], name, { type: "application/pdf" });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[]; text?: string }) => boolean };
  if (isMobileDevice() && typeof nav.share === "function" && nav.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title, text: title });
      toast.success("PDF shared — select your email app");
      return true;
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return false;
    }
  }
  downloadBlob(blob, name);
  const to = o.email?.trim() ? encodeURIComponent(o.email.trim()) : "";
  window.location.href = `mailto:${to}?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(`Please find attached ${title} (${name}).`)}`;
  toast.success("PDF downloaded — attach it to the email and send");
  return true;
}

// ---- WhatsApp PDF: prepared in the background as soon as the popup opens, so the button opens WhatsApp instantly ----

type Prepared = { file: Promise<File>; link: Promise<string | null> };
const prepared = new Map<string, Prepared>();

function docKey(doc: PrintDoc, cfg: ResolvedCfg) {
  const s = JSON.stringify([doc, cfg.business.name, cfg.printing]);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `${s.length}:${(h >>> 0).toString(36)}`;
}

/** Same document → same PDF and the same link, however many times WhatsApp is pressed. */
function preparePdf(doc: PrintDoc, cfg: ResolvedCfg): Prepared {
  const key = docKey(doc, cfg);
  const hit = prepared.get(key);
  if (hit) return hit;
  const file = buildPdfBlob(doc, cfg).then((b) => new File([b], pdfFileName(doc), { type: "application/pdf" }));
  const link = file.then((f) => uploadSharedPdf(f)).catch(() => null);
  const entry = { file, link };
  file.catch(() => prepared.delete(key));
  link.then((l) => { if (!l) prepared.delete(key); });
  prepared.set(key, entry);
  if (prepared.size > 12) prepared.delete(prepared.keys().next().value as string);
  return entry;
}

type Ready = { file: File | null; link: string | null; linkDone: boolean; failed: boolean };

function usePreparedPdf(doc: PrintDoc, cfg: ResolvedCfg): Ready {
  const [st, setSt] = useState<Ready>({ file: null, link: null, linkDone: false, failed: false });
  const key = docKey(doc, cfg);
  const latest = useRef({ doc, cfg });
  latest.current = { doc, cfg };
  useEffect(() => {
    const { doc, cfg } = latest.current;
    let live = true;
    setSt({ file: null, link: null, linkDone: false, failed: false });
    const p = preparePdf(doc, cfg);
    p.file.then((file) => { if (live) setSt((s) => ({ ...s, file })); }, () => { if (live) setSt((s) => ({ ...s, failed: true, linkDone: true })); });
    p.link.then((link) => { if (live) setSt((s) => ({ ...s, link, linkDone: true })); });
    return () => { live = false; };
  }, [key]);
  return st;
}

/**
 * Sends the PDF file itself, with the bill text and the PDF link. Used by every PDF WhatsApp popup.
 * Phone: the share list opens with the file (the person picks WhatsApp and the chat). iPhones often drop the text that goes with a
 * file, so a second button then sends the text to the customer's chat. PC: a browser cannot put a file into a chat, so the PDF is
 * saved and the customer's chat opens with the text; the file is dragged in.
 */
export function WhatsAppPdfSection({ doc, phone: initial, onSent }: { doc: PrintDoc; phone?: string | null; onSent?: () => void }) {
  const { cfg } = usePosAccess();
  const [phone, setPhone] = useState(initial ?? doc.party?.phone ?? "");
  const pdf = usePreparedPdf(doc, cfg);
  const [canAttach, setCanAttach] = useState(false);
  const [fileSent, setFileSent] = useState(false);
  const typed = phone.replace(/\D/g, "").length > 0;
  const num = waDigits(phone);
  const badNumber = typed && !num;

  useEffect(() => {
    const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
    const probe = new File([new Blob(["%PDF"], { type: "application/pdf" })], "x.pdf", { type: "application/pdf" });
    setCanAttach(isMobileDevice() && typeof nav.share === "function" && !!nav.canShare?.({ files: [probe] }));
  }, []);

  // Plan switch off: the bill goes as text only, without the shared PDF link.
  const planOn = usePlanOn();
  const linkOn = planOn("documents", "Shared PDF links");
  const fileOn = planOn("documents", "PDF download");
  const text = withPdfLink(waMessage(doc, cfg.business.name), linkOn ? pdf.link : null);

  const openChat = () => {
    if (badNumber) return toast.error("Enter a valid WhatsApp number, or clear it to choose the chat in WhatsApp");
    openWhatsApp(num, text);
    onSent?.();
  };

  const sendFile = () => {
    const file = pdf.file;
    if (!file) return;
    const nav = navigator as Navigator & { canShare?: (d: { files: File[]; text?: string }) => boolean };
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    const data = nav.canShare?.({ files: [file], text }) ? { files: [file], text } : { files: [file] };
    navigator.share(data).then(
      () => setFileSent(true),
      (e) => { if (!(e instanceof Error && e.name === "AbortError")) toast.error("Could not open the share list. Use Send details + link instead."); },
    );
  };

  const saveAndOpenChat = () => {
    if (badNumber) return openChat();
    if (pdf.file) {
      downloadBlob(pdf.file, pdf.file.name);
      toast.success("PDF saved — drag it into the WhatsApp chat", { duration: 10000 });
    }
    openChat();
  };

  const attachMode = canAttach && fileOn;
  const saveMode = !canAttach && fileOn && !pdf.failed;
  const ready = pdf.linkDone && (!!pdf.file || pdf.failed);
  const spinner = <Loader2 className="animate-spin" />;

  return (
    <div className="space-y-3">
      <label className="block text-xs text-muted-foreground">WhatsApp number (optional)
        <input className="mt-1 h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground" value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && ready && !attachMode) (saveMode ? saveAndOpenChat : openChat)(); }} placeholder="03xx xxxxxxx — leave empty to pick the chat" inputMode="tel" />
      </label>
      {badNumber ? <p className="text-xs text-destructive">This number looks incomplete.</p> : null}
      {attachMode ? (
        <>
          <Button variant={fileSent ? "outline" : "default"} className="h-11 w-full gap-1.5" disabled={!ready || !pdf.file} onClick={sendFile}>
            {ready ? <FileText /> : spinner} {!ready ? "Preparing PDF…" : fileSent ? "Send PDF again" : "1. Send PDF file"}
          </Button>
          <Button variant={fileSent ? "default" : "outline"} className="h-11 w-full gap-1.5" disabled={!ready} onClick={openChat}>
            <MessageCircle /> 2. Send details + link
          </Button>
        </>
      ) : (
        <>
          <Button className="h-11 w-full gap-1.5" disabled={!ready} onClick={saveMode ? saveAndOpenChat : openChat}>
            {ready ? <MessageCircle /> : spinner} {!ready ? "Preparing PDF…" : num ? "Open WhatsApp chat" : "Open WhatsApp & choose chat"}
          </Button>
          {saveMode ? (
            <Button variant="outline" className="h-11 w-full gap-1.5" disabled={!pdf.file} onClick={() => pdf.file && downloadBlob(pdf.file, pdf.file.name)}><Download /> Download PDF file</Button>
          ) : null}
        </>
      )}
      <p className="rounded-xl border border-border bg-surface-2/60 p-3 text-xs text-muted-foreground">
        {attachMode
          ? fileSent
            ? <>If the bill details did not go with the PDF, press <b>Send details + link</b>.</>
            : <><b>Send PDF file</b>: pick WhatsApp, then the customer. <b>Send details + link</b> opens the customer&apos;s chat with the full bill written out.</>
          : saveMode
            ? <>The chat opens with the full bill written out, and the PDF is saved on this PC — <b>drag it into the chat</b> to send the file.</>
            : "The chat opens with the full bill written out."}
        {ready && linkOn && !pdf.link ? " The PDF link is not available right now, so only the details are sent as text." : null}
      </p>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer font-semibold">See the message</summary>
        <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-background p-3 font-sans text-foreground">{text}</pre>
      </details>
    </div>
  );
}

/** WhatsApp share popup for a document (preview window). */
export function WhatsAppSendDialog({ doc, onClose }: { doc: PrintDoc; business?: string; onClose: () => void }) {
  return (
    <div className="app-popup fixed inset-0 z-[70] flex items-center justify-center bg-foreground/50 p-2" role="dialog" aria-modal="true" aria-label="Send on WhatsApp">
      <div className="flex max-h-full w-full max-w-md flex-col overflow-auto rounded-xl border border-border bg-card p-4 shadow-2xl">
        <div className="mb-3 flex items-center gap-2">
          <MessageCircle className="text-primary" />
          <p className="mr-auto font-bold text-foreground">Send on WhatsApp</p>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close"><X /></Button>
        </div>
        <p className="mb-3 text-sm font-semibold text-foreground">{doc.title} {doc.number}</p>
        <WhatsAppPdfSection doc={doc} onSent={onClose} />
      </div>
    </div>
  );
}

/** Email share: PDF banata hai; mobile par share sheet, PC par PDF download + email app. */
export function EmailSendDialog({ doc, onClose }: { doc: PrintDoc; onClose: () => void }) {
  const { cfg } = usePosAccess();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (await sharePdf(doc, cfg, { via: "email", email })) onClose();
    } catch {
      toast.error("PDF could not be created. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app-popup fixed inset-0 z-[70] flex items-center justify-center bg-foreground/50 p-2" role="dialog" aria-modal="true" aria-label="Email PDF">
      <div className="flex max-h-full w-full max-w-md flex-col overflow-auto rounded-xl border border-border bg-card p-4 shadow-2xl">
        <div className="mb-3 flex items-center gap-2">
          <Mail className="text-primary" />
          <p className="mr-auto font-bold text-foreground">Email PDF</p>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close"><X /></Button>
        </div>
        <label className="block text-xs text-muted-foreground">Email address (optional)
          <input className="mt-1 h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="party@email.com" inputMode="email" />
        </label>
        <p className="mt-3 rounded-xl border border-border bg-surface-2/60 p-3 text-xs text-muted-foreground">
          On mobile, the share sheet opens with the PDF attached — choose your email app. On PC, the PDF downloads and your email app opens — attach the downloaded PDF there.
        </p>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={send} className="gap-1.5">
            {busy ? <Loader2 className="animate-spin" /> : <Mail />} {busy ? "Preparing PDF…" : "Send PDF by email"}
          </Button>
        </div>
      </div>
    </div>
  );
}
