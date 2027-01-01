// Stock transfer page: what is waiting, a new transfer, sending, all orders, and help.
// Stock moves only against a transfer order; "Transfer now" makes and sends that order in one press.
import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, CircleHelp, ClipboardList, Hourglass, PackageMinus, Plus, Send, Truck } from "lucide-react";
import { toast } from "sonner";
import { GuideRow } from "@/components/guide-entry";
import { usePlanOn } from "@/components/plan-gate";
import { usePosAccess } from "@/components/pos-access";
import { usePrintCenter } from "@/components/print-center";
import { useActiveStore } from "@/components/store-switcher";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { listInventory } from "@/lib/inventory.functions";
import { isLowStock } from "@/lib/low-stock";
import { pf } from "@/lib/plan-gate";
import { GUIDE_FAQS } from "@/lib/pos-guide-faqs";
import { boardOrders, toSend, type OrderFilter } from "@/lib/transfer-board";
import { listTransferOrders, type TransferRequest } from "@/lib/transfer-orders.functions";
import { cn } from "@/lib/utils";
import { DRAFT_KEY, NewTransfer, type Seed } from "./new-transfer";
import { OrderList } from "./order-list";
import { card, CloseOrderDialog, Empty, type CloseAsk } from "./parts";
import { SendOrders } from "./send-orders";

type Tab = "new" | "send" | "orders" | "help";
const HELP = GUIDE_FAQS.filter((f) => f.category === "Stock transfer");

export function StockTransfer() {
  const { access, can } = usePosAccess();
  if (access && !can("edit_stock")) return <div className="py-6"><Empty icon={<ArrowRightLeft />} title="No permission">Your account cannot move stock. Ask your admin for the "Adjust stock / transfer" permission.</Empty></div>;
  return <Board />;
}

function Board() {
  const qc = useQueryClient();
  const pc = usePrintCenter();
  const { cfg } = usePosAccess();
  const pfOn = usePlanOn();
  const fulfilOn = pfOn("stock_transfer", "Fulfil transfer order"), refillOn = pfOn("stock_transfer", "Low stock refill list");
  const [tab, setTab] = useState<Tab>("new");
  const [form, setForm] = useState<{ key: number; seed: Seed | null; editing: TransferRequest | null }>({ key: 0, seed: null, editing: null });
  const [dirty, setDirty] = useState(false);
  const [filter, setFilter] = useState<OrderFilter>({ q: "", status: "all", days: 0 });
  const [openRef, setOpenRef] = useState<string | null>(null);
  const [ask, setAsk] = useState<CloseAsk | null>(null);
  const save = useRef<(() => Promise<void>) | null>(null);
  const guard = useUnsavedGuard(dirty, () => save.current?.());

  const lists = useQuery({ queryKey: ["transfer-orders"], queryFn: () => listTransferOrders(), staleTime: 15_000, refetchInterval: 60_000 });
  const orders = useMemo(() => boardOrders(lists.data), [lists.data]);
  const waiting = useMemo(() => toSend(lists.data), [lists.data]);
  const asked = orders.filter((o) => o.request && o.status === "open").length;
  const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
  const moved = orders.filter((o) => o.status === "completed" && o.closedAt && new Date(o.closedAt) >= month).length;
  const capped = (lists.data?.requests.length ?? 0) >= 100 || (lists.data?.incoming.length ?? 0) >= 100;

  const { store, isAllStores, stock } = useActiveStore();
  const inv = useQuery({ queryKey: ["inventory"], queryFn: () => listInventory() });
  const low = useMemo(() => (isAllStores || !stock || !inv.data ? null : inv.data.products.filter((p) => p.isActive !== false && isLowStock(stock.byId[p.id], p.minStock, cfg.inventory.lowStockThreshold)).length), [isAllStores, stock, inv.data, cfg.inventory.lowStockThreshold]);

  const startForm = (seed: Seed | null, editing: TransferRequest | null = null) => { setDirty(false); setForm((f) => ({ key: f.key + 1, seed, editing })); setTab("new"); };
  /** Repeat / rest / send back replace the list being typed, so offer it back. */
  const seedForm = (seed: Seed) => {
    let old: Seed | null = null;
    try { old = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null") as Seed | null; } catch { /* ignore */ }
    startForm(seed);
    if (old?.items?.length) { const back = old; toast("Your unfinished list was replaced", { action: { label: "Bring it back", onClick: () => startForm(back) } }); }
  };
  const go = (t: Tab) => {
    if (t !== "new" && form.editing && dirty && !window.confirm(`Leave ${form.editing.refNo} without saving your changes?`)) return;
    if (t === tab && t !== "new") return;
    if (form.editing || form.seed) { setDirty(false); setForm((f) => ({ key: f.key + 1, seed: null, editing: null })); }
    setTab(t);
  };
  const showOrders = (status: OrderFilter["status"], days = 0) => { setFilter({ q: "", status, days }); go("orders"); };

  const tiles = [
    { id: "send", label: "To send", value: lists.data ? waiting.length : null, note: waiting.length ? "Stores waiting for you" : "Nothing waiting", icon: Send, chip: waiting.length ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground", run: () => go("send"), show: fulfilOn },
    { id: "asked", label: "Requested", value: lists.data ? asked : null, note: "Waiting for the sender", icon: Hourglass, chip: "bg-sidebar text-sidebar-foreground", run: () => showOrders("open"), show: true },
    { id: "moved", label: "Transferred", value: lists.data ? moved : null, note: "This month", icon: Truck, chip: "bg-success/15 text-success", run: () => showOrders("completed"), show: true },
    { id: "low", label: "Low stock", value: low, note: store && !isAllStores ? store.name : "Choose one store", icon: PackageMinus, chip: low ? "bg-destructive/15 text-destructive" : "bg-muted text-muted-foreground", run: () => seedFormRefill(), show: refillOn },
  ].filter((t) => t.show);
  // Opening the low-stock list must not throw away items already typed.
  const seedFormRefill = () => {
    let d: Seed | null = null;
    try { d = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null") as Seed | null; } catch { /* ignore */ }
    startForm({ items: d?.items ?? [], note: d?.note, from: d?.items?.length ? d.from : undefined, to: d?.items?.length ? d.to : undefined, refill: true });
  };
  const tabs = ([
    ["new", "New transfer", Plus, 0], ["send", "Send", Send, waiting.length], ["orders", "Orders", ClipboardList, 0], ["help", "Help", CircleHelp, 0],
  ] as const).filter(([id]) => id !== "send" || fulfilOn);

  return (
    <>
      {/* Outside the container below: a size container would trap the full-screen print preview. */}
      {pc.node}
      {guard}
      <CloseOrderDialog ask={ask} onClose={() => setAsk(null)} qc={qc} />
      <div className="@container min-w-0 space-y-3 py-3">
        <div className="grid grid-cols-2 gap-2 @3xl:grid-cols-4" role="group" aria-label="Overview">
          {tiles.map((t) => (
            <button key={t.id} type="button" onClick={t.run} className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-card p-3 text-left transition-colors hover:border-primary focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30">
              <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", t.chip)}><t.icon className="size-4" /></span>
              <span className="min-w-0"><span className="block text-xs font-medium text-muted-foreground">{t.label}</span><span className="block text-lg font-bold leading-tight tabular-nums text-foreground">{t.value ?? (t.id === "low" && isAllStores ? "—" : "…")}</span><span className="block truncate text-[11px] text-muted-foreground">{t.note}</span></span>
            </button>
          ))}
        </div>
        <div role="tablist" aria-label="Stock transfer" className="flex gap-1 rounded-xl border border-border bg-card p-1 @3xl:w-fit">
          {tabs.map(([id, label, Icon, n]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => go(id)} className={cn("flex h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-xs font-semibold focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30 @md:px-4 @md:text-sm", tab === id ? "bg-sidebar text-sidebar-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
              <Icon className="hidden size-4 @md:block" />{id === "new" && form.editing ? "Edit order" : label}{n ? <span className="grid min-w-5 place-items-center rounded-full bg-primary px-1.5 text-[11px] font-bold leading-5 text-primary-foreground">{n}</span> : null}
            </button>
          ))}
        </div>

        {tab === "new" ? <NewTransfer key={form.key} seed={form.seed} editing={form.editing} pc={pc} askClose={setAsk} save={save} onChanged={setDirty} onEdited={() => { setDirty(false); startForm(null); setFilter({ q: "", status: "all", days: 0 }); setTab("orders"); }} onOrders={() => showOrders("all")} /> : null}
        {tab === "send" ? <SendOrders waiting={waiting} loading={lists.isLoading} openRef={openRef} onOpened={() => setOpenRef(null)} pc={pc} askClose={setAsk} /> : null}
        {tab === "orders" ? <OrderList orders={orders} loading={lists.isLoading} failed={lists.isError} retry={() => void lists.refetch()} capped={capped} filter={filter} setFilter={setFilter} pc={pc} askClose={setAsk} onEdit={(o) => startForm(null, o)} onSeed={seedForm} onSend={(ref) => { setOpenRef(ref); go("send"); }} /> : null}
        {tab === "help" ? <section data-pf={pf("app", "POS Guide")} className={cn(card, "mx-auto max-w-3xl")} aria-label="Help"><h2 className="font-display text-lg font-bold text-foreground">How stock transfer works</h2><p className="mt-1 text-sm text-muted-foreground">The same topics are in the Guide under Stock transfer.</p><div className="mt-2 divide-y divide-border">{HELP.map((f) => <GuideRow key={f.id} faq={f} />)}</div></section> : null}
      </div>
    </>
  );
}
