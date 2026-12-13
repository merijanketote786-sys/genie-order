import { useRef, useState } from "react";
import { toast } from "sonner";
import { receiveSalePayment } from "@/lib/business.functions";
import { PAY_METHODS } from "@/lib/pos";
import { posInput, rs } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { PaymentDialogContent } from "@/components/payment-dialog-content";
import { Wallet } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";

const newRef = () => crypto.randomUUID();

export function ReceivePaymentDialog({ sale, onClose, onDone }: { sale: { id: string; doc_number: string; customer_name: string | null; balance: number }; onClose: () => void; onDone: (amount: number, method: string) => void }) {
  const [amount, setAmount] = useState(String(Number(sale.balance)));
  const [method, setMethod] = useState("Cash");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const receivePayment = useServerFn(receiveSalePayment);
  const ref = useRef(newRef());
  const bal = Number(sale.balance);

  const save = async () => {
    const a = Math.round(Number(amount) * 100) / 100;
    if (!(a > 0)) { toast.error("Enter a valid amount"); return; }
    if (a > bal + 0.005) { toast.error(`Amount cannot be more than balance ${rs(bal)}`); return; }
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      await receivePayment({ data: { saleId: sale.id, amount: a, method, note: note.trim() || undefined, clientRef: ref.current } });
      toast.success(`${rs(a)} received on ${sale.doc_number}`);
      onDone(a, method);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Payment could not be saved.");
      setBusy(false);
      saving.current = false;
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving.current) onClose(); }}>
      <PaymentDialogContent open className="max-w-sm rounded-lg bg-card">
        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-4">
        <div>
          <DialogTitle className="pr-10 leading-normal tracking-normal">Payment In — {sale.doc_number}</DialogTitle>
          <DialogDescription>{sale.customer_name || "Walk-in"}</DialogDescription>
          <p className="mt-2 text-sm">Remaining amount <b className="text-destructive">{rs(bal)}</b></p>
        </div>
        <label className="block text-sm">Amount received
          <input autoFocus disabled={busy} aria-label="Amount received" inputMode="decimal" className={posInput} value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} />
        </label>
        <label className="block text-sm">Method
          <select disabled={busy} aria-label="Method" className={posInput} value={method} onChange={(e) => setMethod(e.target.value)}>
            {PAY_METHODS.filter((m) => m !== "Credit").map((m) => <option key={m}>{m}</option>)}
          </select>
        </label>
        <label className="block text-sm">Note (optional)
          <input disabled={busy} aria-label="Note" className={posInput} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-border bg-card p-3">
          <Button variant="outline" size="sm" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={busy} onClick={() => void save()}><Wallet />{busy ? "Saving…" : "Save payment"}</Button>
        </div>
      </PaymentDialogContent>
    </Dialog>
  );
}
