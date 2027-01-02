// Shipments > Courier CRM: the shop's own courier accounts, from booking to COD payout. ConfirmFlow is never shown here.
import { useCallback, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Banknote, LayoutDashboard, ListChecks, Package2, PlugZap, Settings2, TriangleAlert, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { CourierBookingDialog, type BookSource } from "@/components/courier-booking-dialog";
import { usePlanOn } from "@/components/plan-gate";
import { usePosAccess } from "@/components/pos-access";
import { useTxActions } from "@/components/tx-actions";
import { getPrintRows } from "@/lib/courier-crm.functions";
import { barcodeMaker, handoverHtml, labelsHtml } from "@/lib/parcel-print";
import { browserPrint } from "@/lib/print/dispatch";
import { CrmProvider, type Crm, type CrmTab, type ListPreset } from "./crm-context";
import { CrmCouriers } from "./crm-couriers";
import { CrmDashboard } from "./crm-dashboard";
import { CrmPayouts } from "./crm-payouts";
import { CrmProblems } from "./crm-problems";
import { CrmReady } from "./crm-ready";
import { CrmReturns } from "./crm-returns";
import { CrmSettings } from "./crm-settings";
import { CrmParcels } from "./crm-parcels";
import { ParcelDrawer } from "./parcel-drawer";
import { accountName, errText, TabBar, useAccounts, useBulk, useStoredTab, type TabDef } from "./parts";

const TABS: CrmTab[] = ["dashboard", "ready", "parcels", "problems", "returns", "money", "couriers", "settings"];

export function CrmArea() {
  const qc = useQueryClient();
  const { cfg } = usePosAccess();
  const on = usePlanOn();
  const acc = useAccounts();
  const bulk = useBulk();
  const rowsFn = useServerFn(getPrintRows);
  const [tab, setTab] = useStoredTab<CrmTab>("ship-crm-tab", "dashboard", TABS);
  const [preset, setPreset] = useState<{ key: number; p: ListPreset }>({ key: 0, p: {} });
  const [detail, setDetail] = useState<string | null>(null);
  const [booking, setBooking] = useState<{ source: BookSource; accountId?: string } | null>(null);
  const tx = useTxActions();
  const business = cfg.business.name || "HBPOS";

  const refresh = useCallback(() => { for (const k of ["shipments", "crm", "shipment-detail"]) void qc.invalidateQueries({ queryKey: [k] }); }, [qc]);
  const go = useCallback((t: CrmTab, p: ListPreset = {}) => { setPreset((x) => ({ key: x.key + 1, p })); setTab(t); }, [setTab]);
  const crm = useMemo<Crm>(() => {
    const shop = { name: business, phone: cfg.business.phone, address: cfg.business.address };
    const print = async (ids: string[], make: (rows: Parameters<typeof labelsHtml>[0]) => Promise<string>) => {
      try {
        const rows = (await rowsFn({ data: { ids } })).map((r) => ({ ...r, courierName: accountName(acc.crm.find((a) => a.id === r.account_id), r.courier) }));
        await browserPrint(await make(rows));
      } catch (e) { toast.error(errText(e, "Could not print")); }
    };
    return {
      business, invoiceMenu: (r) => (r.sale?.id ? tx.menu({ kind: "sale", id: r.sale.id, number: r.sale.doc_number, docType: r.sale.doc_type, status: r.sale.status, cancelLabel: "Cancel invoice" }) : null),
      accounts: acc.crm, isAdmin: acc.isAdmin, open: setDetail, go, busy: bulk.running, refresh,
      book: (source, accountId) => setBooking({ source, accountId }),
      bulk: async (...a) => { const r = await bulk.run(...a); refresh(); return r; },
      shopLabels: (ids) => print(ids, async (rows) => labelsHtml(rows, shop, await barcodeMaker())),
      handover: (ids) => print(ids, async (rows) => handoverHtml(rows, shop, new Date().toLocaleString("en-GB"))),
    };
  }, [business, cfg.business.phone, cfg.business.address, acc.q.data, bulk.run, bulk.running, refresh, go, tx]);

  const tabs: TabDef<CrmTab>[] = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "ready", label: "Ready to book", icon: ListChecks, hidden: !on("courier", "Shipment booking") },
    { id: "parcels", label: "Parcels", icon: Package2 },
    { id: "problems", label: "Problems", icon: TriangleAlert, hidden: !on("courier", "Delivery follow-up") },
    { id: "returns", label: "Returns", icon: Undo2, hidden: !on("courier", "Courier returns") },
    { id: "money", label: "COD payments", icon: Banknote, hidden: !on("courier", "COD payouts") },
    { id: "couriers", label: "Couriers", icon: PlugZap, hidden: !acc.isAdmin || !on("courier", "Courier accounts") },
    { id: "settings", label: "Settings", icon: Settings2, hidden: !acc.isAdmin },
  ];
  // A tab hidden by the plan or by permission must not stay open from an earlier visit.
  const shown = acc.q.isLoading && ["couriers", "settings"].includes(tab) ? tab : tabs.find((t) => t.id === tab && !t.hidden)?.id ?? "dashboard";

  return (
    <CrmProvider value={crm}>
      {/* The popups stay outside: a size container would trap a full-screen print preview. */}
      <div className="@container min-w-0 space-y-3">
        <TabBar tabs={tabs} tab={shown} onTab={(t) => go(t)} label="Courier CRM" />
        {bulk.node}
        {shown === "dashboard" ? <CrmDashboard loadingAccounts={acc.q.isLoading} /> : null}
        {shown === "ready" ? <CrmReady /> : null}
        {shown === "parcels" ? <CrmParcels key={preset.key} preset={preset.p} /> : null}
        {shown === "problems" ? <CrmProblems /> : null}
        {shown === "returns" ? <CrmReturns /> : null}
        {shown === "money" ? <CrmPayouts key={preset.key} accountId={preset.p.accountId} /> : null}
        {shown === "couriers" ? <CrmCouriers q={acc.q} /> : null}
        {shown === "settings" ? <CrmSettings key={String(acc.q.isLoading)} /> : null}
      </div>
      {tx.node}
      {detail ? <ParcelDrawer id={detail} onClose={() => setDetail(null)} /> : null}
      {booking ? <CourierBookingDialog source={booking.source} accountId={booking.accountId} business={business} onClose={() => setBooking(null)} /> : null}
    </CrmProvider>
  );
}
