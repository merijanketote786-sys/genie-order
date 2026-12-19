import type { PrintDoc } from "./render";
import { DEFAULT_DO_RULES, type DoField, type DoRule } from "@/lib/pos-config";

/** Print-only conversion; never modifies the saved invoice or its customer. */
export function toChallan(doc: PrintDoc): PrintDoc {
  return {
    ...doc,
    kind: "pos",
    title: "D-O",
    number: doc.number.startsWith("DC-") ? doc.number : `DC-${doc.number}`,
    party: { label: "Deliver To", name: doc.party?.name, phone: doc.party?.phone, address: doc.party?.address },
    lines: (doc.lines ?? []).map((line) => ({ ...line, rate: 0, discount: 0, taxPct: 0, taxAmount: 0, taxIncl: false, total: 0 })),
    totals: [], payments: [], paid: 0, balance: 0, customFields: undefined,
  };
}

const META_FIELD: Record<string, DoField> = { "City / Area": "city", "Courier service": "courier", "Goods adda": "adda" };

/** Applies the two D-O print switches; `rules` says which switch hides each detail (shop setting). */
export function doOutput(doc: PrintDoc, includeCustomer: boolean, includeDelivery = true, rules: Partial<Record<DoField, DoRule>> = {}): PrintDoc {
  if (doc.title !== "D-O" || (includeCustomer && includeDelivery)) return doc;
  const shown = (field: DoField) => {
    const rule = rules[field] ?? DEFAULT_DO_RULES[field];
    return rule === "always" || (rule === "customer" ? includeCustomer : includeDelivery);
  };
  const p = doc.party;
  const party = p ? { label: p.label, ...(shown("name") && p.name ? { name: p.name } : {}), ...(shown("phone") && p.phone ? { phone: p.phone } : {}), ...(shown("address") && p.address ? { address: p.address } : {}) } : undefined;
  return {
    ...doc,
    party: party && (party.name || party.phone || party.address) ? party : undefined,
    meta: doc.meta?.filter(([label]) => { const field = META_FIELD[label]; return !field || shown(field); }),
  };
}
