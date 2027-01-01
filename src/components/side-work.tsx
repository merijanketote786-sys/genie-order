import { createContext, lazy, Suspense, useContext, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { EmbeddedShell } from "@/components/app-shell";
import { FullScreenPopup } from "@/components/fullscreen-popup";
import { EmbeddedUnsavedCtx, UnsavedCloseDialog, type UnsavedGuardState } from "@/hooks/use-unsaved-guard";

type RouteMod = { Route: { options: { component?: unknown } } };
const embed = (load: () => Promise<RouteMod>) => lazy(async () => ({ default: (await load()).Route.options.component as ComponentType }));

/** POS screens that can open inside a full-screen popup without leaving the current page. */
export const EMBED_PAGES: Record<string, { title: string; Page: ComponentType }> = {
  "/pos": { title: "New Sale", Page: embed(() => import("@/routes/_authenticated/pos")) },
  "/quick-pos": { title: "Quick POS", Page: embed(() => import("@/routes/_authenticated/quick-pos")) },
  "/returns": { title: "Sale Return", Page: embed(() => import("@/routes/_authenticated/returns")) },
  "/pos-invoices": { title: "Invoices & estimates", Page: embed(() => import("@/routes/_authenticated/pos-invoices")) },
  "/purchases": { title: "Purchase", Page: embed(() => import("@/routes/_authenticated/purchases")) },
  "/expenses": { title: "Expenses", Page: embed(() => import("@/routes/_authenticated/expenses")) },
  "/daybook": { title: "Day Book", Page: embed(() => import("@/routes/_authenticated/daybook")) },
  "/accounting": { title: "Accounting", Page: embed(() => import("@/routes/_authenticated/accounting")) },
  "/inventory": { title: "Inventory", Page: embed(() => import("@/routes/_authenticated/inventory")) },
  "/ledger": { title: "Credit", Page: embed(() => import("@/routes/_authenticated/ledger")) },
  "/reports": { title: "Reports", Page: embed(() => import("@/routes/_authenticated/reports")) },
  "/parties": { title: "Parties", Page: embed(() => import("@/routes/_authenticated/parties")) },
  "/shipments": { title: "Shipments", Page: embed(() => import("@/routes/_authenticated/shipments")) },
  "/pos-labels": { title: "Labels", Page: embed(() => import("@/routes/_authenticated/pos-labels")) },
  "/stock-transfer": { title: "Stock transfer", Page: embed(() => import("@/routes/_authenticated/stock-transfer")) },
  "/shifts": { title: "Shifts", Page: embed(() => import("@/routes/_authenticated/shifts")) },
  "/fixed-assets": { title: "Fixed Assets", Page: embed(() => import("@/routes/_authenticated/fixed-assets")) },
  "/attendance": { title: "Attendance", Page: embed(() => import("@/routes/_authenticated/attendance")) },
  "/pos-guide": { title: "Guide", Page: embed(() => import("@/routes/_authenticated/pos-guide")) },
};

/**
 * Provided by Billing while bills are open. Other POS screens open on top of the
 * bills (which stay mounted underneath) instead of navigating away.
 */
export type SideWork = {
  /** Opens a POS screen over Billing. Returns false when it must navigate normally. */
  open: (to: string) => boolean;
  /** Opens the document handed over in sessionStorage ("pos-open-doc") as a new bill tab. */
  openBill: () => void;
};
export const SideWorkCtx = createContext<SideWork | null>(null);
export const useSideWork = () => useContext(SideWorkCtx);

/** Full-screen popup that warns before closing when the embedded page has unsaved entries. */
export function GuardedPopup({ open, title, onClose, children, closeLabel }: { open: boolean; title: string; onClose: () => void; children: ReactNode; closeLabel?: string }) {
  const [guard, setGuard] = useState<UnsavedGuardState>(null);
  const [warn, setWarn] = useState(false);
  const [saving, setSaving] = useState(false);
  const ctxValue = useMemo(() => ({ setGuard }), []);

  const requestClose = () => {
    if (guard?.dirty) setWarn(true);
    else onClose();
  };
  const leave = () => { setWarn(false); onClose(); };
  const save = async () => {
    if (!guard?.onSave) return leave();
    setSaving(true);
    try {
      await guard.onSave();
      leave();
    } catch {
      setWarn(false); // save failed (page already toasted); keep popup open
    } finally {
      setSaving(false);
    }
  };

  return (
    <EmbeddedUnsavedCtx.Provider value={ctxValue}>
      <FullScreenPopup open={open} title={title} closeLabel={closeLabel} onClose={requestClose}>{children}</FullScreenPopup>
      <UnsavedCloseDialog open={warn} saving={saving} onCancel={() => setWarn(false)} onLeave={leave} onSave={save} />
    </EmbeddedUnsavedCtx.Provider>
  );
}

export function EmbedPage({ to }: { to: string }) {
  const entry = EMBED_PAGES[to];
  if (!entry) return null;
  const { Page } = entry;
  return (
    <EmbeddedShell.Provider value={true}>
      <Suspense fallback={<p className="p-6 text-center text-sm text-muted-foreground">Opening…</p>}><Page /></Suspense>
    </EmbeddedShell.Provider>
  );
}
