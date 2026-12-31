/**
 * Offline (desktop) build: POS access/settings is device par localStorage me. Sab ijazat owner ko.
 *
 * This build has NO server and NO accounts: the person at the device is the owner, so permissions are "all" (that is a
 * statement about the device, not an authorisation anyone granted). What it must never do is PRETEND to authorise:
 *   - no manager PIN exists here, so verifying one FAILS (it never answers "ok"),
 *   - nothing here can set, change or remove a PIN (it throws instead of silently accepting one),
 *   - operations that need the server's approval (cancel with PIN, roles, commission, restore) throw.
 * Server-checked approval (rate/discount overrides, PIN changes, lockouts) exists only in the online app, whose offline
 * outbox (src/lib/offline-sync.ts) replays bills to the server for checking.
 */
export const OFFLINE_AUTHORIZATION = "device-owner" as const;
export const POS_ROLES = ["manager", "cashier", "salesman", "staff"] as const;
export type PosPerm = string;
export type { PosConfig } from "@/lib/pos-config";
const KEY = "hbchem-offline-pos-settings:v1";
const read = (): Record<string, unknown> => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } };
const allPerms = { includes: () => true } as unknown as PosPerm[];
export async function getPosAccess() { return { role: "admin", perms: allPerms, hasPin: false, config: read() }; }
// Fail closed: there is no PIN to check against, so no one is ever "approved" by this stub.
export async function verifyPosPin(_a: { data: { pin: string } }) { return { ok: false as const, offline: true as const }; }
export async function setManagerPin(_a: unknown): Promise<{ ok: boolean }> { throw new Error("The manager PIN is not available in the offline app"); }
export async function savePosSettings(a: { data: { config: Record<string, unknown>; pin: string | null } }) {
  if (a.data.pin) throw new Error("The manager PIN is not available in the offline app");
  const prev = read();
  const next = { ...a.data.config };
  if (next.printers === undefined) next.printers = prev.printers;
  if (next.printerDefaults === undefined) next.printerDefaults = prev.printerDefaults;
  localStorage.setItem(KEY, JSON.stringify(next));
  return { ok: true };
}
export async function listPosMembers() { return { members: [] as { id: string; name: string; active: boolean; role: string; commissionPct: number }[] }; }
export async function setPosMemberRole(_a: unknown) { throw new Error("Staff roles are not available in the offline app"); }
export async function setPosMemberCommission(_a: unknown) { throw new Error("Salesman commission is not available in the offline app"); }
export async function payCommission(_a: unknown): Promise<{ ok: boolean; duplicate: boolean }> { throw new Error("Salesman commission is not available in the offline app"); }
export async function listSalesmen() { return { me: "", enabled: false, canCustom: false, canSwitch: false, members: [] as { id: string; name: string }[] }; }
export async function setSalesmanCommissionOn(_a: unknown): Promise<{ ok: boolean }> { throw new Error("Salesman commission is not available in the offline app"); }
export async function getSaleCustomCommission(_a: unknown) { return { pct: null as number | null }; }
export async function cancelWithPin(_a: unknown) { throw new Error("Not available in the offline app"); }
export async function exportPosBackup(): Promise<{ json: string }> { return { json: localStorage.getItem(KEY) || "{}" }; }
export async function restorePosBackup(_: { data: { mode: string; json: string } }): Promise<{ counts: Record<string, number> }> { throw new Error("Restore is available in the online app"); }
export function _savePrintersLocal(printers: unknown, defaults: unknown) {
  localStorage.setItem(KEY, JSON.stringify({ ...read(), printers, printerDefaults: defaults }));
}
