export const COURIER_NAMES: Record<string, string> = {
  postex: "PostEx", trax: "Trax", leopards: "Leopards", tcs: "TCS", mnp: "M&P", manual: "Other courier (by hand)", confirmflow: "ConfirmFlow", custom: "Other courier (API)",
};

/** Which credential fields each courier needs; secret fields are masked after saving. */
export const COURIER_FIELDS: Record<string, { key: string; label: string; secret?: boolean; help?: string }[]> = {
  postex: [
    { key: "token", label: "API token", secret: true, help: "PostEx merchant portal → Integration → API token" },
    { key: "pickupAddressCode", label: "Pickup address code", help: "Where PostEx collects your parcels. Press \"Fetch addresses\" to choose it." },
    { key: "storeAddressCode", label: "Store address code (optional)" },
    { key: "returnAddressCode", label: "Return address code (optional)" },
    { key: "orderType", label: "Default order type (optional)", help: "Select a service returned by PostEx. Blank keeps Normal." },
  ],
  trax: [
    { key: "apiKey", label: "API key", secret: true, help: "Trax (sonic.pk) portal → API" },
    { key: "pickupAddressId", label: "Pickup address ID", help: "Press \"Fetch addresses\" to choose it." },
    { key: "email", label: "Notification email (optional)" },
  ],
  leopards: [
    { key: "apiKey", label: "API key", secret: true, help: "Leopards merchant portal → API Management" },
    { key: "apiPassword", label: "API password", secret: true },
    { key: "originCity", label: "Origin city ID (optional, default self)" },
  ],
  tcs: [
    { key: "token", label: "API bearer token", secret: true, help: "TCS Envio portal → API → Get Bearer Token" },
    { key: "username", label: "API username", secret: true },
    { key: "password", label: "API password", secret: true },
    { key: "accountNo", label: "TCS account number" },
    { key: "costCenterCode", label: "Cost centre code", help: "TCS Envio portal → Cost centres" },
    { key: "shipperName", label: "Your shop name on the parcel" },
    { key: "shipperPhone", label: "Your phone" },
    { key: "shipperAddress", label: "Your pickup address" },
    { key: "shipperCity", label: "Your city", help: "Spelled the way TCS writes it, e.g. KARACHI" },
    { key: "serviceCode", label: "Service code (optional, default O = overnight)" },
  ],
  mnp: [
    { key: "username", label: "API username", secret: true, help: "Given by M&P with your COD account" },
    { key: "password", label: "API password", secret: true },
    { key: "accountNo", label: "M&P account number", help: "e.g. 4T154" },
    { key: "locationId", label: "Pickup location ID", help: "Press \"Fetch addresses\" to choose it." },
    { key: "returnLocationId", label: "Return location ID (optional, default pickup)" },
    { key: "serviceType", label: "Service (optional: Overnight or Second Day)" },
    { key: "subAccountId", label: "Sub-account ID (optional)" },
  ],
  manual: [],
  custom: [],
  confirmflow: [
    { key: "apiKey", label: "ConfirmFlow Order API key", secret: true, help: "ConfirmFlow → Settings → Integrations → CRM / Order API → Generate / rotate key. Copy it once and paste it here." },
    { key: "orderPrefix", label: "Order number prefix (optional, default HBPOS-)", help: "ConfirmFlow order numbers become prefix + invoice number, e.g. HBPOS-INV-00054." },
    { key: "webhookSecret", label: "Webhook secret (optional, for signature check)", secret: true },
  ],
};

export const STATUS_LABEL: Record<string, string> = {
  draft: "Draft", awaiting_confirmation: "Awaiting confirmation", confirmed: "Confirmed", cancelled: "Cancelled",
  booked: "Booked", booking_failed: "Booking failed", in_transit: "In transit", out_for_delivery: "Out for delivery",
  returning: "Coming back", delivered: "Delivered", returned: "Returned", attempted: "Delivery attempted",
  sent_to_confirmflow: "Sent to ConfirmFlow", awaiting_confirmflow: "Waiting for ConfirmFlow", confirmflow_failed: "ConfirmFlow push failed",
  pickup_requested: "Pickup requested", cancel_requested: "Cancel requested", cancel_failed: "Cancel failed", created: "Created", edited: "Details changed", note: "Note", advice: "Advice sent to courier", return_received: "Return received in shop", payout: "Payout recorded", payout_removed: "Payout removed",
};

export function confirmMessage(business: string, doc: string, name: string, cod: number, link: string) {
  return `Assalam o Alaikum ${name},\nThank you for your order ${doc} from ${business}.\nAmount to pay on delivery: Rs ${cod.toLocaleString("en-PK")}\n\nPlease confirm or cancel your order here:\n${link}`;
}
