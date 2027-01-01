// Small shared pieces of the Stock transfer page.
import { useEffect, useState, type ReactNode } from "react";
import type { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Ban, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { transferDoc } from "@/lib/transfer-doc";
import { closeTransferOrder, type TransferStatus } from "@/lib/transfer-orders.functions";
import { fmtQty, parseQty } from "@/lib/transfer-board";
import { cn } from "@/lib/utils";

/** 16px text on phones: smaller inputs make iPhones zoom the page. */
export const field = "h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-base text-foreground outline-none focus:border-primary disabled:opacity-60 sm:text-sm";
export const card = "min-w-0 rounded-xl border border-border bg-card p-3 sm:p-4";

export const fmtDate = (s: string | Date | null) => (s ? new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
export const copyText = (t: string) => navigator.clipboard?.writeText(t).then(() => toast.success(`${t} copied`), () => toast.error("Copy failed"));
export const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export const refreshTransfers = (qc: ReturnType<typeof useQueryClient>) =>
  Promise.all(["transfer-orders", "store-stock", "inventory", "stock-ledger"].map((k) => qc.invalidateQueries({ queryKey: [k] })));

export type DocInput = Parameters<typeof transferDoc>[0];

const STATUS: Record<TransferStatus, { label: string; tone: string }> = {
  open: { label: "Waiting", tone: "bg-warning/30 text-foreground" },
  completed: { label: "Transferred", tone: "bg-success/15 text-success" },
  cancelled: { label: "Cancelled", tone: "bg-muted text-muted-foreground" },
  rejected: { label: "Rejected", tone: "bg-destructive/15 text-destructive" },
};
export function StatusBadge({ s, edited }: { s: TransferStatus; edited?: boolean }) {
  return <span className={cn("inline-block shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold", STATUS[s].tone)}>{STATUS[s].label}{s === "open" && edited ? " · edited" : ""}</span>;
}

export function RouteLine({ from, to, className }: { from: string; to: string; className?: string }) {
  return (
    <span className={cn("flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-foreground", className)}>
      <b className="min-w-0 font-semibold [overflow-wrap:anywhere]">{from}</b><ArrowRight aria-label="to" className="size-3.5 shrink-0 text-muted-foreground" /><b className="min-w-0 font-semibold [overflow-wrap:anywhere]">{to}</b>
    </span>
  );
}

/** − quantity + with the unit; typing works as in every other quantity box. */
export function QtyBox({ value, onChange, label, unit, max, bad, disabled, onEnter, inputKey }: {
  value: string; onChange: (v: string) => void; label: string; unit: string; max?: number; bad?: boolean; disabled?: boolean; onEnter?: () => void; inputKey?: string;
}) {
  const now = parseQty(value);
  const step = (d: number) => {
    const next = Math.max(0, (Number.isNaN(now) ? 0 : now) + d);
    onChange(fmtQty(max == null ? next : Math.min(next, max)));
  };
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <span className={cn("flex h-11 items-center rounded-lg border bg-background focus-within:border-primary", bad ? "border-destructive" : "border-border", disabled && "opacity-60")}>
        <button type="button" disabled={disabled || !(now > 0)} onClick={() => step(-1)} aria-label={`Less ${label}`} className="grid h-full w-10 cursor-pointer place-items-center text-muted-foreground hover:text-foreground disabled:cursor-default disabled:opacity-40"><Minus className="size-4" /></button>
        <input className="h-full w-16 bg-transparent text-center text-base font-semibold tabular-nums text-foreground shadow-none! outline-none sm:text-sm" inputMode="decimal" placeholder="0" value={value} disabled={disabled}
          data-qty={inputKey} aria-label={`Quantity ${label}`} aria-invalid={bad || undefined} onFocus={(e) => e.target.select()} onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onEnter?.(); } }} />
        <button type="button" disabled={disabled || (max != null && now >= max)} onClick={() => step(1)} aria-label={`More ${label}`} className="grid h-full w-10 cursor-pointer place-items-center text-muted-foreground hover:text-foreground disabled:cursor-default disabled:opacity-40"><Plus className="size-4" /></button>
      </span>
      <span className="w-10 truncate text-xs text-muted-foreground" title={unit}>{unit}</span>
    </span>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="grid justify-items-center gap-2 rounded-xl border border-dashed border-border bg-card px-4 py-8 text-center">
      <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">{icon}</span>
      <p className="text-sm font-semibold text-foreground">{title}</p>
      {children ? <div className="max-w-sm text-xs leading-5 text-muted-foreground">{children}</div> : null}
    </div>
  );
}

export type CloseAsk = { id: string; refNo: string; /** Sender rejects with the reference; the requester cancels without it. */ reject: boolean; done?: () => void };

/** Reason box for cancel / reject. window.prompt() does not exist in the desktop app. */
export function CloseOrderDialog({ ask, onClose, qc }: { ask: CloseAsk | null; onClose: () => void; qc: ReturnType<typeof useQueryClient> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(""), [ask]);
  const run = async () => {
    if (!ask || busy) return;
    setBusy(true);
    try {
      await closeTransferOrder({ data: { id: ask.id, ref: ask.reject ? ask.refNo : null, reason: text.trim() } });
      toast.success(`${ask.refNo} ${ask.reject ? "rejected" : "cancelled"}`);
      onClose(); ask.done?.();
    } catch (e) { toast.error(errText(e, "Order could not be closed")); }
    finally { setBusy(false); void refreshTransfers(qc); }
  };
  return (
    <Dialog open={!!ask} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      {/* Esc must close only this box, not the full-screen popup behind it. */}
      <DialogContent className="max-w-sm!" aria-describedby={undefined} onEscapeKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader><DialogTitle>{ask?.reject ? "Reject" : "Cancel"} {ask?.refNo}?</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(); }}>
          <p className="text-sm text-muted-foreground">No stock moves. {ask?.reject ? "The store that asked will see your reason." : "The sending store can no longer use this order."}</p>
          <textarea autoFocus rows={3} maxLength={200} value={text} onChange={(e) => setText(e.target.value)} placeholder="Reason (optional)" aria-label="Reason (optional)" className={cn(field, "h-auto py-2")} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Back</Button>
            <Button type="submit" variant="destructive" disabled={busy}><Ban /> {ask?.reject ? "Reject order" : "Cancel order"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
