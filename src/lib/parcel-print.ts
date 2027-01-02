/** Shop label (4 x 6 inch) and handover list for any courier. Plain HTML for browserPrint; every value is escaped. */
import { COURIER_NAMES } from "./courier-ui";

export interface PrintParcel { doc_number: string; courier: string; tracking_number: string | null; consignee_name: string; consignee_phone: string; consignee_address: string; city: string; cod_amount: number | string; weight_kg: number | string; pieces: number; item_summary: string; remarks?: string | null; courierName?: string }
export interface PrintShop { name: string; phone: string; address: string }

export const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const rs = (n: number | string) => `Rs ${Math.round(Number(n) || 0).toLocaleString("en-PK")}`;
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const who = (p: PrintParcel) => p.courierName || COURIER_NAMES[p.courier] || p.courier;

/** `barcode` returns ready SVG for a tracking number (or "" when it cannot be drawn). */
export function labelsHtml(rows: PrintParcel[], shop: PrintShop, barcode: (v: string) => string) {
  const one = (p: PrintParcel) => `<section>
    <header><b>${esc(shop.name)}</b><span>${esc(who(p))}</span></header>
    <div class="code">${p.tracking_number ? `${barcode(p.tracking_number)}<div class="tn">${esc(p.tracking_number)}</div>` : `<div class="tn">${esc(p.doc_number)}</div><small>Not booked yet</small>`}</div>
    <div class="to"><small>TO</small><b class="name">${esc(cut(p.consignee_name, 60))}</b><div>${esc(p.consignee_phone)}</div><div>${esc(cut(p.consignee_address, 220))}</div><b class="city">${esc(p.city)}</b></div>
    <div class="cod"><span>${Number(p.cod_amount) > 0 ? "COD" : "PAID"}</span><b>${Number(p.cod_amount) > 0 ? esc(rs(p.cod_amount)) : "No cash to collect"}</b></div>
    <div class="meta"><span>Order <b>${esc(p.doc_number)}</b></span><span>${esc(p.pieces)} pc</span><span>${esc(Number(p.weight_kg))} kg</span></div>
    <div class="items">${esc(cut(p.item_summary.replace(/\s*\n\s*/g, ", "), 180))}</div>
    <footer><small>FROM</small> ${esc([shop.name, shop.phone, cut(shop.address, 90)].filter(Boolean).join(" · "))}</footer>
  </section>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Parcel labels</title><style>
@page{size:100mm 150mm;margin:0}*{box-sizing:border-box}body{margin:0;font:12px/1.35 Arial,"Noto Nastaliq Urdu",sans-serif;color:#000}
section{width:100mm;height:149mm;padding:4mm;display:flex;flex-direction:column;gap:2mm;page-break-after:always;overflow:hidden}section:last-child{page-break-after:auto}
header{display:flex;justify-content:space-between;gap:3mm;font-size:14px;border-bottom:.4mm solid #000;padding-bottom:1.5mm}.code{text-align:center}.code svg{width:88mm;height:17mm;display:block;margin:0 auto}.tn{font:700 15px/1.3 monospace;letter-spacing:.5px}
.to{border:.4mm solid #000;padding:2mm;flex:1;overflow:hidden;font-size:13px}.name{display:block;font-size:16px}.city{font-size:20px;text-transform:uppercase}small{font-size:9px}
.cod{display:flex;justify-content:space-between;align-items:center;background:#000;color:#fff;padding:2mm 3mm;font-size:13px;-webkit-print-color-adjust:exact;print-color-adjust:exact}.cod b{font-size:20px}
.meta{display:flex;justify-content:space-between;font-size:12px}.items{font-size:10px;max-height:10mm;overflow:hidden}footer{border-top:.3mm solid #000;padding-top:1mm;font-size:10px}</style></head><body>${rows.map(one).join("")}</body></html>`;
}

/** The list the rider signs when the parcels are handed over, grouped by courier. */
export function handoverHtml(rows: PrintParcel[], shop: PrintShop, when: string) {
  const groups = new Map<string, PrintParcel[]>();
  for (const r of rows) groups.set(who(r), [...(groups.get(who(r)) ?? []), r]);
  const page = ([name, list]: [string, PrintParcel[]]) => `<section><h1>${esc(shop.name)}</h1><p><b>Handover list · ${esc(name)}</b><span>${esc(when)}</span></p>
  <table><thead><tr><th>#</th><th>Tracking</th><th>Order</th><th>Customer</th><th>City</th><th class="r">Pcs</th><th class="r">Kg</th><th class="r">COD</th></tr></thead><tbody>
  ${list.map((p, i) => `<tr><td>${i + 1}</td><td class="m">${esc(p.tracking_number ?? "")}</td><td>${esc(p.doc_number)}</td><td>${esc(p.consignee_name)}</td><td>${esc(p.city)}</td><td class="r">${esc(p.pieces)}</td><td class="r">${esc(Number(p.weight_kg))}</td><td class="r">${esc(rs(p.cod_amount))}</td></tr>`).join("")}
  </tbody><tfoot><tr><td colspan="5">${list.length} parcel${list.length === 1 ? "" : "s"}</td><td class="r">${list.reduce((s, p) => s + Number(p.pieces || 0), 0)}</td><td class="r">${Math.round(list.reduce((s, p) => s + Number(p.weight_kg || 0), 0) * 100) / 100}</td><td class="r">${esc(rs(list.reduce((s, p) => s + Number(p.cod_amount || 0), 0)))}</td></tr></tfoot></table>
  <div class="sign"><span>Given by</span><span>Rider name</span><span>Rider signature</span><span>Time</span></div></section>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Handover list</title><style>
@page{size:A4;margin:12mm}body{margin:0;font:12px/1.4 Arial,sans-serif;color:#000}section{page-break-after:always}section:last-child{page-break-after:auto}h1{font-size:18px;margin:0}p{display:flex;justify-content:space-between;margin:4px 0 10px}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:4px 6px;text-align:left}thead{display:table-header-group}tr{break-inside:avoid}.r{text-align:right}.m{font-family:monospace}tfoot td{font-weight:700}
.sign{display:flex;gap:16px;margin-top:34px}.sign span{flex:1;border-top:1px solid #000;padding-top:4px;font-size:11px}</style></head><body>${[...groups].map(page).join("")}</body></html>`;
}

/** Draws CODE128 as SVG text in the browser. */
export async function barcodeMaker(): Promise<(v: string) => string> {
  const mod = await import("jsbarcode");
  const draw = ((mod as unknown as { default: unknown }).default ?? mod) as (el: unknown, v: string, o: Record<string, unknown>) => void;
  return (v) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    let ok = true;
    try { draw(svg, v, { format: "CODE128", displayValue: false, margin: 0, height: 60, width: 2, valid: (x: boolean) => { ok = x; } }); } catch { return ""; }
    if (!ok) return "";
    svg.setAttribute("preserveAspectRatio", "none");
    return svg.outerHTML;
  };
}
