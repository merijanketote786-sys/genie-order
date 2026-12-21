import { useRef, useState } from "react";
import { toast } from "sonner";
import { Wallet } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { payCommission } from "@/lib/pos-access.functions";
import { usePosAccess } from "@/components/pos-access";
import { posInput, rs } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PaymentDialogContent } from "@/components/payment-dialog-content";

const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/** Pay one salesman's commission for the report dates; saves the payment and its expense together. */
export function CommissionPayDialog({ salesman, from, to, storeId, onClose, onDone }: { salesman: { id: string; name: string; balance: number }; from: string; to: string; storeId?: string; onClose: () => void; onDone: () => void }) {
  const { cfg } = usePosAccess();
  const methods = cfg.payMethods.filter((m) => m !== "Credit");
  const [amount, setAmount] = useState(String(salesman.balance));
  const [method, setMethod] = useState(methods.includes(cfg.defaultPay) ? cfg.defaultPay : methods[0] ?? "Cash");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const ref = useRef(crypto.randomUUID());
  const pay = useServerFn(payCommission);

  const save = async () => {
    const a = Math.round(Number(amount) * 100) / 100;
    if (!(a > 0)) { toast.error("Enter a valid amount"); return; }
    if (a > salesman.balance + 0.005) { toast.error(`Amount cannot be more than the balance ${rs(salesman.balance)}`); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast.error("Choose the payment date"); return; }
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      const r = await pay({ data: { salesmanId: salesman.id, amount: a, from, to, date, method, clientRef: ref.current, ...(note.trim() ? { note: note.trim() } : {}), ...(storeId ? { storeId } : {}) } });
      toast.success(r.duplicate ? "This payment was already saved" : `${rs(a)} commission paid to ${salesman.name}`);
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the commission payment");
    } finally {
      setBusy(false);
      saving.current = false;
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving.current) onClose(); }}>
      <PaymentDialogContent open className="max-w-sm rounded-lg bg-card">
        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-4">
          <div>
            <DialogTitle className="pr-10 leading-normal tracking-normal">Pay commission — {salesman.name}</DialogTitle>
            <DialogDescription>For {from} to {to}</DialogDescription>
            <p className="mt-2 text-sm">Balance to pay <b className="text-destructive">{rs(salesman.balance)}</b></p>
          </div>
          <label className="block text-sm">Amount
            <input autoFocus disabled={busy} aria-label="Commission amount" inputMode="decimal" className={posInput} value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} />
          </label>
          <label className="block text-sm">Paid from
            <select disabled={busy} aria-label="Paid from" className={posInput} value={method} onChange={(e) => setMethod(e.target.value)}>
              {methods.map((m) => <option key={m}>{m}</option>)}
            </select>
          </label>
          <label className="block text-sm">Payment date
            <input disabled={busy} type="date" aria-label="Payment date" className={posInput} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="block text-sm">Note (optional)
            <input disabled={busy} aria-label="Note" maxLength={300} className={posInput} value={note} onChange={(e) => setNote(e.target.value)} />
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
