/** Database errors ko user-friendly message me badalta hai (kabhi silent fail nahi). */

/** Known Roman Urdu exception messages raised by database functions — translated to English here without touching the database. */
const DB_MESSAGE_TRANSLATIONS: [RegExp, string][] = [
  [/Product add karne ki ijazat nahi/g, "Not allowed to add products"],
  [/Product delete karne ki ijazat nahi/g, "Not allowed to delete products"],
  [/Product edit ki ijazat nahi/g, "Not allowed to edit products"],
  [/Product name khali nahi ho sakta/g, "Product name cannot be empty"],
  [/Product name likhein/g, "Enter a product name"],
  [/Is naam ka product pehle se maujood hai/g, "A product with this name already exists"],
  [/Zyada products/g, "Too many products"],
  [/Cancel ki ijazat nahi — manager PIN chahiye/g, "Not allowed to cancel — manager PIN required"],
  [/Stock edit ki ijazat nahi/g, "Not allowed to edit stock"],
  [/Purchase ki ijazat nahi/g, "Not allowed to manage purchases"],
  [/Expense ki ijazat nahi/g, "Not allowed to manage expenses"],
  [/Bill nahi mila ya pehle se cancel/g, "Bill not found or already cancelled"],
  [/Access band hai/g, "Access denied"],
  [/Ijazat nahi/g, "Not allowed"],
  [/deadlock detected[^]*/gi, "Another bill or batch is using the same items right now. Nothing was saved. Try again."],
  [/Estimate already converted or cancelled/g, "This estimate is already an invoice — open that invoice from Invoices to edit it"],
];

/** Translates known Roman Urdu DB exception messages to English (DB itself is left untouched). */
function translateDbMessage(msg: string): string {
  let out = msg;
  for (const [re, en] of DB_MESSAGE_TRANSLATIONS) out = out.replace(re, en);
  return out;
}

const KNOWN = [
  "Access denied",
  "Discount permission required",
  "Rate change needs the edit-price permission or a manager PIN",
  "Incorrect manager PIN",
  "Manager PIN is locked",
  "Manufacturing PIN is locked",
  "Firm PIN is locked",
  "Incorrect manufacturing PIN",
  "Incorrect firm PIN",
  "Only the owner/admin can",
  "Bill total does not match its items",
  "Line total does not match rate x quantity",
  "Invalid line:",
  "Product does not belong to this business",
  "Customer does not belong to this business",
  "Refund above the current sale price needs a manager PIN",
  "Return of an item without a catalog product needs a manager PIN",
  "Invalid return:",
  "Return rate does not match the original invoice",
  "Return stock quantity does not match the original invoice",
  "Refund amount does not match the returned items",
  "Account credit needs a saved customer",
  "is below its minimum sale price",
  "Discount exceeds",
  "Purchase permission required",
  "Return quantity exceeds sold quantity",
  "Original invoice not found or cancelled",
  "Product is inactive",
  "Insufficient stock",
  "Another bill or batch is using the same items",
  "Customer not found",
  "Supplier not found",
  "Invalid amount",
  "Invoice not found or already cancelled",
  "Cancel the returns of this invoice first",
  "Not allowed to edit stock",
  "Not allowed to cancel",
  "This estimate is already an invoice",
  "Source document not found",
  "Estimate can only be saved or converted to invoice",
  "POS sales permission required",
  "You do not have permission to edit saved invoices",
  "You can only cancel your own estimates and held bills",
  "Party payment permission required",
  "You do not have permission to pay money out to a customer",
  "Original purchase not found",
];

export function friendlyDbError(err: { message?: string; code?: string } | null | undefined, fallback: string): string {
  const msg = translateDbMessage(err?.message ?? "");
  const hit = KNOWN.find((k) => msg.includes(k));
  if (hit) return msg;
  if (err?.code === "23505") return "This entry has already been saved (duplicate blocked).";
  if (/fetch|network|timeout/i.test(msg)) return "Internet issue — please try again. Nothing was partially saved.";
  return `${fallback} Try again.`;
}

export const newRef = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16));

/** Settings/permission save errors: tells staff clearly when their access changed instead of a bare "Failed". */
export function permissionAwareError(e: unknown, fallback: string): { message: string; denied: boolean } {
  const raw = translateDbMessage(e instanceof Error ? e.message : String(e ?? ""));
  const denied = /not allowed|access denied|permission|forbidden|42501|row-level security|only admin/i.test(raw);
  if (denied) return { denied, message: "You don't have permission for this anymore. Ask your Admin — the page has been refreshed with your current access." };
  if (/fetch|network|timeout/i.test(raw)) return { denied, message: "Internet issue — please try again." };
  return { denied, message: raw || fallback };
}
