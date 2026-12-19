import { markKnownDevice } from "@/lib/pos-entry";
import { createFileRoute, Outlet, useNavigate, useRouter } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { SubscriptionBanner } from "@/components/subscription";
import { storedOfflineUser } from "@/lib/offline-sync";
import { ModuleAccessGate } from "@/components/module-access-gate";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  // getSession reads the locally cached session (no network round-trip),
  // so switching tabs doesn't wait on an auth request every time.
  // Server par session hota hi nahi — wahan redirect karne se server ka HTML
  // aur client ka first render alag ban jata tha (hydration mismatch → page
  // reload maangta tha). Is liye redirect component gate mein hota hai.
  beforeLoad: async () => {
    if (typeof window === "undefined") return { user: null };
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    // Is device par mehfooz login foran istemal karo (internet ho ya na ho): purana token refresh hone ka
    // intezar screen ko kai second khali rakhta tha. Refresh peeche chalta hai; AuthGate usay jaanchta hai,
    // aur har server call apni ijazat khud check karti hai.
    const saved = storedOfflineUser();
    if (saved) return { user: saved as unknown as User };
    const { data, error } = await supabase.auth.getSession().catch(() => ({ data: { session: null }, error: true as const }));
    const user = !error ? data.session?.user ?? null : null;
    // Internet nahi: pichli dafa ka login is device par istemal karo.
    if (!user && offline) return { user: storedOfflineUser() as typeof user };
    return { user };
  },
  component: AuthGate,
});

function AuthGate() {
  const { user } = Route.useRouteContext();
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  useEffect(() => {
    // Logout par purani queries bina login ke dobara na chalein (Unauthorized error).
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        queryClient.cancelQueries();
        queryClient.clear();
        navigate({ to: "/auth", replace: true });
        router.invalidate();
      }
    });
    return () => data.subscription.unsubscribe();
  }, [navigate, router, queryClient]);
  // The screen opened from the sign-in saved on this device; confirm it with the sign-in service in the background.
  useEffect(() => {
    if (!user || !navigator.onLine) return;
    let ended = false;
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!ended && !error && !data.session && navigator.onLine) navigate({ to: "/auth", replace: true });
    }).catch(() => { /* network trouble: keep the saved sign-in */ });
    return () => { ended = true; };
  }, [user, navigate]);
  useEffect(() => {
    if (!user) navigate({ to: "/auth", replace: true });
    else markKnownDevice(); // next time this browser opens the site, skip the public home page
  }, [user, navigate]);
  if (!user) return null;
  return <ModuleAccessGate><SubscriptionBanner /><Outlet /></ModuleAccessGate>;
}
