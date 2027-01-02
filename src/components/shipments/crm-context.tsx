// What every Courier CRM screen shares: accounts, the parcel drawer, the booking form, printing and bulk work.
import { createContext, useContext, type ReactNode } from "react";
import type { BookSource } from "@/components/courier-booking-dialog";
import type { CrmView } from "@/lib/courier-crm";
import type { PostexBucket } from "@/lib/postex-dashboard";
import type { Account } from "./parts";

export type CrmTab = "dashboard" | "ready" | "parcels" | "problems" | "returns" | "money" | "couriers" | "settings";
export interface ListPreset { view?: CrmView; accountId?: string; search?: string; from?: string; to?: string; courier?: string; /** A status tile of the PostEx dashboard. */ bucket?: PostexBucket }
export interface Crm {
  business: string;
  accounts: Account[];
  isAdmin: boolean;
  /** Opens one parcel. */
  open: (id: string) => void;
  book: (source: BookSource, accountId?: string) => void;
  go: (tab: CrmTab, preset?: ListPreset) => void;
  /** Runs work on many parcels one by one, with progress on the screen. */
  bulk: <T>(title: string, items: T[], name: (t: T) => string, work: (t: T) => Promise<unknown>) => Promise<{ ok: number; failed: number }>;
  busy: boolean;
  shopLabels: (ids: string[]) => Promise<void>;
  handover: (ids: string[]) => Promise<void>;
  refresh: () => void;
  /** The 3-dots menu of the invoice behind a parcel. */
  invoiceMenu: (r: { sale?: { id: string; doc_number: string; doc_type: string; status: string } | null }) => ReactNode;
}
const Ctx = createContext<Crm | null>(null);
export const CrmProvider = ({ value, children }: { value: Crm; children: ReactNode }) => <Ctx.Provider value={value}>{children}</Ctx.Provider>;
export function useCrm() { const c = useContext(Ctx); if (!c) throw new Error("CRM context missing"); return c; }
export const EMPTY_ORDER: BookSource = { saleId: null, docNumber: "", name: "", phone: "", address: "", city: "", cod: 0, items: "" };
