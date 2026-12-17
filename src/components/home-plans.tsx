import { useQuery } from "@tanstack/react-query";
import { plansQuery } from "@/components/plans-manager";
import { PlanCard } from "@/components/plan-card";

/** Plans the Super Admin marked "Show on login", shown on the public home page. Hidden when there are none. */
export default function HomePlans() {
  const plans = useQuery(plansQuery);
  const list = (plans.data ?? []).filter((p) => p.is_active);
  if (!list.length) return null;
  return (
    <section id="plans" className="border-t border-border bg-surface-2/60">
      <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <h2 className="font-display text-2xl font-bold text-foreground sm:text-3xl">Plans</h2>
        <p className="mt-2 text-muted-foreground">Choose the plan that fits your business.</p>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((p) => (
            <PlanCard key={p.id} plan={p} />
          ))}
        </div>
      </div>
    </section>
  );
}
