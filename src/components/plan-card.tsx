import { Check } from "lucide-react";
import { formatPlanPrice, plansQuery } from "@/components/plans-manager";
import { SupportWhatsAppButton } from "@/components/support-whatsapp";
import { SUPPORT_TEXT } from "@/lib/support";

type PublicPlan = Awaited<ReturnType<NonNullable<typeof plansQuery.queryFn>>>[number];

/** The one plan card used on the public home page and in the login page's plans popup. */
export function PlanCard({ plan: p }: { plan: PublicPlan }) {
  return (
    <div className={`rounded-2xl border bg-card p-5 ${p.highlight ? "border-gold shadow-[var(--shadow-elegant)]" : "border-border"}`}>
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
  );
}
