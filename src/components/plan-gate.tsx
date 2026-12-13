import { useCallback, useMemo } from "react";
import { useMySubscription } from "@/components/subscription";
import { planFeatureOn, planOffCss } from "@/lib/plan-gate";

/** `const pfOn = usePlanOn(); pfOn("billing", "Hold / restore bill")` — false when the plan switched it off. */
export function usePlanOn() {
  const off = useMySubscription().data?.features_off;
  return useCallback((section: string, label: string) => planFeatureOn(off, section, label), [off]);
}

/** Hides every element tagged with `data-pf` for a switched-off feature. Rendered once in the app shell. */
export function PlanFeatureStyle() {
  const off = useMySubscription().data?.features_off;
  const css = useMemo(() => planOffCss(off), [off]);
  return css ? <style data-plan-features>{css}</style> : null;
}
