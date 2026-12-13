import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Lock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { applyModuleMarkers } from "@/lib/module-access";
import { BUSINESS_PRESETS, PLAN_FEATURES, featureOn, normalizeOff } from "@/lib/plan-features";
import { PlanFeatureList } from "@/components/plan-feature-list";
import { ALL_FEATURE_SECTIONS, FEATURE_DETAIL_COUNT, detailEnabled, toggleDetail, toggleSection } from "@/lib/plan-feature-details";

const sb = supabase as any;
type MySub = { active: boolean; expires_at: string | null; owner: boolean; pos?: boolean; workspace?: boolean; features_off?: string[]; business_type?: string | null };
type SubRow = { workspace_id: string; email: string | null; name: string | null; business: string | null; created_at: string; expires_at: string | null; pos_enabled: boolean; ws_enabled: boolean; features_off?: string[]; business_type?: string | null };

export function useMySubscription(enabled = true) {
  return useQuery({
    queryKey: ["my-subscription"],
    enabled,
    queryFn: async () => {
      // One parallel round trip: the signed-in user id comes from the local session (no extra network call).
      const { data: sess } = await supabase.auth.getSession();
      const userId = sess.session?.user?.id;
      const [subRes, settingsRes] = await Promise.all([
        sb.rpc("my_subscription"),
        userId ? sb.from("user_settings").select("allowed_sections").eq("user_id", userId).maybeSingle() : Promise.resolve({ data: null, error: null }),
      ]);
      if (subRes.error || !subRes.data) throw new Error("Could not check module access");
      const s = { ...(subRes.data as MySub) };
      // Per-user POS access set by the admin (markers in allowed_sections)
      if (!s.owner) {
        if (!userId || settingsRes.error) throw new Error("Could not check module access");
        const row = settingsRes.data as { allowed_sections?: unknown } | null;
        const list: string[] = Array.isArray(row?.allowed_sections) ? (row!.allowed_sections as string[]) : [];
        return applyModuleMarkers(s, list);
      }
      return s;
    },
    staleTime: 60_000,
    // Live changes arrive through the realtime channel in ModuleAccessGate; this is only a fallback.
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    refetchOnMount: true,
    retry: 1,
  });
}

/** Read-only notice for workspaces whose subscription is not active. */
export function SubscriptionBanner() {
  const { data } = useMySubscription();
  if (!data || data.active) return null;
  return (
    <div className="sticky top-0 z-40 flex items-center justify-center gap-2 border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-center text-sm font-medium text-destructive">
      <Lock className="size-4 shrink-0" />
      Subscription inactive — your account is read-only. You can view your records but cannot add or change anything. Please contact the admin to renew.
    </div>
  );
}

const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "Unlimited");
const addMonths = (from: Date, m: number) => { const d = new Date(from); d.setMonth(d.getMonth() + m); return d.toISOString(); };

/** Platform-owner panel to activate, extend or expire client workspaces. */
export function SubscriptionManager() {
  const { data: me } = useMySubscription();
  const qc = useQueryClient();
  const [dates, setDates] = useState<Record<string, string>>({});
  const list = useQuery({
    queryKey: ["sub-list"],
    enabled: !!me?.owner,
    queryFn: async () => {
      const { data, error } = await sb.rpc("sub_list");
      if (error) throw new Error("Could not load subscriptions");
      return (data ?? []) as SubRow[];
    },
  });
  const set = useMutation({
    mutationFn: async (v: { ws: string; exp: string | null }) => {
      const { error } = await sb.rpc("sub_set", { _ws: v.ws, _expires: v.exp });
      if (error) throw new Error("Could not update subscription");
    },
    onSuccess: () => { toast.success("Subscription updated"); qc.invalidateQueries({ queryKey: ["sub-list"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const mods = useMutation({
    mutationFn: async (v: { ws: string; pos: boolean; workspace: boolean }) => {
      const { error } = await sb.rpc("sub_set_modules", { _ws: v.ws, _pos: v.pos, _workspace: v.workspace });
      if (error) throw new Error(error.message.includes("at least one") ? "Could not turn POS off for this account" : "Could not update access");
    },
    onSuccess: () => { toast.success("Access updated"); qc.invalidateQueries({ queryKey: ["sub-list"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const feats = useMutation({
    mutationFn: async (v: { ws: string; type: string | null; off: string[] }) => {
      const { error } = await sb.rpc("sub_set_features", { _ws: v.ws, _type: v.type, _off: v.off });
      if (error) throw new Error("Could not update features");
    },
    onSuccess: (_data, v) => {
      qc.setQueryData<SubRow[]>(["sub-list"], (rows) => rows?.map((row) => row.workspace_id === v.ws ? { ...row, features_off: v.off, business_type: v.type } : row));
      toast.success("Features updated"); qc.invalidateQueries({ queryKey: ["sub-list"] }); qc.invalidateQueries({ queryKey: ["my-subscription"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const [openFeat, setOpenFeat] = useState<string | null>(null);
  if (!me?.owner) return null;
  const now = Date.now();
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div>
        <h2 className="text-lg font-bold text-foreground">Subscriptions</h2>
        <p className="text-xs text-muted-foreground">New accounts start inactive (read-only) until you activate them. Expired accounts become read-only automatically. Pick a business type to give each business only the features it needs.</p>
      </div>
      {list.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      <div className="space-y-2">
        {(list.data ?? []).map((r) => {
          const active = !r.expires_at || new Date(r.expires_at).getTime() > now;
          const off = normalizeOff(r.features_off);
          const base = r.expires_at && new Date(r.expires_at).getTime() > now ? new Date(r.expires_at) : new Date();
          return (
            <div key={r.workspace_id} className="rounded-lg border border-border p-3">
              <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-foreground">{r.business || r.name || "Account"}</p>
                <p className="truncate text-xs text-muted-foreground">{r.email ?? "—"} · Joined {fmt(r.created_at)}</p>
                <p className={`text-xs font-semibold ${active ? "text-primary" : "text-destructive"}`}>
                  {active ? `Active · ${r.expires_at ? `until ${fmt(r.expires_at)}` : "Unlimited"}` : `Inactive${r.expires_at ? ` · expired ${fmt(r.expires_at)}` : ""}`}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-3 text-xs font-semibold text-foreground">
                  <span className="text-muted-foreground">Access:</span>
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={r.pos_enabled} disabled={mods.isPending} onChange={(e) => mods.mutate({ ws: r.workspace_id, pos: e.target.checked, workspace: !e.target.checked || r.ws_enabled })} /> POS</label>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" variant="outline" disabled={set.isPending} onClick={() => set.mutate({ ws: r.workspace_id, exp: addMonths(base, 1) })}>+1 month</Button>
                <Button size="sm" variant="outline" disabled={set.isPending} onClick={() => set.mutate({ ws: r.workspace_id, exp: addMonths(base, 12) })}>+1 year</Button>
                <input type="date" aria-label="Expiry date" value={dates[r.workspace_id] ?? ""} onChange={(e) => setDates((d) => ({ ...d, [r.workspace_id]: e.target.value }))} className="h-8 rounded-md border border-border bg-background px-2 text-sm" />
                <Button size="sm" variant="outline" disabled={set.isPending || !dates[r.workspace_id]} onClick={() => set.mutate({ ws: r.workspace_id, exp: new Date(`${dates[r.workspace_id]}T23:59:59`).toISOString() })}>Set date</Button>
                <Button size="sm" variant="outline" disabled={set.isPending} onClick={() => set.mutate({ ws: r.workspace_id, exp: null })}>Unlimited</Button>
                <Button size="sm" variant="destructive" disabled={set.isPending || !active} onClick={() => set.mutate({ ws: r.workspace_id, exp: new Date().toISOString() })}>Deactivate</Button>
              </div>
              </div>
              <div className="mt-2 border-t border-border pt-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-muted-foreground">Business type:</span>
                  <select aria-label="Business type" value={r.business_type ?? ""} disabled={feats.isPending} onChange={(e) => { const p = BUSINESS_PRESETS.find((x) => x.type === e.target.value); if (p) feats.mutate({ ws: r.workspace_id, type: p.type, off: p.off }); }} className="h-8 max-w-full rounded-md border border-border bg-background px-2 text-sm">
                    <option value="" disabled>Choose…</option>
                    {r.business_type === "custom" ? <option value="custom" disabled>Custom</option> : null}
                    {BUSINESS_PRESETS.map((p) => <option key={p.type} value={p.type}>{p.label}</option>)}
                  </select>
                  <span className="text-muted-foreground">{ALL_FEATURE_SECTIONS.reduce((n, s) => n + s.features.filter((f) => detailEnabled(off, s, f)).length, 0)}/{FEATURE_DETAIL_COUNT} features on · {PLAN_FEATURES.filter((f) => featureOn(off, f.key)).length}/{PLAN_FEATURES.length} optional groups on</span>
                  <Button size="sm" variant="outline" aria-expanded={openFeat === r.workspace_id} onClick={() => setOpenFeat((o) => (o === r.workspace_id ? null : r.workspace_id))}>{openFeat === r.workspace_id ? "Hide features" : "Choose features"}</Button>
                </div>
                {openFeat === r.workspace_id ? (
                  <PlanFeatureList off={off} pending={feats.isPending || list.isFetching} onToggle={(key, enabled) => feats.mutate({ ws: r.workspace_id, type: "custom", off: toggleDetail(off, key, enabled) })} onToggleSection={(key, enabled) => feats.mutate({ ws: r.workspace_id, type: "custom", off: toggleSection(off, key, enabled) })} />
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
