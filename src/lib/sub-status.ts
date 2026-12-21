/** Subscription state of one business, shared by the Super Admin overview and business list. */
export type SubStatus = "active" | "expiring" | "inactive";

export const EXPIRING_DAYS = 7;

/** No expiry date = unlimited (active). "expiring" = still active but ends within EXPIRING_DAYS. */
export function subStatus(expiresAt: string | null | undefined, now = Date.now()): SubStatus {
  if (!expiresAt) return "active";
  const end = new Date(expiresAt).getTime();
  if (!Number.isFinite(end) || end <= now) return "inactive";
  return end - now <= EXPIRING_DAYS * 86_400_000 ? "expiring" : "active";
}

export function daysLeft(expiresAt: string | null | undefined, now = Date.now()): number | null {
  if (!expiresAt) return null;
  const end = new Date(expiresAt).getTime();
  if (!Number.isFinite(end)) return null;
  return Math.max(0, Math.ceil((end - now) / 86_400_000));
}
