import { useState } from "react";
import { Check, Search } from "lucide-react";
import { FEATURE_DETAIL_COUNT, filterFeatureSections, sectionEnabled } from "@/lib/plan-feature-details";

export function PlanFeatureList({ off, pending, onToggle }: {
  off: string[];
  pending: boolean;
  onToggle: (key: string, enabled: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const sections = filterFeatureSections(query);
  return (
    <div className="mt-3 space-y-4" aria-label="All POS features">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-52">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input aria-label="Search plan features" placeholder="Search all features…" value={query} onChange={(e) => setQuery(e.target.value)} className="h-11 w-full rounded-md border border-border bg-background pl-9 pr-3 text-sm text-foreground" />
        </div>
        <span className="text-xs text-muted-foreground">{query ? `${sections.reduce((n, s) => n + s.features.length, 0)} / ` : ""}{FEATURE_DETAIL_COUNT} features</span>
      </div>
      {sections.map((s) => {
        const enabled = sectionEnabled(off, s);
        return (
          <section key={s.key} className="border-t border-border pt-3" aria-label={s.label}>
            <div className="mb-2 flex items-center justify-between gap-2">
              {s.optional ? (
                <label className="flex min-h-11 min-w-0 items-center gap-2 font-semibold text-foreground">
                  <input type="checkbox" checked={enabled} disabled={pending} onChange={(e) => onToggle(s.key, e.target.checked)} />
                  <span>{s.label}</span>
                </label>
              ) : <h3 className="font-semibold text-foreground">{s.label}</h3>}
              <span className="shrink-0 text-xs text-muted-foreground">{s.optional ? enabled ? "Group on" : "Group off" : "Always available"}</span>
            </div>
            <ul className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
              {s.features.map((f) => (
                <li key={f} className="flex min-w-0 items-start gap-2 border-b border-border/50 py-2 text-sm">
                  <Check aria-hidden="true" className={`mt-0.5 size-3.5 shrink-0 ${enabled ? "text-primary" : "text-muted-foreground/40"}`} />
                  <span className={`min-w-0 flex-1 break-words ${enabled ? "text-foreground" : "text-muted-foreground"}`}>{f}</span>
                  {!enabled ? <span className="text-xs text-muted-foreground">Off</span> : null}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {!sections.length ? <p className="py-3 text-sm text-muted-foreground">No features found.</p> : null}
    </div>
  );
}