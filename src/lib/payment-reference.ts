/** A documentary reference only: does not allocate payment or change invoice balances. */
export function paymentReferenceNote(invoice: string, note: string): string | undefined {
  return [invoice.trim() ? `Invoice reference: ${invoice.trim()}` : "", note.trim()].filter(Boolean).join(" · ") || undefined;
}