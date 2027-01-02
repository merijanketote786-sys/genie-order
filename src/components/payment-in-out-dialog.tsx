import { pf } from "@/lib/plan-gate";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PaymentDialogContent } from "@/components/payment-dialog-content";
import { Button } from "@/components/ui/button";
import { listCustomerBalances } from "@/lib/ledger.functions";
import { listSuppliers, partyPayment } from "@/lib/business.functions";
import { rs } from "@/components/pos-subnav";
import { usePosAccess } from "@/components/pos-access";
import { usePrintCenter } from "@/components/print-center";
import { newRef } from "@/lib/pos-errors";
import { paymentReferenceNote } from "@/lib/payment-reference";

type Party = { key: string; name: string; phone: string; kind: string; balance: number; customerId?: string; supplierId?: string };
const tail = (p: string) => p.replace(/\D/g, "").slice(-10);
const inputCls = "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary";

export function PaymentInOutDialog({ open, onOpenChange, dir, onDirChange, closeOnSave = true, customerId }: { open: boolean; onOpenChange: (v: boolean) => void; dir: "in" | "out"; onDirChange: (d: "in" | "out") => void; /** false when closing would unmount this component (and its receipt preview). */ closeOnSave?: boolean; /** Opens with this customer already chosen. */ customerId?: string }) {
  const qc = useQueryClient();
  const pc = usePrintCenter();
  const { cfg } = usePosAccess();
  const methods = cfg.payMethods.filter((m) => m !== "Credit");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Party | null>(null);
  const [hi, setHi] = useState(0);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("Cash");
  const [note, setNote] = useState("");
  const [invoiceRef, setInvoiceRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const opRef = useRef(newRef());
  const listRef = useRef<HTMLUListElement>(null);

  const c = useQuery({ queryKey: ["customer-balances", "pos"], queryFn: () => listCustomerBalances({ data: { posOnly: true } }), enabled: open });
  const s = useQuery({ queryKey: ["suppliers"], queryFn: () => listSuppliers(), enabled: open });

  useEffect(() => { if (!open) { setQ(""); setSel(null); setAmount(""); setNote(""); setInvoiceRef(""); setHi(0); setErr(""); } }, [open]);

  const map = new Map<string, Party>();
  for (const x of c.data?.customers ?? []) {
    const digits = x.phone.replace(/\D/g, "");
    const k = digits.length >= 7 ? `p${tail(x.phone)}` : `c${x.id}`;
    map.set(k, { key: k, name: x.name || x.phone || "No name", phone: x.phone, kind: "Customer", balance: x.balance, customerId: x.id });
  }
  const supplierCounts = new Map<string, number>();
  for (const x of s.data?.suppliers ?? []) { const digits = x.phone.replace(/\D/g, ""); if (digits.length >= 7) { const k = `p${tail(x.phone)}`; supplierCounts.set(k, (supplierCounts.get(k) ?? 0) + 1); } }
  for (const x of s.data?.suppliers ?? []) {
    const digits = x.phone.replace(/\D/g, "");
    const phoneKey = `p${tail(x.phone)}`;
    const k = digits.length >= 7 && supplierCounts.get(phoneKey) === 1 ? phoneKey : `s${x.id}`;
    const e = map.get(k);
    if (e) { e.balance -= x.balance; e.kind = "Customer · Supplier"; e.supplierId = x.id; }
    else map.set(k, { key: k, name: x.name, phone: x.phone, kind: "Supplier", balance: -x.balance, supplierId: x.id });
  }
  const ql = q.trim().toLowerCase();
  const list = [...map.values()].filter((p) => !ql || p.name.toLowerCase().includes(ql) || p.phone.includes(ql)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 200);

  useEffect(() => { listRef.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" }); }, [hi]);

  const pick = (p: Party) => { setSel(p); setQ(""); };
  // Choose the asked-for customer once per opening, so "Change" still works afterwards.
  const preset = useRef<string | null>(null);
  const wanted = open && customerId && c.isFetchedAfterMount && !s.isLoading ? [...map.values()].find((p) => p.customerId === customerId) : undefined;
  useEffect(() => {
    if (!open) { preset.current = null; return; }
    if (wanted && preset.current !== customerId) { preset.current = customerId!; setSel(wanted); }
  }, [open, customerId, wanted]);

  const save = async () => {
    const a = Number(amount);
    if (busy) return;
    if (!sel) { setErr("Select a party from the list first."); return; }
    if (!(a > 0)) { setErr("Enter the payment amount."); return; }
    setErr("");
    // In: customer receipt preferred; Out: supplier payment preferred.
    const kind = dir === "in" ? (sel.customerId ? "receipt" : "supplier_receipt") : (sel.supplierId ? "supplier_payment" : "customer_payment_out");
    const partyId = kind === "receipt" || kind === "customer_payment_out" ? sel.customerId : sel.supplierId;
    if (!partyId) { setErr("Select a party from the list first."); return; }
    setBusy(true);
    try {
      const paymentNote = paymentReferenceNote(invoiceRef, note);
      await partyPayment({ data: { kind, partyId, amount: a, method, note: paymentNote, clientRef: opRef.current } });
      opRef.current = newRef();
      toast.success(`${dir === "in" ? "Payment In" : "Payment Out"} ${rs(a)} saved`);
      const after = sel.balance + (dir === "in" ? -a : a);
      pc.afterSave({
        kind: "receipt", title: dir === "in" ? "Payment In Receipt" : "Payment Out Voucher",
        number: `${dir === "in" ? "PIN" : "POUT"}-${Date.now().toString().slice(-6)}`, date: new Date(),
        party: { label: dir === "in" ? "Received from" : "Paid to", name: sel.name, phone: sel.phone },
        payments: [{ method, amount: a }],
        totals: [{ label: dir === "in" ? "Amount received" : "Amount paid", value: a, bold: true }, { label: after >= 0 ? "Balance (receivable)" : "Balance (payable)", value: Math.abs(after) }],
        notes: paymentNote,
      }, "receipt");
      setSel(null); setAmount(""); setNote(""); setInvoiceRef("");
      await Promise.all(["customer-balances", "suppliers", "cust-bal", "cust-ledger", "sup-ledger", "party-ledger-c", "party-ledger-s", "pos-detailed-report", "pos-dashboard"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      if (closeOnSave) onOpenChange(false);
    } catch (e) { const m = e instanceof Error && e.message ? e.message : "Payment could not be saved. Please try again."; setErr(m); toast.error(m); }
    setBusy(false);
  };

  return (
    <>
      {pc.node}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <PaymentDialogContent open={open} className="max-w-lg">
          <DialogHeader className="shrink-0 px-5 pb-2 pt-5 pr-14"><DialogTitle>{dir === "in" ? "Payment In" : "Payment Out"}</DialogTitle></DialogHeader>
          <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => {
            e.preventDefault();
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            void save();
          }}>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 pb-4">
          <div className="grid grid-cols-2 gap-2">
            <Button data-pf={pf("parties", "Payment In")} type="button" variant={dir === "in" ? "default" : "outline"} onClick={() => onDirChange("in")}>Payment In</Button>
            <Button data-pf={pf("parties", "Payment Out")} type="button" variant={dir === "out" ? "default" : "outline"} onClick={() => onDirChange("out")}>Payment Out</Button>
          </div>
          {sel ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-primary bg-accent p-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{sel.name}</p>
                <p className="truncate text-xs text-muted-foreground">{sel.phone || "No phone"}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className={`text-sm font-bold ${sel.balance > 0 ? "text-success" : "text-destructive"}`}>{rs(Math.abs(sel.balance))}</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => setSel(null)}>Change</Button>
              </div>
            </div>
          ) : (
            <>
              <input autoFocus aria-label="Search customer or supplier" value={q} onChange={(e) => { setQ(e.target.value); setHi(0); }} placeholder="Search customer or supplier" className={inputCls}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(list.length - 1, h + 1)); }
                  else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
                  else if (e.key === "Enter" && list[hi]) { e.preventDefault(); pick(list[hi]); }
                }} />
              <ul ref={listRef} role="listbox" className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {c.isLoading || s.isLoading ? <li className="p-3 text-center text-sm text-muted-foreground">Loading parties…</li> : null}
                {!c.isLoading && !s.isLoading && !list.length ? <li className="p-3 text-center text-sm text-muted-foreground">No parties found</li> : null}
                {list.map((p, i) => (
                  <li key={p.key} data-i={i} role="option" aria-selected={i === hi}>
                    <Button variant="ghost" type="button" onMouseEnter={() => setHi(i)} onClick={() => pick(p)} className={`h-auto w-full justify-between gap-2 rounded-none px-3 py-2 text-left ${i === hi ? "bg-accent" : ""}`}>
                      <span className="min-w-0"><b className="block truncate text-sm">{p.name}</b><span className="text-xs text-muted-foreground">{p.kind}{p.phone ? ` · ${p.phone}` : ""}</span></span>
                      <span className={`shrink-0 text-sm font-bold ${p.balance > 0 ? "text-success" : "text-destructive"}`}>{rs(Math.abs(p.balance))}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="grid grid-cols-2 gap-2">
            <input className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} placeholder="Amount" aria-label="Amount" />
            <select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Method">{methods.map((m) => <option key={m}>{m}</option>)}</select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input data-pf={pf("parties", "Optional payment invoice reference")} aria-label="Invoice number (optional)" maxLength={100} disabled={busy} className={inputCls} value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} placeholder="Invoice no. (optional)" />
            <input maxLength={180} className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Note (optional)" />
          </div>
          </div>
          <div className="shrink-0 space-y-2 border-t border-border bg-background px-5 py-3">
            {err ? <p role="alert" className="max-h-20 overflow-y-auto rounded-lg border border-destructive bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p> : null}
            <Button type="submit" className="h-12 w-full" disabled={busy}>{busy ? "Saving…" : dir === "in" ? "Save Payment In" : "Save Payment Out"}</Button>
          </div>
          </form>
        </PaymentDialogContent>
      </Dialog>
    </>
  );
}
