import { EmptyRow, LoadingRow, PanelCard, Pill, StatTile } from "@/components/admin/parts";
import { SuperShell, type ShellTab } from "@/components/admin/super-shell";
import { UsersList, type UserFilter } from "@/components/admin/users-list";
import { PlansManager, plansQuery } from "@/components/plans-manager";
import { SubscriptionManager, businessLabel, subListQuery, type BusinessFilter } from "@/components/subscription";
import { Button } from "@/components/ui/button";
import { getMyAccess, listAppUsers } from "@/lib/admin.functions";
import { daysLeft, subStatus } from "@/lib/sub-status";
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AlarmClock, BadgeCheck, Building2, CircleOff, Crown, LayoutGrid, MailWarning, ShieldOff, UserCheck, Users } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

const TABS = ["overview", "businesses", "plans", "accounts"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/_authenticated/super-admin")({
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } => {
    const tab = TABS.find((t) => t === search["tab"]);
    return tab && tab !== "overview" ? { tab } : {};
  },
  head: () => ({
    meta: [
      { title: "Super Admin — HB POS Platform" },
      { name: "description", content: "Platform console for the HB POS owner: businesses, subscriptions, plans, features and all accounts." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Super Admin — HB POS Platform" },
      { property: "og:description", content: "Manage every business on HB POS from one console." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SuperAdminPage,
});

const TITLES: Record<Tab, [string, string]> = {
  overview: ["Platform overview", "Every business on HB POS at a glance"],
  businesses: ["Businesses", "Subscriptions, POS access and features for each business"],
  plans: ["Plans", "Prices and plans shown on the login page"],
  accounts: ["Accounts", "Every login on HB POS, across all businesses"],
};

function SuperAdminPage() {
  const { tab = "overview" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const access = useQuery({ queryKey: ["my-access"], queryFn: () => getMyAccess(), staleTime: 5 * 60 * 1000 });
  const isOwner = access.data?.isOwner === true;
  const subs = useQuery({ ...subListQuery, enabled: isOwner });
  const users = useQuery({ queryKey: ["admin-users"], queryFn: () => listAppUsers(), enabled: isOwner });
  // Filters chosen from an overview shortcut; the lists remount with them.
  const [bizFilter, setBizFilter] = useState<BusinessFilter>("all");
  const [userFilter, setUserFilter] = useState<UserFilter>("all");
  const go = useCallback((t: Tab) => void navigate({ to: ".", search: t === "overview" ? {} : { tab: t } }), [navigate]);

  const userRows = users.data?.ok ? users.data.users : [];
  const pending = userRows.filter((u) => u.pending).length;
  const unconfirmed = userRows.filter((u) => !u.confirmed).length;
  const names = useMemo(() => new Map((subs.data ?? []).map((r) => [r.workspace_id, businessLabel(r)])), [subs.data]);
  const businessName = useCallback((ws: string | null) => (ws && names.get(ws)) || "No business record", [names]);
  const memberCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const u of userRows) if (u.workspaceId) m.set(u.workspaceId, (m.get(u.workspaceId) ?? 0) + 1);
    return m;
  }, [userRows]);
  const memberCount = useCallback((ws: string) => memberCounts.get(ws) ?? 0, [memberCounts]);

  const tabs: ShellTab<Tab>[] = [
    { key: "overview", label: "Overview", icon: LayoutGrid },
    { key: "businesses", label: "Businesses", icon: Building2 },
    { key: "plans", label: "Plans", icon: Crown },
    { key: "accounts", label: "Accounts", icon: Users, badge: pending + unconfirmed },
  ];
  const [title, subtitle] = TITLES[tab];

  return (
    <SuperShell tabs={tabs} tab={tab} onTab={(t) => { if (t === "businesses") setBizFilter("all"); if (t === "accounts") setUserFilter("all"); go(t); }} title={title} subtitle={subtitle}>
      {access.isLoading ? <LoadingRow>Checking access…</LoadingRow>
        : !isOwner ? (
          <div className="glass-panel rounded-2xl px-4 py-10 text-center">
            <ShieldOff className="mx-auto size-8 text-muted-foreground" />
            <h2 className="mt-3 font-display text-base font-bold">No access</h2>
            <p className="mt-1 text-sm text-muted-foreground">This console is only for the HB POS owner account.</p>
            <Button asChild variant="secondary" className="mt-4"><Link to="/pos-dashboard">Back to POS</Link></Button>
          </div>
        ) : tab === "overview" ? (
          <Overview
            loading={subs.isLoading || users.isLoading}
            subs={subs.data ?? []}
            accounts={userRows.length}
            capped={userRows.length >= 200}
            pending={pending}
            unconfirmed={unconfirmed}
            memberCount={memberCount}
            openBusinesses={(f) => { setBizFilter(f); go("businesses"); }}
            openAccounts={(f) => { setUserFilter(f); go("accounts"); }}
            openPlans={() => go("plans")}
          />
        ) : tab === "businesses" ? <SubscriptionManager key={bizFilter} initialFilter={bizFilter} memberCount={memberCount} />
        : tab === "plans" ? <PlansManager />
        : (
          <>
            {userRows.length >= 200 ? <p className="rounded-xl border border-warning/40 bg-warning/15 px-3 py-2 text-xs font-semibold text-foreground">Showing the first 200 accounts only.</p> : null}
            <UsersList key={userFilter} scope="platform" businessName={businessName} initialFilter={userFilter} />
          </>
        )}
    </SuperShell>
  );
}

type Sub = { workspace_id: string; email: string | null; name: string | null; business: string | null; created_at: string; expires_at: string | null };

function Overview({ loading, subs, accounts, capped, pending, unconfirmed, memberCount, openBusinesses, openAccounts, openPlans }: {
  loading: boolean; subs: Sub[]; accounts: number; capped: boolean; pending: number; unconfirmed: number; memberCount: (ws: string) => number;
  openBusinesses: (f: BusinessFilter) => void; openAccounts: (f: UserFilter) => void; openPlans: () => void;
}) {
  const plans = useQuery(plansQuery);
  const now = Date.now();
  const by = (s: "active" | "expiring" | "inactive") => subs.filter((r) => subStatus(r.expires_at, now) === s);
  const expiring = by("expiring").sort((a, b) => (a.expires_at ?? "").localeCompare(b.expires_at ?? ""));
  const inactive = by("inactive");
  const newest = [...subs].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5);
  const shown = (plans.data ?? []).filter((p) => p.is_active).length;
  if (loading) return <LoadingRow>Loading platform data…</LoadingRow>;
  const quiet = !pending && !unconfirmed && !expiring.length && !inactive.length;
  return (
    <>
      <section className="rounded-2xl bg-sidebar p-4 text-sidebar-foreground shadow-[var(--shadow-elegant)] sm:p-6">
        <p className="text-[11px] font-bold uppercase text-sidebar-primary">HB POS Platform</p>
        <h2 className="mt-1 font-display text-xl font-bold sm:text-2xl">{subs.length} business{subs.length === 1 ? "" : "es"} on your POS</h2>
        <p className="mt-1 text-sm text-sidebar-muted">{by("active").length + expiring.length} can work now · {inactive.length} read-only · {accounts}{capped ? "+" : ""} logins</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => openBusinesses("all")}>Manage businesses</Button>
          <Button variant="outline" className="text-foreground" onClick={openPlans}>Edit plans</Button>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <StatTile icon={Building2} label="Businesses" value={subs.length} hint="All accounts" onClick={() => openBusinesses("all")} />
        <StatTile icon={BadgeCheck} label="Active" value={by("active").length + expiring.length} tone="success" hint="Subscription running" onClick={() => openBusinesses("active")} />
        <StatTile icon={AlarmClock} label="Ending soon" value={expiring.length} tone={expiring.length ? "warning" : "muted"} hint="Within 7 days" onClick={() => openBusinesses("expiring")} />
        <StatTile icon={CircleOff} label="Inactive" value={inactive.length} tone={inactive.length ? "danger" : "muted"} hint="Read-only now" onClick={() => openBusinesses("inactive")} />
        <StatTile icon={Users} label="Logins" value={`${accounts}${capped ? "+" : ""}`} hint="All businesses" onClick={() => openAccounts("all")} />
        <StatTile icon={UserCheck} label="Waiting approval" value={pending} tone={pending ? "warning" : "muted"} hint="New signups" onClick={() => openAccounts("pending")} />
        <StatTile icon={MailWarning} label="Unconfirmed email" value={unconfirmed} tone={unconfirmed ? "danger" : "muted"} hint="Cannot sign in yet" onClick={() => openAccounts("unconfirmed")} />
        <StatTile icon={Crown} label="Plans on login" value={shown} hint={`${plans.data?.length ?? 0} plan${plans.data?.length === 1 ? "" : "s"} in total`} onClick={openPlans} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <PanelCard title="Needs your attention" description="Things only you can sort out" icon={AlarmClock}>
          {quiet ? <EmptyRow>Nothing is waiting for you right now.</EmptyRow> : (
            <ul className="space-y-2">
              {pending ? <Attention text={`${pending} new signup${pending === 1 ? "" : "s"} waiting for your approval`} action="Review" onClick={() => openAccounts("pending")} /> : null}
              {unconfirmed ? <Attention text={`${unconfirmed} login${unconfirmed === 1 ? "" : "s"} with an unconfirmed email`} action="Review" onClick={() => openAccounts("unconfirmed")} /> : null}
              {expiring.slice(0, 5).map((r) => { const d = daysLeft(r.expires_at, now); return <Attention key={r.workspace_id} text={`${businessLabel(r)} ends in ${d} day${d === 1 ? "" : "s"}`} action="Extend" onClick={() => openBusinesses("expiring")} />; })}
              {inactive.length ? <Attention text={`${inactive.length} business${inactive.length === 1 ? " is" : "es are"} inactive (read-only)`} action="Open" onClick={() => openBusinesses("inactive")} /> : null}
            </ul>
          )}
        </PanelCard>
        <PanelCard title="Newest businesses" description="Latest accounts that joined" icon={Building2}>
          {newest.length === 0 ? <EmptyRow>No businesses yet.</EmptyRow> : (
            <ul className="divide-y divide-border">
              {newest.map((r) => {
                const s = subStatus(r.expires_at, now);
                return (
                  <li key={r.workspace_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">{businessLabel(r)}</p>
                      <p className="truncate text-xs text-muted-foreground">Joined {new Date(r.created_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })} · {memberCount(r.workspace_id)} user{memberCount(r.workspace_id) === 1 ? "" : "s"}</p>
                    </div>
                    <Pill tone={s === "active" ? "success" : s === "expiring" ? "warning" : "danger"}>{s === "active" ? "Active" : s === "expiring" ? "Ending soon" : "Inactive"}</Pill>
                  </li>
                );
              })}
            </ul>
          )}
        </PanelCard>
      </div>
    </>
  );
}

function Attention({ text, action, onClick }: { text: string; action: string; onClick: () => void }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-border bg-background px-3 py-2">
      <span className="min-w-0 text-sm font-medium text-foreground">{text}</span>
      <Button size="sm" variant="outline" className="shrink-0" onClick={onClick}>{action}</Button>
    </li>
  );
}
