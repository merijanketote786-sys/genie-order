import { PlanFeatureStyle } from "@/components/plan-gate";
import { pf } from "@/lib/plan-gate";
import { OfflineStatus } from "@/components/offline-status";
import logoUrl from "@/assets/logo.webp";
import { FontSizeControl } from "@/components/font-size-control";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { PosSidebar } from "@/components/pos-subnav";
import { FeatureAccessMenu } from "@/components/feature-access-menu";
import { cn } from "@/lib/utils";
import { useMySubscription } from "@/components/subscription";
import { Menu, X, PanelLeftClose, PanelLeftOpen, RefreshCw, RotateCcw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useSideWork } from "@/components/side-work";
import { usePosAccess } from "@/components/pos-access";
import { navAllowed } from "@/lib/plan-features";
import { getMyAccess } from "@/lib/admin.functions";
import { getMySettings } from "@/lib/settings.functions";
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useTxEditTarget } from "@/lib/tx-edit";

const TxEditHost = lazy(() => import("@/components/tx-edit-host").then((m) => ({ default: m.TxEditHost })));

/** Jab koi page popup ke andar render ho to shell (nav/header) nahi dikhta. */
export const EmbeddedShell = createContext(false);

const NAV_HIDDEN_KEY = "workspace-nav-hidden"; // storage key kept so saved menu preference survives

type AppShellProps = {
  title: string;
  subtitle: string;
  active:
    | "/"
    | "/dashboard"
    | "/invoice"
    | "/pos"
    | "/confirmation"
    | "/extract"
    | "/rates"
    | "/calculator"
    | "/history"
    | "/invoices"
    | "/customers"
    | "/labels"
    | "/accounting"
    | "/settings"
    | "/admin";
  onClear?: () => void;
  showClear?: boolean;
  posContext?: boolean;
  children: ReactNode;
};

function AppShellInner({
  title,
  subtitle,
  active,
  onClear,
  showClear,
  posContext,
  children,
  wide,
}: AppShellProps & { wide?: boolean }) {
  const [navHidden, setNavHidden] = useState(false);
  const [posMenuOpen, setPosMenuOpen] = useState(false);
  const sub = useMySubscription().data;
  void posContext;
  const isPos = true;
  const sideLocked = !!sub && sub.pos === false;
  useEffect(() => {
    if (!posMenuOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setPosMenuOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [posMenuOpen]);
  useEffect(() => {
    try {
      setNavHidden(window.localStorage.getItem(NAV_HIDDEN_KEY) === "1");
    } catch {
      /* storage unavailable */
    }
  }, []);
  const toggleNav = useCallback(() => {
    setNavHidden((v) => {
      const next = !v;
      try {
        window.localStorage.setItem(NAV_HIDDEN_KEY, next ? "1" : "0");
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        e.stopPropagation();
        toggleNav();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [toggleNav]);
  // Alt+X opens Quick POS from any POS screen (over the open bills when on Billing).
  const goTo = useNavigate();
  const sideWork = useSideWork();
  const { can: posCan } = usePosAccess();
  const quickOn = posCan("create_sale") && posCan("quick_pos") && navAllowed(sub?.features_off, "/quick-pos");
  useEffect(() => {
    if (!quickOn) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.key.toLowerCase() !== "x") return;
      e.preventDefault();
      if (!sideWork?.open("/quick-pos")) void goTo({ to: "/quick-pos" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [quickOn, sideWork, goTo]);
  const access = useQuery({
    queryKey: ["my-access"],
    queryFn: () => getMyAccess(),
    staleTime: 5 * 60 * 1000,
  });
  const mine = useQuery({
    queryKey: ["my-settings"],
    queryFn: () => getMySettings(),
    staleTime: 5 * 60 * 1000,
  });
  const brand = mine.data?.workspace.businessName?.trim() || "HB POS";

  // Subscription observers can update before the outer gate commits its redirect.
  // Do not flash the revoked module's shell during that transition.
  if (sideLocked) return null;

  return (
    <div
      className={cn(
        "app-viewport grid h-[100dvh] min-h-0 overflow-hidden bg-background",
        navHidden ? "xl:grid-cols-[minmax(0,1fr)]" : "xl:grid-cols-[244px_minmax(0,1fr)]",
      )}
    >
      <PlanFeatureStyle />
      {!navHidden ? (
      <aside className="hidden min-h-0 flex-col border-r border-border bg-sidebar xl:flex">
        <div className="flex h-20 shrink-0 items-center gap-3 border-b border-sidebar-border px-5">
          <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-sidebar-border bg-card">
            <img src={logoUrl} alt={brand} width={40} height={40} className="size-full object-contain" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[10px] font-bold uppercase text-sidebar-muted">POS</p>
            <p className="truncate font-display text-base font-bold text-sidebar-foreground">{brand}</p>
          </div>
        </div>

        <PosSidebar />
      </aside>
      ) : null}

      <section className="flex min-h-0 min-w-0 flex-col">
        <header className="app-header sticky top-0 z-30 shrink-0 border-b border-border bg-surface">
          <div className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 sm:min-h-16 sm:gap-3 sm:px-6 lg:px-8">
            <div className={cn("flex min-w-0 items-center gap-2.5", navHidden ? "" : "xl:hidden")}>
              <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-lg border border-border bg-card">
                <img
                  src={logoUrl}
                  alt={brand}
                  width={32}
                  height={32}
                  loading="eager"
                  decoding="async"
                  className="size-full object-contain"
                />
              </span>
              <div className="min-w-0">
                <p className="truncate text-[9px] font-bold uppercase text-muted-foreground">{brand}</p>
                 <p className="line-clamp-2 font-display text-sm font-bold leading-tight text-foreground [overflow-wrap:anywhere]">{title}</p>
              </div>
            </div>
            <div className={cn("hidden min-w-0", navHidden ? "" : "xl:block")}>
              <h1 className="truncate font-display text-xl font-bold text-foreground">{title}</h1>
              <p className="truncate text-sm text-muted-foreground">{subtitle}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1 sm:gap-2">
              <OfflineStatus />
              {isPos && <Button variant="outline" size="icon" onClick={() => setPosMenuOpen(true)}
                className="size-10 shrink-0 border-border bg-card xl:hidden" title="Open POS menu" aria-label="Open POS menu">
                <Menu className="size-4" />
              </Button>}
              <Button
                variant="outline"
                size="icon"
                onClick={toggleNav}
                className="hidden size-10 shrink-0 border-border bg-card xl:inline-flex"
                title={navHidden ? "Show menu (press B)" : "Hide menu (press B)"}
                aria-label={navHidden ? "Show navigation menu (press B)" : "Hide navigation menu (press B)"}
              >
                <span className="flex flex-col items-center gap-0.5">{navHidden ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}<span aria-hidden="true" className="font-mono text-[10px] font-medium leading-none opacity-75">B</span></span>
              </Button>
              {access.data?.isOwner ? <FeatureAccessMenu /> : null}
              <FontSizeControl />
              <Button
                variant="outline"
                size="icon"
                onClick={() => window.location.reload()}
                  className="size-10 shrink-0 border-border bg-card max-[380px]:hidden"
                title="Refresh app (your data stays safe)"
                aria-label="Refresh app"
              >
                <RefreshCw className="h-4 w-4" />
              </Button>
              <span data-pf={pf("app", "Light / dark theme")} className="contents"><ThemeToggle /></span>
              {showClear && onClear ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onClear}
                  className="h-10 shrink-0 gap-1.5 border-border bg-card text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">New chat</span>
                </Button>
              ) : (
                <span className="hidden items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-xs text-muted-foreground lg:flex xl:hidden">
                  <span className="h-1.5 w-1.5 rounded-full bg-success" />
                  Online
                </span>
              )}
            </div>
          </div>

        </header>

        {isPos && posMenuOpen && <div className="fixed inset-0 z-50 xl:hidden" role="dialog" aria-modal="true" aria-label="POS menu">
          <div className="absolute inset-0 bg-foreground/40" onClick={() => setPosMenuOpen(false)} />
          <aside className="app-drawer absolute inset-y-0 left-0 flex min-h-0 w-[min(300px,85vw)] flex-col border-r border-sidebar-border bg-sidebar shadow-xl">
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-sidebar-border px-4">
              <span className="font-display text-base font-bold text-sidebar-foreground">POS</span>
              <Button variant="ghost" size="icon" onClick={() => setPosMenuOpen(false)} aria-label="Close POS menu" className="text-sidebar-foreground"><X /></Button>
            </div>
            <PosSidebar onNavigate={() => setPosMenuOpen(false)} />
          </aside>
        </div>}

        <main className={`app-main mx-auto flex min-h-0 w-full ${wide ? "max-w-[1600px]" : "max-w-[1180px]"} flex-1 flex-col overflow-y-auto px-3 pb-[env(safe-area-inset-bottom)] sm:px-5 xl:px-8 xl:pb-0`}>
          {access.data && access.data.isActive === false ? (
            <div className="glass-panel my-6 rounded-3xl px-4 py-10 text-center">
              <h2 className="font-display text-base font-bold text-foreground">Access blocked</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Your account has been blocked by the admin. Contact: hhtraders008@gmail.com
              </p>
            </div>
          ) : sideLocked ? (
            <div className="mx-auto mt-10 max-w-md rounded-xl border border-border bg-card p-6 text-center">
              <h2 className="font-display text-base font-bold text-foreground">POS not included</h2>
              <p className="mt-1 text-sm text-muted-foreground">Your subscription does not include POS. Please contact the admin to add it.</p>
            </div>
          ) : (
            children
          )}
        </main>
      </section>
    </div>
  );
}

export function AppShell(props: AppShellProps & { wide?: boolean }) {
  const embedded = useContext(EmbeddedShell);
  if (embedded) return <div className="mx-auto w-full max-w-[1600px] px-3 pb-6">{props.children}</div>;
  return <><AppShellInner {...props} /><TxEdit /></>;
}

/** Loads the edit screen for a saved transaction on first use and keeps it, so its print preview outlives the edit. */
function TxEdit() {
  const target = useTxEditTarget();
  const [used, setUsed] = useState(false);
  useEffect(() => { if (target) setUsed(true); }, [target]);
  return used ? <Suspense fallback={null}><TxEditHost /></Suspense> : null;
}
