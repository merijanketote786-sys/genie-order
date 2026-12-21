import { EmptyRow, LoadingRow, PanelCard, Pill, StatTile } from "@/components/admin/parts";
import { CreateUserDialog } from "@/components/admin/user-dialogs";
import { UsersList } from "@/components/admin/users-list";
import { AdminWorkspaceSettings } from "@/components/admin-workspace-settings";
import { AppShell } from "@/components/app-shell";
import { MfgPinSettings } from "@/components/mfg-pin-settings";
import { SalesmanCommissionSwitch } from "@/components/salesman-commission-switch";
import { Button } from "@/components/ui/button";
import { exportRecordsCsv, getAdminStats, getMyAccess } from "@/lib/admin.functions";
import { getMySettings } from "@/lib/settings.functions";
import { cn } from "@/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { BarChart3, Building2, Crown, Download, FileText, LayoutGrid, Package, Percent, ReceiptText, Settings2, ShieldCheck, ShieldOff, SlidersHorizontal, UserPlus, UserX, Users, Wallet } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const TABS = ["overview", "team", "access", "business", "export"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/_authenticated/admin")({
  validateSearch: (search: Record<string, unknown>): { from?: "pos"; tab?: Tab } => {
    const tab = TABS.find((t) => t === search["tab"]);
    return { ...(search["from"] === "pos" ? { from: "pos" as const } : {}), ...(tab && tab !== "overview" ? { tab } : {}) };
  },
  head: () => ({
    meta: [
      { title: "Admin Panel — HBPOS" },
      { name: "description", content: "Your shop's admin panel: team, roles and access, business details and data export." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Admin Panel — HBPOS" },
      { property: "og:description", content: "Team accounts, roles, business details and data export for your shop." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AdminPage,
});

const SECTIONS: { key: Tab; label: string; hint: string; icon: typeof Users }[] = [
  { key: "overview", label: "Overview", hint: "Your shop at a glance", icon: LayoutGrid },
  { key: "team", label: "Team", hint: "Add, block or remove users", icon: Users },
  { key: "access", label: "Roles & access", hint: "What each user can do", icon: SlidersHorizontal },
  { key: "business", label: "Business & security", hint: "Shop details and PIN lock", icon: Building2 },
  { key: "export", label: "Data export", hint: "Download your records", icon: Download },
];

function AdminPage() {
  const { from, tab = "overview" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const access = useQuery({ queryKey: ["my-access"], queryFn: () => getMyAccess(), staleTime: 5 * 60 * 1000 });
  const mine = useQuery({ queryKey: ["my-settings"], queryFn: () => getMySettings(), staleTime: 5 * 60 * 1000 });
  const isAdmin = access.data?.isAdmin === true;
  const isOwner = access.data?.isOwner === true;
  const go = (t: Tab) => void navigate({ to: ".", search: (prev) => ({ ...(prev.from ? { from: prev.from } : {}), ...(t === "overview" ? {} : { tab: t }) }) });
  const brand = mine.data?.workspace.businessName?.trim() || "Your shop";

  return (
    <AppShell title="Admin panel" subtitle="Team, access and business settings for your shop" active="/admin" posContext={from === "pos"} wide>
      <div className="space-y-4 pb-8 pt-3 sm:pt-4">
        {access.isLoading ? <LoadingRow>Checking access…</LoadingRow>
          : !isAdmin ? (
            <div className="glass-panel rounded-2xl px-4 py-10 text-center">
              <ShieldOff className="mx-auto size-8 text-muted-foreground" />
              <h2 className="mt-3 font-display text-base font-bold">No access</h2>
              <p className="mt-1 text-sm text-muted-foreground">Only an admin of this shop can open the Admin panel.</p>
            </div>
          ) : (
            <>
              <section className="glass-panel grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border-l-4 border-l-primary p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground"><ShieldCheck className="size-5" /></span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase text-muted-foreground">Admin panel</p>
                    <h2 className="truncate font-display text-lg font-bold text-foreground sm:text-xl">{brand}</h2>
                    <p className="truncate text-xs text-muted-foreground">{access.data?.fullName || access.data?.email}</p>
                  </div>
                </div>
                {isOwner ? (
                  <Button asChild variant="secondary" size="sm" className="shrink-0 gap-1.5"><Link to="/super-admin"><Crown className="size-4" /> <span className="hidden sm:inline">Super Admin</span></Link></Button>
                ) : <Pill tone="primary">Admin</Pill>}
              </section>

              <div className="grid gap-4 lg:grid-cols-[232px_minmax(0,1fr)] lg:items-start">
                <nav aria-label="Admin sections" className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:glass-panel lg:sticky lg:top-3 lg:mx-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:rounded-2xl lg:p-2">
                  {SECTIONS.map((s) => (
                    <button key={s.key} type="button" onClick={() => go(s.key)} aria-current={tab === s.key ? "page" : undefined}
                      className={cn("flex h-11 shrink-0 items-center gap-2 rounded-xl border px-3 text-left text-sm font-semibold transition-colors lg:h-auto lg:min-h-12 lg:border-transparent lg:py-1.5",
                        tab === s.key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground lg:bg-transparent lg:hover:bg-muted")}>
                      <s.icon className="size-4 shrink-0" />
                      <span className="min-w-0">
                        <span className="block truncate">{s.label}</span>
                        <span className={cn("hidden truncate text-[11px] font-normal lg:block", tab === s.key ? "text-primary-foreground/80" : "text-muted-foreground")}>{s.hint}</span>
                      </span>
                    </button>
                  ))}
                </nav>

                <div className="min-w-0 space-y-4">
                  {tab === "overview" ? <OverviewSection go={go} /> : null}
                  {tab === "team" ? (
                    <PanelCard title="Team" description="Everyone who can sign in to your shop" icon={Users}><UsersList scope="business" /></PanelCard>
                  ) : null}
                  {tab === "access" ? <AccessSection /> : null}
                  {tab === "business" ? (
                    <>
                      <AdminWorkspaceSettings detailsOnly />
                      <MfgPinSettings />
                      <PanelCard title="Salesman commission" description="Show or hide the Salesman box on the billing screen" icon={Percent}>
                        <div className="space-y-2">
                          <SalesmanCommissionSwitch />
                          <p className="text-xs text-muted-foreground">Each person's percentage is set in POS Settings &gt; Users &amp; Permissions.</p>
                        </div>
                      </PanelCard>
                      <PanelCard title="More settings" description="Printing, taxes, numbering, commission percentages and backup live in POS Settings" icon={Settings2}>
                        <Button asChild variant="outline"><Link to="/pos-settings">Open POS Settings</Link></Button>
                      </PanelCard>
                    </>
                  ) : null}
                  {tab === "export" ? <ExportSection /> : null}
                </div>
              </div>
            </>
          )}
      </div>
    </AppShell>
  );
}

/* ------------------------------ overview -------------------------------- */

function OverviewSection({ go }: { go: (t: Tab) => void }) {
  const stats = useQuery({ queryKey: ["admin-stats"], queryFn: () => getAdminStats() });
  const s = stats.data?.ok ? stats.data.stats : null;
  if (stats.isLoading) return <LoadingRow>Loading your shop…</LoadingRow>;
  if (!s) return <EmptyRow>Could not load the shop summary. Please try again.</EmptyRow>;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        <StatTile icon={Users} label="Team users" value={s.users} hint={`${s.activeUsers} active`} onClick={() => go("team")} />
        <StatTile icon={ShieldCheck} label="Admins" value={s.admins} tone="primary" onClick={() => go("team")} />
        <StatTile icon={UserX} label="Blocked" value={s.blockedUsers} tone={s.blockedUsers ? "danger" : "muted"} onClick={() => go("team")} />
        <StatTile icon={ReceiptText} label="Invoices today" value={s.invoicesToday.toLocaleString()} tone="success" />
        <StatTile icon={FileText} label="All invoices" value={s.invoices.toLocaleString()} />
        <StatTile icon={Wallet} label="Unpaid amount" value={`Rs ${Math.round(s.unpaidAmount).toLocaleString()}`} hint={`${s.unpaidInvoices} credit invoices`} tone={s.unpaidInvoices ? "warning" : "muted"} />
        <StatTile icon={Users} label="Customers" value={s.customers.toLocaleString()} />
        <StatTile icon={Package} label="Products" value={s.products.toLocaleString()} />
      </div>
      <PanelCard title="Quick actions" description="The jobs admins do most" icon={BarChart3}>
        <div className="grid gap-2 sm:grid-cols-2">
          {SECTIONS.filter((x) => x.key !== "overview").map((x) => (
            <button key={x.key} type="button" onClick={() => go(x.key)} className="flex min-h-14 items-center gap-3 rounded-xl border border-border bg-background px-3 text-left transition-colors hover:border-primary">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-foreground"><x.icon className="size-4" /></span>
              <span className="min-w-0"><span className="block truncate text-sm font-semibold text-foreground">{x.label}</span><span className="block truncate text-xs text-muted-foreground">{x.hint}</span></span>
            </button>
          ))}
        </div>
      </PanelCard>
    </>
  );
}

/* --------------------------- roles and access --------------------------- */

function AccessSection() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <AdminWorkspaceSettings usersOnly onAddUser={() => setOpen(true)} />
      <CreateUserDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/* ------------------------------- export --------------------------------- */

const EXPORTS = [
  { kind: "pos_sales", label: "POS invoices", hint: "Numbers, customers, totals and balances", icon: ReceiptText },
  { kind: "customers", label: "Customers", hint: "Names, phones, cities and addresses", icon: Users },
  { kind: "products", label: "Products", hint: "Names, units, prices and stock", icon: Package },
] as const;

function ExportSection() {
  const download = useMutation({
    mutationFn: (kind: (typeof EXPORTS)[number]["kind"]) => exportRecordsCsv({ data: { kind } }),
    onSuccess: (res) => {
      if (!res.ok) return toast.error(res.message);
      if (!res.csv) return toast.error("No records found to export.");
      const blob = new Blob([res.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.fileName;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`${res.rows} records downloaded`);
    },
    onError: () => toast.error("Export failed."),
  });
  return (
    <PanelCard title="Data export" description="Download your shop's records as CSV files (opens in Excel). Up to 5,000 rows per file." icon={Download}>
      <div className="grid gap-2 sm:grid-cols-3">
        {EXPORTS.map((e) => (
          <div key={e.kind} className="flex flex-col gap-2 rounded-xl border border-border bg-background p-3">
            <span className="grid size-9 place-items-center rounded-lg bg-primary/15 text-foreground"><e.icon className="size-4" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground">{e.label}</p>
              <p className="text-xs text-muted-foreground">{e.hint}</p>
            </div>
            <Button variant="outline" size="sm" className="gap-1.5" disabled={download.isPending} onClick={() => download.mutate(e.kind)}><Download className="size-3.5" /> Download CSV</Button>
          </div>
        ))}
      </div>
    </PanelCard>
  );
}
