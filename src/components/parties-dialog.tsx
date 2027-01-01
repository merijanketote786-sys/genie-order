// Parties dialog — same combined parties browser as the Suppliers page, in a popup.
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PaymentDialogContent } from "@/components/payment-dialog-content";
import { PartyBrowser } from "@/components/party-browser";
import { useCloseOnTxEdit } from "@/lib/tx-edit";

export function PartiesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  useCloseOnTxEdit(() => onOpenChange(false));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <PaymentDialogContent open={open} className="max-w-4xl">
        <DialogHeader className="shrink-0 px-5 pb-2 pt-5 pr-14"><DialogTitle>Parties</DialogTitle></DialogHeader>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-5">
        <PartyBrowser enabled={open} />
        </div>
      </PaymentDialogContent>
    </Dialog>
  );
}
