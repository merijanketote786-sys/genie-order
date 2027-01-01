import { usePlanOn } from "@/components/plan-gate";
import { pf } from "@/lib/plan-gate";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownLeft, ArrowRightLeft, ArrowUpRight, BarChart3, BookOpen, Boxes, BriefcaseBusiness, ChevronDown, FileCheck2,
  Notebook, Package, Plus, QrCode, Receipt, Truck, Undo2, Users, X, Package2,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { PosSubnav } from "@/components/pos-subnav";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePosAccess } from "@/components/pos-access";
import { ItemsDialog } from "@/components/items-dialog";
import { StockTransferDialog } from "@/components/store-switcher";
import { PaymentInOutDialog } from "@/components/payment-in-out-dialog";
import { EMBED_PAGES, EmbedPage, GuardedPopup, SideWorkCtx, type SideWork } from "@/components/side-work";
import { EmbeddedUnsavedCtx, UnsavedCloseDialog, useUnsavedGuard, type UnsavedGuardState } from "@/hooks/use-unsaved-guard";

type PageProps = { tabbed?: boolean; active?: boolean };
type Tab = { id: number; label: number };

type Dlg = "items" | "transfer" | "pay";

/**
 * Each tab is its own independent bill; hidden tabs stay mounted so entries survive switching.
 * "Other work" (and the POS side menu) open other screens over the bills, so in-progress
 * bills are never unmounted and can be continued after the other work is closed.
 */
export function PosTabs({ Page }: { Page: ComponentType<PageProps> }) {
  const seq = useRef(1);
  const [tabs, setTabs] = useState<Tab[]>([{ id: 1, label: 1 }]);
  const [active, setActive] = useState(1);
  const [guards, setGuards] = useState<Record<number, UnsavedGuardState>>({});
  const [closing, setClosing] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const tabRefs = useRef(new Map<number, HTMLButtonElement>());
  const focusTab = useRef(false);
  const { can } = usePosAccess();
  const qc = useQueryClient();
  const [pop, setPop] = useState<string | null>(null);
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [payDir, setPayDir] = useState<"in" | "out">("in");
  const [menuOpen, setMenuOpen] = useState(false);
  const away = !!pop || !!dlg;
  useEffect(() => {
    const tab = tabRefs.current.get(active);
    tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focusTab.current) { tab?.focus({ preventScroll: true }); focusTab.current = false; }
  }, [active]);

  const ctxs = useMemo(() => new Map<number, { setGuard: (g: UnsavedGuardState) => void }>(), []);
  const ctxFor = (id: number) => {
    let c = ctxs.get(id);
    if (!c) {
      c = { setGuard: (g) => setGuards((m) => (m[id] === g ? m : { ...m, [id]: g })) };
      ctxs.set(id, c);
    }
    return c;
  };

  // Plan switch off: billing works with one bill at a time.
  const tabsOn = usePlanOn()("billing", "Multiple bill tabs");
  const addTab = (force = false) => {
    if (!tabsOn && force !== true) return;
    focusTab.current = true;
    const id = ++seq.current;
    setTabs((t) => [...t, { id, label: Math.max(0, ...t.map((x) => x.label)) + 1 }]);
    setActive(id);
  };
  const remove = (id: number) => {
    if (active === id) focusTab.current = true;
    setTabs((t) => {
      const i = t.findIndex((x) => x.id === id);
      const next = t.filter((x) => x.id !== id);
      if (!next.length) {
        const nid = ++seq.current;
        setActive(nid);
        return [{ id: nid, label: 1 }];
      }
      if (active === id) setActive(next[Math.max(0, i - 1)].id);
      return next;
    });
    setGuards((m) => { const { [id]: _, ...rest } = m; return rest; });
    ctxs.delete(id);
  };
  const askClose = (id: number) => {
    if (guards[id]?.dirty) { setActive(id); setClosing(id); } else remove(id);
  };
  const saveAndClose = async () => {
    if (closing == null) return;
    setSaving(true);
    try {
      await guards[closing]?.onSave?.();
      remove(closing);
      setClosing(null);
    } catch {
      toast.error("Bill was not saved — fix the entries and try again");
    } finally { setSaving(false); }
  };

  // Stock, prices and balances may change in the other screen; bills pick up fresh data on return.
  const refreshBills = () => {
    for (const k of ["pos-products", "products", "pos-docs", "pos-balance", "pos-customers"]) void qc.invalidateQueries({ queryKey: [k] });
  };
  const addTabRef = useRef(addTab);
  addTabRef.current = addTab;
  const side = useMemo<SideWork>(() => ({
    open: (to) => {
      if (to === "/pos") { setPop(null); return true; }
      if (!EMBED_PAGES[to]) return false;
      setPop(to);
      return true;
    },
    openBill: () => { setPop(null); setDlg(null); refreshBills(); addTabRef.current(true); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);
  const closeWork = () => { setPop(null); setDlg(null); refreshBills(); };

  // Alt+W opens the Other work menu from anywhere on Billing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.key.toLowerCase() !== "w" || pop || dlg) return;
      e.preventDefault();
      setMenuOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pop, dlg]);

  type Work = { label: string; icon: typeof Plus; run: () => void; show: boolean };
  const page = (to: string) => () => setPop(to);
  const work: { title: string; items: Work[] }[] = [
    { title: "Sales", items: [
      { label: "Invoices & estimates (edit old)", icon: FileCheck2, run: page("/pos-invoices"), show: can("view_pos") },
      { label: "Sale return", icon: Undo2, run: page("/returns"), show: can("create_sale") },
      { label: "Payment in", icon: ArrowDownLeft, run: () => { setPayDir("in"); setDlg("pay"); }, show: true },
      { label: "Shipments", icon: Package2, run: page("/shipments"), show: can("view_pos") },
    ] },
    { title: "Purchases & money", items: [
      { label: "Purchase", icon: Truck, run: page("/purchases"), show: can("manage_purchases") },
      { label: "Payment out", icon: ArrowUpRight, run: () => { setPayDir("out"); setDlg("pay"); }, show: true },
      { label: "Expense", icon: Receipt, run: page("/expenses"), show: can("manage_expenses") },
      { label: "Credit", icon: BookOpen, run: page("/ledger"), show: can("view_balances") },
      { label: "Day Book", icon: Notebook, run: page("/daybook"), show: can("view_reports") },
    ] },
    { title: "Stock & parties", items: [
      { label: "Stock transfer", icon: ArrowRightLeft, run: () => setDlg("transfer"), show: can("edit_stock") },
      { label: "Inventory", icon: Boxes, run: page("/inventory"), show: can("edit_stock") },
      { label: "Items", icon: Package, run: () => setDlg("items"), show: can("view_pos") },
      { label: "Labels", icon: QrCode, run: page("/pos-labels"), show: can("view_pos") },
      { label: "Parties", icon: Users, run: page("/parties"), show: can("view_pos") },
      { label: "Reports", icon: BarChart3, run: page("/reports"), show: can("view_reports") },
    ] },
  ].map((g) => ({ ...g, items: g.items.filter((i) => i.show) })).filter((g) => g.items.length);

  // Leaving the POS screen while any bill tab has entries shows the same warning.
  const anyDirty = Object.values(guards).some((g) => g?.dirty);
  const guardNode = useUnsavedGuard(anyDirty, guards[active]?.dirty ? guards[active]?.onSave : undefined);

  return (
    <SideWorkCtx.Provider value={side}>
    <AppShell title="POS Billing" subtitle="Counter + phone sales" active="/pos" wide>
      <div className="flex min-h-0 flex-1 flex-col pt-3">
        <PosSubnav />
        {guardNode}
        <UnsavedCloseDialog
          open={closing != null}
          saving={saving}
          onCancel={() => setClosing(null)}
          onLeave={() => { if (closing != null) remove(closing); setClosing(null); }}
          onSave={() => void saveAndClose()}
        />
        <div className="mt-3 flex min-w-0 items-end gap-1 border-b border-border">
        <div role="tablist" aria-label="Bills" className="flex min-w-0 items-end gap-1 overflow-x-auto">
          {tabs.map((t) => {
            const on = t.id === active;
            return (
              <div key={t.id} className={`flex shrink-0 items-center rounded-t-md border border-b-0 text-sm ${on ? "border-border bg-card font-semibold text-foreground" : "border-transparent bg-muted text-muted-foreground hover:text-foreground"}`}>
                <Button ref={(node) => { if (node) tabRefs.current.set(t.id, node); else tabRefs.current.delete(t.id); }} type="button" variant="ghost" role="tab" id={`bill-tab-${t.id}`} aria-controls={`bill-panel-${t.id}`} aria-selected={on} tabIndex={on ? 0 : -1} onClick={() => setActive(t.id)} onKeyDown={(e) => {
                  const index = tabs.findIndex((tab) => tab.id === t.id);
                  const target = e.key === "ArrowRight" ? tabs[(index + 1) % tabs.length] : e.key === "ArrowLeft" ? tabs[(index - 1 + tabs.length) % tabs.length] : e.key === "Home" ? tabs[0] : e.key === "End" ? tabs[tabs.length - 1] : undefined;
                  if (target) { e.preventDefault(); focusTab.current = true; setActive(target.id); }
                }} className="h-10 rounded-none px-3">
                  Bill {t.label}{guards[t.id]?.dirty ? " •" : ""}
                </Button>
                <Button type="button" size="icon-sm" variant="ghost" onClick={() => askClose(t.id)} aria-label={`Close bill ${t.label}`} title="Close bill" className="size-9 rounded-sm">
                  <X className="size-3.5" />
                </Button>
              </div>
            );
          })}
        </div>
          <Button data-pf={pf("billing", "Multiple bill tabs")} type="button" size="icon-sm" variant="outline" onClick={() => addTab()} aria-label="New bill" title="New bill" className="mb-1 ml-1 size-10 shrink-0 rounded-md sm:size-8">
            <Plus className="size-4" />
          </Button>
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="sm" variant="secondary" aria-label="Other work" className="mb-1 ml-auto shrink-0 gap-1.5" title="Open purchase, invoices, stock transfer and more — your bills stay open (Alt+W)">
                <BriefcaseBusiness className="size-4" /><span className="hidden flex-col items-center leading-tight sm:flex"><span>Other work</span><span aria-hidden="true" className="hidden font-mono text-[11px] font-medium opacity-80 md:block">Alt+W</span></span><span className="sm:hidden">Work</span><ChevronDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-[70dvh] w-64 overflow-y-auto">
              <p className="px-2 py-1.5 text-xs text-muted-foreground">Your open bills stay as they are. Close the screen to continue billing.</p>
              {work.map((g, gi) => (
                <div key={g.title}>
                  {gi ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuLabel className="text-[11px] uppercase text-muted-foreground">{g.title}</DropdownMenuLabel>
                  {g.items.map((it) => (
                    <DropdownMenuItem key={it.label} onSelect={() => it.run()} className="min-h-10">
                      <it.icon className="size-4" /> {it.label}
                    </DropdownMenuItem>
                  ))}
                </div>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {tabs.map((t) => (
          <div key={t.id} id={`bill-panel-${t.id}`} role="tabpanel" aria-labelledby={`bill-tab-${t.id}`} hidden={t.id !== active} className={t.id === active ? "flex min-h-0 flex-1 flex-col" : ""}>
            <EmbeddedUnsavedCtx.Provider value={ctxFor(t.id)}>
              <Page tabbed active={t.id === active && !away} />
            </EmbeddedUnsavedCtx.Provider>
          </div>
        ))}
        <GuardedPopup open={!!pop} title={pop ? `${EMBED_PAGES[pop]?.title ?? ""} · bills kept open` : ""} closeLabel="Back to bills" onClose={closeWork}>
          {pop ? <EmbedPage to={pop} /> : null}
        </GuardedPopup>
        {dlg === "items" ? <ItemsDialog open onOpenChange={(o) => { if (!o) closeWork(); }} /> : null}
        {dlg === "transfer" ? <StockTransferDialog open onOpenChange={(o) => { if (!o) closeWork(); }} /> : null}
        {dlg === "pay" ? <PaymentInOutDialog open onOpenChange={(o) => { if (!o) closeWork(); }} dir={payDir} onDirChange={setPayDir} closeOnSave={false} /> : null}
      </div>
    </AppShell>
    </SideWorkCtx.Provider>
  );
}
