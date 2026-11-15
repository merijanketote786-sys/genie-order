import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { RefreshCw, ListOrdered, Square, Download, Warehouse, Bike, CheckSquare, PauseCircle, Undo2, PackageX, Info, ArrowRightLeft, UserX, XCircle, type LucideIcon } from "lucide-react";
import { getPostexDashboard } from "@/lib/courier.functions";
import { POSTEX_BUCKETS, type PostexBucket } from "@/lib/postex-dashboard";
import { rs } from "@/components/pos-subnav";

const ICONS: Record<PostexBucket, LucideIcon> = {
  unbooked: Square, booked: Download, warehouse: Warehouse, out_for_delivery: Bike, delivered: CheckSquare,
  attempted: PauseCircle, out_for_return: Undo2, returned: PackageX, under_review: Info, transferred: ArrowRightLeft,
  unassigned: UserX, cancelled: XCircle,
};

/** PostEx-portal style dashboard. Clicking a tile filters the shipment list below. */
export function PostexDashboard({ active, onPick }: { active: PostexBucket | "all" | null; onPick: (bucket: PostexBucket | "all", from: string) => void }) {
  const [days, setDays] = useState(7);
  const fn = useServerFn(getPostexDashboard);
  const q = useQuery({ queryKey: ["shipments", "postex-dashboard", days], queryFn: () => fn({ data: { days } }), placeholderData: (p) => p });
  const d = q.data;
  const tile = (key: PostexBucket | "all", label: string, Icon: LucideIcon, value: number | undefined) => (
    <button key={key} type="button" onClick={() => d && onPick(key, d.sinceDate)} aria-pressed={active === key}
      className={`flex min-h-24 flex-col justify-between rounded-xl border bg-card p-3 text-left shadow-sm transition hover:border-primary ${active === key ? "border-primary ring-2 ring-primary/40" : "border-border"}`}>
      <span className="flex items-start gap-2 text-xs font-medium uppercase leading-tight"><Icon className="size-5 shrink-0 text-primary" />{label}</span>
      <span className="text-center text-3xl font-bold tabular-nums">{value ?? "—"}</span>
    </button>
  );
  return (
    <section className="space-y-3" aria-label="PostEx dashboard">
      <div className="rounded-2xl bg-secondary p-4 text-secondary-foreground">
        <div className="flex items-center justify-between gap-2"><h3 className="text-lg font-semibold">Today's Orders</h3>
          <button type="button" aria-label="Refresh dashboard" onClick={() => q.refetch()} className="rounded-full p-1.5 hover:bg-background/10"><RefreshCw className={`size-5 ${q.isFetching ? "animate-spin" : ""}`} /></button></div>
        <div className="mt-1 text-3xl font-bold tabular-nums">{d ? rs(d.todayCod) : "—"}</div>
        <div className="text-xs opacity-75">COD value of {d?.todayOrders ?? 0} order(s) created today</div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <div><div className="text-xl font-bold text-primary tabular-nums">{d ? rs(d.pendingAmount) : "—"}</div><div className="text-xs opacity-80">Pending Amount</div></div>
          <div><div className="text-xl font-bold text-primary tabular-nums">{d?.pendingOrders ?? "—"}</div><div className="text-xs opacity-80">Pending Orders</div></div>
          <div><div className="text-xl font-bold text-primary tabular-nums">{d?.todayOrders ?? "—"}</div><div className="text-xs opacity-80">Total Orders Today</div></div>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Date range">
        {[7, 15, 30].map((n) => <button key={n} type="button" aria-pressed={days === n} onClick={() => setDays(n)} className={`h-9 rounded-full border text-sm font-semibold ${days === n ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-card"}`}>{n} DAYS</button>)}
      </div>
      <div className="grid grid-cols-3 gap-2 lg:grid-cols-6">
        {tile("all", "Total Orders", ListOrdered, d?.total)}
        {POSTEX_BUCKETS.map((b) => tile(b.key, b.label, ICONS[b.key], d?.counts[b.key]))}
      </div>
    </section>
  );
}
