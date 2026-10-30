/** Preserve every character after the estimate prefix, including leading zeros. */
export function estimateInvoiceNumber(number: string): string {
  return number.replace(/^QT/, "INV");
}
/** The estimate number an invoice came from when it was converted (INV-00053 → QT-00053); null for other numbers. */
export function sourceEstimateNumber(invoiceNumber: string): string | null {
  return /^INV/.test(invoiceNumber) ? invoiceNumber.replace(/^INV/, "QT") : null;
}
