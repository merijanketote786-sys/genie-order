/**
 * Save actions that may be queued on the device when there is no internet (H4).
 *
 * An action is queueable ONLY if replaying it twice cannot duplicate a financial or stock effect:
 *   typed  - the database dedupes on client_ref (sales / returns: pos_sales.client_ref check under an advisory lock;
 *            purchases and purchase orders: purchases.client_ref check under an advisory lock). They are queued by runOrQueue.
 *   raw    - replay is safe by construction: attendance (UNIQUE (labour_id, day) upsert), fixed assets (upsert by primary key),
 *            label settings (sets the saved value), labour payments (att_payments.client_ref UNIQUE).
 * Everything else (payments, expenses, cash entries, stock adjustments, party / item / price edits, cancels...) is NOT queued:
 * offline they fail with "needs internet". See the H4 report for the full classification.
 */
import * as biz from "@/lib/business.functions";
import * as pos from "@/lib/pos.functions";
import * as att from "@/lib/attendance.functions";
import * as labels from "@/lib/label-settings.functions";
import { saveFixedAsset } from "@/lib/fixed-assets.functions";
import type { QueueMode } from "@/lib/offline-queue";

const TYPED: [unknown, string][] = [
  [pos.savePosDoc, "Bill"],
  [biz.savePurchase, "Purchase"], [biz.savePurchaseOrder, "Purchase order"],
  [biz.saveSalesReturn, "Sales return"], [biz.saveUnlinkedSalesReturn, "Sales return"],
];
const RAW: [unknown, string][] = [
  [saveFixedAsset, "Fixed asset"],
  [att.saveDayAttendance, "Attendance"], [att.payLabour, "Labour payment"],
  [labels.saveMyLabelSettings, "Label settings"],
];

let map: Map<string, { label: string; mode: Exclude<QueueMode, null> }> | null = null;
function build() {
  map = new Map();
  for (const [list, mode] of [[TYPED, "typed"], [RAW, "raw"]] as const) {
    for (const [fn, label] of list) {
      const u = (fn as { url?: string })?.url;
      if (u) map.set(new URL(u, "http://x").pathname, { label, mode });
    }
  }
  return map;
}
const entry = (url: string) => (map ?? build()).get(new URL(url, "http://x").pathname) ?? null;

export const queueLabelFor = (url: string): string | null => entry(url)?.label ?? null;
export const queueModeFor = (url: string): QueueMode => entry(url)?.mode ?? null;
