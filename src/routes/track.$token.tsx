import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, ExternalLink, Package, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getPublicTracking } from "@/lib/courier-crm.functions";
import { COURIER_NAMES } from "@/lib/courier-ui";

export const Route = createFileRoute("/track/$token")({
  head: () => ({ meta: [
    { title: "Track your parcel — HBPOS" },
    { name: "description", content: "See where your parcel is." },
    { property: "og:title", content: "Track your parcel" },
    { property: "og:description", content: "See where your parcel is." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex" },
  ] }),
  component: TrackPage,
});

/** What the customer reads: plain words, no courier codes. */
const SAY: Record<string, string> = {
  draft: "Your order is being prepared", awaiting_confirmation: "Waiting for your confirmation", confirmed: "Your order is confirmed", booking_failed: "Your order is being prepared", booked: "Parcel is ready for the courier",
  in_transit: "Parcel is on the way", out_for_delivery: "Parcel comes to you today", attempted: "The courier could not deliver it yet", delivered: "Parcel was delivered", returning: "Parcel is going back to the shop", returned: "Parcel went back to the shop", cancelled: "Order was cancelled",
};

function TrackPage() {
  const { token } = Route.useParams();
  const get = useServerFn(getPublicTracking);
  const q = useQuery({ queryKey: ["track", token], queryFn: () => get({ data: { token } }), retry: 1 });
  const d = q.data;
  const courier = d ? (d.courier === "manual" || d.courier === "custom" ? d.courierLabel : COURIER_NAMES[d.courier] ?? d.courierLabel) : "";
  const at = (s: string) => new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <div className="flex min-h-dvh items-start justify-center bg-background p-4 sm:items-center">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl">
        {q.isLoading ? <p className="text-center text-muted-foreground">Loading…</p> : q.isError ? <div className="space-y-3 text-center"><p className="text-muted-foreground">Could not load. Check your internet.</p><Button onClick={() => void q.refetch()}>Try again</Button></div> : !d ? <p className="text-center text-muted-foreground">This tracking link is not valid.</p> : (
          <>
            <div className="mb-4 flex items-center gap-3"><div className="rounded-xl bg-primary/15 p-3"><Package className="size-6 text-primary" /></div><div className="min-w-0"><div className="text-sm text-muted-foreground">{d.business}</div><h1 className="text-xl font-bold [overflow-wrap:anywhere]">Order {d.doc}</h1></div></div>
            <p className="text-sm">Hi {d.firstName},</p>
            <p className="mb-4 text-lg font-bold">{SAY[d.status] ?? "Your order is being prepared"}.</p>
            {d.tracking ? <div className="mb-4 rounded-xl bg-muted p-3 text-sm"><div>Courier: <b>{courier}</b></div><div>Tracking number: <b className="font-mono [overflow-wrap:anywhere]">{d.tracking}</b></div><div>Going to: <b>{d.city}</b></div></div> : null}
            {d.steps.length ? <ol className="mb-4 space-y-3 border-l-2 border-border pl-4">{[...d.steps].reverse().map((s, i) => <li key={`${s.at}${s.status}`} className="relative text-sm"><CheckCircle2 className={`absolute -left-[1.55rem] top-0.5 size-4 rounded-full bg-card ${i === 0 ? "text-primary" : "text-muted-foreground"}`} /><div className={i === 0 ? "font-semibold" : ""}>{SAY[s.status] ?? s.status}</div><div className="text-xs text-muted-foreground">{at(s.at)}</div></li>)}</ol> : null}
            <div className="grid gap-2">
              {d.trackingUrl && /^https:\/\//i.test(d.trackingUrl) ? <Button asChild variant="outline"><a href={d.trackingUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-4" /> Open the courier's page</a></Button> : null}
              {d.phone ? <Button asChild variant="outline"><a href={`tel:${d.phone}`}><Phone className="size-4" /> Call the shop</a></Button> : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
