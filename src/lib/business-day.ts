/** Default when a firm has not chosen a timezone (same default as resolveCfg). */
export const DEFAULT_TIMEZONE = "Asia/Karachi";

/** Returns a function giving the firm's calendar day (YYYY-MM-DD) for a moment; the server itself runs in UTC. */
export function dayKeyIn(timezone?: string | null): (at: string | number | Date) => string {
  const make = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  let fmt: Intl.DateTimeFormat;
  try { fmt = make(timezone || DEFAULT_TIMEZONE); } catch { fmt = make(DEFAULT_TIMEZONE); }
  return (at) => fmt.format(new Date(at));
}

/** Calendar day `days` before a YYYY-MM-DD day. */
export function dayBefore(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
}
