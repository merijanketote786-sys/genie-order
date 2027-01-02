import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { readPrefs, type Prefs } from "@/lib/dashboard-board";

const KEY = "pos-dashboard-prefs";
const META = "pos_dashboard";

function local(): { user: string; prefs: Prefs } | null {
  try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && typeof v.user === "string" ? { user: v.user, prefs: readPrefs(v.prefs) } : null; } catch { return null; }
}
const store = (user: string, prefs: Prefs) => { try { localStorage.setItem(KEY, JSON.stringify({ user, prefs })); } catch { /* storage full or blocked */ } };

/** How this person arranged the dashboard. Kept on the device for an instant start and on their login, so it follows them to every device. */
export function useDashPrefs() {
  const [prefs, setPrefs] = useState<Prefs>(() => local()?.prefs ?? readPrefs(null));
  const user = useRef("");
  const timer = useRef<number | undefined>(undefined);
  const waiting = useRef<Prefs | null>(null);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const p = waiting.current;
    if (!p) return;
    waiting.current = null;
    void supabase.auth.updateUser({ data: { [META]: p } }).catch(() => { /* offline: this device keeps its copy */ });
  }, []);

  useEffect(() => {
    let gone = false;
    void supabase.auth.getSession().then(({ data }) => {
      const u = data.session?.user;
      if (gone || !u || waiting.current) return;
      user.current = u.id;
      const mine = local();
      const saved = (u.user_metadata as Record<string, unknown> | undefined)?.[META];
      // Another person's arrangement left on a shared device is never used.
      const next = saved ? readPrefs(saved) : mine?.user === u.id ? mine.prefs : readPrefs(null);
      setPrefs(next); store(u.id, next);
    }).catch(() => { /* offline: the device copy stays */ });
    return () => { gone = true; flush(); };
  }, [flush]);

  const change = useCallback((patch: Partial<Prefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      if (user.current) store(user.current, next);
      waiting.current = next;
      return next;
    });
    // Several quick changes (moving a section up three times) are saved once.
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 900);
  }, [flush]);

  return { prefs, change };
}
