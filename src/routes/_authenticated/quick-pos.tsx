import { productHas } from "@/lib/product-search";
import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Keyboard, Printer, ReceiptText, Save, Scale, Search, X, Zap } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { usePlanOn } from "@/components/plan-gate";
import { PosCustomerSearch } from "@/components/pos-customer-search";
import { StoreSwitcher, useActiveStore } from "@/components/store-switcher";
import { usePinPrompt, usePosAccess } from "@/components/pos-access";
import { usePrintCenter } from "@/components/print-center";
import { UnitSelect } from "@/components/unit-select";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { getProducts, type DbProduct } from "@/lib/products.functions";
import { bulkUpdateProducts, listInventory } from "@/lib/inventory.functions";
import { SHELL_UA } from "@/lib/pos-entry";
import { connectScale, scaleSupported, type ScaleReading } from "@/lib/weighing-scale";
import { getMySettings } from "@/lib/settings.functions";
import { listSalesmen } from "@/lib/pos-access.functions";
import { getCustomerBalance, type savePosDoc } from "@/lib/pos.functions";
import { isQueued, runOrQueue } from "@/lib/offline-sync";
import { applyRateMode } from "@/lib/rate-mode";
import { parseWeightBarcode, weightInProductUnit } from "@/lib/weight-barcode";
import { DEFAULT_CREDIT_TAX } from "@/lib/credit-tax";
import { newRef } from "@/lib/pos-errors";
import { customChargesTotal, lineTotal, money, packLabel, receiptText, receiptToDoc, totals, type CartLine, type PayMethod, type PaymentPart, type ReceiptInput } from "@/lib/pos";
import { addQuickLine, modifyDiscount, modifyForm, modifyQuickLine, parseQuickDiscount, parseQuickEntry, quickBillDiscount, quickCharges, quickPayment, quickSaleData, quickSplitPayment, withFreeNotes, withRate, type ModifyForm } from "@/lib/quick-pos";
import type { PrintDoc } from "@/lib/print/render";

export const Route = createFileRoute("/_authenticated/quick-pos")({
  head: () => ({
    meta: [
      { title: "Quick POS — HBPOS" },
      { name: "description", content: "Keyboard-first counter billing: scan, change quantity, take payment and print with shortcut keys." },
      { property: "og:title", content: "Quick POS — HBPOS" },
      { property: "og:description", content: "Scan items and finish a bill with shortcut keys." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: QuickPosPage,
});

type BillAsk = "charges" | "billdisc" | "remarks";
type Ask = { kind: "qty" | "disc" | "price" | "unit" | BillAsk; value: string };
const ASK_TITLE: Record<Ask["kind"], string> = { qty: "Change quantity", disc: "Item discount", price: "Change price", unit: "Change unit", charges: "Additional charges", billdisc: "Bill discount", remarks: "Remarks" };
const BILL_ASK: readonly string[] = ["charges", "billdisc", "remarks"];

const KEYS: [string, string][] = [
  ["Type / scan + Enter", "Add item (3*code adds 3)"],
  ["Enter (empty search) or double-click", "Modify the selected item: quantity, unit, discount, price, free quantity"],
  ["↑ / ↓", "Pick a search result, or move between bill rows"],
  ["+ / −", "One more / one less of the selected row"],
  ["F2", "Change quantity"],
  ["F3", "Item discount (amount or 10%)"],
  ["F4 or Delete", "Remove item"],
  ["F6", "Change unit"],
  ["F7", "Change price"],
  ["F8", "Customer"],
  ["F9", "Next payment mode"],
  ["F10", "Amount received"],
  ["Alt+A", "Additional charges (added to the bill total)"],
  ["Alt+D", "Bill discount (amount or 10%)"],
  ["Alt+K", "Remarks (printed on the bill)"],
  ["Ctrl+M", "Other / credit payments (split the bill over several methods)"],
  ["Ctrl+P", "Save & print bill"],
  ["Ctrl+S", "Save without printing"],
  ["Ctrl+B", "Full breakup"],
  ["Alt+N", "New bill (clear)"],
  ["Alt+R", "Reprint last bill"],
  ["Esc", "Back to item search"],
  ["F1", "This list"],
];

const fieldCls = "h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary";
const actCls = "h-auto min-h-12 min-w-0 flex-col justify-center gap-0.5 whitespace-normal px-2 py-1.5 text-center text-xs font-semibold leading-tight short:min-h-9 short:gap-0 short:px-1 short:py-1 short:text-[11px]";

function QuickPosPage() {
  const qc = useQueryClient();
  const { data: prodData } = useQuery({ queryKey: ["pos-products"], queryFn: () => getProducts({ data: { scope: "pos" } }) });
  const { data: me } = useQuery({ queryKey: ["my-settings"], queryFn: () => getMySettings() });
  const { can, config: posCfg, cfg } = usePosAccess();
  const pc = usePrintCenter();
  const pfOn = usePlanOn();
  const activeStore = useActiveStore();
  const [pinNode, askPin] = usePinPrompt();
  const [unlocked, setUnlocked] = useState(false);
  const [unlockPin, setUnlockPin] = useState(""); // sent with the bill so the database can verify the unlock
  // Salesman on the bill, same rules as the billing page: the admin's switch shows the box; empty = the person saving.
  const { data: salesmen } = useQuery({ queryKey: ["pos-salesmen"], queryFn: () => listSalesmen(), staleTime: 5 * 60_000 });
  const [salesman, setSalesman] = useState("");
  const salesmanShown = !!salesmen?.enabled && salesmen.members.length > 0 && pfOn("access", "Salesman commission");
  // An admin or manager may type a one-bill commission % (empty = the salesman's usual %).
  const customPctShown = salesmanShown && !!salesmen?.canCustom;
  const [customPct, setCustomPct] = useState("");
  const customPctBad = customPct.trim() !== "" && !(/^\d{1,3}(\.\d{1,2})?$/.test(customPct.trim()) && Number(customPct) <= 100);

  const promoOn = pfOn("billing", "Dated promotional sale prices");
  const minSaleOn = pfOn("billing", "Minimum sale price");
  const wholesaleOn = pfOn("billing", "Retail / wholesale rates") && pfOn("billing", "Minimum wholesale quantity");
  const products = useMemo(() => {
    const all = prodData?.products ?? [];
    const st = activeStore.stock;
    const vis = !st || activeStore.commonProducts ? null : new Set(st.visibleNames);
    return all
      .filter((p) => !vis || vis.has(p.name))
      .map((p) => applyRateMode(st && p.name in st.byName ? { ...p, stock: st.byName[p.name] ?? p.stock } : p, { online: false, promo: promoOn }));
  }, [prodData, activeStore.stock, activeStore.commonProducts, promoOn]);

  const [term, setTerm] = useState("");
  const [hi, setHi] = useState(0);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [modify, setModify] = useState<{ key: string; form: ModifyForm; permanent: boolean } | null>(null);
  const [modBusy, setModBusy] = useState(false);
  const [scale, setScale] = useState<{ on: boolean; last?: ScaleReading }>({ on: false });
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [method, setMethod] = useState<PayMethod>("Cash");
  const [received, setReceived] = useState("");
  const [billDisc, setBillDisc] = useState("");
  const [chargesText, setChargesText] = useState("");
  const [remarks, setRemarks] = useState("");
  const [split, setSplit] = useState<PaymentPart[] | null>(null);
  const [splitForm, setSplitForm] = useState<Record<string, string> | null>(null);
  const [saving, setSaving] = useState(false);
  const [breakup, setBreakup] = useState(false);
  const [help, setHelp] = useState(false);
  const [last, setLast] = useState<{ doc: PrintDoc; number: string; change: number } | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const custRef = useRef<HTMLDivElement>(null);
  const recvRef = useRef<HTMLInputElement>(null);
  const rowsRef = useRef<HTMLTableSectionElement>(null);
  const docRef = useRef(newRef());
  const submitLock = useRef(false);
  // While Modify Item is open, a row click's delayed "back to search" must not steal its focus.
  const modOpen = useRef(false);
  const focusSearch = () => requestAnimationFrame(() => { if (!modOpen.current) searchRef.current?.focus(); });

  const methods = (cfg.payMethods.length ? cfg.payMethods : ["Cash"]) as PayMethod[];
  const cfgApplied = useRef(false);
  useEffect(() => {
    if (cfgApplied.current || !posCfg || !Object.keys(posCfg).length) return;
    cfgApplied.current = true;
    setMethod(cfg.defaultPay as PayMethod);
  }, [posCfg, cfg]);
  useEffect(() => { searchRef.current?.focus(); }, []);

  const entry = parseQuickEntry(term);
  const results = useMemo(() => {
    const t = entry.term.toLowerCase();
    if (!t) return [];
    const exact = products.filter((p) => p.barcode?.toLowerCase() === t || p.sku?.toLowerCase() === t);
    const rest = products.filter((p) => !exact.includes(p) && productHas(p, t));
    return [...exact, ...rest].slice(0, 8);
  }, [products, entry.term]);
  useEffect(() => { setHi(0); }, [entry.term]);

  const lineRules = { taxEnabled: cfg.tax.enabled, defaultTaxPct: cfg.tax.defaultPct, taxInclusive: cfg.tax.inclusive, wholesaleOn };
  const add = (p: DbProduct, qty: number) => {
    if (!cfg.inventory.allowFractional && !Number.isInteger(qty)) { toast.error("Decimal quantity not allowed (Settings > Inventory)"); return; }
    const next = addQuickLine(cart, p, qty, lineRules);
    if (!next) { toast.error(`${p.name} has no sale rate`); return; }
    setCart(next.cart);
    setSel(next.key);
    setTerm("");
    if (cfg.inventory.trackStock && cfg.inventory.warnOutOfStock && p.stock != null && p.stock <= 0) toast.warning(`${p.name}: out of stock (${p.stock}) — ${cfg.inventory.allowNegativeStock ? "stock will go negative" : "negative stock is off, so this bill will be refused"}`);
  };

  /** Enter in the search box: scale barcode, exact item code, then the highlighted result. */
  const submitEntry = () => {
    const { qty, term: t } = entry;
    if (!t) return;
    try {
      const measured = parseWeightBarcode(t, pfOn("billing", "Scale barcodes") ? cfg.pos.weightBarcode : { ...cfg.pos.weightBarcode, enabled: false });
      if (measured) {
        const matches = products.filter((p) => p.sku === measured.productCode || p.barcode === measured.productCode);
        const p = matches[0];
        if (!p || matches.length !== 1) throw new Error(matches.length > 1 ? "Scale product code matches multiple products" : `Scale product code ${measured.productCode} is not assigned to a product SKU or barcode`);
        add(p, weightInProductUnit(measured.weight, measured.unit, p.unit));
        return;
      }
      const code = t.toLowerCase();
      const exact = products.filter((p) => p.barcode?.toLowerCase() === code || p.sku?.toLowerCase() === code);
      if (exact.length > 1) throw new Error("Barcode matches multiple products; give each product a unique barcode or SKU");
      const pick = exact[0] ?? results[hi] ?? results[0];
      if (!pick) throw new Error(`No item found for "${t}"`);
      add(pick, qty);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Invalid barcode");
      searchRef.current?.select();
    }
  };

  const line = cart.find((l) => l.key === sel) ?? null;
  const patch = (key: string, v: Partial<CartLine>) => setCart((prev) => prev.map((l) => (l.key === key ? withRate({ ...l, ...v }) : l)));
  const remove = (key: string) => {
    const i = cart.findIndex((l) => l.key === key);
    if (i < 0) return;
    const next = cart.filter((l) => l.key !== key);
    setCart(next);
    setSel(next[Math.min(i, next.length - 1)]?.key ?? null);
  };
  const bump = (by: number) => {
    if (!line) return;
    const q = Math.round((line.qty + by) * 1000) / 1000;
    if (q <= 0) remove(line.key); else patch(line.key, { qty: q });
  };
  const move = (by: number) => {
    if (!cart.length) return;
    const i = cart.findIndex((l) => l.key === sel);
    setSel(cart[Math.max(0, Math.min(cart.length - 1, (i < 0 ? cart.length - 1 : i) + by))]?.key ?? null);
  };
  useEffect(() => { rowsRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [sel]);

  const openBillAsk = async (kind: BillAsk) => {
    if (!cart.length) { toast.info("Add an item first"); return; }
    if (kind === "billdisc") {
      if (!pfOn("billing", "Item / bill discounts")) return;
      if (!can("apply_discount") && !unlocked) {
        const pin = await askPin("Enter manager PIN to change rate/discount (for this bill only).");
        if (!pin) { focusSearch(); return; }
        setUnlocked(true); setUnlockPin(pin);
      }
    }
    if (kind === "charges" && !pfOn("billing", "Custom invoice charges")) return;
    setAsk({ kind, value: kind === "charges" ? chargesText : kind === "billdisc" ? billDisc : remarks });
  };
  const openSplit = () => {
    if (!cart.length) { toast.info("Add an item first"); return; }
    setSplitForm(Object.fromEntries(methods.filter((m) => m !== "Credit").map((m) => [m, String(split?.find((p) => p.method === m)?.amount ?? "")])));
  };
  const openAsk = async (kind: Exclude<Ask["kind"], BillAsk>) => {
    if (!line) { toast.info("Add an item first"); return; }
    const locked = (kind === "price" && !can("edit_price")) || (kind === "disc" && !can("apply_discount"));
    if (kind === "disc" && !pfOn("billing", "Item / bill discounts")) return;
    if (locked && !unlocked) {
      const pin = await askPin("Enter manager PIN to change rate/discount (for this bill only).");
      if (!pin) { focusSearch(); return; }
      setUnlocked(true); setUnlockPin(pin);
    }
    setAsk({ kind, value: kind === "qty" ? String(line.qty) : kind === "disc" ? (line.discount ? String(line.discount) : "") : kind === "price" ? String(line.price) : packLabel(line) });
  };
  const applyAsk = () => {
    if (!ask) return;
    const v = ask.value.trim();
    if (ask.kind === "charges") {
      if (!quickCharges(v)) return toast.error("Enter a valid charges amount");
      setChargesText(Number(v) > 0 ? v : "");
    } else if (ask.kind === "billdisc") {
      if (!quickBillDiscount(v, gross)) return toast.error("Enter a discount amount or a percentage like 10%");
      setBillDisc(v);
    } else if (ask.kind === "remarks") {
      setRemarks(v);
    }
    if (BILL_ASK.includes(ask.kind)) { setAsk(null); focusSearch(); return; }
    if (!line) return;
    if (ask.kind === "qty") {
      const q = Number(v);
      if (!Number.isFinite(q) || q <= 0) return toast.error("Quantity must be greater than 0");
      if (!cfg.inventory.allowFractional && !Number.isInteger(q)) return toast.error("Decimal quantity not allowed (Settings > Inventory)");
      patch(line.key, { qty: q });
    } else if (ask.kind === "disc") {
      const d = parseQuickDiscount(v, line.price * line.qty);
      if (d == null) return toast.error("Enter a discount amount or a percentage like 10%");
      patch(line.key, { discount: d });
    } else if (ask.kind === "price") {
      let p = Number(v);
      if (!Number.isFinite(p) || p < 0) return toast.error("Enter a valid price");
      if (minSaleOn && line.minSalePrice != null && line.minSalePrice > 0 && p < line.minSalePrice) {
        toast.error(`${line.name}: minimum sale price is Rs ${money(line.minSalePrice)}`);
        p = line.minSalePrice;
      }
      patch(line.key, { price: p, priceManual: true });
    } else if (v) {
      setCart((prev) => prev.map((l) => {
        if (l.key !== line.key) return l;
        const { unitOverride: _old, ...rest } = l;
        return v === l.unit ? rest : { ...rest, unitOverride: v };
      }));
    }
    setAsk(null);
    focusSearch();
  };

  // Items total before bill discount and charges; a "10%" bill discount follows it as items change.
  const pre = totals(cart, 0, 0);
  const gross = pre.subtotal + pre.taxTotal;
  const cur = cfg.business.currencySymbol || me?.workspace?.currency || "Rs";
  // Modify Item popup (double-click a row, or Enter on an empty search box).
  const openModify = (key: string) => {
    const l = cart.find((x) => x.key === key);
    if (!l) return;
    setSel(key);
    modOpen.current = true;
    setModify({ key, form: modifyForm(l), permanent: false });
  };
  const closeModify = () => { modOpen.current = false; setModify(null); focusSearch(); };
  const modLine = modify ? cart.find((l) => l.key === modify.key) ?? null : null;
  const setForm = (v: Partial<ModifyForm>) => setModify((m) => (m ? { ...m, form: { ...m.form, ...v } } : m));
  const saveModify = async () => {
    if (!modify || !modLine || modBusy) return;
    const out = modifyQuickLine(modLine, modify.form, { allowFractional: cfg.inventory.allowFractional, minSaleOn, money });
    if ("error" in out) { toast.error(out.error); return; }
    let next = out.line;
    const typedPrice = Number(modify.form.price) !== modLine.price;
    const locked = (typedPrice && !can("edit_price")) || (next.discount !== modLine.discount && !can("apply_discount"));
    if (locked && !unlocked) {
      const pin = await askPin("Enter manager PIN to change rate/discount (for this bill only).");
      if (!pin) return;
      setUnlocked(true); setUnlockPin(pin);
    }
    if (modify.permanent) {
      setModBusy(true);
      try {
        const inv = await qc.fetchQuery({ queryKey: ["inventory"], queryFn: () => listInventory() });
        const item = [...(inv?.products ?? []), ...(inv?.inactive ?? [])].find((x) => x.name.toLowerCase() === modLine.name.toLowerCase());
        if (!item) throw new Error("Item not found in inventory");
        await bulkUpdateProducts({ data: { rows: [{ id: item.id, sale_price: String(next.price) }] } });
        next = { ...next, basePrice: next.price, priceManual: false };
        for (const k of ["inventory", "pos-products", "products", "products-lite", "items-dialog"]) void qc.invalidateQueries({ queryKey: [k] });
        toast.success(`${modLine.name}: sale price is now ${cur} ${money(next.price)}`);
      } catch (e) {
        toast.error(`Item price was not updated permanently: ${e instanceof Error ? e.message : "try again"}`);
        return;
      } finally { setModBusy(false); }
    }
    setCart((prev) => prev.map((l) => (l.key === modify.key ? next : l)));
    closeModify();
  };

  // The scale stays connected while this screen is open; readings fill the quantity of the open popup.
  const scaleStop = useRef<(() => Promise<void>) | null>(null);
  const onWeight = useRef<(r: ScaleReading) => void>(() => {});
  onWeight.current = (r) => {
    setScale({ on: true, last: r });
    if (!modLine) return;
    let q = r.weight;
    try { q = weightInProductUnit(r.weight, r.unit, modify?.form.unit || modLine.unit); } catch { /* not a weight unit: use the number shown on the scale */ }
    if (q > 0) setForm({ qty: String(q) });
  };
  const toggleScale = async () => {
    if (scaleStop.current) { const stop = scaleStop.current; scaleStop.current = null; setScale({ on: false }); await stop(); return; }
    try {
      scaleStop.current = await connectScale((r) => onWeight.current(r), () => { scaleStop.current = null; setScale({ on: false }); toast.error("Weighing scale disconnected"); });
      setScale({ on: true });
      toast.success("Weighing scale connected — put the item on the scale");
    } catch (e) {
      if ((e as { name?: string } | null)?.name !== "NotFoundError") toast.error(e instanceof Error ? e.message : "Could not connect to the weighing scale");
    }
  };
  useEffect(() => () => { void scaleStop.current?.(); }, []);

  const charges = (pfOn("billing", "Custom invoice charges") ? quickCharges(chargesText) : null) ?? [];
  const chargesAmt = customChargesTotal(charges);
  const billDiscount = (pfOn("billing", "Item / bill discounts") ? quickBillDiscount(billDisc, gross) : null) ?? { amount: 0, ui: { billDiscount: "", discType: "amt" as const } };
  const { subtotal, taxTotal, itemDiscount, total } = totals(cart, billDiscount.amount, 0, chargesAmt);
  const qtyTotal = Math.round(cart.reduce((s, l) => s + (l.qty || 0), 0) * 1000) / 1000;
  const splitPay = split ? quickSplitPayment(total, split) : null;
  const pay = splitPay && !("error" in splitPay) ? splitPay : quickPayment(total, received, method);
  const applySplit = () => {
    if (!splitForm) return;
    const parts = Object.entries(splitForm).map(([m, amount]) => ({ method: m as PayMethod, amount }));
    const out = quickSplitPayment(total, parts);
    if ("error" in out) return toast.error(out.error);
    const paidParts = out.payments.filter((p) => p.method !== "Credit");
    setSplit(paidParts.length ? paidParts : null);
    if (!paidParts.length) setMethod("Credit" as PayMethod);
    setReceived("");
    setSplitForm(null);
    focusSearch();
  };
  const phoneDigits = customerPhone.replace(/\D/g, "");
  const { data: balance } = useQuery({
    queryKey: ["pos-balance", phoneDigits],
    queryFn: () => getCustomerBalance({ data: { phone: phoneDigits } }),
    enabled: phoneDigits.length >= 10,
    staleTime: 30_000,
  });

  const reset = () => {
    docRef.current = newRef();
    modOpen.current = false;
    setCart([]); setSel(null); setTerm(""); setReceived(""); setAsk(null); setModify(null); setUnlocked(false); setUnlockPin("");
    setBillDisc(""); setChargesText(""); setRemarks(""); setSplit(null); setSplitForm(null);
    setMethod(cfg.defaultPay as PayMethod);
    setSalesman(""); setCustomPct("");
    if (!cfg.sales.keepCustomerAfterSale) { setCustomerName(""); setCustomerPhone(""); }
    focusSearch();
  };

  const save = async (print: boolean) => {
    if (!cart.length) { toast.info("Add an item first"); return; }
    if (saving || submitLock.current) return;
    if (activeStore.isAllStores) { toast.error("Select a specific store before saving this bill"); return; }
    if (splitPay && "error" in splitPay) { toast.error(`${splitPay.error} — open Other/Credit Payments [Ctrl+M] and correct it`); return; }
    if (pay.credit > 0 && !customerName.trim() && !customerPhone.trim()) {
      toast.error("Enter customer name or phone for credit / outstanding balance");
      custRef.current?.querySelector<HTMLElement>("input")?.focus();
      return;
    }
    if (cart.some((l) => !(l.qty > 0))) { toast.error("Every item's quantity must be greater than 0"); return; }
    if (customPctShown && customPctBad) { toast.error("Custom commission % must be between 0 and 100"); return; }
    if (cfg.sales.confirmBeforeSave && !window.confirm(`Save bill? Total ${cur} ${money(total)}`)) return;
    submitLock.current = true;
    setSaving(true);
    try {
      const ws = me?.workspace;
      const r: ReceiptInput = {
        business: cfg.business.name || ws?.businessName || "HBPOS",
        ...(posCfg.terms ? { terms: posCfg.terms } : {}),
        ...(posCfg.receiptFooter ? { footer: posCfg.receiptFooter } : {}),
        phone: cfg.business.phone || ws?.businessPhone,
        address: cfg.business.address || ws?.businessAddress,
        invoiceNumber: "{{INVOICE}}",
        title: "Invoice",
        date: new Date().toLocaleString("en-PK"),
        ...(customerName.trim() ? { customerName: customerName.trim() } : {}),
        ...(customerPhone.trim() ? { customerPhone: customerPhone.trim() } : {}),
        lines: withFreeNotes(cart),
        billDiscount: billDiscount.amount,
        delivery: 0,
        ...(remarks.trim() ? { notes: remarks.trim() } : {}),
        payMode: pay.methodLabel,
        payments: pay.payments.filter((p) => p.method !== "Credit"),
        paid: pay.paid,
        ...(balance?.found && balance.balance > 0 ? { previousBalance: balance.balance } : {}),
        customFields: charges,
        currency: cur,
      } as ReceiptInput;
      const data = quickSaleData({ cart: withFreeNotes(cart), subtotal, taxTotal, itemDiscount, total, customerName, customerPhone, pay, method, currency: cur, invoiceText: receiptText(r), clientRef: docRef.current, creditTaxName: DEFAULT_CREDIT_TAX.name, ...(r.previousBalance ? { previousBalance: r.previousBalance } : {}), billDiscount, charges, notes: remarks, ...(unlocked && unlockPin ? { managerPin: unlockPin } : {}), ...(salesmanShown && salesman ? { salesmanId: salesman } : {}), ...(customPctShown ? { commissionPct: customPct } : {}) });
      const out = await runOrQueue<Awaited<ReturnType<typeof savePosDoc>>>("posDoc", data as unknown as Record<string, unknown>, { label: "Sale", numberField: "docNumber" });
      const queued = isQueued(out);
      const number = queued ? out.number : out.invoiceNumber;
      const id = queued ? undefined : out.id;
      const duplicate = queued ? false : out.duplicate;
      if (queued) toast.info(`Offline — ${number} saved on this device, will sync when internet returns`);
      const doc = receiptToDoc({ ...r, invoiceNumber: number }, { kind: "pos", ...(id ? { id } : {}), date: new Date() });
      setLast({ doc, number, change: pay.change });
      if (!duplicate) {
        if (print) void pc.print(doc);
        if (cfg.sales.autoPdf) void pc.pdf(doc);
      }
      toast.success(`Sale saved: ${number}${duplicate ? " (already saved)" : ""}${pay.change > 0 ? ` — return change ${cur} ${money(pay.change)}` : ""}`);
      for (const k of ["products", "pos-products", "pos-docs", "pos-sales", "pos-balance", "pos-customers"]) void qc.invalidateQueries({ queryKey: [k] });
      reset();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Unable to save invoice. Please try again.");
    } finally {
      submitLock.current = false;
      setSaving(false);
    }
  };
  const guardNode = useUnsavedGuard(cart.length > 0, () => save(false));

  const nextMethod = () => setMethod((m) => methods[(methods.indexOf(m) + 1) % methods.length] ?? m);
  const reprint = () => { if (last) void pc.print(last.doc, { reprint: true }); else toast.info("No bill saved yet on this screen"); };

  // One keyboard map for the whole screen; kept in a ref so the listener never goes stale.
  const keys = useRef({ openAsk, openBillAsk, openSplit, save, reset, remove, bump, move, nextMethod, reprint, line, ask, breakup, help, term, modify, splitForm });
  keys.current = { openAsk, openBillAsk, openSplit, save, reset, remove, bump, move, nextMethod, reprint, line, ask, breakup, help, term, modify, splitForm };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      const root = rootRef.current;
      if (!root) return;
      // Another popup (print preview, PIN, stores…) owns the keyboard while it is open.
      if ([...document.querySelectorAll('[role="dialog"]')].some((d) => !d.contains(root) && !root.contains(d))) return;
      const act = (fn: () => void) => { e.preventDefault(); e.stopPropagation(); fn(); };
      const key = e.key.toLowerCase();
      if (k.modify) {
        // The manager PIN prompt on top of the popup keeps its own keys.
        if (e.key === "Escape" && !document.querySelector('[role="dialog"][aria-label="Manager PIN"]')) act(() => { modOpen.current = false; setModify(null); focusSearch(); });
        else if (/^F\d+$/.test(e.key)) e.preventDefault();
        return;
      }
      if (k.ask || k.breakup || k.help || k.splitForm) {
        if (e.key === "Escape") act(() => { setAsk(null); setBreakup(false); setHelp(false); setSplitForm(null); focusSearch(); });
        else if (/^F\d+$/.test(e.key) && e.key !== "F1") e.preventDefault();
        else if (e.key === "F1") act(() => setHelp(false));
        return;
      }
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.key === "F1") return act(() => setHelp(true));
      if (e.key === "F2") return act(() => void k.openAsk("qty"));
      if (e.key === "F3") return act(() => void k.openAsk("disc"));
      if (e.key === "F4") return act(() => { if (k.line) k.remove(k.line.key); });
      if (e.key === "F6") return act(() => void k.openAsk("unit"));
      if (e.key === "F7") return act(() => void k.openAsk("price"));
      if (e.key === "F8") return act(() => custRef.current?.querySelector<HTMLElement>("input")?.focus());
      if (e.key === "F9") return act(() => k.nextMethod());
      if (e.key === "F10") return act(() => { recvRef.current?.focus(); recvRef.current?.select(); });
      if (ctrl && !e.altKey && key === "p") return act(() => void k.save(true));
      if (ctrl && !e.altKey && key === "s") return act(() => void k.save(false));
      if (ctrl && !e.altKey && key === "b") return act(() => setBreakup(true));
      if (ctrl && !e.altKey && key === "m") return act(() => k.openSplit());
      if (e.altKey && !ctrl && key === "a") return act(() => void k.openBillAsk("charges"));
      if (e.altKey && !ctrl && key === "d") return act(() => void k.openBillAsk("billdisc"));
      if (e.altKey && !ctrl && key === "k") return act(() => void k.openBillAsk("remarks"));
      if (e.altKey && !ctrl && key === "n") return act(() => k.reset());
      if (e.altKey && !ctrl && key === "r") return act(() => k.reprint());
      const el = e.target as HTMLElement | null;
      const inSearch = el === searchRef.current;
      const inField = !!el && !inSearch && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");
      if (e.key === "Escape" && (inField || k.term)) return act(() => { setTerm(""); focusSearch(); });
      if (inField || ctrl || e.altKey) return;
      // With an empty search box the arrow, +, − and Delete keys work on the bill rows.
      if (!k.term.trim()) {
        if (e.key === "ArrowDown") return act(() => k.move(1));
        if (e.key === "ArrowUp") return act(() => k.move(-1));
        if (e.key === "+" || e.key === "=") return act(() => k.bump(1));
        if (e.key === "-") return act(() => k.bump(-1));
        if (e.key === "Delete") return act(() => { if (k.line) k.remove(k.line.key); });
      }
      // Typing or scanning anywhere on the screen lands in the item search.
      if (!inSearch && e.key.length === 1) searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Staff feature access: the admin can switch this screen off per user.
  if (!can("quick_pos") || !can("create_sale")) {
    return (
      <AppShell title="Quick POS" subtitle="Scan, pay and print with shortcut keys" active="/pos" wide>
        <div className="mx-auto mt-10 max-w-md rounded-xl border border-border bg-card p-6 text-center">
          <h2 className="font-display text-base font-bold text-foreground">Quick POS is switched off for you</h2>
          <p className="mt-1 text-sm text-muted-foreground">Ask your admin to turn on "Quick POS screen" in Feature access.</p>
        </div>
      </AppShell>
    );
  }
  const canDisc = pfOn("billing", "Item / bill discounts");
  const canCharges = pfOn("billing", "Custom invoice charges");
  const setLabel = (text: string, on: boolean) => <span>{text}{on ? <span className="ml-1 inline-block size-1.5 rounded-full bg-primary align-middle" aria-label="set" /> : null}</span>;
  return (
    <AppShell title="Quick POS" subtitle="Scan, pay and print with shortcut keys" active="/pos" wide>
      <div ref={rootRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-4 pt-3 md:overflow-hidden short:gap-2 short:pb-2 short:pt-2">
        {pinNode}
        {pc.node}
        {guardNode}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h1 className="flex items-center gap-2 font-display text-lg font-bold text-foreground"><Zap className="size-5 text-primary" /> Quick POS</h1>
          <div className="flex flex-wrap items-center gap-2">
            <StoreSwitcher />
            <Button size="sm" variant="outline" onClick={() => setHelp(true)}><Keyboard /> Shortcuts [F1]</Button>
            <Button size="sm" variant="secondary" onClick={reset}>New Bill [Alt+N]</Button>
          </div>
        </div>

        <div className="grid shrink-0 gap-3 md:min-h-0 md:flex-1 md:shrink md:grid-cols-[minmax(0,1fr)_17rem] md:grid-rows-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem] short:gap-2">
          <section className="flex min-h-[22rem] min-w-0 flex-col md:min-h-0 border border-border bg-card" aria-label="Bill items">
            <div className="entry-bar relative p-2">
              <label className="sr-only" htmlFor="quick-pos-search">Scan or search item</label>
              <Search className="pointer-events-none absolute left-5 top-1/2 size-5 -translate-y-1/2 text-primary" />
              <input
                id="quick-pos-search" ref={searchRef} value={term} autoComplete="off" role="combobox" aria-expanded={results.length > 0} aria-controls="quick-pos-results"
                onChange={(e) => setTerm(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); if (!term.trim() && line) openModify(line.key); else submitEntry(); }
                  else if (results.length && e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(results.length - 1, h + 1)); }
                  else if (results.length && e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
                }}
                placeholder="Scan or search by item code or item name — Enter adds"
                className="h-12 w-full rounded-lg border-2 border-primary/50 bg-background pl-10 pr-3 text-base font-medium text-foreground outline-none focus:border-primary"
              />
              {results.length ? (
                <ul id="quick-pos-results" role="listbox" aria-label="Matching items" className="absolute inset-x-2 top-full z-30 mt-1 max-h-80 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg">
                  {results.map((p, i) => (
                    <li key={p.name} role="option" aria-selected={i === hi} onMouseDown={(e) => { e.preventDefault(); add(p, entry.qty); focusSearch(); }}
                      className={`grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-md px-3 py-2 text-sm ${i === hi ? "bg-primary/15 text-foreground" : "text-foreground hover:bg-muted"}`}>
                      <span className="min-w-0"><span className="block truncate font-semibold">{p.name}</span><span className="block truncate text-xs text-muted-foreground">{p.sku || p.barcode || "No code"}{p.stock != null ? ` · Stock ${p.stock}` : ""}</span></span>
                      <span className="shrink-0 font-semibold tabular-nums">{p.sale != null ? `${cur} ${money(p.sale)}` : "No rate"}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <div className="min-h-40 flex-1 overflow-auto md:min-h-16">
              <table className="w-full min-w-[34rem] border-collapse text-sm">
                <thead className="sticky top-0 z-10 whitespace-nowrap bg-muted text-left text-xs font-bold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="w-10 px-2 py-2.5">#</th>
                    <th className="px-2 py-2.5">Item code</th>
                    <th className="px-2 py-2.5">Item name</th>
                    <th className="px-2 py-2.5 text-right">Qty</th>
                    <th className="px-2 py-2.5">Unit</th>
                    <th className="px-2 py-2.5 text-right">Price</th>
                    <th className="px-2 py-2.5 text-right">Discount</th>
                    <th className="px-2 py-2.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody ref={rowsRef}>
                  {cart.map((l, i) => (
                    <tr key={l.key} aria-selected={l.key === sel} onClick={() => { setSel(l.key); focusSearch(); }} onDoubleClick={() => openModify(l.key)} title="Double-click to modify this item"
                      className={`cursor-pointer border-b border-border ${l.key === sel ? "bg-primary/15 font-semibold text-foreground outline-2 -outline-offset-2 outline-primary" : "text-foreground hover:bg-muted/60"}`}>
                      <td className="px-2 py-2.5 tabular-nums text-muted-foreground">{i + 1}</td>
                      <td className="px-2 py-2.5 tabular-nums">{l.sku || l.barcode || "—"}</td>
                      <td className="px-2 py-2.5">{l.name}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{l.qty}{l.freeQty ? <span className="block text-xs font-normal text-muted-foreground">+{l.freeQty} free</span> : null}</td>
                      <td className="px-2 py-2.5">{packLabel(l)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{money(l.price)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{l.discount ? money(l.discount) : "—"}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{money(lineTotal(l))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!cart.length ? <p className="px-4 py-10 text-center text-sm text-muted-foreground">Scan a barcode or type an item name, then press Enter. Type 3*code to add 3 at once. Double-click an item to modify it.</p> : null}
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-border p-2 sm:grid-cols-4">
              <Button variant="secondary" className={actCls} disabled={!line} onClick={() => void openAsk("qty")}><span>Change Quantity</span><span className="font-mono text-[11px] opacity-80">[F2]</span></Button>
              {canDisc ? <Button variant="secondary" className={actCls} disabled={!line} onClick={() => void openAsk("disc")}><span>Item Discount</span><span className="font-mono text-[11px] opacity-80">[F3]</span></Button> : null}
              <Button variant="secondary" className={actCls} disabled={!line} onClick={() => { if (line) remove(line.key); focusSearch(); }}><span>Remove Item</span><span className="font-mono text-[11px] opacity-80">[F4]</span></Button>
              <Button variant="secondary" className={actCls} disabled={!line} onClick={() => void openAsk("unit")}><span>Change Unit</span><span className="font-mono text-[11px] opacity-80">[F6]</span></Button>
              <Button variant="secondary" className={actCls} disabled={!line} onClick={() => void openAsk("price")}><span>Change Price</span><span className="font-mono text-[11px] opacity-80">[F7]</span></Button>
              {canCharges ? <Button variant="outline" className={actCls} disabled={!cart.length} onClick={() => void openBillAsk("charges")}>{setLabel("Additional Charges", chargesAmt > 0)}<span className="font-mono text-[11px] opacity-80">[Alt+A]</span></Button> : null}
              {canDisc ? <Button variant="outline" className={actCls} disabled={!cart.length} onClick={() => void openBillAsk("billdisc")}>{setLabel("Bill Discount", billDiscount.amount > 0)}<span className="font-mono text-[11px] opacity-80">[Alt+D]</span></Button> : null}
              <Button variant="outline" className={actCls} disabled={!cart.length} onClick={() => void openBillAsk("remarks")}>{setLabel("Remarks", !!remarks.trim())}<span className="font-mono text-[11px] opacity-80">[Alt+K]</span></Button>
            </div>
          </section>

          <aside className="flex min-w-0 flex-col gap-2 md:min-h-0" aria-label="Payment">
            <div className="flex min-w-0 flex-col gap-2 md:min-h-0 md:flex-1 md:overflow-y-auto">
            <div className="space-y-2 border border-border bg-card p-2.5">
              <p className="flex items-center justify-between text-xs text-muted-foreground"><span className="font-semibold uppercase tracking-wide">Customer [F8]</span><span>{new Date().toLocaleDateString("en-GB")}</span></p>
              <div ref={custRef} className="grid grid-cols-2 gap-2">
                <PosCustomerSearch field="name" value={customerName} onChange={setCustomerName} onPick={(c) => { setCustomerName(c.name ?? ""); setCustomerPhone(c.phone ?? ""); }} placeholder="Customer name (optional)" className={fieldCls} />
                <PosCustomerSearch field="phone" value={customerPhone} onChange={setCustomerPhone} onPick={(c) => { setCustomerName(c.name ?? ""); setCustomerPhone(c.phone ?? ""); }} placeholder="Phone number" className={fieldCls} />
              </div>
              {balance?.found && balance.balance > 0 ? <p className="text-xs text-muted-foreground">Previous balance: <span className="font-semibold text-foreground">{cur} {money(balance.balance)}</span></p> : null}
              {salesmanShown ? (
                <div className={`grid gap-2 ${customPctShown ? "grid-cols-[minmax(0,1fr)_5.5rem]" : ""}`}>
                  <label className="min-w-0 space-y-1 text-xs font-semibold text-muted-foreground" title="Who made this sale — their commission is counted on this bill's profit">Salesman
                    <select aria-label="Salesman" className={fieldCls} value={salesman || salesmen?.me || ""} onChange={(e) => { setSalesman(e.target.value); focusSearch(); }}>
                      {salesmen?.members.map((m) => <option key={m.id} value={m.id}>{m.name}{m.id === salesmen.me ? " (me)" : ""}</option>)}
                    </select>
                  </label>
                  {customPctShown ? (
                    <label className="min-w-0 space-y-1 text-xs font-semibold text-muted-foreground" title="Custom commission % for this bill only. Leave empty to use the salesman's usual percentage.">Custom %
                      <input aria-label="Custom commission percent for this bill" inputMode="decimal" maxLength={6} placeholder="Auto" value={customPct} aria-invalid={customPctBad}
                        onChange={(e) => setCustomPct(e.target.value.replace(/[^0-9.]/g, ""))} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); focusSearch(); } }}
                        className={`${fieldCls} text-right tabular-nums ${customPctBad ? "border-destructive" : ""}`} />
                    </label>
                  ) : null}
                </div>
              ) : null}
            </div>

            <button type="button" onClick={() => setBreakup(true)} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border border-border bg-card p-2.5 text-left lg:grid-cols-[auto_minmax(0,1fr)_auto]">
              <span className="grid size-11 place-items-center rounded-full bg-primary/15 text-primary max-lg:hidden"><ReceiptText className="size-5" /></span>
              <span className="min-w-0">
                <span className="block break-words font-display text-lg font-bold leading-tight text-foreground lg:text-xl" aria-live="polite">Total {cur} {money(total)}</span>
                <span className="block text-xs text-muted-foreground">Items: {cart.length}, Quantity: {qtyTotal}</span>
              </span>
              <span className="text-right text-xs font-semibold text-primary">Full Breakup<br />[Ctrl+B]</span>
            </button>

            <div className="space-y-2 border border-border bg-card p-2.5">
              <div className="grid grid-cols-2 gap-2">
                <label className="min-w-0 space-y-1 text-xs font-semibold text-muted-foreground">Payment Mode [F9]
                  <select value={method} onChange={(e) => { setSplit(null); setMethod(e.target.value as PayMethod); }} className={fieldCls} aria-label="Payment mode">
                    {methods.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </label>
                <label className="min-w-0 space-y-1 text-xs font-semibold text-muted-foreground">Amount Received [F10]
                  <input ref={recvRef} value={method === "Credit" ? "" : received} disabled={method === "Credit"} inputMode="decimal" onChange={(e) => { setSplit(null); setReceived(e.target.value.replace(/[^\d.]/g, "")); }}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); focusSearch(); } }}
                    placeholder={split ? money(pay.paid) : method === "Credit" ? "On credit" : money(total)} className={`${fieldCls} text-right font-semibold tabular-nums`} aria-label="Amount received" />
                </label>
              </div>
              <p className="text-xs text-muted-foreground md:[@media(max-height:760px)]:hidden">{method === "Credit" ? "The whole bill goes on the customer's credit." : "Leave empty when the customer pays the exact total."}</p>
              {split ? <p className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-xs text-foreground"><span className="min-w-0 break-words">Split: <span className="font-semibold">{split.map((p) => `${p.method} ${money(p.amount)}`).join(", ")}</span></span><button type="button" className="shrink-0 font-semibold text-primary hover:underline" onClick={() => { setSplit(null); focusSearch(); }}>Clear</button></p> : null}
              {splitPay && "error" in splitPay ? <p className="text-xs font-semibold text-destructive">{splitPay.error}</p> : null}
              {pay.credit > 0 ? <p className="flex items-center justify-between text-sm font-semibold text-foreground"><span>On credit:</span><span className="tabular-nums">{cur} {money(pay.credit)}</span></p> : null}
              <p className="flex items-center justify-between border-t border-border pt-2 font-display text-lg font-bold text-foreground"><span>Change to Return:</span><span className="tabular-nums">{cur} {money(pay.change)}</span></p>
            </div>

            </div>

            <div className="mt-auto shrink-0 space-y-2">
              {last ? <p className="flex items-center justify-between gap-2 border border-border bg-card px-3 py-2 text-xs text-muted-foreground"><span className="min-w-0 truncate">Last: <span className="font-semibold text-foreground">{last.number}</span>{last.change > 0 ? ` · change ${cur} ${money(last.change)}` : ""}</span><Button size="sm" variant="ghost" onClick={reprint}><Printer /> Reprint [Alt+R]</Button></p> : null}
              <Button className="entry-add h-12 w-full text-base font-bold short:h-10 short:text-sm" disabled={saving || !cart.length} onClick={() => void save(true)}><Printer /> {saving ? "Saving…" : "Save & Print Bill [Ctrl+P]"}</Button>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="secondary" className={actCls} disabled={saving || !cart.length} onClick={() => void save(false)}><span>Save without print</span><span className="font-mono text-[11px] opacity-80">[Ctrl+S]</span></Button>
                <Button variant="outline" className={actCls} disabled={saving || !cart.length} onClick={openSplit}>{setLabel("Other/Credit Payments", !!split)}<span className="font-mono text-[11px] opacity-80">[Ctrl+M]</span></Button>
              </div>
            </div>
          </aside>
        </div>

        {ask && (line || BILL_ASK.includes(ask.kind)) ? (
          <div className="app-popup fixed inset-0 z-50 grid place-items-center bg-foreground/40 p-4" role="dialog" aria-modal="true" aria-label={ASK_TITLE[ask.kind]} onClick={() => { setAsk(null); focusSearch(); }}>
            <div className="w-full max-w-xs space-y-3 rounded-xl border border-border bg-card p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
              <p className="font-bold text-foreground">{ASK_TITLE[ask.kind]}</p>
              <p className="truncate text-xs text-muted-foreground">{ask.kind === "charges" ? "Added to the bill total and printed on the bill" : ask.kind === "billdisc" ? `Taken off the items total ${cur} ${money(gross)}` : ask.kind === "remarks" ? "Printed on the bill" : line?.name}</p>
              {ask.kind === "unit"
                ? <span onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyAsk(); } }}><UnitSelect value={ask.value} onChange={(v) => setAsk({ kind: "unit", value: v })} className={fieldCls} /></span>
                : <input autoFocus value={ask.value} inputMode={ask.kind === "remarks" || ask.kind === "disc" || ask.kind === "billdisc" ? "text" : "decimal"} maxLength={ask.kind === "remarks" ? 300 : 20} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setAsk({ kind: ask.kind, value: e.target.value })}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyAsk(); } }}
                    placeholder={ask.kind === "disc" || ask.kind === "billdisc" ? "Amount or 10%" : ask.kind === "charges" ? "Amount" : ask.kind === "remarks" ? "Note for this bill" : ""} aria-label={ASK_TITLE[ask.kind]} className={ask.kind === "remarks" ? fieldCls : `${fieldCls} text-center text-lg font-semibold tabular-nums`} />}
              <div className="flex gap-2"><Button className="flex-1" onClick={applyAsk}>OK [Enter]</Button><Button variant="ghost" onClick={() => { setAsk(null); focusSearch(); }}>Cancel [Esc]</Button></div>
            </div>
          </div>
        ) : null}

        {modify && modLine ? (() => {
          const f = modify.form;
          const gross = (Number(f.price) || 0) * (Number(f.qty) || 0);
          const amt = modifyDiscount(f, gross);
          const pctShown = f.discBy === "pct" ? f.disc : amt && gross > 0 ? String(Math.round((amt / gross) * 10000) / 100) : "";
          const amtShown = f.discBy === "amt" ? f.disc : amt ? String(amt) : "";
          const num = (v: string) => v.replace(/[^\d.]/g, "");
          const lbl = "block min-w-0 space-y-1 text-xs font-semibold text-muted-foreground";
          const showScale = scaleSupported() && !SHELL_UA.test(navigator.userAgent);
          return (
            <div className="app-popup fixed inset-0 z-40 grid place-items-center bg-foreground/40 p-4" role="dialog" aria-modal="true" aria-label="Modify Item" onClick={closeModify}>
              <form className="max-h-full w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-card shadow-xl" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); void saveModify(); }}>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border px-5 py-4">
                  <h2 className="truncate font-display text-xl font-bold text-foreground">Modify Item</h2>
                  <div className="flex shrink-0 items-center gap-3">
                    {showScale ? (
                      <button type="button" onClick={() => void toggleScale()} className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline max-sm:hidden">
                        <Scale className="size-4" />
                        {scale.on ? `Scale connected${scale.last ? ` · ${scale.last.weight} ${scale.last.unit}` : ""} — Disconnect` : "Connect Weighing Scale"}
                        {scale.on ? null : <ChevronRight className="size-4" />}
                      </button>
                    ) : null}
                    <button type="button" onClick={closeModify} aria-label="Close" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><span className="grid size-7 place-items-center rounded-full bg-muted"><X className="size-4" /></span>[Esc]</button>
                  </div>
                </div>
                <div className="space-y-4 px-5 py-4">
                  <p className="text-sm text-muted-foreground">Item Name: <span className="ml-1 text-base font-bold text-foreground">{modLine.name}</span></p>
                  <p className="text-sm text-muted-foreground">Price/Unit: <span className="ml-1 text-base font-bold tabular-nums text-foreground">{cur} {money(modLine.price)}</span></p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="grid grid-cols-2 gap-3">
                      <label className={lbl}>Quantity
                        <input autoFocus value={f.qty} inputMode="decimal" onFocus={(e) => e.currentTarget.select()} onChange={(e) => setForm({ qty: num(e.target.value) })} className={`${fieldCls} font-semibold tabular-nums`} />
                      </label>
                      <label className={lbl}>Unit
                        <UnitSelect value={f.unit} onChange={(v) => setForm({ unit: v })} className={fieldCls} />
                      </label>
                    </div>
                    {canDisc ? (
                      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2">
                        <label className={lbl}>Discount in %
                          <span className="relative block"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
                            <input value={pctShown} inputMode="decimal" placeholder="Discount in %" onFocus={(e) => e.currentTarget.select()} onChange={(e) => setForm({ discBy: "pct", disc: num(e.target.value) })} className={`${fieldCls} pl-8 tabular-nums`} /></span>
                        </label>
                        <span className="pb-3 text-xs font-bold text-muted-foreground">OR</span>
                        <label className={lbl}>Discount in {cur}
                          <span className="relative block"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{cur}</span>
                            <input value={amtShown} inputMode="decimal" placeholder="Amount" onFocus={(e) => e.currentTarget.select()} onChange={(e) => setForm({ discBy: "amt", disc: num(e.target.value) })} className={`${fieldCls} pl-10 tabular-nums`} /></span>
                        </label>
                      </div>
                    ) : null}
                    <label className={lbl}>New Price/Unit
                      <span className="relative block"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{cur}</span>
                        <input value={f.price} inputMode="decimal" onFocus={(e) => e.currentTarget.select()} onChange={(e) => setForm({ price: num(e.target.value) })} className={`${fieldCls} pl-10 font-semibold tabular-nums`} /></span>
                    </label>
                    <label className={lbl}>Free Quantity
                      <input value={f.freeQty} inputMode="decimal" onFocus={(e) => e.currentTarget.select()} onChange={(e) => setForm({ freeQty: num(e.target.value) })} className={`${fieldCls} tabular-nums`} />
                    </label>
                  </div>
                  <label className="flex w-fit cursor-pointer items-center gap-3 text-sm text-muted-foreground">
                    <input type="checkbox" checked={modify.permanent} onChange={(e) => setModify((m) => (m ? { ...m, permanent: e.target.checked } : m))} className="size-5 accent-primary" />
                    Update Item Price Permanently
                  </label>
                  <p className="flex items-center justify-between border-t border-border pt-3 text-sm text-muted-foreground"><span>Item amount</span><span className="font-display text-lg font-bold tabular-nums text-foreground">{cur} {money(Math.max(0, gross - (amt ?? 0)))}</span></p>
                  <div className="grid grid-cols-2 gap-3">
                    <Button type="submit" className="h-12 text-base font-bold" disabled={modBusy}>{modBusy ? "Saving…" : "Save [Enter]"}</Button>
                    <Button type="button" variant="outline" className="h-12 text-base" onClick={closeModify}>Cancel</Button>
                  </div>
                </div>
              </form>
            </div>
          );
        })() : null}

        {splitForm ? (() => {
          const typed = Object.values(splitForm).reduce((sum, v) => sum + (Number(v) > 0 ? Number(v) : 0), 0);
          const left = Math.round((total - typed) * 100) / 100;
          return (
            <div className="app-popup fixed inset-0 z-50 grid place-items-center bg-foreground/40 p-4" role="dialog" aria-modal="true" aria-label="Other / credit payments" onClick={() => { setSplitForm(null); focusSearch(); }}>
              <form className="max-h-full w-full max-w-sm space-y-3 overflow-y-auto rounded-xl border border-border bg-card p-4 shadow-xl" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); applySplit(); }}>
                <p className="font-bold text-foreground">Other / credit payments</p>
                <p className="flex items-center justify-between text-sm text-muted-foreground"><span>Bill total</span><span className="font-semibold tabular-nums text-foreground">{cur} {money(total)}</span></p>
                {Object.keys(splitForm).map((m, i) => (
                  <label key={m} className="grid grid-cols-[minmax(0,1fr)_9rem] items-center gap-3 text-sm font-semibold text-foreground">{m}
                    <input autoFocus={i === 0} value={splitForm[m] ?? ""} inputMode="decimal" placeholder="0" onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setSplitForm((f) => (f ? { ...f, [m]: e.target.value.replace(/[^\d.]/g, "") } : f))} className={`${fieldCls} text-right font-semibold tabular-nums`} />
                  </label>
                ))}
                <p className={`flex items-center justify-between border-t border-border pt-3 text-sm font-semibold ${left < 0 ? "text-destructive" : "text-foreground"}`}><span>{left < 0 ? "More than the bill by" : "Goes on credit"}</span><span className="tabular-nums">{cur} {money(Math.abs(left))}</span></p>
                <p className="text-xs text-muted-foreground">Leave every box empty to put the whole bill on credit. Credit needs the customer name or phone.</p>
                <div className="flex gap-2"><Button type="submit" className="flex-1">OK [Enter]</Button><Button type="button" variant="ghost" onClick={() => { setSplitForm(null); focusSearch(); }}>Cancel [Esc]</Button></div>
              </form>
            </div>
          );
        })() : null}

        {breakup ? (
          <div className="app-popup fixed inset-0 z-50 grid place-items-center bg-foreground/40 p-4" role="dialog" aria-modal="true" aria-label="Full breakup" onClick={() => { setBreakup(false); focusSearch(); }}>
            <div className="w-full max-w-sm space-y-2 rounded-xl border border-border bg-card p-4 text-sm shadow-xl" onClick={(e) => e.stopPropagation()}>
              <p className="font-bold text-foreground">Full breakup</p>
              {([["Items", String(cart.length)], ["Total quantity", String(qtyTotal)], ["Subtotal", `${cur} ${money(subtotal)}`], ["Item discounts", `${cur} ${money(itemDiscount)}`], ["Tax", `${cur} ${money(taxTotal)}`], ["Bill discount", `${cur} ${money(billDiscount.amount)}`], ["Additional charges", `${cur} ${money(chargesAmt)}`], ["Total", `${cur} ${money(total)}`], ["Received", `${cur} ${money(pay.paid)}`], ["On credit", `${cur} ${money(pay.credit)}`], ["Change to return", `${cur} ${money(pay.change)}`]] as [string, string][]).map(([a, b]) => (
                <p key={a} className={`flex items-center justify-between gap-3 ${a === "Total" ? "border-y border-border py-2 text-base font-bold text-foreground" : "text-muted-foreground"}`}><span>{a}</span><span className="tabular-nums text-foreground">{b}</span></p>
              ))}
              <Button autoFocus variant="outline" className="w-full" onClick={() => { setBreakup(false); focusSearch(); }}>Close [Esc]</Button>
            </div>
          </div>
        ) : null}

        {help ? (
          <div className="app-popup fixed inset-0 z-50 grid place-items-center bg-foreground/40 p-4" role="dialog" aria-modal="true" aria-label="Quick POS shortcut keys" onClick={() => { setHelp(false); focusSearch(); }}>
            <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-xl border border-border bg-card p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
              <div className="mb-3 flex items-center justify-between"><p className="font-bold text-foreground">Quick POS shortcut keys</p><Button autoFocus size="sm" variant="outline" onClick={() => { setHelp(false); focusSearch(); }}>Close [Esc]</Button></div>
              <ul className="space-y-1.5">
                {KEYS.map(([k, d]) => (
                  <li key={k} className="flex items-center justify-between gap-3 text-sm"><span className="text-muted-foreground">{d}</span><kbd className="whitespace-nowrap rounded border border-border bg-muted px-2 py-0.5 font-mono text-xs text-foreground">{k}</kbd></li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}
