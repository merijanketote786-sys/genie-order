import { createFileRoute } from "@tanstack/react-router";
import { Package2, Workflow } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { usePlanOn } from "@/components/plan-gate";
import { PosSubnav } from "@/components/pos-subnav";
import { ConfirmFlowArea } from "@/components/shipments/cf-area";
import { CrmArea } from "@/components/shipments/crm-area";
import { useStoredTab } from "@/components/shipments/parts";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/shipments")({
  head: () => ({ meta: [
    { title: "Shipments & Courier CRM — HBPOS" },
    { name: "description", content: "Send orders to ConfirmFlow, or book and follow parcels with your own courier accounts." },
    { property: "og:title", content: "Shipments & Courier CRM — HBPOS" },
    { property: "og:description", content: "ConfirmFlow orders and a full courier CRM inside the POS." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: ShipmentsPage,
});

const AREAS = [
  { id: "crm", label: "Courier CRM", note: "Your own courier accounts", icon: Package2 },
  { id: "confirmflow", label: "ConfirmFlow", note: "Orders sent to ConfirmFlow", icon: Workflow },
] as const;

/** Two separate areas: neither shows or changes the other's accounts, orders or settings. */
function ShipmentsPage() {
  const on = usePlanOn();
  const [area, setArea] = useStoredTab<"crm" | "confirmflow">("ship-area", "crm", ["crm", "confirmflow"]);
  const cfOn = on("courier", "ConfirmFlow order push");
  const shown = cfOn ? area : "crm";
  return (
    <AppShell title="Shipments" subtitle="ConfirmFlow and your own couriers" active="/pos" wide>
      <div className="min-w-0 space-y-3">
        <PosSubnav />
        {cfOn ? (
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Shipments area">
            {AREAS.map((a) => (
              <button key={a.id} type="button" aria-pressed={shown === a.id} onClick={() => setArea(a.id)} className={cn("flex min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-left focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30", shown === a.id ? "border-primary bg-primary/10" : "border-border bg-card hover:border-primary")}>
                <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", shown === a.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}><a.icon className="size-5" /></span>
                <span className="min-w-0"><span className="block truncate font-bold text-foreground">{a.label}</span><span className="block text-xs leading-4 text-muted-foreground">{a.note}</span></span>
              </button>
            ))}
          </div>
        ) : null}
        {shown === "crm" ? <CrmArea /> : <ConfirmFlowArea />}
      </div>
    </AppShell>
  );
}
