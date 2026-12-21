import logoUrl from "@/assets/logo.webp";
import { SignOutButton } from "@/components/sign-out-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";
import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import { ArrowLeft, Store } from "lucide-react";
import type { ReactNode } from "react";

export type ShellTab<T extends string> = { key: T; label: string; icon: LucideIcon; badge?: number };

/**
 * The Super Admin console has its own frame (not the POS side menu): it manages every business
 * on HB POS, so it must look and navigate differently from a shop's own screens.
 */
export function SuperShell<T extends string>({ tabs, tab, onTab, title, subtitle, children }: { tabs: ShellTab<T>[]; tab: T; onTab: (t: T) => void; title: string; subtitle: string; children: ReactNode }) {
  const exit = "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-semibold text-sidebar-muted transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground";
  return (
    <div className="app-viewport grid h-[100dvh] min-h-0 overflow-hidden bg-background lg:grid-cols-[256px_minmax(0,1fr)]">
      <aside className="hidden min-h-0 flex-col border-r border-sidebar-border bg-sidebar lg:flex">
        <div className="flex h-20 shrink-0 items-center gap-3 border-b border-sidebar-border px-5">
          <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-sidebar-border bg-card">
            <img src={logoUrl} alt="HB POS" width={40} height={40} className="size-full object-contain" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[10px] font-bold uppercase text-sidebar-primary">Super Admin</p>
            <p className="truncate font-display text-base font-bold text-sidebar-foreground">HB POS Platform</p>
          </div>
        </div>
        <nav aria-label="Super Admin sections" className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {tabs.map((t) => (
            <button key={t.key} type="button" onClick={() => onTab(t.key)} aria-current={tab === t.key ? "page" : undefined}
              className={cn("flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-semibold transition-colors", tab === t.key ? "bg-sidebar-primary text-primary-foreground" : "text-sidebar-muted hover:bg-sidebar-accent/60 hover:text-sidebar-foreground")}>
              <t.icon className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{t.label}</span>
              {t.badge ? <span className="rounded-full bg-destructive px-1.5 text-[11px] font-bold text-destructive-foreground">{t.badge}</span> : null}
            </button>
          ))}
        </nav>
        <div className="shrink-0 space-y-1 border-t border-sidebar-border px-3 py-3">
          <Link to="/admin" search={{ from: "pos" }} className={exit}><Store className="size-4 shrink-0" /> My shop admin</Link>
          <Link to="/pos-dashboard" className={exit}><ArrowLeft className="size-4 shrink-0" /> Back to POS</Link>
        </div>
      </aside>

      <section className="flex min-h-0 min-w-0 flex-col">
        <header className="app-header shrink-0 border-b border-sidebar-border bg-sidebar">
          <div className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 sm:min-h-16 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              <Link to="/pos-dashboard" aria-label="Back to POS" className="grid size-10 shrink-0 place-items-center rounded-lg border border-sidebar-border text-sidebar-foreground hover:bg-sidebar-accent lg:hidden"><ArrowLeft className="size-4" /></Link>
              <div className="min-w-0">
                <p className="truncate text-[10px] font-bold uppercase text-sidebar-primary lg:hidden">Super Admin</p>
                <h1 className="truncate font-display text-base font-bold text-sidebar-foreground sm:text-xl">{title}</h1>
                <p className="hidden truncate text-sm text-sidebar-muted sm:block">{subtitle}</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <ThemeToggle />
              <SignOutButton />
            </div>
          </div>
          <nav aria-label="Super Admin sections" className="no-scrollbar flex gap-1 overflow-x-auto px-2 pb-2 lg:hidden">
            {tabs.map((t) => (
              <button key={t.key} type="button" onClick={() => onTab(t.key)} aria-current={tab === t.key ? "page" : undefined}
                className={cn("flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold", tab === t.key ? "bg-sidebar-primary text-primary-foreground" : "text-sidebar-muted")}>
                <t.icon className="size-4" /> {t.label}
                {t.badge ? <span className="rounded-full bg-destructive px-1.5 text-[11px] font-bold text-destructive-foreground">{t.badge}</span> : null}
              </button>
            ))}
            <Link to="/admin" search={{ from: "pos" }} className="flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-sidebar-muted"><Store className="size-4" /> My shop admin</Link>
          </nav>
        </header>
        <main className="app-main mx-auto min-h-0 w-full max-w-[1280px] flex-1 space-y-4 overflow-y-auto px-3 pb-[max(2rem,env(safe-area-inset-bottom))] pt-4 sm:px-5 lg:px-8">
          {children}
        </main>
      </section>
    </div>
  );
}
