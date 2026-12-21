import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";
import { Loader2 } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";

export type Tone = "primary" | "muted" | "success" | "danger" | "warning";

const TONES: Record<Tone, string> = {
  primary: "border-primary/30 bg-primary/10 text-foreground",
  muted: "border-border bg-muted text-muted-foreground",
  success: "border-success/30 bg-success/10 text-success",
  danger: "border-destructive/30 bg-destructive/10 text-destructive",
  warning: "border-warning/40 bg-warning/15 text-foreground",
};

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold", TONES[tone])}>{children}</span>;
}

/** Number tile. Becomes a button when onClick is given (used as a shortcut to a filtered list). */
export function StatTile({ icon: Icon, label, value, hint, tone = "muted", onClick }: { icon: LucideIcon; label: string; value: ReactNode; hint?: string; tone?: Tone; onClick?: () => void }) {
  const body = (
    <>
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl border", TONES[tone])}><Icon className="size-4" /></span>
      <span className="min-w-0 text-left">
        <span className="block truncate text-[11px] font-bold uppercase text-muted-foreground">{label}</span>
        <span className="block truncate font-display text-xl font-bold text-foreground sm:text-2xl">{value}</span>
        {hint ? <span className="block truncate text-[11px] text-muted-foreground">{hint}</span> : null}
      </span>
    </>
  );
  const cls = "glass-panel flex min-w-0 items-center gap-3 rounded-2xl px-3 py-3";
  return onClick
    ? <button type="button" onClick={onClick} className={cn(cls, "transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-ring")}>{body}</button>
    : <div className={cls}>{body}</div>;
}

export function PanelCard({ title, description, icon: Icon, action, children, className }: { title: string; description?: string; icon?: LucideIcon; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("glass-panel rounded-2xl p-4", className)}>
      <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          {Icon ? <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/15 text-foreground"><Icon className="size-4" /></span> : null}
          <div className="min-w-0">
            <h3 className="truncate font-display text-base font-bold text-foreground">{title}</h3>
            {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
          </div>
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function LoadingRow({ children }: { children: ReactNode }) {
  return <div className="glass-panel flex items-center gap-2 rounded-2xl px-4 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {children}</div>;
}

export function EmptyRow({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">{children}</p>;
}

export function FilterChips<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { key: T; label: string; count?: number }[]; label: string }) {
  return (
    <div role="group" aria-label={label} className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
      {options.map((o) => (
        <button key={o.key} type="button" aria-pressed={value === o.key} onClick={() => onChange(o.key)}
          className={cn("h-9 shrink-0 rounded-full border px-3 text-xs font-semibold transition-colors", value === o.key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground")}>
          {o.label}{typeof o.count === "number" ? <span className="ml-1.5 opacity-80">{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function initials(name: string) {
  const parts = name.trim().split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function Avatar({ name }: { name: string }) {
  return <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-sidebar font-display text-sm font-bold text-sidebar-foreground">{initials(name)}</span>;
}

type Ask = { title: string; body: string; confirmLabel: string; danger?: boolean; run: () => void };

/** In-app confirmation (native confirm boxes freeze the installed desktop/phone app). */
export function useConfirm() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const confirm = useCallback((a: Ask) => setAsk(a), []);
  const dialog = (
    <Dialog open={ask !== null} onOpenChange={(o) => (!o ? setAsk(null) : null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">{ask?.title}</DialogTitle>
          <DialogDescription>{ask?.body}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={() => setAsk(null)}>Cancel</Button>
          <Button variant={ask?.danger ? "destructive" : "default"} onClick={() => { ask?.run(); setAsk(null); }}>{ask?.confirmLabel}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
  return { confirm, dialog };
}
