/** Map any courier wording to our simple status set. Returns "" when the wording is not recognised (keep the current status). */
export function normalizeStatus(s: string): string {
  const t = s.toLowerCase().trim();
  if (!t) return "";
  // PostEx: "Un-Assigned By Me" / "Booking Cancelled by Merchant" are merchant cancellations; "Expired" never moved.
  if (/cancel|un-?assigned|expired/.test(t)) return "cancelled";
  if (/deliver(ed)?\b|delivered to|successfully delivered/.test(t) && !/undeliver|not deliver|under review|out for deliver|waiting for deliver|enroute for deliver/.test(t)) return "delivered";
  if (/return|rto|refused/.test(t)) return "returned";
  if (/under review|attempt|fail|undeliver/.test(t)) return "attempted";
  if (/out for delivery|enroute for delivery|en-route for delivery/.test(t)) return "out_for_delivery";
  if (/un-?booked|merchant'?s? warehouse|^booked|\bbooked\b|created|pending|awaiting/.test(t)) return "booked";
  if (/transit|arriv|dispatch|depart|hub|picked|en.?route|warehouse|waiting for delivery|received/.test(t)) return "in_transit";
  return "";
}
