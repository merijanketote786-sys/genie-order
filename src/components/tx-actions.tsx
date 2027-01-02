import { useState, type MouseEvent, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { Ban, MoreVertical, Pencil, Printer, ReceiptText, Share2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { pf } from "@/lib/plan-gate";
import { usePlanOn } from "@/components/plan-gate";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { usePinPrompt, usePosAccess } from "@/components/pos-access";
import { usePrintCenter } from "@/components/print-center";
import { ShareDialog } from "@/components/share-dialog";
import { useSideWork } from "@/components/side-work";
import { askReason } from "@/lib/ask-reason";
import { cancelWithPin } from "@/lib/pos-access.functions";
import { cancelDoc, cancelPurchase, cancelPurchaseOrder, deletePartyPayment, getPaymentReceipt, getPurchaseItems } from "@/lib/business.functions";
import { deletePosDoc, getSaleForEdit } from "@/lib/pos.functions";
import { savedSaleToDoc, type SavedSaleRow } from "@/lib/pos-saved-invoice";
import { billingHandoff, savedPaymentToDoc, savedPurchaseToDoc } from "@/lib/saved-docs";
import { txRules, type Tx } from "@/lib/tx-rules";
import { openTxEdit, refreshTxLists, txEditOpen } from "@/lib/tx-edit";
import type { PrintDoc } from "@/lib/print/render";

export type { Tx } from "@/lib/tx-rules";

/* ------------------------------- Menu for one row ------------------------------- */

async function loadDoc(t: Tx): Promise<PrintDoc> {
  if (t.load) return t.load();
  if (t.kind === "sale") return savedSaleToDoc((await getSaleForEdit({ data: { id: t.id } })).sale as unknown as SavedSaleRow);
  if (t.kind === "payment") return savedPaymentToDoc(await getPaymentReceipt({ data: { id: t.id } }));
  const r = await getPurchaseItems({ data: { id: t.id } });
  if (!r.purchase) throw new Error("Purchase not found");
  return savedPurchaseToDoc(r.purchase, r.items);
}

/** Keeps preview, share and PIN popups usable when the list itself is inside a popup. */
function Layer({ children }: { children: ReactNode }) {
  return (
    <DialogPrimitive.Root open modal={false}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content aria-describedby={undefined} onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()} className="fixed inset-0 z-50 outline-none">
          <DialogPrimitive.Title className="sr-only">Transaction</DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * The 3-dots menu of a saved transaction: Edit, Cancel, Reprint, Preview, Share, all from the list itself.
 * Billing / Purchases open only from Edit or a double click. Reprint and preview read the saved record, so they show its own date and save nothing.
 * Render `node` once, `menu(t)` in each row and spread `rowProps(t)` on the row. `onEdit` replaces the normal edit screen.
 */
export function useTxActions({ onEdit, onChanged }: { onEdit?: (t: Tx) => void; onChanged?: () => void } = {}) {
  const qc = useQueryClient();
  const pc = usePrintCenter();
  const pfOn = usePlanOn();
  const { can } = usePosAccess();
  const side = useSideWork();
  const [pinNode, askPin] = usePinPrompt();
  const [pinOpen, setPinOpen] = useState(false);
  const [share, setShare] = useState<PrintDoc | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (f: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try { await f(); } catch (e) { toast.error(e instanceof Error ? e.message : "Action failed"); } finally { setBusy(false); }
  };
  const rules = (t: Tx) => txRules(t, can, pfOn);
  const preview = (t: Tx) => run(async () => pc.preview(await loadDoc(t), true));

  const edit = (t: Tx) => {
    if (onEdit) return onEdit(t);
    void run(async () => {
      // Replacing an edit that is still open would lose what was typed there.
      if (txEditOpen()) throw new Error("Save or close the transaction you are editing first.");
      if (t.kind === "purchase") return openTxEdit({ kind: "purchase", id: t.id, number: t.number });
      const sale = (await getSaleForEdit({ data: { id: t.id } })).sale as unknown as SavedSaleRow;
      if (sale.status === "cancelled") throw new Error(`${sale.doc_number} is cancelled and cannot be edited`);
      if (sale.status === "converted") throw new Error(`${sale.doc_number} is already an invoice. Edit the invoice instead.`);
      sessionStorage.setItem("pos-open-doc", billingHandoff(sale));
      // Inside Billing's "Other work" it opens as a new bill tab next to the open bills.
      if (side) side.openBill(); else openTxEdit({ kind: "sale", id: t.id, number: sale.doc_number });
    });
  };

  const cancel = async (t: Tx) => {
    const name = t.number || "this transaction";
    if (rules(t).cancelLabel === "Delete") {
      if (!window.confirm(`Delete ${name}? This cannot be undone.`)) return;
      return run(async () => {
        if (t.kind === "payment") await deletePartyPayment({ data: { id: t.id } }); else await deletePosDoc({ data: { id: t.id } });
        toast.success(`${name} deleted`); refreshTxLists(qc); onChanged?.();
      });
    }
    const reason = await askReason(`${t.cancelLabel ?? "Cancel"} ${name}?`, "Yes, cancel it");
    if (reason === null) return;
    return run(async () => {
      if (t.cancel) await t.cancel(reason);
      else if (t.kind === "purchase") await (t.docType === "order" ? cancelPurchaseOrder : cancelPurchase)({ data: { id: t.id, reason } });
      else {
        try { await cancelDoc({ data: { id: t.id, reason } }); }
        catch (e) {
          if (!(e instanceof Error) || !e.message.includes("PIN")) throw e;
          setPinOpen(true);
          const pin = await askPin("Not allowed to cancel — enter manager PIN.").finally(() => setPinOpen(false));
          if (!pin) return;
          await cancelWithPin({ data: { id: t.id, reason, pin } });
        }
      }
      toast.success(`${name} cancelled`); refreshTxLists(qc); onChanged?.();
    });
  };

  const open = (t: Tx) => { if (rules(t).edit) edit(t); else void preview(t); };

  const menu = (t: Tx, extra?: ReactNode) => {
    const r = rules(t);
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="icon-sm" variant="ghost" title="Actions" aria-label={`Actions for ${t.number || "transaction"}`} disabled={busy} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            <MoreVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={4} collisionPadding={12} className="min-w-44" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          {r.edit ? <DropdownMenuItem className="min-h-9" onSelect={() => edit(t)}><Pencil /> Edit</DropdownMenuItem> : null}
          {r.cancelLabel ? <DropdownMenuItem className="min-h-9 text-destructive focus:text-destructive" onSelect={() => void cancel(t)}>{r.cancelLabel === "Delete" ? <Trash2 /> : <Ban />} {r.cancelLabel}</DropdownMenuItem> : null}
          {r.print ? <>
            <DropdownMenuItem className="min-h-9" onSelect={() => void run(async () => pc.print(await loadDoc(t), { reprint: true }))}><Printer /> Reprint</DropdownMenuItem>
            <DropdownMenuItem className="min-h-9" onSelect={() => void preview(t)}><ReceiptText /> Preview</DropdownMenuItem>
            <DropdownMenuItem data-pf={pf("documents", "WhatsApp bill sharing")} className="min-h-9" onSelect={() => void run(async () => setShare(await loadDoc(t)))}><Share2 /> Share</DropdownMenuItem>
          </> : null}
          {extra}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const rowProps = (t: Tx) => ({
    title: rules(t).edit ? "Double-click to open and edit" : "Double-click to preview",
    onDoubleClick: (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest("button, a, input, select, textarea")) return;
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      open(t);
    },
  });

  const node = pc.open || share || pinOpen ? (
    <Layer>
      {pc.node}
      {share ? <ShareDialog title={share.number} doc={share} phone={share.party?.phone} onOpenPdf={() => pc.preview(share, true)} onClose={() => setShare(null)} /> : null}
      {pinNode}
    </Layer>
  ) : null;

  return { menu, rowProps, node, preview };
}
