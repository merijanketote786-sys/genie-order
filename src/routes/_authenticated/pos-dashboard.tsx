import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown, ArrowDownLeft, ArrowLeftRight, ArrowRightLeft, ArrowUp, ArrowUpRight, Barcode, BarChart3, Boxes, Calculator, CalendarCheck, CircleHelp, Eye, EyeOff, Factory,
  FileText, HandCoins, Landmark, MessageCircle, Notebook, Package, PackageSearch, Receipt, RefreshCw, Ruler, Search, Settings2, ShoppingCart, SlidersHorizontal, Tags, Timer, TrendingUp,
  Truck, Undo2, Users, Wallet, Zap,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { AttendanceDialog } from "@/components/attendance";
import { ActionTiles, AllActions, pinned, type Action } from "@/components/dashboard/actions";
import { Delta, HideCtx, Segments, Tile, card, useMoney } from "@/components/dashboard/parts";
import { SearchBox, useScanner } from "@/components/dashboard/search";
import { Attention, Best, BusyHours, Collect, Goal, LossBills, Recent, StockRunning, type Todo } from "@/components/dashboard/sections";
import { Trend } from "@/components/dashboard/trend";
import { useDashPrefs } from "@/components/dashboard/use-prefs";
import { ItemsDialog } from "@/components/items-dialog";
import { ManufactureDialog } from "@/components/manufacture-dialog";
import { useMfgStatus } from "@/components/mfg-gate";
import { CashCountPanel, MoneyAccountsPanel } from "@/components/money-accounts";
import { PartiesDialog } from "@/components/parties-dialog";
import { PaymentInOutDialog } from "@/components/payment-in-out-dialog";
import { usePosAccess } from "@/components/pos-access";
import { PosSubnav, rs } from "@/components/pos-subnav";
import { EMBED_PAGES, EmbedPage, GuardedPopup } from "@/components/side-work";
import { useMySubscription } from "@/components/subscription";
import { useTxActions } from "@/components/tx-actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { CategoriesPanel, UnitsPanel } from "@/components/units-categories";
import { getMyAccess } from "@/lib/admin.functions";
import { listSuppliers } from "@/lib/business.functions";
import { getCrmDashboard } from "@/lib/courier-crm.functions";
import { RANGES, RUN_OUT_DAYS, SECTIONS, moved, readPrefs, shareReport, type Prefs, type RangeId, type SectionId } from "@/lib/dashboard-board";
import { listCustomerBalances } from "@/lib/ledger.functions";
import { mergeParties, partyTotals, type Party } from "@/lib/party-balance";
import { navAllowed } from "@/lib/plan-features";
import { pf, planFeatureOn } from "@/lib/plan-gate";
import { getPosDashboard } from "@/lib/pos-dashboard.functions";
import { getShiftState } from "@/lib/shift.functions";
import { openWhatsApp } from "@/lib/whatsapp-open";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/pos-dashboard")({
  head: () => ({
    meta: [
      { title: "POS Dashboard — HBPOS" },
      { name: "description", content: "Sales, profit, stock, credit and cash progress for the POS at a glance." },
      { property: "og:title", content: "POS Dashboard — HB Chemicals Pakistan" },
      { property: "og:description", content: "Sales, profit, stock, credit and cash progress for the POS at a glance." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PosDashboardPage,
});

const HIDE_KEY = "pos-dashboard-hide";
const RANGE_KEY = "pos-dashboard-range";
const LONG_SHIFT_HOURS = 14;

/** Keeps a finger-sized, readable button on the dark header. */
const headBtn = "grid size-10 cursor-pointer place-items-center rounded-xl bg-white/10 text-sidebar-foreground hover:bg-white/20 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-primary disabled:opacity-50";

/** Requests wait for the saved sign-in: without it each one would fail with "Unauthorized" during sign-in and sign-out. */
async function signedIn<T>(ask: () => Promise<T>): Promise<T | null> {
  const { supabase } = await import("@/integrations/supabase/client");
  const { data } = await supabase.auth.getSession();
  return data.session ? ask() : null;
}

function PosDashboardPage() {
  const [hide, setHide] = useState(() => { try { return localStorage.getItem(HIDE_KEY) === "1"; } catch { return false; } });
  const toggle = () => setHide((h) => { try { localStorage.setItem(HIDE_KEY, h ? "0" : "1"); } catch { /* not kept */ } return !h; });
  return (
    <AppShell title="POS Dashboard" subtitle="Business progress at a glance" active="/pos" wide>
      <PosSubnav />
      <HideCtx.Provider value={hide}><Dashboard hide={hide} onHide={toggle} /></HideCtx.Provider>
    </AppShell>
  );
}

function Dashboard({ hide, onHide }: { hide: boolean; onHide: () => void }) {
  const tx = useTxActions();
  const money = useMoney();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can, cfg, config } = usePosAccess();
  const { prefs, change } = useDashPrefs();
  const { data: mfg } = useMfgStatus();
  const me = useQuery({ queryKey: ["my-access"], queryFn: () => getMyAccess(), staleTime: 5 * 60_000 }).data;
  const off = useMySubscription().data?.features_off;
  const pfOn = useCallback((section: string, label: string) => planFeatureOn(off, section, label), [off]);

  const [range, setRange] = useState<RangeId>(() => { try { const v = localStorage.getItem(RANGE_KEY); return RANGES.find((r) => r.id === v)?.id ?? "today"; } catch { return "today"; } });
  const pickRange = (r: RangeId) => { setRange(r); try { localStorage.setItem(RANGE_KEY, r); } catch { /* not kept */ } };
  const [open, setOpen] = useState<"" | "mfg" | "parties" | "items" | "attendance" | "pay" | "actions" | "arrange" | "loss">("");
  const show = (k: typeof open) => (v: boolean) => setOpen(v ? k : "");
  const [pay, setPay] = useState<{ dir: "in" | "out"; customerId?: string }>({ dir: "in" });
  const [pop, setPop] = useState<{ title: string; kind?: "cash" | "bank" | "units" | "categories"; to?: string } | null>(null);
  const [find, setFind] = useState<{ open: boolean; text: string }>({ open: false, text: "" });

  const q = useQuery({
    queryKey: ["pos-dashboard", range],
    queryFn: () => signedIn(() => getPosDashboard({ data: { range } })),
    staleTime: 30_000, refetchInterval: 120_000, retry: 1, throwOnError: false, placeholderData: keepPreviousData,
  });
  const d = q.data;
  const seeBalances = can("view_balances");
  // The same lists as the Parties screen, so both always show the same totals.
  const customers = useQuery({ queryKey: ["customer-balances", "pos"], queryFn: () => listCustomerBalances({ data: { posOnly: true } }), enabled: !!d, staleTime: 60_000 });
  const suppliers = useQuery({ queryKey: ["suppliers"], queryFn: () => listSuppliers(), enabled: !!d, staleTime: 60_000 });
  const parties = useMemo(() => (customers.data && suppliers.data ? mergeParties(customers.data.customers, suppliers.data.suppliers) : []), [customers.data, suppliers.data]);
  const partiesReady = !!customers.data && !!suppliers.data;
  const partiesFailed = !partiesReady && (customers.isError || suppliers.isError);
  const dues = useMemo(() => (partiesReady && seeBalances ? partyTotals(parties) : null), [parties, partiesReady, seeBalances]);
  const names = useMemo(() => new Map(parties.flatMap((p) => [...(p.customerId ? [[p.customerId, p.name] as const] : []), ...(p.supplierId ? [[p.supplierId, p.name] as const] : [])])), [parties]);

  const nav = useCallback((key: string) => navAllowed(off, key), [off]);
  const courierOn = can("view_pos") && nav("/shipments");
  const courier = useQuery({ queryKey: ["crm", "dashboard", "30"], queryFn: () => getCrmDashboard({ data: { days: 30 } }), enabled: !!d && courierOn, staleTime: 5 * 60_000, retry: false, throwOnError: false }).data;
  const shiftOn = can("view_pos") && nav("/shifts");
  const shift = useQuery({ queryKey: ["pos-shift"], queryFn: () => getShiftState(), enabled: !!d && shiftOn, staleTime: 60_000, retry: false, throwOnError: false }).data?.open as { opened_at: string } | null | undefined;

  const refresh = useCallback(() => { for (const k of ["pos-dashboard", "customer-balances", "suppliers", "pos-shift"]) void qc.invalidateQueries({ queryKey: [k] }); }, [qc]);
  const receive = (customerId: string) => { setPay({ dir: "in", customerId }); setOpen("pay"); };
  const canReceive = pfOn("parties", "Payment In") && (can("manage_customers") || seeBalances);
  const remind = (p: Party) => {
    const tpl = cfg.customers.reminderText || "Assalam o Alaikum {name}, your outstanding balance is {balance}. Thank you.";
    openWhatsApp(p.phone, tpl.replace(/\{name\}/g, () => p.name).replace(/\{balance\}/g, () => rs(p.balance)));
  };

  const attOn = can("manage_expenses") && (config as unknown as { attendance?: { enabled?: boolean } }).attendance?.enabled !== false;
  const actions = useMemo<Action[]>(() => {
    const page = (to: string, title: string) => () => setPop({ to, title });
    const all: (Action & { nav?: string; show?: boolean })[] = [
      { id: "sale", group: "Sales", label: "New sale", hint: "Make a bill", icon: ShoppingCart, kw: "bill billing invoice counter checkout bikri", run: page("/pos", "New Sale"), nav: "/pos", show: can("view_pos") },
      { id: "quick", group: "Sales", label: "Quick POS", hint: "Fast counter sale", icon: Zap, kw: "fast scan express keyboard", run: page("/quick-pos", "Quick POS"), nav: "/quick-pos", show: can("create_sale") && can("quick_pos") },
      { id: "invoices", group: "Sales", label: "Invoices", hint: "Find, print, edit or cancel a bill", icon: FileText, kw: "bills estimates quotation reprint cancel edit d-o challan", run: page("/pos-invoices", "Invoices"), nav: "/pos-invoices", show: can("view_pos") },
      { id: "return", group: "Sales", label: "Sale return", hint: "Take goods back from a customer", icon: Undo2, kw: "refund wapsi credit note", run: page("/returns", "Sale Return"), nav: "/returns", show: can("create_sale") },
      { id: "shipments", group: "Sales", label: "Shipments", hint: "Book and track parcels", icon: PackageSearch, kw: "courier parcel tracking cod postex tcs leopards trax confirmflow", run: page("/shipments", "Shipments"), nav: "/shipments", show: can("view_pos") },
      { id: "courier-calc", group: "Sales", label: "Courier calculator", hint: "Delivery charges for a parcel", icon: Calculator, kw: "rate delivery weight charges", run: () => void navigate({ to: "/courier-calculator" }), nav: "/courier-calculator", show: can("view_pos") },
      { id: "purchase", group: "Purchases", label: "Purchase", hint: "Add goods you bought", icon: Truck, kw: "buy supplier stock in order kharidari", run: page("/purchases", "Purchase"), nav: "/purchases", show: can("manage_purchases") },
      { id: "expense", group: "Purchases", label: "Expense", hint: "Write down money spent", icon: Receipt, kw: "kharcha rent bill salary spending", run: page("/expenses", "Expenses"), nav: "/expenses", show: can("manage_expenses") },
      { id: "payment-in", group: "Cash & bank", label: "Payment In", hint: "Money received from a party", icon: ArrowDownLeft, kw: "receive received collection wasooli udhaar", run: () => { setPay({ dir: "in" }); setOpen("pay"); }, show: pfOn("parties", "Payment In") },
      { id: "payment-out", group: "Cash & bank", label: "Payment Out", hint: "Money paid to a party", icon: ArrowUpRight, kw: "pay paid supplier adaigi", run: () => { setPay({ dir: "out" }); setOpen("pay"); }, show: pfOn("parties", "Payment Out") },
      { id: "cash", group: "Cash & bank", label: "Cash in hand", hint: "Count the cash drawer", icon: Wallet, kw: "galla till count closing", run: () => setPop({ title: "Cash in hand — till count", kind: "cash" }), show: pfOn("daybook", "Cash count") && (can("view_reports") || can("manage_expenses")) },
      { id: "bank", group: "Cash & bank", label: "Bank accounts", hint: "Bank, JazzCash and cash balances", icon: Landmark, kw: "bank cash account jazzcash easypaisa balance", run: () => setPop({ title: "Bank & cash accounts", kind: "bank" }), show: can("view_accounting") },
      { id: "daybook", group: "Cash & bank", label: "Day Book", hint: "Every entry of one day", icon: Notebook, kw: "roznamcha daily hisab", run: page("/daybook", "Day Book"), nav: "/daybook", show: can("view_reports") },
      { id: "shifts", group: "Cash & bank", label: "Shifts", hint: "Open or close the counter", icon: Timer, kw: "cash drawer z report counter opening closing", run: page("/shifts", "Shifts"), nav: "/shifts", show: can("view_pos") },
      { id: "accounting", group: "Cash & bank", label: "Accounting", hint: "Accounts, journals, balance sheet", icon: ArrowLeftRight, kw: "ledger journal trial balance sheet profit loss", run: page("/accounting", "Accounting"), nav: "/accounting", show: can("view_accounting") },
      { id: "items", group: "Stock", label: "Items", hint: "Prices, stock and item history", icon: Package, kw: "products price stock", run: () => setOpen("items"), show: can("view_pos") },
      { id: "inventory", group: "Stock", label: "Inventory", hint: "Add, edit and adjust stock", icon: Boxes, kw: "product add edit bulk update low stock demand order", run: page("/inventory", "Inventory"), nav: "/inventory", show: can("edit_stock") },
      { id: "transfer", group: "Stock", label: "Stock transfer", hint: "Move stock between stores", icon: ArrowRightLeft, kw: "godown store branch move", run: page("/stock-transfer", "Stock transfer"), nav: "stock-transfer", show: can("edit_stock") },
      { id: "labels", group: "Stock", label: "Labels", hint: "Print barcode stickers", icon: Barcode, kw: "barcode sticker print", run: page("/pos-labels", "Labels"), nav: "/pos-labels", show: can("view_pos") },
      { id: "manufacture", group: "Stock", label: "Manufacture", hint: "Make goods from raw material", icon: Factory, kw: "production batch recipe raw material", run: () => setOpen("mfg"), nav: "manufacture", show: !!mfg?.canManufacture },
      { id: "units", group: "Stock", label: "Units", hint: "Kg, gram, box, piece", icon: Ruler, kw: "conversion sub unit", run: () => setPop({ title: "Units & conversions", kind: "units" }), show: pfOn("products", "Units / sub-units / conversions") },
      { id: "categories", group: "Stock", label: "Categories", hint: "Groups of items", icon: Tags, kw: "category group", run: () => setPop({ title: "Item categories", kind: "categories" }), show: pfOn("products", "Item categories") },
      { id: "assets", group: "Stock", label: "Fixed assets", hint: "Machinery, furniture, vehicles", icon: Boxes, kw: "asset machinery furniture computer", run: page("/fixed-assets", "Fixed Assets"), nav: "/fixed-assets", show: can("view_pos") },
      { id: "parties", group: "People", label: "Parties", hint: "Customers and suppliers", icon: Users, kw: "customer supplier party statement balance", run: () => setOpen("parties"), show: can("view_pos") },
      { id: "credit", group: "People", label: "Credit", hint: "Who owes how much", icon: HandCoins, kw: "udhaar khata receivable ledger", run: page("/ledger", "Credit"), nav: "/ledger", show: can("view_balances") },
      { id: "attendance", group: "People", label: "Mark attendance", hint: "Who came to work today", icon: CalendarCheck, kw: "staff labour hazri", run: () => setOpen("attendance"), nav: "attendance-mark", show: attOn },
      { id: "salary", group: "People", label: "Staff & salary", hint: "Attendance register and salary sheet", icon: Users, kw: "attendance salary labour tankhwah", run: page("/attendance", "Attendance"), nav: "/attendance", show: attOn },
      { id: "reports", group: "Reports & more", label: "Reports", hint: "Sales, profit, stock and tax reports", icon: BarChart3, kw: "report profit sales stock", run: page("/reports", "Reports"), nav: "/reports", show: can("view_reports") },
      { id: "settings", group: "Reports & more", label: "POS Settings", hint: "Printing, users, backup and more", icon: Settings2, kw: "settings print users backup permissions", run: () => void navigate({ to: "/pos-settings" }), nav: "/pos-settings", show: can("view_pos") },
      { id: "guide", group: "Reports & more", label: "Guide", hint: "How to do anything in the app", icon: CircleHelp, kw: "help madad question support", run: page("/pos-guide", "Guide"), nav: "/pos-guide" },
    ];
    const note: Record<string, { note: string; warn?: boolean } | undefined> = d ? {
      credit: dues ? { note: `${dues.receive} to collect` } : undefined,
      "payment-in": dues && dues.toReceive > 0 ? { note: `${money(dues.toReceive)} due` } : undefined,
      items: d.stock.out ? { note: `${d.stock.out} finished`, warn: true } : { note: `${d.stock.products} items` },
      inventory: d.stock.low ? { note: `${d.stock.low} low` } : undefined,
      shifts: shift ? { note: "Counter open" } : undefined,
      shipments: courier?.bookedToday ? { note: `${courier.bookedToday} booked today` } : undefined,
      invoices: d.estimates.open ? { note: `${d.estimates.open} estimates open` } : undefined,
    } : {};
    return all.filter((a) => a.show !== false && (!a.nav || nav(a.nav))).map(({ nav: _n, show: _s, ...a }) => ({ ...a, ...note[a.id] }));
  }, [can, pfOn, nav, attOn, mfg?.canManufacture, navigate, d, dues, shift, courier, money]);
  const act = (id: string) => actions.find((a) => a.id === id)?.run;

  /* Keys: Ctrl+K or / searches, Alt+1 to Alt+9 press a tile. Nothing happens while a window is open or someone is typing. */
  const tiles = pinned(actions, prefs.pins);
  const busy = find.open || !!open || !!pop;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (busy || document.querySelector("[role=dialog]")) return;
      const typing = !!(e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable=true]");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setFind({ open: true, text: "" }); }
      else if (e.key === "/" && !typing) { e.preventDefault(); setFind({ open: true, text: "" }); }
      else if (e.altKey && !e.ctrlKey && !e.metaKey && /^Digit[1-9]$/.test(e.code)) { const t = tiles[Number(e.code.slice(5)) - 1]; if (t) { e.preventDefault(); t.run(); } }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [busy, tiles]);
  useScanner((code) => setFind({ open: true, text: code }), !busy);

  const todo = useMemo<Todo[]>(() => {
    if (!d) return [];
    const out: Todo[] = [];
    const run = (id: string) => actions.find((a) => a.id === id)?.run;
    const go = (id: string) => () => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    const s = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const stockRun = prefs.hidden.includes("stock") ? run("inventory") : go("dash-stock");
    const gone = d.running.filter((r) => r.stock <= 0).length, soon = d.runningCount - gone;
    if (gone) out.push({ id: "gone", tone: "bad", text: `${s(gone, "item that sells is finished", "items that sell are finished")}`, note: "Every day without them is lost sale", run: stockRun });
    if (d.lossCount) out.push({ id: "loss", tone: "bad", text: `${s(d.lossCount, "bill was", "bills were")} sold below cost`, note: "See which ones", run: () => setOpen("loss") });
    const c = courier?.attention;
    const parcels = c ? c.uncertain + c.failed + c.decision + c.attempted + c.stuck : 0;
    if (parcels) out.push({ id: "parcels", tone: "bad", text: `${s(parcels, "parcel needs", "parcels need")} your answer`, note: "Failed, stuck or refused deliveries", run: run("shipments") });
    if (soon > 0) out.push({ id: "soon", tone: "warn", text: `${s(soon, "item", "items")} will finish within ${RUN_OUT_DAYS} days`, note: "With how much to buy", run: stockRun });
    if (seeBalances && partiesReady) {
      const quiet = parties.filter((p) => p.customerId && p.balance > 0.009 && !d.lastPaid[p.customerId]);
      if (quiet.length) out.push({ id: "quiet", tone: "warn", text: `${s(quiet.length, "customer has", "customers have")} paid nothing lately`, note: `${money(quiet.reduce((t, p) => t + p.balance, 0))} is stuck with them`, run: prefs.hidden.includes("stock") ? run("credit") : go("dash-collect") });
    }
    const hours = shift ? Math.floor((Date.now() - Date.parse(shift.opened_at)) / 3_600_000) : 0;
    if (hours >= LONG_SHIFT_HOURS) out.push({ id: "shift", tone: "warn", text: "Your shift is still open", note: `Opened ${hours} hours ago. Count the cash and close it`, run: run("shifts") });
    if (d.stock.noCost) out.push({ id: "nocost", tone: "warn", text: `${s(d.stock.noCost, "sold item has", "sold items have")} no purchase price`, note: "So the profit shown is more than the real one", run: run("inventory") });
    if (d.stock.low) out.push({ id: "low", tone: "info", text: `${s(d.stock.low, "item is", "items are")} low on stock`, note: d.lowList.slice(0, 3).map((x) => x.name).join(", "), run: run("inventory") ?? run("items") });
    if (d.estimates.open) out.push({ id: "est", tone: "info", text: `${s(d.estimates.open, "estimate is", "estimates are")} waiting to become a bill`, note: `${money(d.estimates.value)} in the last 30 days`, run: run("invoices") });
    if (d.stock.idle && d.see.profit) out.push({ id: "idle", tone: "info", text: `${s(d.stock.idle, "item has", "items have")} not sold in 30 days`, note: `${money(d.stock.idleValue)} is sitting in them`, run: run("reports") ?? run("inventory") });
    if (c && courier!.money.codDueOld > 0) out.push({ id: "cod", tone: "warn", text: `Courier owes you ${money(courier!.money.codDueOld)}`, note: "Delivered more than 7 days ago", run: run("shipments") });
    const rank = { bad: 0, warn: 1, info: 2 };
    return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
  }, [d, courier, parties, partiesReady, seeBalances, shift, actions, prefs.hidden, money]);

  const shop = cfg.business.name || "HB POS";
  const r = RANGES.find((x) => x.id === range)!;
  const stale = q.isPlaceholderData && q.isFetching;
  const share = () => { if (d) openWhatsApp(null, shareReport({ shop, title: r.label, d, dues, rs })); };
  const firm = d?.firm || "shop";

  const sections: Record<SectionId, () => ReactNode> = {
    actions: () => <ActionTiles actions={actions} pins={prefs.pins} onAll={() => setOpen("actions")} />,
    numbers: () => d ? (
      <section aria-label="Main numbers" className={cn("grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4", stale && "opacity-60")}>
        {d.see.profit ? <Tile label="Profit" value={money(d.cur.profit)} tone={d.cur.profit < 0 ? "bad" : undefined} icon={TrendingUp} delta={<Delta now={d.cur.profit} before={d.prev.profit} />} note="after expenses" onClick={act("reports")} /> : null}
        {d.see.money ? <Tile label="Money in" value={money(d.cur.moneyIn)} icon={ArrowDownLeft} delta={<Delta now={d.cur.moneyIn} before={d.prev.moneyIn} />} note="cash, bank and wallets" onClick={act("daybook")} /> : null}
        {d.see.money ? <Tile label="Money out" value={money(d.cur.moneyOut)} icon={ArrowUpRight} delta={<Delta now={d.cur.moneyOut} before={d.prev.moneyOut} good="none" />} onClick={act("daybook")} /> : null}
        <Tile label="Average bill" value={money(d.cur.avgBill)} icon={Receipt} delta={<Delta now={d.cur.avgBill} before={d.prev.avgBill} />} note={`${d.cur.bills} bill${d.cur.bills === 1 ? "" : "s"}`} onClick={act("invoices")} />
        {seeBalances ? <Tile pf={pf("credit", "Receivables")} label="To receive" value={dues ? money(dues.toReceive) : partiesFailed ? "—" : "…"} icon={HandCoins} note={dues ? `from ${dues.receive} parties, until now` : partiesFailed ? "Could not load" : null} onClick={() => setOpen("parties")} /> : null}
        {seeBalances ? <Tile pf={pf("credit", "Payables")} label="To pay" value={dues ? money(dues.toPay) : partiesFailed ? "—" : "…"} icon={Wallet} note={dues ? `to ${dues.pay} parties, until now` : partiesFailed ? "Could not load" : null} onClick={() => setOpen("parties")} /> : null}
        {d.see.purchases ? <Tile label="Purchases" value={money(d.cur.purchases)} icon={Truck} delta={<Delta now={d.cur.purchases} before={d.prev.purchases} good="none" />} onClick={act("purchase")} /> : null}
        {d.see.expenses ? <Tile label="Expenses" value={money(d.cur.expenses)} icon={Receipt} delta={<Delta now={d.cur.expenses} before={d.prev.expenses} good="down" />} onClick={act("expense")} /> : null}
      </section>
    ) : null,
    attention: () => d ? <div className="grid gap-3 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]"><Attention todo={todo} /><Goal month={d.month} goal={prefs.goals[firm] ?? 0} onGoal={(n) => change({ goals: { ...prefs.goals, [firm]: n } })} /></div> : null,
    stock: () => d ? <div className={cn("grid gap-3", seeBalances && "lg:grid-cols-2")}><StockRunning d={d} onOpen={act("inventory")} />{seeBalances ? <Collect parties={parties} loading={!partiesReady} failed={partiesFailed} d={d} onReceive={canReceive ? receive : undefined} onRemind={remind} onOpen={() => setOpen("parties")} /> : null}</div> : null,
    best: () => d ? <div className={cn("grid gap-3 lg:grid-cols-2", stale && "opacity-60")}><Best d={d} /><BusyHours heat={d.heat} /></div> : null,
    recent: () => d ? <Recent d={d} tx={tx} names={names} onAll={act("invoices")} /> : null,
  };

  const hour = new Date().getHours();
  const first = (me?.fullName ?? "").trim();
  const net = d ? d.cur.sales - d.cur.returns : 0;

  return (
    <div className="space-y-3 py-3 sm:space-y-4 sm:py-4">
      <header className="relative overflow-hidden rounded-2xl border border-sidebar-border bg-sidebar p-4 text-sidebar-foreground shadow-[var(--shadow-elegant)] sm:p-5">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-display text-base font-bold sm:text-xl">{hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}{first ? `, ${first}` : ""}</h2>
            <p className="truncate text-xs text-sidebar-muted">{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}{d ? ` · updated ${new Date(d.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : ""}</p>
          </div>
          <div className="flex gap-1.5">
            <button type="button" className={headBtn} onClick={onHide} aria-pressed={hide} title={hide ? "Show the amounts" : "Hide the amounts from people at the counter"} aria-label={hide ? "Show the amounts" : "Hide the amounts"}>{hide ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button>
            <button type="button" className={headBtn} onClick={share} disabled={!d || stale} title="Send this summary on WhatsApp" aria-label="Send this summary on WhatsApp"><MessageCircle className="size-4" /></button>
            <button type="button" className={headBtn} onClick={() => setOpen("arrange")} title="Arrange the dashboard" aria-label="Arrange the dashboard"><SlidersHorizontal className="size-4" /></button>
            <button type="button" className={cn(headBtn, "max-sm:hidden")} onClick={refresh} disabled={q.isFetching} title="Refresh" aria-label="Refresh"><RefreshCw className={cn("size-4", q.isFetching && "animate-spin")} /></button>
          </div>
        </div>

        <button type="button" onClick={() => setFind({ open: true, text: "" })} className="mt-3 flex h-12 w-full cursor-pointer items-center gap-3 rounded-xl bg-white/10 px-4 text-left text-sm text-sidebar-foreground/85 hover:bg-white/15 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-primary">
          <Search className="size-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1 truncate">Search a customer, item or bill, or say what to do</span><kbd className="hidden rounded-md bg-white/10 px-2 py-0.5 font-sans text-[11px] font-semibold sm:block">Ctrl K</kbd>
        </button>

        <div className="mt-3"><Segments dark label="Period" items={RANGES} value={range} onChange={pickRange} /></div>
        <div className="mt-4 grid items-end gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
          <div className={cn("min-w-0 self-center", stale && "opacity-60")} aria-live="polite">
            <p className="text-sm text-sidebar-muted">Sales, {r.label.toLowerCase()}</p>
            <p className="mt-1 font-display text-[2rem] font-bold leading-none tabular-nums [overflow-wrap:anywhere] sm:text-[2.75rem]">{d ? money(net) : "…"}</p>
            {d ? <div className="mt-3 space-y-1.5 text-sm">
              <p className="flex flex-wrap items-center gap-2 text-sidebar-foreground/90"><Delta dark now={net} before={d.prev.sales - d.prev.returns} /><span className="text-xs text-sidebar-muted">{d.prev.sales ? `${money(d.prev.sales - d.prev.returns)} ${r.against}` : `No sales ${r.against}`}</span></p>
              <p className="text-xs leading-5 text-sidebar-muted">{d.cur.bills} bill{d.cur.bills === 1 ? "" : "s"}{d.cur.returns > 0 ? `, ${money(d.cur.returns)} returns taken off` : ""}{d.cur.estimates ? `, ${d.cur.estimates} estimate${d.cur.estimates === 1 ? "" : "s"}` : ""}.{d.topItems[0] ? <> Best item: <span className="font-semibold text-sidebar-foreground">{d.topItems[0].label}</span>.</> : null}</p>
            </div> : null}
          </div>
          {d ? <div className={cn("min-w-0", stale && "opacity-60")}><Trend board={d} against={r.against} /></div> : <div className="h-52 animate-pulse rounded-xl bg-white/5 motion-reduce:animate-none" />}
        </div>
      </header>

      {q.isError ? <p role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{d ? "The newest figures could not load. You are seeing the last ones." : "The dashboard could not load."}<Button size="sm" variant="outline" onClick={() => void q.refetch()}>Try again</Button></p> : null}

      {prefs.order.filter((id) => !prefs.hidden.includes(id)).map((id) => <div key={id}>{!d && id !== "actions" ? (q.isError ? null : <div className={cn(card, "h-40 animate-pulse motion-reduce:animate-none")} aria-hidden />) : sections[id]()}</div>)}

      <AllActions open={open === "actions"} onOpenChange={show("actions")} actions={actions} pins={prefs.pins} onPins={(pins) => change({ pins })} />
      <SearchBox open={find.open} start={find.text} onOpenChange={(v) => setFind((f) => ({ ...f, open: v }))} actions={actions} parties={parties} partiesLoading={!partiesReady && !partiesFailed} balances={seeBalances} tx={tx} onReceive={canReceive ? receive : undefined} onRemind={remind} onItems={() => setOpen("items")} onParties={() => setOpen("parties")} />
      <Arrange open={open === "arrange"} onOpenChange={show("arrange")} prefs={prefs} change={change} />
      {d ? <LossBills open={open === "loss"} onOpenChange={show("loss")} d={d} tx={tx} /> : null}
      <ManufactureDialog open={open === "mfg"} onOpenChange={show("mfg")} />
      <ItemsDialog open={open === "items"} onOpenChange={show("items")} />
      <AttendanceDialog open={open === "attendance"} onOpenChange={show("attendance")} />
      <PartiesDialog open={open === "parties"} onOpenChange={show("parties")} />
      <PaymentInOutDialog open={open === "pay"} onOpenChange={show("pay")} dir={pay.dir} onDirChange={(dir) => setPay((p) => ({ ...p, dir }))} customerId={pay.customerId} />
      {tx.node}
      <GuardedPopup open={!!pop} title={pop?.title ?? ""} onClose={() => { setPop(null); refresh(); }}>
        {pop?.kind === "cash" ? <div className="mx-auto max-w-3xl p-4"><CashCountPanel /></div>
          : pop?.kind === "bank" ? <div className="mx-auto max-w-3xl p-4"><MoneyAccountsPanel /></div>
          : pop?.kind === "units" ? <UnitsPanel />
          : pop?.kind === "categories" ? <CategoriesPanel />
          : pop?.to && EMBED_PAGES[pop.to] ? <EmbedPage to={pop.to} /> : null}
      </GuardedPopup>
    </div>
  );
}

function Arrange({ open, onOpenChange, prefs, change }: { open: boolean; onOpenChange: (v: boolean) => void; prefs: Prefs; change: (p: Partial<Prefs>) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="max-w-md gap-3 p-4 sm:p-5">
        <DialogHeader className="pr-12"><DialogTitle className="text-left">Arrange the dashboard</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">Move the parts you use most to the top and switch off what you do not need. Only your own dashboard changes.</p>
        <ul className="space-y-1.5">
          {prefs.order.map((id, i) => { const label = SECTIONS.find((s) => s.id === id)!.label, off = prefs.hidden.includes(id); return (
            <li key={id} className="flex items-center gap-1 rounded-xl border border-border bg-card py-1 pl-3 pr-2">
              <span className={cn("min-w-0 flex-1 text-sm font-semibold", off && "text-muted-foreground")}>{label}</span>
              <button type="button" disabled={i === 0} onClick={() => change({ order: moved(prefs.order, id, -1) })} aria-label={`Move ${label} up`} className="grid size-10 cursor-pointer place-items-center rounded-lg hover:bg-muted disabled:opacity-30"><ArrowUp className="size-4" /></button>
              <button type="button" disabled={i === prefs.order.length - 1} onClick={() => change({ order: moved(prefs.order, id, 1) })} aria-label={`Move ${label} down`} className="grid size-10 cursor-pointer place-items-center rounded-lg hover:bg-muted disabled:opacity-30"><ArrowDown className="size-4" /></button>
              <Switch checked={!off} onCheckedChange={(v) => change({ hidden: v ? prefs.hidden.filter((x) => x !== id) : [...prefs.hidden, id] })} aria-label={`Show ${label}`} />
            </li>
          ); })}
        </ul>
        <div className="flex justify-between"><Button size="sm" variant="ghost" onClick={() => { const s = readPrefs(null); change({ order: s.order, hidden: s.hidden }); }}>Standard order</Button><Button size="sm" onClick={() => onOpenChange(false)}>Done</Button></div>
      </DialogContent>
    </Dialog>
  );
}
