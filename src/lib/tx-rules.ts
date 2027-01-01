import type { PosPerm } from "./pos-access.functions";
import type { PrintDoc } from "./print/render";

/** One saved transaction in a list. `other` = anything that brings its own print-out (expense, cash entry). */
export type Tx = {
  kind: "sale" | "purchase" | "payment" | "other";
  id: string;
  number: string;
  /** sale: sale | return | quotation. purchase: purchase | return | order. */
  docType?: string;
  status?: string;
  /** Payment that belongs to no bill; only such a payment can be deleted on its own. */
  standalone?: boolean;
  /** Names the bill when the row is not the bill itself (money received on a bill). */
  cancelLabel?: string;
  load?: () => PrintDoc | Promise<PrintDoc>;
  cancel?: (reason: string) => Promise<unknown>;
};
export type TxRules = { edit: boolean; cancelLabel: string | null; print: boolean };

/** Which actions a row offers. The database checks every permission again. */
export function txRules(t: Tx, can: (p: PosPerm) => boolean, pfOn: (section: string, label: string) => boolean): TxRules {
  const gone = t.status === "cancelled" || t.status === "converted";
  if (t.kind === "other") return { edit: false, cancelLabel: t.cancel && !gone ? "Cancel" : null, print: !!t.load };
  if (t.kind === "payment") return { edit: false, cancelLabel: t.standalone && !gone ? "Delete" : null, print: true };
  if (t.kind === "purchase") {
    const on = !gone && can("manage_purchases") && pfOn("purchases", "Edit / cancel purchase");
    return { edit: on, cancelLabel: on ? t.cancelLabel ?? "Cancel" : null, print: pfOn("purchases", "Purchase print / PDF") };
  }
  const on = !gone && pfOn("documents", "Edit / cancel invoice");
  if (t.docType === "quotation") return { edit: on, cancelLabel: gone ? null : "Delete", print: true };
  // Billing can only save a sale, so a return opened there would come back as a sale: a return is cancelled and entered again.
  return { edit: on && t.docType !== "return" && can("edit_sale"), cancelLabel: on ? t.cancelLabel ?? "Cancel" : null, print: true };
}

/** A row of a party ledger (customer or supplier) as a transaction. */
export function ledgerTx(r: { id: string; entity: "sale" | "purchase" | "payment"; kind: string; ref: string; standalone: boolean }): Tx {
  if (r.entity === "payment") return { kind: "payment", id: r.id, number: "this payment", standalone: r.standalone };
  return { kind: r.entity, id: r.id, number: r.ref, docType: /return/i.test(r.kind) ? "return" : r.entity };
}

/** Report rows carry their transaction in one hidden text field, `_tx`. */
export const packTx = (t: Pick<Tx, "kind" | "id" | "number" | "docType" | "status" | "standalone">): string => JSON.stringify([t.kind, t.id, t.number, t.docType ?? "", t.status ?? "", t.standalone ? 1 : 0]);
export function unpackTx(v: unknown): Tx | null {
  if (typeof v !== "string" || !v) return null;
  try {
    const [kind, id, number, docType, status, standalone] = JSON.parse(v) as [Tx["kind"], string, string, string, string, number];
    return { kind, id, number, docType: docType || undefined, status: status || undefined, standalone: !!standalone };
  } catch { return null; }
}
