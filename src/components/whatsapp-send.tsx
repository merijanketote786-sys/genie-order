import { usePlanOn } from "@/components/plan-gate";
import { pf } from "@/lib/plan-gate";
import { Button } from "@/components/ui/button";
import { usePosAccess } from "@/components/pos-access";
import { buildPdfBlob, pdfFileName } from "@/lib/print/dispatch";
import type { ResolvedCfg } from "@/lib/pos-config";
import type { PrintDoc } from "@/lib/print/render";
import { Download, Loader2, Mail, MessageCircle, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { waDigits, withPdfLink } from "@/lib/whatsapp-link";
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

export function waMessage(doc: PrintDoc, business: string) {
  const money = (n: number) => `Rs ${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString("en-PK")}`;
  const date = new Date(doc.date);
  const out: string[] = [...(business ? [`*${business}*`] : []), `${doc.title} ${doc.number}`.trim(), `Date: ${isNaN(date.getTime()) ? String(doc.date) : date.toLocaleDateString("en-PK")}`];
  if (doc.party?.name) out.push(`${doc.party.label || "Customer"}: ${doc.party.name}`);
  if (doc.party?.phone) out.push(`Phone: ${doc.party.phone}`);
  if (doc.party?.address) out.push(`Address: ${doc.party.address}`);
  doc.meta?.forEach(([k, v]) => { if (v) out.push(`${k}: ${v}`); });
  if (doc.table?.rows.length) {
    out.push("", `Items (${doc.table.rows.length}):`);
    const head = doc.table.head;
    doc.table.rows.slice(0, 60).forEach((r, i) => out.push(`${i + 1}. ${r[0]} — ${r.slice(1).map((v, j) => `${head[j + 1]}: ${v}`).join(", ")}`));
    if (doc.table.rows.length > 60) out.push(`...and ${doc.table.rows.length - 60} more items`);
  }
  if (doc.lines?.length) {
    out.push("");
    doc.lines.slice(0, 40).forEach((l, i) => out.push(`${i + 1}. ${l.name} — ${l.qty}${l.unit ? " " + l.unit : ""} × ${money(l.rate)} = ${money(l.total)}`));
    if (doc.lines.length > 40) out.push(`...and ${doc.lines.length - 40} more items`);
  }
  if (doc.totals?.length) { out.push(""); doc.totals.forEach((t) => out.push(`${t.bold ? "*" : ""}${t.label}: ${t.neg ? "-" : ""}${money(t.value)}${t.bold ? "*" : ""}`)); }
  if (doc.paid != null) out.push(`Paid: ${money(doc.paid)}`);
  if (doc.balance != null) out.push(`Balance: ${money(doc.balance)}`);
  if (doc.notes) out.push("", doc.notes);
  out.push("", "Thank you!");
  return out.join("\n");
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

/** Phone input + "Open WhatsApp" + (mobile) "Attach PDF file". Used by every PDF WhatsApp popup. */
export function WhatsAppPdfSection({ doc, phone: initial, onSent }: { doc: PrintDoc; phone?: string | null; onSent?: () => void }) {
  const { cfg } = usePosAccess();
  const [phone, setPhone] = useState(initial ?? doc.party?.phone ?? "");
  const pdf = usePreparedPdf(doc, cfg);
  const [canAttach, setCanAttach] = useState(false);
  const typed = phone.replace(/\D/g, "").length > 0;
  const num = waDigits(phone);
  const badNumber = typed && !num;

  useEffect(() => {
    const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
    const probe = new File([new Blob(["%PDF"], { type: "application/pdf" })], "x.pdf", { type: "application/pdf" });
    setCanAttach(isMobileDevice() && typeof nav.share === "function" && !!nav.canShare?.({ files: [probe] }));
  }, []);

  // Plan switch off: the bill goes as text only, without the shared PDF link.
  const linkOn = usePlanOn()("documents", "Shared PDF links");
  const text = withPdfLink(waMessage(doc, cfg.business.name), linkOn ? pdf.link : null);

  const openChat = () => {
    if (badNumber) return toast.error("Enter a valid WhatsApp number, or clear it to choose the chat in WhatsApp");
    openWhatsApp(num, text);
    onSent?.();
  };

  const attach = () => {
    const file = pdf.file;
    if (!file) return;
    const nav = navigator as Navigator & { canShare?: (d: { files: File[]; text?: string }) => boolean };
    const plain = waMessage(doc, cfg.business.name);
    void navigator.clipboard?.writeText(plain).catch(() => undefined);
    const data = nav.canShare?.({ files: [file], text: plain }) ? { files: [file], text: plain } : { files: [file] };
    navigator.share(data).then(
      () => { toast.success("PDF shared — the bill text is also copied"); onSent?.(); },
      (e) => { if (!(e instanceof Error && e.name === "AbortError")) toast.error("Could not open the share list. Use Open WhatsApp instead."); },
    );
  };

  const downloadPdf = () => {
    const file = pdf.file;
    if (!file) return;
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast.success("PDF downloaded — drag it into the WhatsApp chat to send");
  };

  return (
    <div className="space-y-3">
      <label className="block text-xs text-muted-foreground">WhatsApp number (optional)
        <input className="mt-1 h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground" value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && pdf.linkDone) openChat(); }} placeholder="03xx xxxxxxx — leave empty to pick the chat" inputMode="tel" />
      </label>
      {badNumber ? <p className="text-xs text-destructive">This number looks incomplete.</p> : null}
      <Button className="h-11 w-full gap-1.5" disabled={!pdf.linkDone} onClick={openChat}>
        {pdf.linkDone ? <MessageCircle /> : <Loader2 className="animate-spin" />}
        {pdf.linkDone ? (num ? "Open WhatsApp chat" : "Open WhatsApp & choose chat") : "Preparing PDF…"}
      </Button>
      {canAttach ? (
        <Button data-pf={pf("documents", "PDF download")} variant="outline" className="h-11 w-full gap-1.5" disabled={!pdf.file} onClick={attach}>
          {pdf.file ? <Paperclip /> : <Loader2 className="animate-spin" />} Attach PDF file
        </Button>
      ) : (
        <Button data-pf={pf("documents", "PDF download")} variant="outline" className="h-11 w-full gap-1.5" disabled={!pdf.file} onClick={downloadPdf}>
          {pdf.file ? <Download /> : <Loader2 className="animate-spin" />} Download PDF file
        </Button>
      )}
      <p className="rounded-xl border border-border bg-surface-2/60 p-3 text-xs text-muted-foreground">
        {!pdf.linkDone
          ? "Getting the PDF ready…"
          : pdf.link && linkOn
            ? <>The message includes a <b>PDF link</b> — the customer taps it to open the bill. Nothing is downloaded on this device.</>
            : "PDF link is not available right now (offline, or demo). The bill details are sent as text."}
        {canAttach ? <> <b>Attach PDF file</b> sends the file itself — pick WhatsApp, then the chat.</> : <> <b>Download PDF file</b> saves the PDF on this PC — drag it into the WhatsApp chat to send the file itself.</>}
      </p>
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
