import type { PrintDoc, PrintLine } from "@/lib/print/render";

/** Longer messages are cut at an item boundary: WhatsApp links with very long texts fail to open on some phones. */
const MAX_ITEM_CHARS = 5000;
const num = (n: unknown) => (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });

/** "31/12/2026". Text that is not an ISO date is already written for people and is left as it is. */
function dateText(d: Date | string): string {
  if (typeof d === "string" && !/^\d{4}-\d{2}-\d{2}/.test(d)) return d;
  const date = new Date(d);
  return isNaN(date.getTime()) ? String(d) : date.toLocaleDateString("en-GB");
}

function itemLines(l: PrintLine, i: number, money: (n: unknown) => string): string {
  const unit = l.unit?.trim();
  const base = `Qty: ${num(l.qty)}${unit ? ` (${unit})` : ""} × ${money(l.rate)}`;
  const extra: string[] = [];
  if (l.discount) extra.push(`   Discount: -${money(l.discount)}`);
  if (l.taxPct || l.taxAmount) extra.push(`   Tax${l.taxPct ? ` ${num(l.taxPct)}%` : ""}${l.taxIncl ? " (included)" : ""}${l.taxAmount ? `: ${money(l.taxAmount)}` : ""}`);
  return [
    `${i + 1}. *${l.name}*`,
    extra.length ? `   ${base}` : `   ${base} = ${money(l.total)}`,
    ...extra,
    ...(extra.length ? [`   Item total: ${money(l.total)}`] : []),
    ...(l.note?.trim() ? [`   Note: ${l.note.trim()}`] : []),
  ].join("\n");
}

/** Business, bill number and date: the short text that goes with a PDF link. */
export function waHeading(doc: PrintDoc, business: string): string {
  return [...(business ? [`*${business}*`] : []), `*${doc.title}${doc.number ? `: ${doc.number}` : ""}*`, `Date: ${dateText(doc.date)}`].join("\n");
}

/** The whole bill as WhatsApp text. Every figure is the one printed on the PDF; nothing is calculated again here. */
export function waMessage(doc: PrintDoc, business: string): string {
  const money = (n: unknown) => `${doc.currency?.trim() || "Rs"} ${num(n)}`;
  const out: string[] = waHeading(doc, business).split("\n");
  if (doc.party?.name) out.push(`${doc.party.label || "Customer"}: ${doc.party.name}`);
  if (doc.party?.phone) out.push(`Phone: ${doc.party.phone}`);
  if (doc.party?.address) out.push(`Address: ${doc.party.address}`);
  doc.meta?.forEach(([k, v]) => { if (v) out.push(`${k}: ${v}`); });

  const add = (title: string, items: string[]) => {
    if (!items.length) return;
    out.push("", `*${title} (${items.length})*`);
    let used = 0;
    for (let i = 0; i < items.length; i++) {
      used += items[i]!.length + 1;
      if (used > MAX_ITEM_CHARS) { out.push(`...and ${items.length - i} more (see the PDF)`); return; }
      out.push(items[i]!);
    }
  };
  if (doc.table) {
    const { head, rows } = doc.table;
    add("Details", rows.map((r, i) => `${i + 1}. ${[r[0], ...r.slice(1).map((v, j) => (v === "" || v == null ? "" : `${head[j + 1]}: ${typeof v === "number" ? num(v) : v}`))].filter((x) => x !== "" && x != null).join(", ")}`));
  }
  add("Items", (doc.lines ?? []).map((l, i) => itemLines(l, i, money)));

  if (doc.totals?.length) {
    out.push("");
    for (const t of doc.totals) {
      const line = `${t.label}: ${t.neg ? "-" : ""}${money(t.value)}`;
      out.push(t.bold ? `*${line}*` : line);
    }
  }
  const pays = (doc.payments ?? []).filter((p) => p.amount > 0 && p.method !== "Credit").map((p) => `${p.method} ${money(p.amount)}`);
  if (doc.paid != null) out.push(`Paid: ${money(doc.paid)}`);
  if (pays.length) out.push(`Payment: ${pays.join(", ")}`);
  if (doc.balance) out.push(`*Balance: ${money(doc.balance)}*`);

  const fields = (doc.customFields ?? []).filter((f) => f.show !== false && !f.addToTotal && f.value?.trim());
  if (fields.length) out.push("", ...fields.map((f) => `${f.label?.trim() ? `${f.label.trim()}: ` : ""}${f.value.trim()}`));
  if (doc.notes?.trim()) out.push("", `Note: ${doc.notes.trim()}`);
  out.push("", "Thank you!");
  return out.join("\n");
}
