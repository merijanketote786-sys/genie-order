/** Delivery charges + 16% GST on charges + 4% withholding tax on the COD amount. */
export const COURIER_GST = 0.16;
export const COD_WHT = 0.04;
const r2 = (n: number) => Math.round(n * 100) / 100;
export function courierTaxBreakdown(charges: number, cod = 0) {
  const gst = r2(charges * COURIER_GST);
  const wht = r2(Math.max(0, cod) * COD_WHT);
  return { charges: r2(charges), gst, wht, total: r2(charges + gst + wht) };
}
