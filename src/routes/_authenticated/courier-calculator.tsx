import { AppShell } from "@/components/app-shell";
import { RateMiniCalculatorBody } from "@/components/rate-mini-calculator";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/courier-calculator")({
  head: () => ({ meta: [
    { title: "Courier Rate Calculator — HBPOS" },
    { name: "description", content: "Calculate courier delivery charges with 16% GST and 4% COD withholding tax." },
    { property: "og:title", content: "Courier Rate Calculator — HBPOS" },
    { property: "og:description", content: "Delivery charges by weight, city and COD amount." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: () => (
    <AppShell title="Courier calculator" subtitle="Delivery charges + GST + COD tax" active="/pos">
      <div className="mx-auto max-w-3xl rounded-2xl border border-border bg-card shadow-sm">
        <RateMiniCalculatorBody useLabel="Use" />
      </div>
    </AppShell>
  ),
});
