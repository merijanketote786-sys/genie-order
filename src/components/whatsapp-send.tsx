import { usePlanOn } from "@/components/plan-gate";
import { pf } from "@/lib/plan-gate";
import { Button } from "@/components/ui/button";
import { usePosAccess } from "@/components/pos-access";
import { buildPdfBlob, pdfFileName } from "@/lib/print/dispatch";
import type { ResolvedCfg } from "@/lib/pos-config";
import type { PrintDoc } from "@/lib/print/render";
import { FileText, Loader2, Mail, MessageCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { waDigits, withPdfLink } from "@/lib/whatsapp-link";
import { waHeading, waMessage } from "@/lib/whatsapp-message";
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
 * Four WhatsApp buttons, used by every PDF WhatsApp popup.
 * "To this customer" opens that number's chat at once. A link that opens a chosen chat can carry text only, so its PDF button sends
 * the PDF as a link (on a PC the file is saved too, to drag in). "Choose the chat" ignores the number: on a phone the PDF button
 * hands the file itself to the share list. The popup stays open so both buttons can be pressed one after the other.
 */
export function WhatsAppPdfSection({ doc, phone: initial }: { doc: PrintDoc; phone?: string | null }) {
  const { cfg } = usePosAccess();
  const [phone, setPhone] = useState(initial ?? doc.party?.phone ?? "");
  const pdf = usePreparedPdf(doc, cfg);
  const [canAttach, setCanAttach] = useState(false);
  const [phoneDevice, setPhoneDevice] = useState(false);
  const num = waDigits(phone);
  const badNumber = phone.replace(/\D/g, "").length > 0 && !num;

  useEffect(() => {
    const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
    const probe = new File([new Blob(["%PDF"], { type: "application/pdf" })], "x.pdf", { type: "application/pdf" });
    setPhoneDevice(isMobileDevice());
    setCanAttach(isMobileDevice() && typeof nav.share === "function" && !!nav.canShare?.({ files: [probe] }));
  }, []);

  // Plan switches off: no shared link in the text, no PDF file.
  const planOn = usePlanOn();
  const link = planOn("documents", "Shared PDF links") ? pdf.link : null;
  const file = planOn("documents", "PDF download") ? pdf.file : null;
  const ready = pdf.linkDone && (!!pdf.file || pdf.failed);
  const text = withPdfLink(waMessage(doc, cfg.business.name), link);
  const pdfText = withPdfLink(waHeading(doc, cfg.business.name), link);
  const attach = canAttach && !!file;
  const saves = !phoneDevice && !!file;

  /** Opens the chat (or WhatsApp's chat list without a number) with the PDF link; on a PC the file is saved as well. */
  const openPdf = (to: string) => {
    if (saves && file) {
      downloadBlob(file, file.name);
      toast.success("PDF saved — drag it into the WhatsApp chat", { duration: 10000 });
    }
    openWhatsApp(to, pdfText);
  };

  const shareFile = () => {
    if (!file) return;
    const nav = navigator as Navigator & { canShare?: (d: { files: File[]; text?: string }) => boolean };
    const data = nav.canShare?.({ files: [file], text }) ? { files: [file], text } : { files: [file] };
    navigator.share(data).catch((e) => {
      if (!(e instanceof Error && e.name === "AbortError")) toast.error("Could not open the share list. Use Details + link instead.");
    });
  };

  const pdfIcon = ready ? <FileText /> : <Loader2 className="animate-spin" />;
  const noPdf = !ready || (!link && !saves);

  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-xl border border-border p-3" role="group" aria-label="To this customer">
        <label className="block text-xs text-muted-foreground"><b className="text-sm text-foreground">To this customer</b>
          <input className="mt-1 h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground" value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && ready && num) openWhatsApp(num, text); }} placeholder="WhatsApp number 03xx xxxxxxx" inputMode="tel" />
        </label>
        {badNumber ? <p className="text-xs text-destructive">This number looks incomplete.</p> : null}
        <div className="grid grid-cols-2 gap-2">
          <Button className="h-11 gap-1.5 px-2" disabled={noPdf || !num} onClick={() => openPdf(num)}>{pdfIcon} {saves ? "PDF" : "PDF link"}</Button>
          <Button className="h-11 gap-1.5 px-2" disabled={!ready || !num} onClick={() => openWhatsApp(num, text)}><MessageCircle /> Details + link</Button>
        </div>
        <p className="text-xs text-muted-foreground">{num ? "The customer's chat opens at once." : "Enter the number to open the customer's chat."}</p>
      </div>
      <div className="space-y-2 rounded-xl border border-border p-3" role="group" aria-label="Choose the chat in WhatsApp">
        <p className="text-sm font-bold text-foreground">Choose the chat in WhatsApp</p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-11 gap-1.5 px-2" disabled={attach ? !ready : noPdf} onClick={attach ? shareFile : () => openPdf("")}>{pdfIcon} {attach ? "PDF file" : saves ? "PDF" : "PDF link"}</Button>
          <Button variant="outline" className="h-11 gap-1.5 px-2" disabled={!ready} onClick={() => openWhatsApp("", text)}><MessageCircle /> Details + link</Button>
        </div>
        <p className="text-xs text-muted-foreground">{attach ? <><b>PDF file</b> sends the file itself: pick WhatsApp, then the chat.</> : "WhatsApp opens and you pick the chat. The number above is not used."}</p>
      </div>
      {saves ? <p className="text-xs text-muted-foreground">On a PC, <b>PDF</b> also saves the file — drag it into the chat to send the file itself.</p> : null}
      {ready && !link ? <p className="text-xs text-muted-foreground">The PDF link is not available right now, so the details go as text only.</p> : null}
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
        <WhatsAppPdfSection doc={doc} />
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
