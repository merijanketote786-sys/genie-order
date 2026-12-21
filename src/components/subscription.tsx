import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Lock, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { applyModuleMarkers } from "@/lib/module-access";
import { BUSINESS_PRESETS, PLAN_FEATURES, featureOn, normalizeOff } from "@/lib/plan-features";
import { PlanFeatureList } from "@/components/plan-feature-list";
import { daysLeft, subStatus, type SubStatus } from "@/lib/sub-status";
import { Avatar, EmptyRow, FilterChips, LoadingRow, Pill } from "@/components/admin/parts";
import { ALL_FEATURE_SECTIONS, FEATURE_DETAIL_COUNT, detailEnabled, toggleDetail, toggleSection } from "@/lib/plan-feature-details";

const sb = supabase as any;
type MySub = { active: boolean; expires_at: string | null; owner: boolean; pos?: boolean; workspace?: boolean; features_off?: string[]; business_type?: string | null };
export type SubRow = { workspace_id: string; email: string | null; name: string | null; business: string | null; created_at: string; expires_at: string | null; pos_enabled: boolean; ws_enabled: boolean; features_off?: string[]; business_type?: string | null };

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

export const subListQuery = {
  queryKey: ["sub-list"],
  queryFn: async () => {
    const { data, error } = await sb.rpc("sub_list");
    if (error) throw new Error("Could not load subscriptions");
    return (data ?? []) as SubRow[];
  },
};

export const businessLabel = (r: Pick<SubRow, "business" | "name" | "email">) => r.business || r.name || r.email || "Account";

export type BusinessFilter = "all" | SubStatus;

/** Platform-owner list of businesses: activate, extend or expire each one and choose its features. */
export function SubscriptionManager({ initialFilter = "all", memberCount }: { initialFilter?: BusinessFilter; memberCount?: (workspaceId: string) => number } = {}) {
  const { data: me } = useMySubscription();
  const qc = useQueryClient();
  const [dates, setDates] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<BusinessFilter>(initialFilter);
  const list = useQuery({ ...subListQuery, enabled: !!me?.owner });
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
  const all = list.data ?? [];
  const count = (f: BusinessFilter) => all.filter((r) => f === "all" || subStatus(r.expires_at, now) === f).length;
  const q = search.trim().toLowerCase();
  const rows = all.filter((r) => (filter === "all" || subStatus(r.expires_at, now) === filter) && (!q || `${r.business ?? ""} ${r.name ?? ""} ${r.email ?? ""}`.toLowerCase().includes(q)));
  return (
    <section className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search business, owner name or email" aria-label="Search businesses" className="h-11 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm outline-none focus:border-primary" />
      </div>
      <FilterChips label="Filter businesses" value={filter} onChange={setFilter} options={[
        { key: "all", label: "All", count: all.length },
        { key: "active", label: "Active", count: count("active") },
        { key: "expiring", label: "Ending soon", count: count("expiring") },
        { key: "inactive", label: "Inactive", count: count("inactive") },
      ]} />
      <p className="px-1 text-xs text-muted-foreground">New accounts start inactive (read-only) until you activate them. Expired accounts become read-only automatically.</p>
      {list.isLoading ? <LoadingRow>Loading businesses…</LoadingRow> : null}
      {!list.isLoading && rows.length === 0 ? <EmptyRow>No business matches this search or filter.</EmptyRow> : null}
      <div className="space-y-3">
        {rows.map((r) => {
          const status = subStatus(r.expires_at, now);
          const active = status !== "inactive";
          const left = daysLeft(r.expires_at, now);
          const off = normalizeOff(r.features_off);
          const base = r.expires_at && new Date(r.expires_at).getTime() > now ? new Date(r.expires_at) : new Date();
          const members = memberCount?.(r.workspace_id);
          return (
            <div key={r.workspace_id} className="glass-panel rounded-2xl p-3 sm:p-4">
              <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3">
                <Avatar name={businessLabel(r)} />
                <div className="min-w-0">
                  <p className="truncate font-display text-base font-bold text-foreground">{businessLabel(r)}</p>
                  <p className="truncate text-xs text-muted-foreground">{r.email ?? "—"} · Joined {fmt(r.created_at)}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Pill tone={status === "active" ? "success" : status === "expiring" ? "warning" : "danger"}>
                      {status === "inactive" ? `Inactive${r.expires_at ? ` · expired ${fmt(r.expires_at)}` : ""}` : r.expires_at ? `${status === "expiring" ? "Ending soon" : "Active"} · until ${fmt(r.expires_at)}${left !== null && status === "expiring" ? ` (${left} day${left === 1 ? "" : "s"})` : ""}` : "Active · Unlimited"}
                    </Pill>
                    {typeof members === "number" ? <Pill tone="muted">{members} user{members === 1 ? "" : "s"}</Pill> : null}
                    <Pill tone={r.pos_enabled ? "primary" : "muted"}>{r.pos_enabled ? "POS on" : "POS off"}</Pill>
                  </div>
                </div>
              </div>

              <div className="mt-3 grid gap-3 border-t border-border pt-3 lg:grid-cols-[minmax(0,1fr)_auto]">
                <div>
                  <p className="mb-1.5 text-[11px] font-bold uppercase text-muted-foreground">Subscription</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button size="sm" disabled={set.isPending} onClick={() => set.mutate({ ws: r.workspace_id, exp: addMonths(base, 1) })}>+1 month</Button>
                    <Button size="sm" variant="outline" disabled={set.isPending} onClick={() => set.mutate({ ws: r.workspace_id, exp: addMonths(base, 12) })}>+1 year</Button>
                    <Button size="sm" variant="outline" disabled={set.isPending} onClick={() => set.mutate({ ws: r.workspace_id, exp: null })}>Unlimited</Button>
                    <input type="date" aria-label={`Expiry date for ${businessLabel(r)}`} value={dates[r.workspace_id] ?? ""} onChange={(e) => setDates((d) => ({ ...d, [r.workspace_id]: e.target.value }))} className="h-10 rounded-md border border-border bg-background px-2 text-sm" />
                    <Button size="sm" variant="outline" disabled={set.isPending || !dates[r.workspace_id]} onClick={() => set.mutate({ ws: r.workspace_id, exp: new Date(`${dates[r.workspace_id]}T23:59:59`).toISOString() })}>Set date</Button>
                    <Button size="sm" variant="destructive" disabled={set.isPending || !active} onClick={() => set.mutate({ ws: r.workspace_id, exp: new Date().toISOString() })}>Deactivate</Button>
                  </div>
                </div>
                <label className="flex items-center gap-2 self-end text-sm font-semibold text-foreground">
                  <input type="checkbox" className="size-4 accent-primary" checked={r.pos_enabled} disabled={mods.isPending} onChange={(e) => mods.mutate({ ws: r.workspace_id, pos: e.target.checked, workspace: !e.target.checked || r.ws_enabled })} /> POS access
                </label>
              </div>

              <div className="mt-3 border-t border-border pt-3">
                <p className="mb-1.5 text-[11px] font-bold uppercase text-muted-foreground">Features</p>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select aria-label={`Business type for ${businessLabel(r)}`} value={r.business_type ?? ""} disabled={feats.isPending} onChange={(e) => { const p = BUSINESS_PRESETS.find((x) => x.type === e.target.value); if (p) feats.mutate({ ws: r.workspace_id, type: p.type, off: p.off }); }} className="h-10 max-w-full rounded-md border border-border bg-background px-2 text-sm">
                    <option value="" disabled>Business type…</option>
                    {r.business_type === "custom" ? <option value="custom" disabled>Custom</option> : null}
                    {BUSINESS_PRESETS.map((p) => <option key={p.type} value={p.type}>{p.label}</option>)}
                  </select>
                  <Button size="sm" variant="outline" aria-expanded={openFeat === r.workspace_id} onClick={() => setOpenFeat((o) => (o === r.workspace_id ? null : r.workspace_id))}>{openFeat === r.workspace_id ? "Hide features" : "Choose features"}</Button>
                  <span className="text-muted-foreground">{ALL_FEATURE_SECTIONS.reduce((n, s) => n + s.features.filter((f) => detailEnabled(off, s, f)).length, 0)}/{FEATURE_DETAIL_COUNT} features on · {PLAN_FEATURES.filter((f) => featureOn(off, f.key)).length}/{PLAN_FEATURES.length} optional groups on</span>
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
