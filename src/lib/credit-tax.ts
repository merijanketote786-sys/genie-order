export type CreditTaxSettings = { enabled: boolean; percent: number; name: string };

export const DEFAULT_CREDIT_TAX: CreditTaxSettings = { enabled: false, percent: 0, name: "Credit tax" };

export function creditTaxSettings(value: unknown): CreditTaxSettings {
  if (!value || typeof value !== "object") return { ...DEFAULT_CREDIT_TAX };
  const row = value as Record<string, unknown>;
  const percent = Number(row["percent"]);
  return {
    enabled: row["enabled"] === true,
    percent: Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : 0,
    name: typeof row["name"] === "string" && row["name"].trim() ? row["name"].trim() : DEFAULT_CREDIT_TAX.name,
  };
}

/** Tax is charged once on the unpaid pre-tax balance, never on itself. */
export function creditTaxBreakdown(billTotal: number, received: number, settings: Pick<CreditTaxSettings, "enabled" | "percent">) {
  const round = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;
  const remaining = round(Math.max(0, billTotal - received));
  const tax = settings.enabled ? round(remaining * settings.percent / 100) : 0;
  const total = round(billTotal + tax);
  return { remaining, tax, total, outstanding: round(Math.max(0, total - received)) };
}