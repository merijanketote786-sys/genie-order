import type { SectionId } from "@/components/settings/schema";
import { navAllowed } from "@/lib/plan-features";
import { pf } from "@/lib/plan-gate";
import { FirmSwitcher } from "@/components/firm-switcher";
import { useMySubscription } from "@/components/subscription";
import { useEffect, useRef, useState } from "react";
import { useSideWork } from "@/components/side-work";
import { SupportWhatsAppButton } from "@/components/support-whatsapp";
import { SignOutButton } from "@/components/sign-out-button";
import { ItemsDialog } from "@/components/items-dialog";
import { AttendanceDialog } from "@/components/attendance";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { usePosAccess } from "@/components/pos-access";
import { useQuery } from "@tanstack/react-query";
import { getMyAccess } from "@/lib/admin.functions";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import type { PosPerm } from "@/lib/pos-access.functions";
import { LayoutDashboard, Landmark, Settings2, BarChart3, Boxes, BookOpen, Notebook, Receipt, Truck, Undo2, ShoppingCart, Users, FileCheck2, ArrowLeft, Package, CalendarCheck, ClipboardList, GripVertical, Search, ChevronDown, QrCode, CircleHelp, Shield, Crown, ArrowRightLeft, Calculator, Zap } from "lucide-react";

const ITEMS = [
  { to: "/pos-dashboard", label: "Dashboard", icon: LayoutDashboard, perm: "view_pos" },
  { to: "/pos", label: "Billing", icon: ShoppingCart, perm: "view_pos" },
  { to: "/quick-pos", label: "Quick POS (Alt+X)", icon: Zap, perm: "quick_pos" },
  { to: "/returns", label: "Returns", icon: Undo2, perm: "create_sale" },
  { to: "/purchases", label: "Purchases", icon: Truck, perm: "manage_purchases" },
  { to: "/parties", label: "Parties", icon: Users, perm: "view_pos" },
  { to: "/ledger", label: "Credit", icon: BookOpen, perm: "view_balances" },
  { to: "/expenses", label: "Expenses", icon: Receipt, perm: "manage_expenses" },
  { to: "/attendance", label: "Attendance", icon: ClipboardList, perm: "manage_expenses" },
  { to: "/daybook", label: "Day Book", icon: Notebook, perm: "view_reports" },
  { to: "/shifts", label: "Shifts", icon: CalendarCheck, perm: "view_pos" },
  { to: "/shipments", label: "Shipments", icon: Package, perm: "view_pos" },
  { to: "/courier-calculator", label: "Courier calculator", icon: Calculator, perm: "view_pos" },
  { to: "/inventory", label: "Inventory", icon: Boxes, perm: "edit_stock" },
  { to: "/fixed-assets", label: "Fixed Assets", icon: Boxes, perm: "view_pos" },
  { to: "/reports", label: "Reports", icon: BarChart3, perm: "view_reports" },
  { to: "/pos-labels", label: "Labels", icon: QrCode, perm: "view_pos" },
  { to: "/pos-invoices", label: "Invoices", icon: FileCheck2, perm: "view_pos" },
  { to: "/accounting", label: "Accounting", icon: Landmark, perm: "view_accounting" },
  { to: "/pos-settings", label: "POS Settings", icon: Settings2, perm: "view_pos" },
] as const satisfies ReadonlyArray<{ to: string; label: string; icon: unknown; perm: PosPerm }>;

const KEYWORDS: Record<string, string> = {
  "/pos-guide": "guide help faq question answer app support madad sawal jawab",
  "/admin": "admin panel team users roles access permissions business details export",
  "/super-admin": "super admin platform owner businesses subscriptions plans features accounts signups",
  "/shifts": "shift cash drawer z report float opening closing cash in out counter",
  "/pos-dashboard": "home quick actions overview summary units categories cash in hand",
  "/pos": "sale bill billing new sale invoice counter checkout",
  "/quick-pos": "quick pos fast counter scan shortcut keys keyboard express",
  "/returns": "sale return refund credit note purchase return",
  "/purchases": "purchase buy supplier stock in bill order po convert",
  "/parties": "customers suppliers party balance statement payment in out",
  "/ledger": "credit udhaar receivable payable balances",
  "/expenses": "expense kharcha spending",
  "/attendance": "attendance labour salary staff",
  "/daybook": "day book daily cash in hand closing",
  "/shipments": "courier crm booking shipment postex trax leopards tcs mnp m&p confirmflow tracking cod parcel payout return label confirm order",
  "/courier-calculator": "courier rate calculator delivery charges cod gst withholding tax",
  "/inventory": "inventory stock bulk update products items csv adjust",
  "/fixed-assets": "fixed assets machinery furniture computers laptops vehicles equipment register",
  "/pos-labels": "labels barcode sticker print",
  "/reports": "reports profit sales report stock summary",
  "/pos-invoices": "invoices estimates d-o delivery challan reprint",
  "/accounting": "accounting ledger bank accounts balance sheet profit loss",
  "/pos-settings": "settings printing backup restore permissions",
  items: "items products stock price",
  "stock-transfer": "stock transfer store godown branch move barcode scan",
  "attendance-mark": "mark attendance check in",
};
// Every feature inside POS pages, so search finds it from anywhere.
const FEATURES: { label: string; to: string; kw: string; /** POS Settings section to open. */ section?: string }[] = [
  { label: "New sale / invoice", to: "/pos", kw: "bill sale invoice counter checkout new" },
  { label: "Barcode scan", to: "/pos", kw: "barcode scanner scan item code" },
  { label: "Estimate / quotation", to: "/pos", kw: "estimate quotation quote" },
  { label: "Credit (udhaar) sale", to: "/pos", kw: "credit udhaar sale party" },
  { label: "Discount & tax on bill", to: "/pos", kw: "discount tax gst charges" },
  { label: "Print / PDF / WhatsApp bill", to: "/pos", kw: "print pdf whatsapp share receipt thermal" },
  { label: "Hold bill", to: "/pos", kw: "hold park draft" },
  { label: "Quick counter sale with shortcut keys", to: "/quick-pos", kw: "quick pos fast scan keyboard shortcut f2 f3 f4" },
  { label: "Quick actions", to: "/pos-dashboard", kw: "quick actions shortcuts popup" },
  { label: "Units (main & sub)", to: "/pos-dashboard", kw: "units unit kg gram litre conversion sub unit" },
  { label: "Categories", to: "/pos-dashboard", kw: "category categories group" },
  { label: "Manufacturing", to: "/pos-dashboard", kw: "manufacture manufacturing production raw material finished goods" },
  { label: "Payment In", to: "/pos-dashboard", kw: "payment in receive received collection" },
  { label: "Payment Out", to: "/pos-dashboard", kw: "payment out pay paid supplier" },
  { label: "Sales summary", to: "/pos-dashboard", kw: "today sales summary overview stats" },
  { label: "Sale return", to: "/returns", kw: "sale return refund credit note" },
  { label: "Bill-free return", to: "/returns", kw: "return without bill free" },
  { label: "New purchase", to: "/purchases", kw: "purchase buy stock in supplier bill" },
  { label: "Purchase order", to: "/purchases", kw: "purchase order po convert rates receive" },
  { label: "Purchase return", to: "/purchases", kw: "purchase return debit note" },
  { label: "Purchase history / edit / cancel", to: "/purchases", kw: "purchase history edit cancel reprint" },
  { label: "Add / edit party", to: "/parties", kw: "add party customer supplier contact phone" },
  { label: "Adjust party balance", to: "/parties", kw: "opening balance adjust to receive to pay" },
  { label: "Party transactions / statement", to: "/parties", kw: "statement transactions history party ledger" },
  { label: "WhatsApp reminder", to: "/parties", kw: "whatsapp reminder message" },
  { label: "Receivables & payables", to: "/ledger", kw: "udhaar credit receivable payable due balance" },
  { label: "Add expense", to: "/expenses", kw: "expense kharcha rent bill electricity spending" },
  { label: "Staff attendance & salary", to: "/attendance", kw: "attendance staff labour salary employee" },
  { label: "Day book entry (money in/out)", to: "/daybook", kw: "day book entry money in out daily hisab" },
  { label: "Cash in hand count", to: "/daybook", kw: "cash in hand galla till count closing adjust" },
  { label: "Bulk update items", to: "/inventory", kw: "bulk update edit price items" },
  { label: "CSV import prices", to: "/inventory", kw: "csv import excel upload price" },
  { label: "Add / edit product", to: "/inventory", kw: "add product item new edit" },
  { label: "Add / edit fixed asset", to: "/fixed-assets", kw: "fixed asset machinery furniture laptop computer equipment" },
  { label: "Stock adjustment", to: "/inventory", kw: "stock adjust adjustment quantity" },
  { label: "Low / out of stock", to: "/inventory", kw: "low stock min stock out of stock reorder" },
  { label: "Stock transfer", to: "stock-transfer", kw: "stock transfer store godown branch move barcode scan" },
  { label: "Transfer low stock items", to: "stock-transfer", kw: "low stock refill transfer godown shop" },
  { label: "Transfer orders history", to: "stock-transfer", kw: "transfer order history reference sto repeat export" },
  { label: "Stores / godowns", to: "/inventory", kw: "store stores branch godown" },
  { label: "Barcode labels", to: "/pos-labels", kw: "barcode label print sticker" },
  { label: "Sales report", to: "/reports", kw: "sales report daily monthly" },
  { label: "Profit & loss", to: "/reports", kw: "profit loss margin p&l" },
  { label: "Stock summary report", to: "/reports", kw: "stock summary value report" },
  { label: "Invoices list", to: "/pos-invoices", kw: "invoices list search history" },
  { label: "Estimates", to: "/pos-invoices", kw: "estimate quotation convert" },
  { label: "D-O", to: "/pos-invoices", kw: "d-o delivery challan dc convert" },
  { label: "Edit / cancel / reprint invoice", to: "/pos-invoices", kw: "edit cancel reprint duplicate invoice" },
  { label: "Bank accounts", to: "/accounting", kw: "bank account add adjust balance jazzcash easypaisa" },
  { label: "Chart of accounts / journal", to: "/accounting", kw: "chart accounts journal entry double entry" },
  { label: "Balance sheet / trial balance", to: "/accounting", kw: "balance sheet trial balance" },
  { label: "Print / invoice design settings", to: "/pos-settings", section: "printing", kw: "print printing invoice design font template logo" },
  { label: "Backup & restore", to: "/pos-settings", section: "backup", kw: "backup restore download save computer" },
  { label: "Users & permissions", to: "/pos-settings", section: "users", kw: "users permissions roles access pin" },
  { label: "Document numbering", to: "/pos-settings", section: "numbering", kw: "numbering prefix invoice number" },
  { label: "Custom charges", to: "/pos-settings", section: "printing", kw: "custom charges delivery fee freight" },
];

const LABELS: Record<string, string> = { items: "Items", "stock-transfer": "Stock transfer", "attendance-mark": "Mark attendance" };

const ORDER_KEY = "pos-sidebar-order";
const OPEN_KEY = "pos-sidebar-open-groups";
/** Side menu groups: related screens sit together in one dropdown. */
const GROUPS: { title: string; keys: string[] }[] = [
  { title: "Home", keys: ["/pos-dashboard", "/pos-guide", "/admin", "/super-admin"] },
  { title: "Sales", keys: ["/pos", "/quick-pos", "/pos-invoices", "/returns", "/shifts", "/shipments", "/courier-calculator"] },
  { title: "Purchases & Stock", keys: ["/purchases", "/inventory", "items", "stock-transfer", "/pos-labels", "/fixed-assets"] },
  { title: "Parties & Money", keys: ["/parties", "/ledger", "/expenses", "/daybook", "/accounting"] },
  { title: "Staff", keys: ["/attendance", "attendance-mark"] },
  { title: "Reports", keys: ["/reports"] },
  { title: "Settings", keys: ["/pos-settings"] },
];
const ALL_KEYS = [...ITEMS.map((i) => i.to as string), "items", "stock-transfer", "attendance-mark", "/pos-guide", "/admin", "/super-admin"];

function sortByOrder(keys: string[], order: string[]) {
  const pos = (k: string) => { const i = order.indexOf(k); return i < 0 ? 1000 + ALL_KEYS.indexOf(k) : i; };
  return [...keys].sort((a, b) => pos(a) - pos(b));
}

/** Shared POS navigation, displayed in the app shell rather than on every page. */
export function PosSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { can, config } = usePosAccess();
  const subscription = useMySubscription().data;
  const adminAccess = useQuery({ queryKey: ["my-access"], queryFn: () => getMyAccess(), staleTime: 5 * 60 * 1000 }).data;
  const attOn = (config as unknown as { attendance?: { enabled?: boolean } }).attendance?.enabled !== false;
  const [attOpen, setAttOpen] = useState(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [itemsOpen, setItemsOpen] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const orderRef = useRef<string[]>([]);
  const [q, setQ] = useState("");
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(OPEN_KEY) || "{}"); if (v && typeof v === "object") setOpenGroups(v); } catch { /* ignore */ } }, []);
  const toggleGroup = (t: string, v: boolean) => setOpenGroups((o) => { const n = { ...o, [t]: v }; try { localStorage.setItem(OPEN_KEY, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  const navigate = useNavigate();
  // On Billing, other screens open over the open bills instead of leaving the page.
  const side = useSideWork();

  useEffect(() => {
    try { const s = JSON.parse(localStorage.getItem(ORDER_KEY) || "[]"); if (Array.isArray(s)) setOrder(s); } catch { /* ignore */ }
    // Account-level order (saved on the signed-in user) wins over the local copy.
    // Session copy is local (no network call on every page open).
    void supabase.auth.getSession().then(({ data }) => {
      const s = (data.session?.user?.user_metadata as { pos_sidebar_order?: unknown } | undefined)?.pos_sidebar_order;
      if (Array.isArray(s)) { setOrder(s as string[]); try { localStorage.setItem(ORDER_KEY, JSON.stringify(s)); } catch { /* ignore */ } }
    });
  }, []);

  const visible = [
    "/pos-guide",
    ...(adminAccess?.isAdmin === true ? ["/admin"] : []),
    ...(adminAccess?.isOwner === true ? ["/super-admin"] : []),
    ...ITEMS.filter((i) => can(i.perm) && (i.to !== "/attendance" || attOn)).map((i) => i.to as string),
    ...(can("view_pos") ? ["items"] : []),
    ...(can("edit_stock") ? ["stock-transfer"] : []),
    ...(attOn && can("manage_expenses") ? ["attendance-mark"] : []),
  ].filter((k) => navAllowed(subscription?.features_off, k));
  const label = (k: string) => k === "/pos-guide" ? "Guide" : k === "/admin" ? "Admin panel" : k === "/super-admin" ? "Super Admin" : LABELS[k] ?? ITEMS.find((x) => x.to === k)?.label ?? k;
  const ql = q.trim().toLowerCase();
  const keys = sortByOrder(visible, order).filter((k) => !ql || `${label(k)} ${KEYWORDS[k] ?? ""}`.toLowerCase().includes(ql));
  const words = ql.split(/\s+/).filter(Boolean);
  const hit = (t: string) => words.every((w) => t.toLowerCase().includes(w));
  const featHits = ql ? FEATURES.filter((f) => visible.includes(f.to) && hit(`${f.label} ${f.kw} ${label(f.to)}`)).slice(0, 20) : [];
  const openKey = (k: string) => {
    setQ("");
    if (k === "items") setItemsOpen(true);
    else if (k === "stock-transfer") { if (!side?.open("/stock-transfer")) void navigate({ to: "/stock-transfer" }); onNavigate?.(); }
    else if (k === "attendance-mark") setAttOpen(true);
    else if (k === "/admin") { void navigate({ to: "/admin", search: { from: "pos" } }); onNavigate?.(); }
    else if (k === "/super-admin") { void navigate({ to: "/super-admin" }); onNavigate?.(); }
    else if (side?.open(k)) onNavigate?.();
    else { void navigate({ to: k }); onNavigate?.(); }
  };
  orderRef.current = sortByOrder(ALL_KEYS, order);

  const startDrag = (key: string, e: React.PointerEvent) => {
    e.preventDefault();
    setDragKey(key);
    const move = (ev: PointerEvent) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-nav-key]") as HTMLElement | null;
      const over = el?.dataset.navKey;
      if (!over || over === key) return;
      const cur = [...orderRef.current];
      const from = cur.indexOf(key), to = cur.indexOf(over);
      if (from < 0 || to < 0) return;
      cur.splice(from, 1); cur.splice(to, 0, key);
      orderRef.current = cur; setOrder(cur);
    };
    const up = () => {
      setDragKey(null);
      try { localStorage.setItem(ORDER_KEY, JSON.stringify(orderRef.current)); } catch { /* ignore */ }
      void supabase.auth.updateUser({ data: { pos_sidebar_order: orderRef.current } });
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
  };

  const rowCls = "flex min-h-11 flex-1 items-center gap-3 rounded-md px-2 text-sm font-semibold transition-colors";
  const idle = "text-sidebar-muted hover:bg-sidebar-accent/60 hover:text-sidebar-foreground";

  const renderRow = (k: string) => {
          let body: React.ReactNode;
          if (k === "/super-admin") {
            body = <Button asChild variant="ghost" className={`${rowCls} ${idle} justify-start`}>
              <Link to="/super-admin" onClick={() => { setQ(""); onNavigate?.(); }}><Crown className="size-4 shrink-0 text-sidebar-primary" />{label(k)}</Link>
            </Button>;
          } else if (k === "/admin" || k === "/pos-guide") {
            const Icon = k === "/admin" ? Shield : CircleHelp;
            body = <Button asChild variant="ghost" className={`${rowCls} ${pathname === k ? "bg-sidebar-accent text-sidebar-accent-foreground" : idle} justify-start`}>
              <Link to={k} search={k === "/admin" ? { from: "pos" } : {}} onClick={(e) => { if (k !== "/admin" && side?.open(k)) e.preventDefault(); setQ(""); onNavigate?.(); }} aria-current={pathname === k ? "page" : undefined}><Icon className="size-4 shrink-0" />{label(k)}</Link>
            </Button>;
          } else if (k === "items") {
            body = <button type="button" onClick={() => openKey("items")} className={`${rowCls} ${idle} text-left`}><Package className="size-4 shrink-0" /> Items</button>;
          } else if (k === "stock-transfer") {
            body = <button type="button" onClick={() => openKey("stock-transfer")} aria-current={pathname === "/stock-transfer" ? "page" : undefined} className={`${rowCls} ${pathname === "/stock-transfer" ? "bg-sidebar-accent text-sidebar-accent-foreground" : idle} text-left`}><ArrowRightLeft className="size-4 shrink-0" /> Stock transfer</button>;
          } else if (k === "attendance-mark") {
            body = <button type="button" onClick={() => openKey("attendance-mark")} className={`${rowCls} ${idle} text-left`}><CalendarCheck className="size-4 shrink-0" /> Mark attendance</button>;
          } else {
            const i = ITEMS.find((x) => x.to === k);
            if (!i) return null;
            const active = pathname === i.to;
            body = (
              <Link to={i.to} onClick={(e) => { if (side?.open(i.to)) e.preventDefault(); setQ(""); onNavigate?.(); }} aria-current={active ? "page" : undefined}
                className={`${rowCls} ${active ? "bg-sidebar-accent text-sidebar-accent-foreground" : idle}`}>
                <i.icon className="size-4 shrink-0" /> {i.label}
              </Link>
            );
          }
          return (
            <div key={k} data-nav-key={k} className={`flex items-center gap-0.5 rounded-md ${dragKey === k ? "bg-sidebar-accent/40 ring-1 ring-sidebar-border" : ""}`}>
              <span role="button" aria-label="Drag to reorder" title="Drag to move" onPointerDown={(e) => startDrag(k, e)}
                className="flex h-11 w-6 shrink-0 cursor-grab touch-none items-center justify-center text-sidebar-muted hover:text-sidebar-foreground active:cursor-grabbing">
                <GripVertical className="size-4" />
              </span>
              {body}
            </div>
          );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="POS navigation">
        <div data-pf={pf("access", "Firm switching")}><FirmSwitcher /></div>
        <div className="relative mb-3" data-pf={pf("app", "Menu feature search")}>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-sidebar-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search features..." aria-label="Search POS features"
            onKeyDown={(e) => { if (e.key === "Enter" && (keys[0] || featHits[0])) { e.preventDefault(); openKey(keys[0] ?? featHits[0].to); } else if (e.key === "Escape") setQ(""); }}
            className="h-10 w-full rounded-lg border border-sidebar-border bg-background pl-8 pr-3 text-sm text-foreground outline-none focus:border-primary" />
        </div>
        {ql && !keys.length && !featHits.length ? <p className="px-3 text-xs text-sidebar-muted">No feature found</p> : null}
        {ql ? keys.map(renderRow) : GROUPS.map((g) => {
          const gk = sortByOrder(g.keys.filter((k) => visible.includes(k)), order);
          if (!gk.length) return null;
          if (gk.length === 1) return renderRow(gk[0]);
          const isOpen = openGroups[g.title] ?? (gk.includes(pathname) || (pathname === "/stock-transfer" && gk.includes("stock-transfer")));
          return (
            <div key={g.title}>
              <button type="button" onClick={() => toggleGroup(g.title, !isOpen)} aria-expanded={isOpen} className="flex min-h-10 w-full items-center justify-between rounded-md px-2 text-[11px] font-bold uppercase tracking-wide text-sidebar-muted hover:bg-sidebar-accent/40">
                {g.title}<ChevronDown className={`size-4 transition-transform ${isOpen ? "rotate-180" : ""}`} />
              </button>
              {isOpen ? <div className="space-y-1 pl-1">{gk.map(renderRow)}</div> : null}
            </div>
          );
        })}
        {featHits.length ? (
          <div className="mt-3 space-y-0.5 border-t border-sidebar-border pt-2">
            <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-sidebar-muted">Features</p>
            {featHits.map((f, n) => (
              <button key={n} type="button" onClick={() => { if (f.section) { setQ(""); void navigate({ to: "/pos-settings", search: { s: f.section as SectionId } }); onNavigate?.(); } else openKey(f.to); }} className={`${rowCls} ${idle} w-full text-left`}>
                <Search className="size-3.5 shrink-0" />
                <span className="min-w-0 flex-1"><span className="block truncate">{f.label}</span><span className="block text-[11px] font-normal text-sidebar-muted">in {label(f.to)}</span></span>
              </button>
            ))}
          </div>
        ) : null}
        {itemsOpen ? <ItemsDialog open={itemsOpen} onOpenChange={setItemsOpen} /> : null}
        {attOpen ? <AttendanceDialog open={attOpen} onOpenChange={setAttOpen} /> : null}
      </nav>
      <div data-pf={pf("app", "Support WhatsApp")} className="shrink-0 border-t border-sidebar-border px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <SupportWhatsAppButton label="WhatsApp support" className="h-11 w-full justify-start gap-3 border-sidebar-border bg-background text-sm font-semibold" />
        <SignOutButton showLabel className="mt-2 h-11 w-full justify-start gap-3 border-sidebar-border bg-background text-sm font-semibold" />
      </div>
    </div>
  );
}

/** Kept for existing POS pages; the shell now renders their navigation once. */
export function PosSubnav() { return null; }

export const posInput = "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary";
export const PAY_OPTS = ["Cash", "Bank", "JazzCash", "Easypaisa", "Card", "Other"];
export const rs = (n: number) => `Rs ${(Math.round(n * 100) / 100 + 0).toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
