import { cancelCashEntry, cancelExpense } from "./ledger.functions";
import { voucherDoc } from "./saved-docs";
import type { Tx } from "./tx-rules";

/** An expense (docType "expense") or a manual day book entry ("entry") as a transaction that prints and cancels itself. */
export function voucherTx(t: Tx, v: { date: string; category: string; method: string; amount: number; note?: string; store?: string; party?: string; direction?: string; status?: string }): Tx {
  const expense = t.docType === "expense";
  return {
    ...t, kind: "other", status: v.status ?? t.status,
    load: () => voucherDoc({ ...v, id: t.id, what: expense ? "expense" : "entry" }),
    cancel: (reason) => (expense ? cancelExpense({ data: { id: t.id } }) : cancelCashEntry({ data: { id: t.id, reason } })),
  };
}
