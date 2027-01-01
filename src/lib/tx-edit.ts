import { useEffect, useRef, useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";

/** The saved document that is open for editing over the current screen (one per app; shown by TxEditHost in the app shell). */
export type TxEditTarget = { kind: "sale" | "purchase"; id: string; number: string };
let target: TxEditTarget | null = null;
const listeners = new Set<() => void>();
const set = (t: TxEditTarget | null) => { target = t; listeners.forEach((l) => l()); };
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

export const openTxEdit = (t: TxEditTarget) => set(t);
export const txEditOpen = () => !!target;
export const closeTxEdit = () => set(null);
export const useTxEditTarget = () => useSyncExternalStore(subscribe, () => target, () => null);

/** Popups that list transactions close themselves when one is opened for editing, so the edit screen is not stuck behind them. */
export function useCloseOnTxEdit(close: () => void) {
  const t = useTxEditTarget();
  const ref = useRef(close);
  ref.current = close;
  useEffect(() => { if (t) ref.current(); }, [t]);
}

/** Every list or total that can show a bill, purchase, payment or expense. */
const TOUCHED = ["pos-sales", "pos-docs", "ret-list", "ret-sale", "purchases", "suppliers", "customer-balances", "cust-bal", "cust-ledger", "party-ledger-c", "party-ledger-s",
  "pos-dashboard", "daybook", "item-history", "items-dialog", "items-dialog-stock", "products", "products-lite", "pos-products", "pos-detailed-report", "pos-balance", "expenses", "shipments", "acc-aging"];
export const refreshTxLists = (qc: QueryClient) => TOUCHED.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
