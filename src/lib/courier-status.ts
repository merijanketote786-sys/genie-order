/**
 * Each courier's own wording mapped to our simple statuses (pure). The exact wording is always shown to the user;
 * this only decides which list a parcel belongs to. Unknown wording returns "" so the current status is kept.
 */
import { normalizeStatus } from "./courier-wording";

export type ParcelStatus = "booked" | "in_transit" | "out_for_delivery" | "attempted" | "returning" | "delivered" | "returned" | "cancelled" | "";

const clean = (s: string | null | undefined) => String(s ?? "").toLowerCase().replace(/[-_–—/]+/g, " ").replace(/\s+/g, " ").trim();

/** TCS sends short codes next to the text; the code decides. */
const TCS_CODES: Record<string, ParcelStatus> = {
  OK: "delivered", POK: "attempted", RO: "returning", RS: "returned", OD: "out_for_delivery", BT: "booked",
  HN: "attempted", RC: "attempted", NM: "attempted", DR: "attempted", CA: "attempted",
  RD: "attempted", BA: "attempted", IA: "attempted", UL: "attempted", CS: "attempted", OS: "attempted", MO: "attempted", WM: "attempted", NT: "attempted", SC: "attempted", PC: "attempted",
};

/** Wordings where the plain rules would be wrong for that courier. */
const EXACT: Record<string, Record<string, ParcelStatus>> = {
  leopards: {
    "delivered to warehouse": "returned", "return to sender": "returned", "returned to shipper": "returned", "ready for return": "attempted", "pending": "attempted",
    "being return": "returning", "pickup request sent": "booked", "pickup request not send": "booked", "rc": "booked",
  },
  trax: {
    "replacement collected": "delivered", "return delivered to shipper": "returned", "replacement delivered to shipper": "returned",
    "return confirmation pending": "attempted", "shipper advise requested": "attempted",
  },
  postex: { "return process initiated": "attempted", "attempt made": "attempted", "out for return": "returning", "merchant request for return": "returning", "expired": "cancelled", "un assigned by me": "cancelled" },
  mnp: { "return to shipper": "returned", "return": "returning", "hold for advice": "attempted", "failed delivered": "attempted" },
};

export function mapCourierStatus(courier: string, text: string | null | undefined, code?: string | null): ParcelStatus {
  if (courier === "tcs") {
    const byCode = TCS_CODES[String(code ?? "").trim().toUpperCase()] ?? TCS_CODES[String(text ?? "").trim().toUpperCase()];
    if (byCode) return byCode;
  }
  const t = clean(text);
  if (!t) return "";
  const exact = EXACT[courier]?.[t];
  if (exact) return exact;
  if (/cancel|\bvoid/.test(t)) return "cancelled";
  if (/return|\brto\b|\brts\b/.test(t)) {
    if (/delivered to (shipper|merchant|sender|vendor)|returned|return (completed|received|done)/.test(t)) return "returned";
    if (/pending|request|ready|awaiting/.test(t)) return "attempted";
    return "returning";
  }
  if (/undeliver|not deliver|partial|attempt|refus|fail|under review|advi[cs]e|\bhold\b|incomplete address|not available|no such consignee/.test(t)) return "attempted";
  if (/out for deliver|assigned to (courier|rider)|with rider|en ?route for deliver/.test(t)) return "out_for_delivery";
  if (/pick ?up (request|scheduled|pending)|ready for pick ?up/.test(t)) return "booked";
  return normalizeStatus(t) as ParcelStatus;
}

/** True when the courier is waiting for the shop to say "deliver again" or "send it back". */
export function needsDecision(courierStatus: string | null | undefined): boolean {
  return /advi[cs]e|\bhold\b|ready for return|confirmation pending|under review|return process initiated|refus/.test(clean(courierStatus));
}
