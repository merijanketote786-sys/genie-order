import { pf } from "@/lib/plan-gate";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useSideWork } from "@/components/side-work";
import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Printer, ReceiptText, Download, Share2, Search, RotateCcw, MoreVertical, Ban, Trash2, FileInput, Truck, Pencil, X, Wallet, Send } from "lucide-react";
import { ReceivePaymentDialog } from "@/components/receive-payment-dialog";
import { Button } from "@/components/ui/button";
import { PosPage } from "./pos";
import { AppShell } from "@/components/app-shell";
import { PosSubnav, rs } from "@/components/pos-subnav";
import { ALL_DATES, DateRangeFilter, rangeToIso, type DateRange } from "@/components/date-range-filter";
import { usePrintCenter } from "@/components/print-center";
import { ShareDialog } from "@/components/share-dialog";
import { listPosSales, deletePosDoc } from "@/lib/pos.functions";
import { cancelDoc } from "@/lib/business.functions";
import { LIST_FIRST, LIST_MAX, LIST_STEP } from "@/lib/fetch-all";
import type { PrintDoc } from "@/lib/print/render";
import { toChallan } from "@/lib/print/do";
import { toast } from "sonner";
import { askReason } from "@/lib/ask-reason";
import { useOutboxStatus } from "@/lib/offline-sync";
import { pendingDocs } from "@/lib/offline-pending";
import { CourierBookingDialog, type BookSource } from "@/components/courier-booking-dialog";
import { codFromInvoice } from "@/lib/shipment-rules";
import { canPushDoc, useConfirmFlowPush } from "@/components/confirmflow-push";
import { WaTemplateButton } from "@/components/wa-template-button";
import { usePosAccess } from "@/components/pos-access";
import { AnchoredMenu } from "@/components/anchored-menu";
import { savedSaleToDoc as saleToDoc, savedSaleToReceipt as saleToReceipt, type SavedSaleRow as SaleRow } from "@/lib/pos-saved-invoice";

export const Route = createFileRoute("/_authenticated/pos-invoices")({
  head: () => ({
    meta: [
      { title: "POS Invoices — HBPOS" },
      { name: "description", content: "POS billing invoice records: reprint, PDF and share." },
      { property: "og:title", content: "POS Invoices — HB Chemicals Pakistan" },
      { property: "og:description", content: "POS billing invoice records: reprint, PDF and share." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PosInvoicesPage,
});

/** D-O — print-only document, koi transaction nahi banta. */
function challanDoc(s: SaleRow): PrintDoc {
  const delivery = s.payload?.ui ?? s.payload;
  return toChallan({
    kind: "pos",
    id: s.id,
    title: "D-O",
    number: `DC-${s.doc_number}`,
    date: s.created_at,
    party: { label: "Deliver To", name: s.customer_name ?? undefined, phone: s.customer_phone ?? undefined, address: [delivery?.customerAddress, delivery?.customerCityArea].filter(Boolean).join(", ") || undefined },
    meta: [["City / Area", delivery?.customerCityArea], ["Courier service", delivery?.courierServiceName], ["Goods adda", delivery?.goodsAddaName]].filter((entry): entry is [string, string] => Boolean(entry[1])),
    lines: s.items.map((i) => ({ name: i.name, unit: i.unit ?? undefined, qty: Number(i.qty), rate: 0, discount: 0, taxPct: 0, total: 0, note: i.note ?? undefined })),
    totals: [],
    payments: [],
    paid: 0,
    balance: 0,
    notes: s.notes ?? undefined,
  });
}

function shareText(s: SaleRow): string {
  const lines = [
    `*${s.doc_type === "return" ? "Sale Return" : s.doc_type === "quotation" ? "Estimate" : "Invoice"} ${s.doc_number}*`,
    new Date(s.created_at).toLocaleString("en-PK"),
    s.customer_name ? `Customer: ${s.customer_name}` : "",
    "",
    ...s.items.map((i) => `${i.name} — ${i.qty} x ${rs(Number(i.rate))} = ${rs(Number(i.line_total))}`),
    "",
    `Total: ${rs(Number(s.grand_total))}`,
    `Paid: ${rs(Number(s.paid_total))}`,
    Number(s.balance) > 0 ? `Balance: ${rs(Number(s.balance))}` : "",
    "Thank you!",
  ];
  return lines.filter((l) => l !== "").join("\n");
}

/** Booking details for an invoice (Create Shipment, or Push when the shipping method is a courier). */
function saleBook(s: SaleRow): BookSource {
  const u = (s.payload?.ui ?? s.payload) as { customerAddress?: string; customerCityArea?: string; delivery?: unknown } | undefined;
  return { saleId: s.id, docNumber: s.doc_number, name: s.customer_name ?? "", phone: s.customer_phone ?? "", address: u?.customerAddress ?? "", city: u?.customerCityArea ?? "", cod: codFromInvoice(s), shippingCharges: Number(u?.delivery) || 0, items: s.items.map((i) => `${i.name} x ${i.qty}`).join("\n") };
}

function PosInvoicesPage() {
  const pc = usePrintCenter();
  const cf = useConfirmFlowPush();
  const { cfg } = usePosAccess();
  const business = cfg.business.name || "HBPOS";
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [share, setShare] = useState<SaleRow | null>(null);
  const [book, setBook] = useState<BookSource | null>(null);
  const [estimates, setEstimates] = useState(false);
  const [range, setRange] = useState<DateRange>(ALL_DATES);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<DOMRect | null>(null);
  const [busy, setBusy] = useState(false);
  const [editSale, setEditSale] = useState<SaleRow | null>(null);
  const side = useSideWork();
  const [receive, setReceive] = useState<SaleRow | null>(null);
  const [limit, setLimit] = useState(LIST_FIRST);
  const q = useQuery({ queryKey: ["pos-sales", search, estimates, range, limit], queryFn: () => listPosSales({ data: { search, estimates, ...rangeToIso(range), limit } }), placeholderData: limit > LIST_FIRST ? keepPreviousData : undefined });
  const sales = ((q.data?.sales ?? []) as SaleRow[]).filter((s) => s.status !== "cancelled");

  // Bills / estimates saved without internet: shown on top until they reach the server.
  const waiting = pendingDocs(useOutboxStatus().items, estimates ? ["quotation"] : ["sale", "return"], search);

  const refresh = () => qc.invalidateQueries({ queryKey: ["pos-sales"] });

  const doCancel = async (s: SaleRow) => {
    const reason = await askReason(`Cancel ${s.doc_number}?`, "Cancel bill");
    if (reason === null) return;
    setBusy(true);
    try {
      await cancelDoc({ data: { id: s.id, reason } });
      toast.success(`${s.doc_number} cancelled`);
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Cancel failed");
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async (s: SaleRow) => {
    if (!window.confirm(`Delete ${s.doc_number} permanently? This cannot be undone.`)) return;
    setBusy(true);
    try {
      await deletePosDoc({ data: { id: s.id } });
      toast.success(`${s.doc_number} deleted`);
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  };

  const openInBilling = (s: SaleRow, navigateAway: boolean) => {
    const cart = s.items.map((i, idx) => ({
      key: `conv-${s.id}-${idx}`,
      name: i.name,
      unit: i.unit ?? "pcs",
      rateType: "custom",
      price: Number(i.rate),
      qty: Number(i.qty),
      discount: Number(i.discount),
      taxPercent: Number(i.tax_percent),
      sku: i.sku ?? undefined,
      note: i.note ?? undefined,
    }));
    let saved: Record<string, unknown> = {};
    try {
      const raw = typeof s.payload === "string" ? JSON.parse(s.payload) : s.payload;
      if (raw && typeof raw === "object") saved = ((raw as { ui?: unknown }).ui && typeof (raw as { ui?: unknown }).ui === "object" ? (raw as { ui: Record<string, unknown> }).ui : raw) as Record<string, unknown>;
    } catch { /* ignore */ }
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
    const pays = (s.payments ?? [])
      .filter((p) => Number(p.amount) > 0)
      .map((p) => ({ method: p.method, amount: String(Number(p.amount)) }));
    const payload = JSON.stringify({
      ...saved,
      cart: Array.isArray(saved.cart) && (saved.cart as unknown[]).length ? saved.cart : cart,
      notes: str(saved.notes) ?? s.notes ?? "",
      customerName: str(saved.customerName) ?? s.customer_name ?? "",
      customerPhone: str(saved.customerPhone) ?? s.customer_phone ?? "",
      delivery: str(saved.delivery) ?? String(Number(s.delivery) || ""),
      pays: pays.length ? pays : undefined,
    });
    sessionStorage.setItem("pos-open-doc", JSON.stringify({ id: s.id, doc_number: s.doc_number, doc_type: s.doc_type, customer_name: s.customer_name, customer_phone: s.customer_phone, grand_total: s.grand_total, created_at: s.created_at, payload, status: s.status, convert: navigateAway && s.doc_type === "quotation" }));
    // Opened from Billing's "Other work": edit / convert in a new bill tab next to the open bills.
    if (side) side.openBill();
    else if (navigateAway) navigate({ to: "/pos" });
    else setEditSale(s);
  };

  const item = (s: SaleRow, icon: React.ReactNode, label: string, onClick: () => void, danger = false, gate?: string) => (
    <button
      key={label}
      data-pf={gate}
      type="button"
      disabled={busy}
      onClick={() => { setMenuFor(null); onClick(); }}
      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent disabled:opacity-50 ${danger ? "text-destructive" : "text-foreground"}`}
    >
      {icon} {label}
    </button>
  );

  return (
    <AppShell title="POS Invoices" subtitle="POS billing record — reprint, PDF, share" active="/pos" wide>
      <div className="space-y-3">
        <PosSubnav />
        <div className="inline-flex rounded-lg border border-border bg-muted p-1">
          {([false, true] as const).map((v) => (
            <button
              key={String(v)}
              data-pf={v ? pf("documents", "Estimates list") : undefined}
              type="button"
              onClick={() => { setEstimates(v); setLimit(LIST_FIRST); }}
              className={`rounded-md px-4 py-1.5 text-sm font-semibold ${estimates === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}
            >
              {v ? "Estimates" : "Invoices"}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setLimit(LIST_FIRST); }}
              placeholder="Search by invoice #, customer, phone"
              className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm outline-none focus:border-primary"
            />
          </div>
          <DateRangeFilter value={range} onChange={(r) => { setRange(r); setLimit(LIST_FIRST); }} />
        </div>
        {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {!q.isLoading && sales.length === 0 && waiting.length === 0 ? <p className="text-sm text-muted-foreground">No POS invoices found.</p> : null}
        <div className="space-y-2">
          {waiting.map((d) => (
            <div key={d.id} className="rounded-xl border border-dashed border-primary bg-card p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{d.number}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${d.error ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"}`}>{d.error ? "Could not sync" : "Waiting to sync"}</span>
              </div>
              <div className="mt-0.5 text-sm text-muted-foreground">
                {new Date(d.createdAt).toLocaleString("en-PK")} · {d.customerName || "Walk-in"}{d.phone ? ` · ${d.phone}` : ""}
              </div>
              <div className="mt-0.5 text-sm">Total <b>{rs(d.total)}</b></div>
              <p className={`mt-0.5 text-xs ${d.error ? "text-destructive" : "text-muted-foreground"}`}>
                {d.error ? d.error : "Saved on this device without internet. It moves into this list by itself when internet returns."}
              </p>
            </div>
          ))}
          {sales.map((s) => {
            const doc = saleToDoc(s);
            const isReturn = s.doc_type === "return";
            const isEstimate = s.doc_type === "quotation";
            const cfOk = cf.available && canPushDoc(s) && (cf.isConfirmFlow || s.doc_type === "sale");
            const pushBook = s.doc_type === "sale" ? saleBook(s) : undefined;
            return (
              <div key={s.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{s.doc_number}</span>
                    {isReturn ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive"><RotateCcw className="size-3" /> Return</span>
                    ) : null}
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.payment_status === "paid" ? "bg-primary/10 text-primary" : s.payment_status === "partial" ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}>{s.payment_status}</span>
                  </div>
                  <div className="mt-0.5 text-sm text-muted-foreground">
                    {new Date(s.created_at).toLocaleString("en-PK")} · {s.customer_name || "Walk-in"}{s.customer_phone ? ` · ${s.customer_phone}` : ""}
                  </div>
                  <div className="mt-0.5 text-sm">
                    Total <b>{rs(Number(s.grand_total))}</b> · Received {rs(Number(s.paid_total))}
                    {Number(s.balance) > 0 ? <> · Balance <b className="text-destructive">{rs(Number(s.balance))}</b></> : null}
                  </div>
                </div>
                {s.doc_type === "sale" ? (
                  <Button
                    data-pf={pf("documents", "Invoice payment collection")}
                    size="sm"
                    disabled={busy || Number(s.balance) <= 0}
                    aria-label={`Payment In for ${s.doc_number}`}
                    title={Number(s.balance) > 0 ? `Remaining: ${rs(Number(s.balance))}` : "Fully paid"}
                    onClick={() => setReceive(s)}
                  >
                    <Wallet /> Payment In
                  </Button>
                ) : null}
                <span data-pf={pf("documents", "WhatsApp bill sharing")} className="contents"><WaTemplateButton compact label={`WhatsApp message for ${s.doc_number}`} getReceipt={() => saleToReceipt(s, business, cfg.business.currencySymbol || "Rs")} actions={cfOk ? [{ label: cf.label, icon: <Send />, disabled: cf.busy === s.id, onClick: () => cf.push({ saleId: s.id, label: s.doc_number, book: pushBook }) }] : undefined} /></span>
                <div className="relative">
                  <button
                    title="Actions"
                    aria-label={`Actions for ${s.doc_number}`}
                    onClick={(e) => { setMenuAnchor(e.currentTarget.getBoundingClientRect()); setMenuFor(menuFor === s.id ? null : s.id); }}
                    className="rounded-lg border border-border p-2 hover:bg-accent"
                  >
                    <MoreVertical className="size-4" />
                  </button>
                  {menuFor === s.id && menuAnchor ? (
                      <AnchoredMenu anchor={menuAnchor} onClose={() => setMenuFor(null)}>
                        {item(s, <ReceiptText className="size-4" />, "Preview", () => pc.preview(doc, true, cfOk ? cf.previewActions(s.id, s.doc_number, pushBook) : undefined))}
                        {item(s, <Printer className="size-4" />, "Reprint", () => pc.print(doc, { reprint: true }))}
                        {item(s, <Download className="size-4" />, "PDF", () => pc.pdf(doc), false, pf("documents", "PDF download"))}
                        {item(s, <Share2 className="size-4" />, "Share", () => setShare(s), false, pf("documents", "WhatsApp bill sharing"))}
                        {s.doc_type === "sale" && Number(s.balance) > 0 ? item(s, <Wallet className="size-4" />, "Receive Payment", () => setReceive(s), false, pf("documents", "Invoice payment collection")) : null}
                        {item(s, <Pencil className="size-4" />, "Edit", () => openInBilling(s, false), false, pf("documents", "Edit / cancel invoice"))}
                        {isEstimate ? item(s, <FileInput className="size-4" />, "Convert to Invoice", () => openInBilling(s, true), false, pf("billing", "Estimate conversion")) : null}
                        {s.doc_type === "sale" ? item(s, <Truck className="size-4" />, "Create Shipment", () => setBook(saleBook(s)), false, pf("courier", "Shipment booking")) : null}
                        {cfOk ? item(s, <Send className="size-4" />, cf.label, () => cf.push({ saleId: s.id, label: s.doc_number, book: pushBook }), false, pf("courier", "ConfirmFlow order push")) : null}
                        {item(s, <Truck className="size-4" />, "Convert to D-O", () => pc.preview(challanDoc(s), false), false, pf("documents", "D-O"))}
                        {!isEstimate ? item(s, <Ban className="size-4" />, "Cancel", () => void doCancel(s), true, pf("documents", "Edit / cancel invoice")) : null}
                        {isEstimate ? item(s, <Trash2 className="size-4" />, "Delete", () => void doDelete(s), true) : null}
                      </AnchoredMenu>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
        {q.data?.more && limit < LIST_MAX ? <div className="pt-2 text-center"><Button type="button" size="sm" variant="outline" disabled={q.isFetching} onClick={() => setLimit((n) => Math.min(LIST_MAX, n + LIST_STEP))}>{q.isFetching ? "Loading…" : "Show more"}</Button></div> : null}
        {q.data?.more && limit >= LIST_MAX ? <p className="pt-2 text-center text-xs text-muted-foreground">Showing the newest {LIST_MAX}. Choose dates to see older records.</p> : null}
      </div>
      {share ? (() => { const d = saleToDoc(share); return <ShareDialog title={share.doc_number} doc={d} phone={share.customer_phone ?? undefined} onOpenPdf={() => pc.preview(d, true)} onClose={() => setShare(null)} />; })() : null}
      {receive ? (
        <ReceivePaymentDialog
          sale={receive}
          onClose={() => setReceive(null)}
          onDone={(amount, method) => {
            const r = receive;
            setReceive(null);
            refresh();
            ["customer-balances", "cust-bal", "cust-ledger", "pos-dashboard"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
            const after = Math.max(0, Number(r.balance) - amount);
            pc.preview({ kind: "receipt", title: "Payment Receipt", number: `RCPT-${r.doc_number}`, date: new Date().toISOString(), party: { label: "Received from", name: r.customer_name ?? undefined, phone: r.customer_phone ?? undefined }, lines: [], payments: [{ method, amount }], totals: [{ label: `Against ${r.doc_number}`, value: amount, bold: true }, { label: "Balance remaining", value: after }], paid: amount, balance: after } as PrintDoc, false);
          }}
        />
      ) : null}
      {editSale ? (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-background">
          <button
            type="button"
            aria-label="Close edit"
            title="Close"
            onClick={() => { setEditSale(null); refresh(); }}
            className="fixed right-4 top-4 z-[60] rounded-full border border-border bg-card p-2 shadow-lg transition-transform hover:scale-110 hover:bg-accent"
          >
            <X className="size-5" />
          </button>
          <PosPage onSaved={(d) => { setEditSale(null); refresh(); if (d) pc.preview(d, false, d.kind === "pos" || d.kind === "quotation" ? cf.previewActions(d.id, d.number) : undefined); }} />
        </div>
      ) : null}
      {book ? <CourierBookingDialog source={book} business={business} onClose={() => setBook(null)} /> : null}
      {pc.node}
      {cf.node}
    </AppShell>
  );
}
