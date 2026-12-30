type Doc = { doc_type: string; grand_total: number | string | null };
type Payment = { direction: string; amount: number | string | null };

/**
 * What a customer owes: opening + bills − returns − money in + money out.
 * Bills count at their full saved total, extra charges included, exactly like the
 * credit-limit check in the database (pos_save_sale), so every screen agrees.
 * Pass only active (not cancelled) sale/return docs and completed payments.
 */
export function customerBalance(opening: number | string | null | undefined, docs: Doc[], payments: Payment[]): number {
  let bal = Number(opening ?? 0);
  for (const d of docs) bal += (d.doc_type === "sale" ? 1 : -1) * Number(d.grand_total ?? 0);
  for (const p of payments) bal -= (p.direction === "in" ? 1 : -1) * Number(p.amount ?? 0);
  return Math.round(bal * 100) / 100;
}
