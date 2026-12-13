import { useState } from "react";
import { Search } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { ALL_FEATURE_SECTIONS, FEATURE_DETAIL_COUNT, filterFeatureSections, detailKey, detailEnabled, sectionEnabled } from "@/lib/plan-feature-details";
import { ALWAYS_ON_KEYS } from "@/lib/plan-feature-catalog";

export function PlanFeatureList({ off, pending, onToggle, onToggleSection }: {
  off: string[];
  pending: boolean;
  onToggle: (key: string, enabled: boolean) => void;
  onToggleSection: (key: string, enabled: boolean) => void;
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
        const fullSection = ALL_FEATURE_SECTIONS.find((section) => section.key === s.key) ?? s;
        const enabled = sectionEnabled(off, fullSection);
        const count = fullSection.features.filter((f) => detailEnabled(off, fullSection, f)).length;
        return (
          <section key={s.key} className="border-t border-border pt-3" aria-label={s.label}>
            <div className="mb-2 flex min-h-11 items-center justify-between gap-2">
              <h3 className="min-w-0 font-semibold text-foreground">{s.label}</h3>
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-xs text-muted-foreground">{count}/{fullSection.features.length} on</span>
                <Switch aria-label={`All ${s.label} features`} checked={enabled} disabled={pending} onCheckedChange={(value) => onToggleSection(s.key, value)} />
              </div>
            </div>
            <ul className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
              {s.features.map((f) => {
                const on = detailEnabled(off, s, f);
                const locked = ALWAYS_ON_KEYS.includes(detailKey(s.key, f));
                return (
                  <li key={f} className="flex min-h-11 min-w-0 items-center gap-2 border-b border-border/50 py-2 text-sm">
                    <span className={`min-w-0 flex-1 break-words ${on ? "text-foreground" : "text-muted-foreground"}`}>{f}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{locked ? "Always on" : on ? "On" : "Off"}</span>
                    <Switch aria-label={f} checked={on} disabled={pending || locked} onCheckedChange={(value) => onToggle(detailKey(s.key, f), value)} />
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {!sections.length ? <p className="py-3 text-sm text-muted-foreground">No features found.</p> : null}
    </div>
  );
}
