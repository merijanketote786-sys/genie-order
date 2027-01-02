/** Figures of the ConfirmFlow dashboard (pure). */
import { DAY, pkDay } from "./courier-crm";

export interface PushRow { status: string; confirmflow_status: string | null; created_at: string; cod: number | string | null; total: number | string | null; city: string | null }
export const pushSent = (s: string) => s === "created" || s === "duplicate";

export function confirmFlowOverview(rows: PushRow[], o: { sinceDay: string; now: number }) {
  const today = pkDay(o.now), week = pkDay(o.now - 6 * DAY);
  const trend = new Map<string, { sent: number; problem: number }>();
  for (let t = new Date(`${o.sinceDay}T00:00:00+05:00`).getTime(); pkDay(t) <= today && trend.size < 400; t += DAY) trend.set(pkDay(t), { sent: 0, problem: 0 });
  const cities = new Map<string, number>(), answers = new Map<string, number>();
  let sent = 0, sentToday = 0, sentWeek = 0, problem = 0, sending = 0, cod = 0, value = 0;
  for (const r of rows) {
    const d = pkDay(new Date(r.created_at).getTime()), day = trend.get(d);
    if (pushSent(r.status)) {
      sent++; cod += Number(r.cod) || 0; value += Number(r.total) || 0;
      if (d === today) sentToday++;
      if (d >= week) sentWeek++;
      if (day) day.sent++;
      const c = (r.city ?? "").trim();
      if (c) { const k = c.toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase()); cities.set(k, (cities.get(k) ?? 0) + 1); }
      const s = (r.confirmflow_status ?? "").trim() || "No status yet";
      answers.set(s, (answers.get(s) ?? 0) + 1);
    } else if (r.status === "sending") sending++;
    else { problem++; if (day) day.problem++; }
  }
  const top = (m: Map<string, number>, n: number) => [...m].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, n);
  return { sent, sentToday, sentWeek, problem, sending, cod, value, average: sent ? Math.round(value / sent) : 0, cities: top(cities, 6), answers: top(answers, 6), trend: [...trend].map(([day, d]) => ({ day, ...d })) };
}
