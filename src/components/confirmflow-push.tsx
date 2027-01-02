import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { listCourierAccounts, pushOrderToConfirmFlow } from "@/lib/courier.functions";
import type { PreviewAction } from "@/components/print-center";
import { CourierBookingDialog, type BookSource } from "@/components/courier-booking-dialog";
import { COURIER_NAMES } from "@/lib/courier-ui";
import { receiptTotals, type ReceiptInput } from "@/lib/pos";

/** Booking details for a bill/invoice, used when the shipping method is a courier other than ConfirmFlow. */
export function receiptBook(r: ReceiptInput, saleId: string | null): BookSource {
  const total = receiptTotals(r).total;
  return {
    saleId, docNumber: r.invoiceNumber === "Draft" ? "" : r.invoiceNumber, name: r.customerName ?? "", phone: r.customerPhone ?? "",
    address: r.customerAddress ?? "", city: r.customerCityArea ?? "", cod: Math.max(0, Math.round((total - (Number(r.paid) || 0)) * 100) / 100),
    shippingCharges: Number(r.delivery) || 0, items: r.lines.map((l) => `${l.name} x ${l.qty}`).join("\n"),
  };
}

/** Invoices and open estimates can go to ConfirmFlow; converted estimates are pushed as their invoice. */
export function canPushDoc(d: { doc_type?: string | null; status?: string | null }) {
  return (d.doc_type === "sale" || d.doc_type === "quotation") && d.status !== "cancelled" && d.status !== "converted";
}

/** An unsaved bill, sent with the details shown in the billing page's WhatsApp popup. */
export type DraftPush = {
  clientRef: string; orderNumber?: string; kind: "sale" | "quotation"; sourceSaleId?: string; name: string; phone: string; city: string; address: string;
  total: number; delivery: number; paid: number; note?: string;
  lines: { name: string; qty: number; rate?: number; sku?: string; unit?: string }[];
};
export type Target = { saleId: string; label: string; /** Needed when the shipping method is another courier. */ book?: BookSource } | { shipmentId: string; label: string } | { draft: DraftPush; label: string; book?: BookSource; /** Receives the number reserved for an unsaved bill so it saves with the same number. */ onNumber?: (n: string) => void };
export type Needs = { missing: string[]; name: string; phone: string; city: string; address: string };

const FIELD_LABEL: Record<string, string> = { name: "Customer name", phone: "Phone", city: "City", address: "Address" };

/** One-click "Push to ConfirmFlow". Asks only for missing customer details, then pushes. */
export function useConfirmFlowPush(business = "") {
  const qc = useQueryClient();
  const list = useServerFn(listCourierAccounts);
  const push = useServerFn(pushOrderToConfirmFlow);
  const accQ = useQuery({ queryKey: ["courier-accounts"], queryFn: () => list(), staleTime: 30_000 });
  // Shipping method = the firm's default courier account (ConfirmFlow or a courier with an API key), chosen in Shipments.
  const usable = (accQ.data?.accounts ?? []).filter((a) => a.isActive && a.courier !== "manual");
  const methodAcc = usable.find((a) => a.isDefault) ?? usable.find((a) => a.courier === "confirmflow") ?? null;
  const available = !!methodAcc;
  const isConfirmFlow = methodAcc?.courier === "confirmflow";
  const method = methodAcc ? methodAcc.label || COURIER_NAMES[methodAcc.courier] || methodAcc.courier : "";
  const label = method ? `Push to ${method}` : "Push to ConfirmFlow";
  const [booking, setBooking] = useState<BookSource | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ target: Target; needs: Needs } | null>(null);

  async function run(target: Target, overrides?: Partial<Needs>): Promise<boolean> {
    const r = await runFull(target, overrides);
    return r.ok;
  }
  /** Same as run, but also reports the invoice/estimate number ConfirmFlow got (for unsaved bills). */
  async function runFull(target: Target, overrides?: Partial<Needs>): Promise<{ ok: boolean; orderNumber?: string }> {
    if (!isConfirmFlow) {
      // Another courier: open its booking form prefilled; nothing is sent until the user presses Book.
      if (!methodAcc) return { ok: false };
      const book = "book" in target ? target.book : undefined;
      if (!book) { toast.error(`Open Invoices → Create Shipment to book with ${method}`); return { ok: false }; }
      setBooking(book);
      return { ok: true };
    }
    const key = "saleId" in target ? target.saleId : "draft" in target ? target.draft.clientRef : target.shipmentId;
    if (busy) return { ok: false };
    setBusy(key);
    try {
      const ref = "saleId" in target ? { saleId: target.saleId } : "draft" in target ? { draft: target.draft } : { shipmentId: target.shipmentId };
      const r = await push({ data: { ...ref, overrides: overrides ?? {} } });
      if (r.ok) {
        toast.success(`${target.label}: ${r.message}${r.orderId && !r.message.includes("#") ? ` Order #${r.orderId}` : ""}`);
        qc.invalidateQueries({ queryKey: ["shipments"] }); qc.invalidateQueries({ queryKey: ["shipment-detail"] }); qc.invalidateQueries({ queryKey: ["confirmflow-status"] });
        if (r.orderNumber && "draft" in target) target.onNumber?.(r.orderNumber);
        return { ok: true, orderNumber: r.orderNumber };
      }
      if ("needs" in r) { setAsk({ target, needs: r.needs }); return { ok: false }; }
      if (r.orderNumber && "draft" in target) target.onNumber?.(r.orderNumber);
      toast.error(`${target.label}: ${r.error}`);
      return { ok: false, orderNumber: r.orderNumber };
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not push to ConfirmFlow");
      return { ok: false };
    } finally { setBusy(null); }
  }

  const askNode: ReactNode = ask ? <MissingDialog label={label} ask={ask} busy={!!busy} onClose={() => setAsk(null)} onSubmit={async (v) => { const clean = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x ?? "").trim()]).filter(([, x]) => x)); if (await run(ask.target, clean)) setAsk(null); }} /> : null;
  const node: ReactNode = <>{askNode}{booking && methodAcc ? <CourierBookingDialog source={booking} business={business} accountId={methodAcc.id} onClose={() => setBooking(null)} /> : null}</>;
  const previewActions = (saleId: string | null | undefined, docLabel: string, book?: BookSource): PreviewAction[] | undefined =>
    available && saleId && (isConfirmFlow || book) ? [{ label, icon: <Send />, onClick: () => void run({ saleId, label: docLabel, book }) }] : undefined;
  return { available, isConfirmFlow, method, methodAccountId: methodAcc?.id ?? null, label, busy, push: (t: Target) => void run(t), pushAsync: (t: Target) => run(t), previewActions, node };
}

export function MissingDialog({ label, ask, busy, onClose, onSubmit }: { label: string; ask: { target: { label: string }; needs: Needs }; busy: boolean; onClose: () => void; onSubmit: (v: Partial<Needs>) => Promise<void> }) {
  const [v, setV] = useState({ name: ask.needs.name, phone: ask.needs.phone, city: ask.needs.city, address: ask.needs.address });
  const fields = ["name", "phone", "city", "address"] as const;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[min(28rem,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle>Push {ask.target.label} to ConfirmFlow</DialogTitle>
          <DialogDescription>ConfirmFlow needs these customer details. Missing: {ask.needs.missing.map((m) => FIELD_LABEL[m] ?? m).join(", ")}.</DialogDescription>
        </DialogHeader>
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void onSubmit(v); }}>
          {fields.map((k) => (
            <label key={k} className="block space-y-1 text-sm">
              <span className={ask.needs.missing.includes(k) ? "font-medium text-destructive" : "text-muted-foreground"}>{FIELD_LABEL[k]}</span>
              <Input value={v[k]} autoFocus={k === ask.needs.missing[0]} inputMode={k === "phone" ? "tel" : undefined} maxLength={k === "address" ? 2000 : k === "name" ? 255 : 100} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
            </label>
          ))}
          <div className="flex gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" className="flex-1" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Send />} {label}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
