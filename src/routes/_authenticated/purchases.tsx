import { usePlanOn } from "@/components/plan-gate";
import { pf } from "@/lib/plan-gate";
import { ContactPickButton } from "@/components/contact-pick-button";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { AppShell } from "@/components/app-shell";
import { PAY_OPTS, PosSubnav, posInput, rs } from "@/components/pos-subnav";
import { ALL_DATES, DateRangeFilter, rangeToIso, type DateRange } from "@/components/date-range-filter";
import { Button } from "@/components/ui/button";
import { cancelPurchase, cancelPurchaseOrder, keepPurchaseDate, convertPurchaseOrder, ensurePurchaseParty, saveSupplier, getPurchaseItems, listProductsLite, listPurchases, listSuppliers, savePurchase, savePurchaseOrder } from "@/lib/business.functions";
import { LIST_FIRST, LIST_MAX, LIST_STEP } from "@/lib/fetch-all";
import { listCustomerBalances } from "@/lib/ledger.functions";
import { isOnline, isQueued, runOrQueue } from "@/lib/offline-sync";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PackagePlus, Trash2, Undo2, Zap, MoreVertical, ReceiptText, Printer, Download, Share2, Pencil, Ban, ClipboardList, ArrowRightLeft } from "lucide-react";
import { ShareDialog } from "@/components/share-dialog";
import type { PrintDoc } from "@/lib/print/render";
import { savedPurchaseToDoc } from "@/lib/saved-docs";
import { UnitSelect } from "@/components/unit-select";
import { createPosProduct } from "@/lib/inventory.functions";
import { useEffect, useMemo, useState, useRef } from "react";
import { toast } from "sonner";
import { newRef } from "@/lib/pos-errors";
import { usePrintCenter } from "@/components/print-center";
import { StoreSwitcher, useActiveStore } from "@/components/store-switcher";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { UserPlus } from "lucide-react";
import { ScanButton } from "@/components/barcode-scanner";
import { findByCode } from "@/lib/product-codes";
import { askReason } from "@/lib/ask-reason";
import { purchaseSaveError } from "@/lib/purchase-save-guard";
import { filterPurchaseHistory } from "@/lib/purchase-history";
import { BillingItemList } from "@/components/billing-item-list";
import { AnchoredMenu } from "@/components/anchored-menu";
import { usePosAccess } from "@/components/pos-access";
import { txRules } from "@/lib/tx-rules";

/** History menu actions and the plan switch each one belongs to. */
const MENU_GATES: Record<string, string> = {
  Preview: pf("purchases", "Purchase print / PDF"), Reprint: pf("purchases", "Purchase print / PDF"), PDF: pf("purchases", "Purchase print / PDF"), Share: pf("purchases", "Purchase print / PDF"),
  Edit: pf("purchases", "Edit / cancel purchase"), Cancel: pf("purchases", "Edit / cancel purchase"),
  Return: pf("purchases", "Purchase returns"), "Convert to purchase": pf("purchases", "Convert order to purchase"),
};

export const Route = createFileRoute("/_authenticated/purchases")({
  head: () => ({
    meta: [
      { title: "Purchases — HBPOS" },
      { name: "description", content: "Purchase invoice, supplier credit, purchase return — stock updates automatically." },
      { property: "og:title", content: "Purchases — HB POS" },
      { property: "og:description", content: "Purchase and purchase return history." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PurchasesPage,
});

type Line = { productId?: string; name: string; unit: string; qty: string; rate: string; discount: string; tax: string; batch: string; expiry: string };
type Staged = { productId?: string; name: string; isNew: boolean };
const num = (s: string) => Number(s.replace(/[^\d.]/g, "")) || 0;
const GRID = "mgrid grid grid-cols-[36px_minmax(200px,2.4fr)_minmax(80px,0.8fr)_minmax(110px,1fr)_minmax(100px,1fr)_minmax(80px,0.8fr)_minmax(70px,0.7fr)_minmax(110px,1fr)_52px] items-center gap-2";

export function PurchasesPage({ embedded, startDocType, initialLines, initialNotes, editDocId, onSaved }: { /** Opens this saved document for editing and hides the history. */ editDocId?: string; onSaved?: (doc?: PrintDoc) => void; embedded?: boolean; startDocType?: "purchase" | "return" | "order"; initialLines?: Line[]; initialNotes?: string } = {}) {
  const qc = useQueryClient();
  const pc = usePrintCenter();
  const activeStore = useActiveStore();
  const [np, setNp] = useState<{ name: string; phone: string; address: string } | null>(null);
  const [npBusy, setNpBusy] = useState(false);
  const addNewParty = async () => {
    if (!np?.name.trim()) return toast.error("Party name is required");
    setNpBusy(true);
    try {
      const r = await saveSupplier({ data: { name: np.name.trim(), phone: np.phone.trim() || undefined, address: np.address.trim() || undefined } });
      await qc.invalidateQueries({ queryKey: ["suppliers"] });
      setSelectedParty({ id: r.id, source: "supplier", name: np.name.trim() }); setPartySearch(np.name.trim()); setNp(null);
      toast.success("Party added");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not add party"); } finally { setNpBusy(false); }
  };
  const { data: sup } = useQuery({ queryKey: ["suppliers"], queryFn: () => listSuppliers() });
   const { data: parties } = useQuery({ queryKey: ["customer-balances", "pos"], queryFn: () => listCustomerBalances({ data: { posOnly: true } }) });
  const { data: prod } = useQuery({ queryKey: ["products-lite"], queryFn: () => listProductsLite(), staleTime: 60_000 });
  const [range, setRange] = useState<DateRange>(ALL_DATES);
  const [limit, setLimit] = useState(LIST_FIRST);
  const { data: hist, isFetching: histBusy } = useQuery({ queryKey: ["purchases", range, limit], queryFn: () => listPurchases({ data: { ...rangeToIso(range), limit } }), placeholderData: limit > LIST_FIRST ? keepPreviousData : undefined });
  const [histParty, setHistParty] = useState("");
  const [histType, setHistType] = useState<"all" | "purchase" | "order" | "return">("all");
  const histRows = useMemo(() => {
    return filterPurchaseHistory(hist?.purchases ?? [], histType, histParty);
  }, [hist, histParty, histType]);
  const [docType, setDocType] = useState<"purchase" | "return" | "order">(startDocType ?? "purchase");
  const [refId, setRefId] = useState<string | undefined>();
  const [refOrderId, setRefOrderId] = useState<string | undefined>();
  const [partySearch, setPartySearch] = useState("");
  const [partyOpen, setPartyOpen] = useState(false);
  const [partyIndex, setPartyIndex] = useState(0);
  const [selectedParty, setSelectedParty] = useState<{ id: string; source: "customer" | "supplier"; name: string } | null>(null);
  const partyRef = useRef<HTMLUListElement>(null);
  const [lines, setLines] = useState<Line[]>(initialLines ?? []);
  const guardNode = useUnsavedGuard(lines.length > 0, () => save());
  const [term, setTerm] = useState("");
  const [staged, setStaged] = useState<Staged | null>(null);
  const [sf, setSf] = useState({ qty: "1", unit: "Piece", rate: "", discount: "", tax: "0" });
  const [hi, setHi] = useState(0);
  const [discount, setDiscount] = useState("");
  const [freight, setFreight] = useState("");
  const [billNo, setBillNo] = useState("");
  const [paid, setPaid] = useState("");
  const [method, setMethod] = useState("Cash");
  const [notes, setNotes] = useState(initialNotes ?? "");
  const [saving, setSaving] = useState(false);
  const [savingNew, setSavingNew] = useState(false);
  const [editId, setEditId] = useState<{ id: string; number: string; date: string } | undefined>();
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<DOMRect | null>(null);
  const [share, setShare] = useState<{ title: string; doc: PrintDoc } | null>(null);
  const [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  /** Filled further down: an edited entry keeps its own date. */
  const today = (editId ? new Date(editId.date) : new Date()).toLocaleDateString("en-PK");

  const products = prod?.products ?? [];
  const partyOptions = useMemo(() => {
    const map = new Map<string, { id: string; source: "customer" | "supplier"; name: string; phone: string }>();
    const key = (phone: string, prefix: string) => { const digits = phone.replace(/\D/g, ""); return digits.length >= 7 ? `p${digits.slice(-10)}` : prefix; };
    for (const c of parties?.customers ?? []) map.set(key(c.phone, `c${c.id}`), { id: c.id, source: "customer", name: c.name || c.phone, phone: c.phone });
     const counts = new Map<string, number>();
     for (const s of sup?.suppliers ?? []) { const k = key(s.phone, `s${s.id}`); counts.set(k, (counts.get(k) ?? 0) + 1); }
     for (const s of sup?.suppliers ?? []) { const k = key(s.phone, `s${s.id}`); if ((counts.get(k) ?? 0) > 1) map.set(`s${s.id}`, { id: s.id, source: "supplier", name: s.name, phone: s.phone }); else map.set(k, { id: s.id, source: "supplier", name: map.get(k)?.name || s.name, phone: s.phone }); }
    const q = partySearch.trim().toLowerCase();
    return [...map.values()].filter((p) => !q || p.name.toLowerCase().includes(q) || p.phone.includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  }, [parties, sup, partySearch]);
  useEffect(() => { partyRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [partyIndex]);
  const pickParty = (p: (typeof partyOptions)[number]) => { setSelectedParty(p); setPartySearch(p.name); setPartyOpen(false); };
  const matches = useMemo(() => {
    const t = term.trim().toLowerCase();
    return t && !staged ? products.filter((p) => p.name.toLowerCase().includes(t) || (p.tags ?? "").toLowerCase().includes(t) || (p.sku ?? "").toLowerCase() === t || (p.barcode ?? "").toLowerCase() === t).slice(0, 8) : [];
  }, [products, term, staged]);

  const lineTotal = (l: Line) => { const b = Math.max(0, num(l.qty) * num(l.rate) - num(l.discount)); return b + (b * num(l.tax)) / 100; };
  const subtotal = lines.reduce((s, l) => s + lineTotal(l), 0);
  const total = Math.max(0, subtotal - num(discount) + num(freight));
  const isOrder = docType === "order";
  // Plan switches: a document type that is off cannot stay selected.
  const pfOn = usePlanOn();
  const { can } = usePosAccess();
  const typeOn = { purchase: pfOn("purchases", "New purchase"), order: pfOn("purchases", "Purchase orders"), return: pfOn("purchases", "Purchase returns") };
  useEffect(() => {
    if (typeOn[docType]) return;
    const next = (["purchase", "order", "return"] as const).find((t) => typeOn[t]);
    if (next) setDocType(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docType, typeOn.purchase, typeOn.order, typeOn.return]);
  const isCredit = method === "Credit";
  const paidNum = isOrder ? 0 : isCredit ? 0 : paid.trim() ? Math.min(num(paid), total) : total;
  const totalQty = lines.reduce((s, l) => s + num(l.qty), 0);
  const set = (i: number, v: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...v } : l)));
  const stagedAmount = (() => { const b = Math.max(0, num(sf.qty) * num(sf.rate) - num(sf.discount)); return b + (b * num(sf.tax)) / 100; })();

  const stage = (p: (typeof products)[number]) => {
    setStaged({ productId: p.id, name: p.name, isNew: false });
    setTerm(p.name);
    setSf({ qty: "1", unit: p.unit || "Piece", rate: p.purchasePrice != null ? String(p.purchasePrice) : "", discount: "", tax: "0" });
    searchRef.current?.focus();
  };
  const clearEntry = () => { setStaged(null); setTerm(""); setSf({ qty: "1", unit: "Piece", rate: "", discount: "", tax: "0" }); setHi(0); searchRef.current?.focus(); };

  const pushLine = (productId: string | undefined, name: string) => {
    setLines((ls) => {
      const i = productId ? ls.findIndex((l) => l.productId === productId && l.unit === sf.unit && l.rate === sf.rate) : -1;
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: String(num(l.qty) + num(sf.qty)) } : l));
      return [...ls, { productId, name, unit: sf.unit, qty: sf.qty || "1", rate: sf.rate, discount: sf.discount, tax: sf.tax || "0", batch: "", expiry: "" }];
    });
    clearEntry();
  };

  const confirm = async () => {
    if (savingNew) return;
    if (staged && !staged.isNew) return pushLine(staged.productId, staged.name);
    const name = term.trim();
    if (!name) return;
    if (!staged) {
      const byCode = findByCode(products, name);
      if (byCode) return stage(byCode);
      const exact = products.find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (matches.length) return stage(matches[Math.min(hi, matches.length - 1)]);
      if (exact) return stage(exact);
      setStaged({ name, isNew: true });
      return;
    }
    setSavingNew(true);
    try {
      const r = await createPosProduct({ data: { name, unit: sf.unit, purchase_price: sf.rate || undefined } });
      qc.invalidateQueries({ queryKey: ["products-lite"] });
      toast.success(`"${name}" saved to inventory`);
      pushLine(r.id, name);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Product could not be saved"); } finally { setSavingNew(false); }
  };

  const reset = () => { setLines([]); setDiscount(""); setFreight(""); setBillNo(""); setPaid(""); setNotes(""); setRefId(undefined); setRefOrderId(undefined); setEditId(undefined); setDocType(startDocType ?? "purchase"); setSelectedParty(null); setPartySearch(""); clearEntry(); };

  const startReturn = async (id: string) => {
    const r = await getPurchaseItems({ data: { id } });
    setDocType("return"); setRefId(id); setSelectedParty(r.purchase?.supplier_id ? { id: r.purchase.supplier_id, source: "supplier", name: r.purchase.supplier_name || "Party" } : null); setPartySearch(r.purchase?.supplier_name ?? "");
    setLines(r.items.map((i) => ({ productId: i.productId ?? undefined, name: i.name, unit: i.unit, qty: String(i.qty), rate: String(i.rate), discount: "", tax: String(i.taxPercent), batch: "", expiry: "" })));
    setNotes(`Return of ${r.purchase?.doc_number ?? ""}`);
    toast.message("Adjust the quantity for the return, then save");
  };

  const startConvert = async (p: Hist) => {
    const r = await getPurchaseItems({ data: { id: p.id } });
    setDocType("purchase"); setRefOrderId(p.id);
    setSelectedParty(p.supplier_id ? { id: p.supplier_id, source: "supplier", name: p.supplier_name || "Party" } : null); setPartySearch(p.supplier_name ?? "");
    setLines(r.items.map((i) => ({ productId: i.productId ?? undefined, name: i.name, unit: i.unit, qty: String(i.qty), rate: i.rate ? String(i.rate) : "", discount: i.discount ? String(i.discount) : "", tax: String(i.taxPercent), batch: "", expiry: "" })));
    setDiscount(p.discount_total ? String(p.discount_total) : ""); setFreight(p.freight ? String(p.freight) : ""); setBillNo(p.supplier_bill_no ?? ""); setNotes(p.notes ?? "");
    setEditId(undefined);
    window.scrollTo({ top: 0, behavior: "smooth" });
    toast.message(`${p.doc_number} loaded — set rates and save to convert it into a purchase`);
  };

  type Hist = NonNullable<typeof hist>["purchases"][number];
  const loadDoc = async (p: Hist): Promise<PrintDoc> => savedPurchaseToDoc(p, (await getPurchaseItems({ data: { id: p.id } })).items);
  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f(); } catch (e) { toast.error(e instanceof Error ? e.message : "Action failed"); } finally { setBusy(false); } };
  const refreshAll = () => ["purchases", "suppliers", "products", "products-lite"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const doShare = (p: Hist) => run(async () => {
    const d = await loadDoc(p);
    setShare({ title: p.doc_number, doc: d });
  });
  const doEdit = (p: Hist) => run(async () => {
    const r = await getPurchaseItems({ data: { id: p.id } });
    setDocType(p.doc_type === "return" ? "return" : p.doc_type === "order" ? "order" : "purchase"); setSelectedParty(p.supplier_id ? { id: p.supplier_id, source: "supplier", name: p.supplier_name || "Party" } : null); setPartySearch(p.supplier_name ?? ""); setRefId(p.doc_type === "return" ? p.ref_purchase_id ?? undefined : undefined); setRefOrderId(undefined);
    setLines(r.items.map((i) => ({ productId: i.productId ?? undefined, name: i.name, unit: i.unit, qty: String(i.qty), rate: p.doc_type === "order" && !i.rate ? "" : String(i.rate), discount: i.discount ? String(i.discount) : "", tax: String(i.taxPercent), batch: "", expiry: "" })));
    setDiscount(p.discount_total ? String(p.discount_total) : ""); setFreight(p.freight ? String(p.freight) : ""); setBillNo(p.supplier_bill_no ?? ""); setPaid(String(p.paid_total)); if (r.method) setMethod(r.method); setNotes(p.notes ?? "");
    setEditId({ id: p.id, number: p.doc_number, date: p.created_at });
    window.scrollTo({ top: 0, behavior: "smooth" });
    toast.message(`Editing ${p.doc_number} — saving will replace the old entry`);
  });
  const openedRef = useRef(false);
  useEffect(() => {
    if (!editDocId || openedRef.current) return;
    openedRef.current = true;
    void run(async () => {
      const { purchase: p } = await getPurchaseItems({ data: { id: editDocId } });
      if (!p) throw new Error("Purchase not found");
      if (p.status === "cancelled" || p.status === "converted") throw new Error(`${p.doc_number} is ${p.status} and cannot be edited`);
      await doEdit(p as unknown as Hist);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editDocId]);
  /** Replaces the old entry after an edit; the new one keeps the old one's date. Returns the date to print. */
  const replaceOld = async (old: { id: string; number: string }, newId: string | undefined, newNumber: string, what: string, cancel: () => Promise<unknown>): Promise<Date> => {
    try {
      await cancel();
      const kept = newId ? await keepPurchaseDate({ data: { id: newId, oldId: old.id } }) : null;
      if (kept?.createdAt) return new Date(kept.createdAt);
    } catch (ce) {
      toast.error(`Saved as ${newNumber}. Please check ${what} ${old.number} in the list: cancel it if it is still there.`);
      console.error("replace after edit failed", ce);
    }
    return new Date();
  };
  const doCancel = async (p: Hist) => {
    const reason = await askReason(`Cancel ${p.doc_number}? Reason (optional):`);
    if (reason === null) return;
    void run(async () => {
      if (p.doc_type === "order") await cancelPurchaseOrder({ data: { id: p.id, reason } });
      else await cancelPurchase({ data: { id: p.id, reason } });
      toast.success(`${p.doc_number} cancelled`); if (editId?.id === p.id) reset(); refreshAll();
    });
  };

  const lockRef = useRef(false);
  const opRef = useRef(newRef());
  const save = async () => {
    const valid = lines.filter((l) => l.name.trim() && num(l.qty) > 0);
    if (!valid.length) return toast.error("Enter at least one item");
    const saveError = purchaseSaveError(docType, activeStore.isAllStores, paidNum, total, !!selectedParty);
    if (saveError) return toast.error(saveError);
    if (lockRef.current) return;
    lockRef.current = true;
    setSaving(true);
    try {
      const offline = !isOnline();
      const itemRows = valid.map((l) => ({ productId: l.productId, name: l.name, unit: l.unit, qty: num(l.qty), rate: num(l.rate), discount: num(l.discount), taxPercent: num(l.tax), batch: l.batch || undefined, expiry: l.expiry || undefined }));

      // Convert an open purchase order into a real purchase (needs internet —
      // it moves stock, posts payment and accounting).
      if (refOrderId && docType === "purchase") {
        if (offline) throw new Error("Converting an order to a purchase needs internet.");
        const resolved = selectedParty
          ? await ensurePurchaseParty({ data: selectedParty.source === "customer" ? { customerId: selectedParty.id } : { supplierId: selectedParty.id } })
          : null;
        const r = await convertPurchaseOrder({ data: {
          orderId: refOrderId, supplierId: resolved?.id, supplierName: resolved?.name,
          paid: paidNum, method, discount: num(discount), freight: num(freight), supplierBillNo: billNo.trim() || undefined, notes: notes || undefined,
          items: itemRows,
        } });
        toast.success(`Purchase saved: ${r.number} — ${rs(r.total)}`);
        const supName = selectedParty?.name ?? resolved?.name;
        pc.afterSave({
          kind: "purchase", title: "Purchase Invoice", number: r.number, date: new Date(),
          party: supName ? { label: "Party", name: supName } : undefined,
          lines: valid.map((l) => ({ name: l.name, unit: l.unit, qty: num(l.qty), rate: num(l.rate), discount: num(l.discount), taxPercent: num(l.tax), total: lineTotal(l) })),
          meta: billNo.trim() ? [["Supplier bill #", billNo.trim()]] : undefined,
          totals: [...(num(discount) ? [{ label: "Discount", value: -num(discount) }] : []), ...(num(freight) ? [{ label: "Bilty / transport", value: num(freight) }] : []), { label: "Grand Total", value: r.total, bold: true }],
          payments: paidNum ? [{ method, amount: paidNum }] : [], paid: paidNum, balance: Math.max(0, r.total - paidNum), notes: notes || undefined,
        }, "purchase");
        reset();
        ["purchases", "suppliers", "customer-balances", "products", "products-lite", "inventory", "store-stock", "stock-ledger"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
        return;
      }

      // Purchase order: rate optional, no stock, no payment, no accounting.
      if (isOrder) {
        if (offline && selectedParty && selectedParty.source === "customer") throw new Error("This party must be synced once online before an offline order. Choose a supplier or connect to internet.");
        const resolved = selectedParty
          ? offline ? { id: selectedParty.id, name: selectedParty.name } : await ensurePurchaseParty({ data: selectedParty.source === "customer" ? { customerId: selectedParty.id } : { supplierId: selectedParty.id } })
          : null;
        const orderData = {
          supplierId: resolved?.id, supplierName: resolved?.name, discount: num(discount), freight: num(freight), supplierBillNo: billNo.trim() || undefined, notes: notes || undefined, clientRef: opRef.current,
          items: itemRows.map((i) => ({ ...i, rate: i.rate || undefined })),
        };
        const out = await runOrQueue<Awaited<ReturnType<typeof savePurchaseOrder>>>("purchaseOrder", orderData as unknown as Record<string, unknown>, { label: "Purchase order" });
        const r = isQueued(out) ? { number: out.number, total: Math.round(total * 100) / 100 } : out;
        if (isQueued(out)) toast.info(`Offline — ${out.number} saved on this device, will sync when internet returns`);
        const docDate = editId ? await replaceOld(editId, isQueued(out) ? undefined : out.id, r.number, "old order", () => cancelPurchaseOrder({ data: { id: editId.id, reason: "Edited — replaced by a new order" } })) : new Date();
        opRef.current = newRef();
        setEditId(undefined);
        toast.success(`Purchase order saved: ${r.number}${r.total ? ` — ${rs(r.total)}` : ""}`);
        const savedId = isQueued(out) ? undefined : (out as { id?: string }).id;
        const orderDoc = {
          kind: "purchase", id: savedId, title: "Purchase Order", number: r.number, date: docDate,
          party: resolved?.name ? { label: "Party", name: resolved.name } : undefined,
          lines: valid.map((l) => ({ name: l.name, unit: l.unit, qty: num(l.qty), rate: num(l.rate), discount: num(l.discount), taxPct: num(l.tax), total: lineTotal(l) })),
          meta: billNo.trim() ? [["Supplier bill #", billNo.trim()]] : undefined,
          totals: [...(num(discount) ? [{ label: "Discount", value: -num(discount) }] : []), ...(num(freight) ? [{ label: "Bilty / transport", value: num(freight) }] : []), { label: "Grand Total", value: r.total, bold: true }],
          payments: [], paid: 0, balance: 0, notes: notes || undefined,
        } as PrintDoc;
        const savedHist = savedId ? ({
          id: savedId, doc_number: r.number, doc_type: "order", status: "open", supplier_id: resolved?.id ?? null, supplier_name: resolved?.name ?? "",
          discount_total: num(discount), freight: num(freight), supplier_bill_no: billNo.trim() || null, notes: notes || null, paid_total: 0, balance: 0, grand_total: r.total, created_at: docDate.toISOString(), ref_purchase_id: null,
        } as unknown as Hist) : null;
        if (onSaved) onSaved(orderDoc); else pc.preview(orderDoc, false, savedHist ? [
          { label: "Edit", icon: <Pencil className="size-4" />, onClick: () => doEdit(savedHist) },
          { label: "Cancel order", icon: <Ban className="size-4" />, danger: true, onClick: () => doCancel(savedHist) },
        ] : undefined);
        reset();
        ["purchases", "suppliers", "customer-balances"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
        return;
      }

      // Edit: save the new entry FIRST, then cancel the old one — a failed save must never delete the original.
      if (offline && editId) throw new Error("Editing a saved purchase needs internet. New purchases can be saved offline.");
      if (offline && selectedParty && selectedParty.source === "customer") throw new Error("This party must be synced once online before an offline purchase. Choose a supplier or connect to internet.");
      const resolved = selectedParty
        ? offline ? { id: selectedParty.id, name: selectedParty.name } : await ensurePurchaseParty({ data: selectedParty.source === "customer" ? { customerId: selectedParty.id } : { supplierId: selectedParty.id } })
        : null;
      const purchaseData = {
        docType, supplierId: resolved?.id, paid: paidNum, method, discount: num(discount), freight: num(freight), supplierBillNo: billNo.trim() || undefined, notes: notes || undefined, refPurchaseId: refId, clientRef: opRef.current,
        items: valid.map((l) => ({ productId: l.productId, name: l.name, unit: l.unit, qty: num(l.qty), rate: num(l.rate), discount: num(l.discount), taxPercent: num(l.tax), batch: l.batch || undefined, expiry: l.expiry || undefined })),
      };
      const out = await runOrQueue<Awaited<ReturnType<typeof savePurchase>>>("purchase", purchaseData as unknown as Record<string, unknown>, { label: docType === "purchase" ? "Purchase" : "Purchase return" });
      const r = isQueued(out) ? { number: out.number, total: Math.round(total * 100) / 100 } : out;
      if (isQueued(out)) toast.info(`Offline — ${out.number} saved on this device, will sync when internet returns`);
      const docDate = editId ? await replaceOld(editId, isQueued(out) ? undefined : out.id, r.number, "old entry", () => cancelPurchase({ data: { id: editId.id, reason: "Edited — replaced by a new entry" } })) : new Date();
      opRef.current = newRef();
      setEditId(undefined);
      toast.success(`${docType === "purchase" ? "Purchase" : "Purchase return"} saved: ${r.number} — ${rs(r.total)}`);
      const supName = selectedParty?.name ?? resolved?.name;
      const printed: PrintDoc = {
        kind: "purchase", title: docType === "purchase" ? "Purchase Invoice" : "Purchase Return", number: r.number, date: docDate,
         party: supName ? { label: "Party", name: supName } : undefined,
        lines: valid.map((l) => ({ name: l.name, unit: l.unit, qty: num(l.qty), rate: num(l.rate), discount: num(l.discount), taxPercent: num(l.tax), total: lineTotal(l) })),
        meta: billNo.trim() ? [["Supplier bill #", billNo.trim()]] : undefined,
        totals: [...(num(discount) ? [{ label: "Discount", value: -num(discount) }] : []), ...(num(freight) ? [{ label: "Bilty / transport", value: num(freight) }] : []), { label: "Grand Total", value: r.total, bold: true }],
        payments: paidNum ? [{ method, amount: paidNum }] : [], paid: paidNum, balance: Math.max(0, r.total - paidNum), notes: notes || undefined,
      };
      if (onSaved) onSaved(printed); else pc.afterSave(printed, "purchase");
      reset();
      ["purchases", "suppliers", "customer-balances", "products", "products-lite"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    } catch (e) { toast.error(e instanceof Error ? e.message : "Purchase could not be saved. Please try again."); } finally { lockRef.current = false; setSaving(false); }
  };

  const onKeys = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void save(); }
  };

  const cell = "h-9 w-full rounded-sm border border-border bg-background px-2 text-sm";
  const head = "text-[11px] font-bold uppercase tracking-wide text-muted-foreground";
  const body = (
      <div className={embedded ? "space-y-3" : "min-h-0 flex-1 space-y-3 overflow-y-auto pb-8 pt-3"} onKeyDown={onKeys}>
        {embedded ? null : <PosSubnav />}
          <section className="rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div className="flex items-center gap-3">
              <p className="text-lg font-bold text-foreground">{isOrder ? "Purchase Order" : docType === "purchase" ? (refOrderId ? "Order → Purchase" : "Purchase") : "Purchase Return"}</p>
              <div className="inline-flex rounded-full border-2 border-primary p-0.5" role="tablist" aria-label="Document type">
                 <button data-pf={pf("purchases", "New purchase")} type="button" role="tab" aria-selected={docType === "purchase"} onClick={() => { if (docType !== "purchase") reset(); }} className={`rounded-full px-4 py-1.5 text-sm font-bold ${docType === "purchase" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>Purchase</button>
                <button data-pf={pf("purchases", "Purchase orders")} type="button" role="tab" aria-selected={docType === "order"} onClick={() => { if (docType !== "order") { reset(); setDocType("order"); } }} className={`rounded-full px-4 py-1.5 text-sm font-bold ${docType === "order" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>Order</button>
                <button data-pf={pf("purchases", "Purchase returns")} type="button" role="tab" aria-selected={docType === "return"} onClick={() => { setDocType("return"); setRefId(undefined); setRefOrderId(undefined); }} className={`rounded-full px-4 py-1.5 text-sm font-bold ${docType === "return" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>Return</button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3"><StoreSwitcher /><div className="text-right text-sm text-muted-foreground">Bill date <b className="text-foreground">{today}</b></div></div>
          </div>

          <div className="flex flex-wrap items-center gap-2 px-4 py-3">
            <div data-pf={pf("purchases", "Supplier search")} className="relative min-w-0 flex-1 sm:min-w-[260px]">
               <input className={posInput} value={partySearch} aria-label="Party" placeholder="Search party by name or phone (optional for cash)" autoComplete="off" onFocus={() => setPartyOpen(true)} onBlur={() => setTimeout(() => setPartyOpen(false), 150)} onChange={(e) => { setPartySearch(e.target.value); setSelectedParty(null); setPartyIndex(0); setPartyOpen(true); }} onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setPartyIndex((i) => Math.max(0, Math.min(i + 1, partyOptions.length - 1))); } else if (e.key === "ArrowUp") { e.preventDefault(); setPartyIndex((i) => Math.max(i - 1, 0)); } else if (e.key === "Enter" && partyOptions[partyIndex]) { e.preventDefault(); pickParty(partyOptions[partyIndex]); } else if (e.key === "Escape") setPartyOpen(false); }} />
              {partyOpen && partyOptions.length > 0 ? <ul ref={partyRef} role="listbox" className="absolute left-0 right-0 top-full z-40 mt-1 max-h-64 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg">{partyOptions.map((p, i) => <li key={`${p.source}-${p.id}`} role="option" aria-selected={partyIndex === i}><button type="button" className={`w-full rounded px-2 py-2 text-left text-sm ${partyIndex === i ? "bg-accent" : "hover:bg-accent"}`} onMouseDown={(e) => { e.preventDefault(); pickParty(p); }}>{p.name}{p.phone ? <span className="ml-2 text-xs text-muted-foreground">{p.phone}</span> : null}</button></li>)}</ul> : null}
            </div>
             {selectedParty ? <Button type="button" size="sm" variant="outline" onClick={() => { setSelectedParty(null); setPartySearch(""); }}>Clear</Button> : null}
             <Button type="button" size="sm" variant="outline" onClick={() => setNp({ name: selectedParty ? "" : partySearch, phone: "", address: "" })}><UserPlus /> Add party</Button>
             <Dialog open={!!np} onOpenChange={(o) => { if (!o) setNp(null); }}>
               <DialogContent className="max-w-md">
                 <DialogHeader><DialogTitle>Add party</DialogTitle></DialogHeader>
                 <div className="space-y-2">
                   <input className={posInput} autoFocus placeholder="Party name *" value={np?.name ?? ""} onChange={(e) => setNp((x) => x && { ...x, name: e.target.value })} />
                   <ContactPickButton className="w-full" onPick={(c) => setNp((x) => x && { ...x, name: c.name || x.name, phone: c.phone })} />
                   <input className={posInput} placeholder="Phone (optional)" inputMode="tel" value={np?.phone ?? ""} onChange={(e) => setNp((x) => x && { ...x, phone: e.target.value.replace(/[^\d+\s-]/g, "") })} />
                   <input className={posInput} placeholder="Address (optional)" value={np?.address ?? ""} onChange={(e) => setNp((x) => x && { ...x, address: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addNewParty(); } }} />
                   <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setNp(null)}>Cancel</Button><Button disabled={npBusy} onClick={() => void addNewParty()}>{npBusy ? "Saving..." : "Save party"}</Button></div>
                 </div>
               </DialogContent>
             </Dialog>
          </div>

          <div className="overflow-x-auto">
            <div className="md:min-w-[900px]">
              <div className={`mhead ${GRID} border-y border-border bg-surface-2 px-2 py-2`}>
                <span className={head}>#</span><span className={head}>Item</span><span className={head}>Qty</span><span className={head}>Unit</span><span className={head}>Price/Unit</span><span className={head}>Disc</span><span className={head}>Tax %</span><span className={`${head} text-right`}>Amount</span><span />
              </div>

              <div className="entry-bar relative px-2 py-2.5"
                onKeyDown={(e) => { if (e.key === "Enter" && !e.ctrlKey && !e.altKey && !e.metaKey && (e.target as HTMLElement).tagName !== "BUTTON") { e.preventDefault(); void confirm(); } else if (e.key === "Escape") clearEntry(); }}>
                <div className={GRID}>
                  <span className="grid size-7 place-items-center rounded-full bg-primary text-primary-foreground"><Zap className="size-4" /></span>
                  <div className="flex min-w-0 items-center gap-1">
                  <input ref={searchRef} className={`${cell} min-w-0 flex-1 font-medium`} value={term} autoFocus aria-label="Search product"
                    onChange={(e) => { setTerm(e.target.value); setStaged(null); setHi(0); }}
                    onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, matches.length - 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); } }}
                    placeholder="Search or scan item" />
                    <ScanButton label="Scan item barcode" size="icon-sm" className="h-9 w-9 shrink-0" onCode={(code) => { const p = findByCode(products, code); if (p) stage(p); else { setTerm(code); setStaged(null); toast.error(`No item with code ${code}`); } }} />
                  </div>
                  <input className={cell} value={sf.qty} inputMode="decimal" aria-label="Qty" placeholder="Qty" onChange={(e) => setSf({ ...sf, qty: e.target.value })} />
                  <UnitSelect value={sf.unit} onChange={(v) => setSf({ ...sf, unit: v })} className={cell} label="Unit" />
                  <input className={cell} value={sf.rate} inputMode="decimal" aria-label="Price/Unit" placeholder="Rate" onChange={(e) => setSf({ ...sf, rate: e.target.value })} />
                  <input className={cell} value={sf.discount} inputMode="decimal" aria-label="Discount" placeholder="Disc" onChange={(e) => setSf({ ...sf, discount: e.target.value })} />
                  <input className={cell} value={sf.tax} inputMode="decimal" aria-label="Tax" placeholder="Tax %" onChange={(e) => setSf({ ...sf, tax: e.target.value })} />
                  <span className="text-right text-sm font-semibold">{rs(stagedAmount)}</span>
                  <Button size="icon-sm" className="entry-add h-11 w-full shrink-0 px-0" onClick={() => void confirm()} disabled={savingNew || !term.trim()} aria-label="Add to bill"><Zap className="size-5" /></Button>
                </div>
                {matches.length ? (
                  <BillingItemList anchor={searchRef} highlighted={hi}>
                    {matches.map((p, i) => (
                      <li key={p.id} role="option" aria-selected={i === hi}>
                        <button type="button" className={`w-full rounded px-2 py-1.5 text-left text-sm hover:bg-accent ${i === hi ? "bg-accent" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={() => stage(p)}>
                          {p.name} <span className="text-xs text-muted-foreground">· stock {p.stock} · buy {p.purchasePrice != null ? rs(p.purchasePrice) : "—"}</span>
                        </button>
                      </li>
                    ))}
                  </BillingItemList>
                ) : null}
                {staged?.isNew ? <p className="ml-9 mt-1 text-xs text-muted-foreground">"{staged.name}" is not in inventory — set qty/rate and press Enter again to save it and add to the bill.</p> : null}
                {staged && !staged.isNew ? <p className="ml-9 mt-1 text-xs text-muted-foreground">Tab to edit fields · Enter to add to bill · Esc to clear</p> : null}
              </div>

              {lines.map((l, i) => (
                <div key={i} className={`${GRID} border-b border-border px-2 py-1.5`}>
                  <span className="text-sm text-muted-foreground">{i + 1}</span>
                  <span className="truncate text-sm font-medium text-foreground">{l.name}</span>
                  <input className={cell} value={l.qty} inputMode="decimal" onChange={(e) => set(i, { qty: e.target.value })} aria-label="Qty" />
                  <UnitSelect value={l.unit} onChange={(v) => set(i, { unit: v })} className={cell} label="Unit" />
                  <input className={cell} value={l.rate} inputMode="decimal" onChange={(e) => set(i, { rate: e.target.value })} aria-label="Price/Unit" />
                  <input className={cell} value={l.discount} inputMode="decimal" onChange={(e) => set(i, { discount: e.target.value })} aria-label="Discount" />
                  <input className={cell} value={l.tax} inputMode="decimal" onChange={(e) => set(i, { tax: e.target.value })} aria-label="Tax" />
                  <span className="text-right text-sm font-semibold">{rs(lineTotal(l))}</span>
                  <Button size="icon-sm" variant="ghost" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label="Remove"><Trash2 /></Button>
                </div>
              ))}

              <div className={`mtotal ${GRID} bg-surface-2 px-2 py-2`}>
                <span />
                <button type="button" className="h-9 w-fit rounded-md border border-primary px-3 text-xs font-bold text-primary" onClick={() => searchRef.current?.focus()}>ADD ROW</button>
                <span className="text-sm font-bold"><span className="sm:hidden">Qty </span>{totalQty}</span><span /><span /><span /><span className="text-xs font-bold text-muted-foreground">TOTAL</span>
                <span className="text-right text-sm font-bold">{rs(subtotal)}</span><span />
              </div>
            </div>
          </div>

          <div className="grid gap-4 p-4 md:grid-cols-2">
            <div className="space-y-2">
              {isOrder ? <p className="rounded-md border border-border bg-surface-2 px-3 py-2 text-xs text-muted-foreground">This is a purchase order — stock, party balance and accounting update only when you convert it into a purchase.</p> : (
                <>
                  <select className={posInput} value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Payment type">{[...PAY_OPTS, "Credit"].map((m) => <option key={m}>{m}</option>)}</select>
                  {isCredit && <p className="text-xs text-muted-foreground">Full amount will be added to the party's balance (payable).</p>}
                </>
              )}
              <input className={posInput} value={billNo} maxLength={60} onChange={(e) => setBillNo(e.target.value)} placeholder="Supplier bill / invoice # (optional)" aria-label="Supplier bill number" />
              <textarea className={`${posInput} min-h-20 py-2`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Description / note" />
            </div>
            <div className="space-y-2 text-sm">
              <label className="flex items-center justify-between gap-3"><span className="text-muted-foreground">Discount (Rs)</span><input className={`${cell} max-w-40 text-right`} value={discount} inputMode="decimal" onChange={(e) => setDiscount(e.target.value)} /></label>
              <label className="flex items-center justify-between gap-3"><span className="text-muted-foreground">Bilty / transport (Rs)</span><input aria-label="Bilty charges" className={`${cell} max-w-40 text-right`} value={freight} inputMode="decimal" onChange={(e) => setFreight(e.target.value)} /></label>
              <div className="flex items-center justify-between border-t border-border pt-2 text-base"><span className="font-bold">Total</span><b className="text-foreground">{rs(total)}</b></div>
              {isOrder ? null : (
                <>
                  <label className="flex items-center justify-between gap-3"><span className="text-muted-foreground">{docType === "purchase" ? "Paid" : "Refunded"}</span><input className={`${cell} max-w-40 text-right`} value={isCredit ? "0" : paid} disabled={isCredit} inputMode="decimal" placeholder={String(total)} onChange={(e) => setPaid(e.target.value)} /></label>
                  <div className="flex items-center justify-between"><span className="text-muted-foreground">Balance</span><b className={total - paidNum > 0 ? "text-destructive" : ""}>{rs(total - paidNum)}</b></div>
                </>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={reset}>Clear</Button>
                <Button size="lg" disabled={saving || !lines.length} onClick={save}><PackagePlus /> {isOrder ? "Save order (no stock)" : refOrderId ? "Convert & save (stock +)" : docType === "purchase" ? "Save (stock +)" : "Save return (stock −)"}</Button>
              </div>
              <p className="text-right text-[11px] text-muted-foreground">Enter: add item · Tab: next field · Esc: clear row · Ctrl+S: save</p>
            </div>
          </div>
        </section>

        <section hidden={!!editDocId} data-pf={pf("purchases", "Purchase history")} className="rounded-xl border border-border bg-card p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold text-foreground">Purchase history</p>
            <DateRangeFilter value={range} onChange={(r) => { setRange(r); setLimit(LIST_FIRST); }} />
          </div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <input className={`${posInput} min-w-0 flex-1 sm:max-w-xs`} value={histParty} onChange={(e) => setHistParty(e.target.value)} placeholder="Search party name or bill no." aria-label="Search history by party" />
            <div className="inline-flex rounded-full border border-border p-0.5" role="tablist" aria-label="History type">
              {([["all", "All"], ["purchase", "Purchase"], ["order", "Order"], ["return", "Return"]] as const).map(([v, label]) => (
                <button key={v} type="button" role="tab" aria-selected={histType === v} onClick={() => setHistType(v)} className={`rounded-full px-3 py-1 text-xs font-bold ${histType === v ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>{label}</button>
              ))}
            </div>
            {histParty || histType !== "all" ? <Button type="button" size="sm" variant="outline" onClick={() => { setHistParty(""); setHistType("all"); }}>Clear</Button> : null}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
               <thead><tr className="text-left text-xs text-muted-foreground"><th>No.</th><th>Type</th><th>Party</th><th>Total</th><th>Paid</th><th>Balance</th><th>Date</th><th /></tr></thead>
              <tbody>
                {histRows.map((p) => (
                  <tr key={p.id} className="border-t border-border" title="Double-click to open and edit"
                    onDoubleClick={(e) => { if (!e.currentTarget.contains(e.target as Node) || (e.target as HTMLElement).closest("button, [role=menu]")) return; if (txRules({ kind: "purchase", id: p.id, number: p.doc_number, docType: p.doc_type, status: p.status }, can, pfOn).edit) void doEdit(p); else void run(async () => pc.preview(await loadDoc(p), true)); }}>
                    <td className="py-1.5 font-semibold">{p.doc_number}</td><td>{p.doc_type === "order" ? (p.status === "converted" ? "Order → Purchase" : "Order") : p.doc_type === "purchase" ? "Purchase" : "Return"}</td><td>{p.supplier_name}</td>
                    <td>{rs(p.grand_total)}</td><td>{rs(p.paid_total)}</td><td>{rs(p.balance)}</td><td className="text-xs">{new Date(p.created_at).toLocaleString("en-PK")}</td>
                    <td className="relative text-right">
                      <button type="button" title="Actions" aria-label={`Actions for ${p.doc_number}`} disabled={busy} onClick={(e) => { setMenuAnchor(e.currentTarget.getBoundingClientRect()); setMenuFor(menuFor === p.id ? null : p.id); }} className="rounded-lg border border-border p-1.5 hover:bg-accent disabled:opacity-50"><MoreVertical className="size-4" /></button>
                      {menuFor === p.id && menuAnchor ? (
                          <AnchoredMenu anchor={menuAnchor} onClose={() => setMenuFor(null)} className="w-52">
                            {([
                              [<ReceiptText key="a" className="size-4" />, "Preview", () => run(async () => pc.preview(await loadDoc(p), true))],
                              [<Printer key="b" className="size-4" />, "Reprint", () => run(async () => { await pc.print(await loadDoc(p), { reprint: true }); })],
                              [<Download key="c" className="size-4" />, "PDF", () => run(async () => { await pc.pdf(await loadDoc(p)); })],
                              [<Share2 key="d" className="size-4" />, "Share", () => doShare(p)],
                              ...(p.doc_type === "order" && p.status !== "open" ? [] : [[<Pencil key="e" className="size-4" />, "Edit", () => doEdit(p)]]),
                              ...(p.doc_type === "purchase" ? [[<Undo2 key="f" className="size-4" />, "Return", () => startReturn(p.id)]] : []),
                              ...(p.doc_type === "order" && p.status === "open" ? [[<ArrowRightLeft key="h" className="size-4" />, "Convert to purchase", () => run(() => startConvert(p))]] : []),
                              ...(p.doc_type === "order" && p.status !== "open" ? [] : [[<Ban key="g" className="size-4" />, "Cancel", () => doCancel(p), true]]),
                            ] as [React.ReactNode, string, () => void, boolean?][]).map(([icon, label, fn, danger]) => (
                              <button key={label} data-pf={MENU_GATES[label]} type="button" onClick={() => { setMenuFor(null); fn(); }} className={`flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-accent ${danger ? "text-destructive" : "text-foreground"}`}>{icon} {label}</button>
                            ))}
                          </AnchoredMenu>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {hist && !histRows.length ? <p className="py-3 text-center text-xs text-muted-foreground">{hist.purchases.length ? "Nothing matches this search / type." : "No purchases yet."}</p> : null}
            {hist?.more && limit < LIST_MAX ? <div className="pt-2 text-center"><Button type="button" size="sm" variant="outline" disabled={histBusy} onClick={() => setLimit((n) => Math.min(LIST_MAX, n + LIST_STEP))}>{histBusy ? "Loading…" : "Show more"}</Button></div> : null}
            {hist?.more && limit >= LIST_MAX ? <p className="pt-2 text-center text-xs text-muted-foreground">Showing the newest {LIST_MAX}. Choose dates to see older records.</p> : null}
          </div>
        </section>
      </div>
  );
  const shareNode = share ? <ShareDialog title={share.title} doc={share.doc} onOpenPdf={() => pc.preview(share.doc, true)} onClose={() => setShare(null)} /> : null;
  if (embedded) return <>{pc.node}{guardNode}{shareNode}{body}</>;
  return (
    <AppShell title="Purchases" subtitle="Stock purchases and party credit" active="/pos" wide>
      {pc.node}
      {guardNode}
      {shareNode}
      {body}
    </AppShell>
  );
}
