import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { plansQuery, formatPlanPrice } from "@/components/plans-manager";
import { SupportWhatsAppButton } from "@/components/support-whatsapp";
import { SUPPORT_TEXT } from "@/lib/support";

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
            <div key={p.id} className={`rounded-2xl border bg-card p-5 ${p.highlight ? "border-primary shadow-[var(--shadow-elegant)]" : "border-border"}`}>
              {p.highlight ? <span className="mb-2 inline-block rounded-full bg-gold/30 px-2 py-0.5 text-[10px] font-semibold uppercase text-gold-foreground">Popular</span> : null}
              <h3 className="font-display text-lg font-bold text-foreground">{p.name}</h3>
              <p className="mt-1 font-display text-2xl font-bold text-foreground">{formatPlanPrice(p)}</p>
              <ul className="mt-3 grid gap-1.5 text-sm text-foreground">
                {p.features.split("\n").map((f) => f.trim()).filter(Boolean).map((f) => (
                  <li key={f} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" />{f}</li>
                ))}
              </ul>
              <SupportWhatsAppButton size="sm" label="Ask on WhatsApp" text={SUPPORT_TEXT.plan(p.name)} className="mt-4 w-full" />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
