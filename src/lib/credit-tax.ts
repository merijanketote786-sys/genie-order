export type CreditTaxSettings = { enabled: boolean; percent: number };

export const DEFAULT_CREDIT_TAX: CreditTaxSettings = { enabled: false, percent: 0 };

export function creditTaxSettings(value: unknown): CreditTaxSettings {
  if (!value || typeof value !== "object") return { ...DEFAULT_CREDIT_TAX };
  const row = value as Record<string, unknown>;
  const percent = Number(row["percent"]);
  return {
    enabled: row["enabled"] === true,
    percent: Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : 0,
  };
}

/** Tax is charged once on the unpaid pre-tax balance, never on itself. */
export function creditTaxBreakdown(billTotal: number, received: number, settings: CreditTaxSettings) {
  const round = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;
  const remaining = round(Math.max(0, billTotal - received));
  const tax = settings.enabled ? round(remaining * settings.percent / 100) : 0;
  const total = round(billTotal + tax);
  return { remaining, tax, total, outstanding: round(Math.max(0, total - received)) };
}