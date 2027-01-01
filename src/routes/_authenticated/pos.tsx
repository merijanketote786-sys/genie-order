import { matchParts, productHas, searchProducts } from "@/lib/product-search";
import { usePlanOn } from "@/components/plan-gate";
import { pf } from "@/lib/plan-gate";
import { ContactPickButton } from "@/components/contact-pick-button";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { parseWeightBarcode, weightInProductUnit } from "@/lib/weight-barcode";
import { billDiscountAmount, productTaxPercent } from "@/lib/pos-tax";
import { creditTaxBreakdown, creditTaxSettings, DEFAULT_CREDIT_TAX } from "@/lib/credit-tax";
import { ProductEditDialog } from "@/components/product-edit-dialog";
import { PosTabs } from "@/components/pos-tabs";
import { PosCustomerSearch } from "@/components/pos-customer-search";
import { WaTemplateButton } from "@/components/wa-template-button";
import { WhatsAppSendDialog } from "@/components/whatsapp-send";
import { ShippingCalcButton } from "@/components/shipping-calc-button";
import { PosSubnav } from "@/components/pos-subnav";
import { CustomerPasteBox } from "@/components/customer-paste-box";
import { ItemsPasteBox } from "@/components/items-paste-box";
import { toChallan } from "@/lib/print/do";
import { estimateInvoiceNumber } from "@/lib/pos-doc-number";
import { StoreSwitcher, useActiveStore } from "@/components/store-switcher";
import { usePinPrompt, usePosAccess } from "@/components/pos-access";
import { AppShell } from "@/components/app-shell";
import { UnitSelect } from "@/components/unit-select";
import { Button } from "@/components/ui/button";
import { getProducts, getCustomerLastRates, type DbProduct } from "@/lib/products.functions";
import { applyRateMode } from "@/lib/rate-mode";
import { Switch } from "@/components/ui/switch";
import { isLowStock } from "@/lib/low-stock";
import { getMySettings } from "@/lib/settings.functions";
import { closePosDoc, getCustomerBalance, listPosDocs, savePosDoc } from "@/lib/pos.functions";
import { getSaleCustomCommission, listSalesmen } from "@/lib/pos-access.functions";
import { isOnline, isQueued, runOrQueue, useOutboxStatus } from "@/lib/offline-sync";
import { pendingDocs } from "@/lib/offline-pending";
import { saveParty } from "@/lib/records.functions";
import { createPosProduct } from "@/lib/inventory.functions";
import { newRef } from "@/lib/pos-errors";
import { receiptBook, useConfirmFlowPush } from "@/components/confirmflow-push";
import { usePrintCenter } from "@/components/print-center";
import { Link } from "@tanstack/react-router";
import type { PrintDoc } from "@/lib/print/render";
import {
  RATE_TYPES,
  applyProductEdit,
  autoRate,
  type ProductEdit,
  customChargesTotal,
  isWholesale,
  receiptToDoc,
  lineTax,
  lineTotal,
  money,
  packLabel,
  priceFor,
  receiptText,
  stockDeduction,
  totals,
  type CartLine,
  type PayMethod,
  type PaymentPart,
  type RateType,
  type ReceiptInput,
} from "@/lib/pos";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { BarcodeScannerDialog } from "@/components/barcode-scanner";
import { useTxActions } from "@/components/tx-actions";
import { BillingItemList } from "@/components/billing-item-list";
import { Minus, Plus, Printer, ScanBarcode, Trash2, MessageCircle, LayoutGrid, ReceiptText, Save, StickyNote, Pause, FileText, FolderOpen, RotateCcw, Download, Share2, X, UserPlus, Keyboard, Zap, Pencil, Send, Search, CheckCircle2, User, Package, Wallet, ClipboardPaste, ListPlus, ChevronDown, Truck, BookOpen } from "lucide-react";

type PosDocRow = { id: string; doc_number: string; customer_name: string | null; customer_phone: string | null; grand_total: number; created_at: string; payload: string | null; status: string; salesman_id?: string | null; created_by?: string | null };

function DocsList({ kind, onClose, onOpen }: { kind: "held" | "quotation"; onClose: () => void; onOpen: (d: PosDocRow, asInvoice: boolean) => void }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["pos-docs", kind], queryFn: () => listPosDocs({ data: { docType: kind } }) });
  const docs = (data?.docs ?? []) as PosDocRow[];
  const waiting = pendingDocs(useOutboxStatus().items, [kind]);
  const tx = useTxActions({ onEdit: (t) => { const d = docs.find((x) => x.id === t.id); if (d) onOpen(d, false); } });
  const close = async (id: string) => {
    await closePosDoc({ data: { id } });
    qc.invalidateQueries({ queryKey: ["pos-docs"] });
  };
  return (
    <div className="rounded-xl border border-primary p-2.5">
      {tx.node}
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-bold text-foreground">{kind === "held" ? "Held bills" : "Quotations"}</p>
        <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label="Close"><X /></Button>
      </div>
      {isLoading ? <p className="text-xs text-muted-foreground">Loading…</p> : null}
      {!isLoading && !docs.length && !waiting.length ? <p className="text-xs text-muted-foreground">No {kind === "held" ? "held bills" : "quotations"}.</p> : null}
      <ul className="max-h-64 space-y-1 overflow-y-auto">
        {waiting.map((d) => (
          <li key={d.id} className="rounded-lg border border-dashed border-primary p-2 text-xs">
            <p className="truncate font-semibold text-foreground">{d.number} · {d.customerName || "Walk-in"}</p>
            <p className="text-muted-foreground">Rs {money(d.total)} · {new Date(d.createdAt).toLocaleString("en-PK")}</p>
            <p className={d.error ? "text-destructive" : "text-primary"}>{d.error ? `Could not sync: ${d.error}` : "Saved on this device — waiting to sync"}</p>
          </li>
        ))}
        {docs.map((d) => (
          <li key={d.id} className="flex items-center gap-2 rounded-lg border border-border p-2 text-xs" {...(kind === "quotation" ? tx.rowProps({ kind: "sale", id: d.id, number: d.doc_number, docType: "quotation" }) : {})}>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-foreground">{d.doc_number} · {d.customer_name || "Walk-in"}</p>
              <p className="text-muted-foreground">Rs {money(d.grand_total)} · {new Date(d.created_at).toLocaleString("en-PK")}</p>
            </div>
            <Button size="sm" onClick={() => onOpen(d, true)} data-pf={kind === "held" ? undefined : pf("billing", "Estimate conversion")}>{kind === "held" ? "Open" : "Create invoice"}</Button>
            <Button size="icon-sm" variant="ghost" onClick={() => close(d.id)} aria-label="Close"><Trash2 /></Button>
            {kind === "quotation" ? tx.menu({ kind: "sale", id: d.id, number: d.doc_number, docType: "quotation" }) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useConvertConfirm } from "@/components/convert-confirm";

export const Route = createFileRoute("/_authenticated/pos")({
  head: () => ({
    meta: [
      { title: "POS Billing — HBPOS" },
      { name: "description", content: "Fast POS invoicing for counter and phone sales, stock and receipt printing." },
      { property: "og:title", content: "POS Billing — HBPOS" },
      { property: "og:description", content: "Scan products, create a bill, print receipt." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => <PosTabs Page={PosPage} />,
});

const LINKS_KEY = "pos-barcode-links:v1";
const GRID_KEY = "pos-show-grid:v1";
/** Labels section ke auto code jaisa base (naam ke pehle 10 harf). */
function labelBase(name: string) {
  return name
    .replace(/\s*\/\s*(kg|kilogram|g|gm|gram|ml|ltr|litre|liter|pcs|pc|piece|bottle)s?\b/gi, "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 10) || "ITEM";
}
/** One column layout for the heading, the search strip, every line and the total, so they always line up. */
const COLS = "grid-cols-[40px_minmax(200px,3.4fr)_minmax(56px,0.7fr)_minmax(56px,0.7fr)_minmax(108px,1fr)_minmax(80px,0.95fr)_minmax(76px,0.9fr)_minmax(84px,1fr)_48px]";
const CARD = "rounded-xl border border-border bg-card shadow-[var(--shadow-elegant)]";
/** Input with its label inside the box (see Field). */
const fieldCls = "h-12 w-full min-w-0 rounded-lg border border-border bg-background px-3 pb-0.5 pt-4 text-sm font-medium text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground/70 focus:border-primary focus:ring-1 focus:ring-primary";
const inputCls = "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary";
const n = (v: string) => {
  const x = Number(v.replace(/[^\d.]/g, ""));
  return Number.isFinite(x) ? x : 0;
};

/** Quantity badalte hi rate khud sale/wholesale me switch ho jati hai. */
const withAutoRate = (l: CartLine): CartLine => ({ ...l, price: autoRate(l) });

function Field({ label, className = "", pfKey, children }: { label: string; className?: string; pfKey?: string; children: ReactNode }) {
  return <div data-pf={pfKey} className={`relative min-w-0 ${className}`}>{children}<span aria-hidden="true" className="pointer-events-none absolute left-3 top-1.5 text-[10px] font-semibold leading-none text-muted-foreground">{label}</span></div>;
}

/** Button text with its keyboard shortcut underneath (computers only), so each key is learnt where it works. */
function Keyed({ keys, children }: { keys?: string | false; children: ReactNode }) {
  return <span className="flex flex-col items-center leading-tight"><span className="whitespace-nowrap">{children}</span>{keys ? <span aria-hidden="true" className="hidden whitespace-nowrap font-mono text-[11px] font-medium opacity-80 md:block">{keys}</span> : null}</span>;
}

function SectionTitle({ icon, title, hint }: { icon: ReactNode; title: string; hint?: string | false }) {
  return <h2 className="flex items-center gap-2 text-sm font-bold text-foreground"><span className="grid size-7 place-items-center rounded-lg bg-primary/15 text-primary">{icon}</span>{title}{hint ? <span className="hidden md:inline"><K>{hint}</K></span> : null}</h2>;
}

/** Code, stock and other rates of an item, in one line. */
function ItemFacts({ p, low, all = false }: { p: DbProduct; low: number; all?: boolean }) {
  const code = p.sku || p.barcode;
  const stock = p.stock == null ? "Stock —" : p.stock > 0 ? `Stock ${money(p.stock)}` : `Out of stock (${money(p.stock)})`;
  const tone = p.stock == null ? "bg-muted text-muted-foreground" : p.stock <= 0 ? "bg-destructive/10 text-destructive" : isLowStock(p.stock, p.minStock, low) ? "bg-warning/25 text-foreground" : "bg-success/15 text-success";
  const more: [string, number | null | undefined][] = [["Wholesale", p.wholesale], ["Purchase", p.purchase], ["Min sale", p.minSalePrice]];
  return (
    <>
      <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${tone}`}>{stock}</span>
      {code ? <span title="Item code / Barcode" className="break-all font-medium tabular-nums text-foreground">{code}</span> : null}
      {all ? more.map(([label, v]) => v == null ? null : <span key={label} className="whitespace-nowrap tabular-nums">{label} Rs {money(v)}{label === "Wholesale" && p.wholesaleMinQty ? ` (from ${money(p.wholesaleMinQty)})` : ""}</span>) : null}
    </>
  );
}

function ItemCode({ item }: { item: { sku?: string | null; barcode?: string | null } }) {
  const code = item.sku || item.barcode;
  if (!code) return null;
  return <p className="min-w-0 break-all text-xs text-muted-foreground">Item code / Barcode: <span className="font-medium tabular-nums text-foreground">{code}</span></p>;
}

 const BareShell = ({ children }: { children?: ReactNode; [k: string]: unknown }) => <>{children}</>;

 export function PosPage({ onSaved, tabbed = false, active = true }: { onSaved?: (doc?: PrintDoc) => void; tabbed?: boolean; active?: boolean } = {}) {
  const activeRef = useRef(active);
  activeRef.current = active;
  const [editItem, setEditItem] = useState<string | null>(null);
   const qc = useQueryClient();
  const { data: prodData } = useQuery({ queryKey: ["pos-products"], queryFn: () => getProducts({ data: { scope: "pos" } }) });
  const { data: me } = useQuery({ queryKey: ["my-settings"], queryFn: () => getMySettings() });
  const { can, config: posCfg, cfg } = usePosAccess();
  const pc = usePrintCenter();
  const cf = useConfirmFlowPush();
  // Plan switches: a feature the business plan turned off is hidden and its rule is skipped.
  const pfOn = usePlanOn();
  // Salesman on the bill: the box appears only once a commission % is set for someone; empty = the person saving.
  const { data: salesmen } = useQuery({ queryKey: ["pos-salesmen"], queryFn: () => listSalesmen(), staleTime: 5 * 60_000 });
  const [salesman, setSalesman] = useState("");
  // On/off is the admin's switch; an admin or manager may also type a one-bill commission % (empty = the salesman's usual %).
  const salesmanShown = !!salesmen?.enabled && salesmen.members.length > 0 && pfOn("access", "Salesman commission");
  const customPctShown = salesmanShown && !!salesmen?.canCustom;
  const [customPct, setCustomPct] = useState("");
  const customPctBad = customPct.trim() !== "" && !(/^\d{1,3}(\.\d{1,2})?$/.test(customPct.trim()) && Number(customPct) <= 100);
  const [lastDoc, setLastDoc] = useState<PrintDoc | null>(null);
  const [waDoc, setWaDoc] = useState<PrintDoc | null>(null);
  // Saved copy of the last bill, so it can be reopened for editing straight from the "Last:" strip.
  const [lastRow, setLastRow] = useState<(PosDocRow & { doc_type: string }) | null>(null);
  const [pinNode, askPin] = usePinPrompt();
  const [unlocked, setUnlocked] = useState(false);
  // The PIN that unlocked this bill travels with it; the database verifies it (never stored).
  const [unlockPin, setUnlockPin] = useState("");
  const lockPrice = !can("edit_price") && !unlocked;
  const lockDisc = !can("apply_discount") && !unlocked;
  const unlock = async () => {
    if (unlocked) return;
    const pin = await askPin("Enter manager PIN to change rate/discount (for this bill only).");
    if (pin) { setUnlocked(true); setUnlockPin(pin); toast.success("Unlocked for this bill"); }
  };
  const activeStore = useActiveStore();
  const baseProducts = useMemo(() => {
    const all = prodData?.products ?? [];
    const st = activeStore.stock;
    if (!st) return all;
    const vis = activeStore.commonProducts ? null : new Set(st.visibleNames);
    return all.filter((p) => !vis || vis.has(p.name)).map((p) => (p.name in st.byName ? { ...p, stock: st.byName[p.name] } : p));
  }, [prodData, activeStore.stock, activeStore.commonProducts]);

  const rate: RateType = "sale";
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [term, setTerm] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [billDiscount, setBillDiscount] = useState("");
  const guardNode = useUnsavedGuard(cart.length > 0, () => checkout("sale", false));
  const [discType, setDiscType] = useState<"amt" | "pct">("amt");
  const [delivery, setDelivery] = useState("");
  const [pays, setPays] = useState<{ method: PayMethod; amount: string }[]>([{ method: "Cash", amount: "" }]);
  const [notes, setNotes] = useState("");
  const [customFieldValues, setCustomFieldValues] = useState<Record<number, string>>({});
  const [customFieldTotals, setCustomFieldTotals] = useState<Record<number, boolean>>({});
  const [customFieldOn, setCustomFieldOn] = useState<Record<number, boolean>>({});
  const [editing, setEditing] = useState<{ id: string; number: string; docType?: string; /** the day it was made; an edit keeps it */ createdAt?: string; /** balance before this bill, and whose it was */ prev?: { phone: string; amount?: number } } | null>(null);
  const [manualNumber, setManualNumber] = useState("");
  // Number ConfirmFlow already got for this unsaved bill; an estimate number switches to INV if saved as an invoice.
  const cfReserved = useRef<{ num: string; kind: "sale" | "quotation" } | null>(null);
  const [docsOpen, setDocsOpen] = useState<"held" | "quotation" | null>(null);
  const [estimate, setEstimate] = useState(false);
  const displayedNumber = editing?.docType === "quotation"
    ? (estimate ? editing.number : estimateInvoiceNumber(editing.number))
    : manualNumber.trim();
  const payRef = useRef<HTMLDivElement>(null);
  // Details filled by picking a saved customer are cleared when name/phone is retyped;
  // details the cashier typed by hand stay, so they are saved with the bill.
  const pickedCustomer = useRef(false);
  const clearPickedDetails = () => {
    if (!pickedCustomer.current) return;
    pickedCustomer.current = false;
    setCustomerCityArea(""); setCustomerAddress(""); setCourierServiceName(""); setGoodsAddaName("");
  };
  const pickCustomer = (c: { name: string | null; phone: string; city: string | null; address: string | null; courierServiceName: string | null; goodsAddaName: string | null }) => {
    // Keep what the cashier already typed when the saved customer has that field empty.
    const typed = !pickedCustomer.current;
    const fill = (saved: string | null) => (cur: string) => saved || (typed ? cur : "");
    pickedCustomer.current = true;
    setCustomerName(c.name ?? "");
    setCustomerPhone(c.phone ?? "");
    setCustomerCityArea(fill(c.city));
    setCustomerAddress(fill(c.address));
    setCourierServiceName(fill(c.courierServiceName));
    setGoodsAddaName(fill(c.goodsAddaName));
  };
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [customerCityArea, setCustomerCityArea] = useState("");
  const [courierServiceName, setCourierServiceName] = useState("");
  const [goodsAddaName, setGoodsAddaName] = useState("");
  const [partyOpen, setPartyOpen] = useState(false);
  const [custPaste, setCustPaste] = useState(false);
  const [itemsPaste, setItemsPaste] = useState(false);
  const [creditOpen, setCreditOpen] = useState(false);
  // Phones show name, phone and city first; the rest opens on a tap, or by itself once something is filled in.
  const [custMore, setCustMore] = useState(false);
  const [party, setParty] = useState({ name: "", phone: "", city: "", address: "", courierServiceName: "", goodsAddaName: "" });
  const [partySaving, setPartySaving] = useState(false);
  // Online toggle: online sale/wholesale rates (khali ho to regular). Customer ki pichli rate sab se pehle.
  const [onlineRates, setOnlineRates] = useState(false);
  const [creditTaxPct, setCreditTaxPct] = useState("");
  const [creditTaxEnabled, setCreditTaxEnabled] = useState(false);
  const [creditTaxName, setCreditTaxName] = useState(DEFAULT_CREDIT_TAX.name);
  const savedCreditTax = useRef({ ...DEFAULT_CREDIT_TAX });
  const creditTaxKey = me?.email ? `pos-credit-tax:v1:${me.email}` : null;
  useEffect(() => {
    if (!creditTaxKey) return;
    try {
      const saved = creditTaxSettings(JSON.parse(localStorage.getItem(creditTaxKey) || "null"));
      savedCreditTax.current = saved;
      // A saved document's settings are authoritative when editing.
      if (!editing) {
        setCreditTaxEnabled(saved.enabled);
        setCreditTaxPct(String(saved.percent));
        setCreditTaxName(saved.name);
      }
    } catch { /* Keep defaults when storage is unavailable. */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creditTaxKey]);
  const saveCreditTaxSettings = () => {
    const percent = Number(creditTaxPct);
    if (!creditTaxPct.trim() || !Number.isFinite(percent) || percent < 0 || percent > 100) {
      toast.error("Enter a tax percentage between 0 and 100");
      return;
    }
    if (!creditTaxKey) return toast.error("Please wait for your settings to load");
    try {
      const saved = creditTaxSettings({ enabled: creditTaxEnabled, percent, name: creditTaxName });
      setCreditTaxName(saved.name);
      localStorage.setItem(creditTaxKey, JSON.stringify(saved));
      savedCreditTax.current = saved;
      toast.success("Credit tax settings saved on this device");
    } catch { toast.error("Could not save credit tax settings on this device"); }
  };
  const [customerRef, setCustomerRef] = useState("");
  const lastRateRef = pfOn("billing", "Customer rate reference") ? customerRef.trim() : "";
  const lastRatesOn = pfOn("billing", "Customer previous rates");
  const lastRatePhone = customerPhone.replace(/\D/g, "");
  const { data: lastRatesData } = useQuery({
    queryKey: ["pos-last-rates", lastRateRef ? `ref:${lastRateRef.toLowerCase()}` : lastRatePhone],
    queryFn: () => getCustomerLastRates({ data: lastRateRef ? { phone: "", ref: lastRateRef } : { phone: lastRatePhone } }),
    enabled: lastRatesOn && (!!lastRateRef || (lastRatePhone.length >= 10 && lastRatePhone.length <= 15)),
    staleTime: 60_000,
  });
  const lastRates = lastRatesOn && (lastRateRef || lastRatePhone.length >= 10) ? lastRatesData?.rates : undefined;
  const onlineShown = cfg.pos.showOnlineRates;
  const onlineOn = onlineRates && onlineShown && pfOn("billing", "Online sale / wholesale rates");
  const promoOn = pfOn("billing", "Dated promotional sale prices");
  const minSaleOn = pfOn("billing", "Minimum sale price");
  const wholesaleOn = pfOn("billing", "Retail / wholesale rates") && pfOn("billing", "Minimum wholesale quantity");
  const products = useMemo(
    () => baseProducts.map((p) => applyRateMode(p, { online: onlineOn, promo: promoOn, lastRate: lastRates?.[p.name.trim().toLowerCase()] })),
    [baseProducts, onlineOn, promoOn, lastRates],
  );

  const addParty = async () => {
    if (!party.name.trim() || !party.phone.trim()) {
      toast.error("Party name and phone are required");
      return;
    }
    setPartySaving(true);
    try {
      const r = await saveParty({ data: { name: party.name.trim(), phone: party.phone.trim(), city: party.city.trim() || undefined, address: party.address.trim() || undefined, courierServiceName: party.courierServiceName.trim() || undefined, goodsAddaName: party.goodsAddaName.trim() || undefined } });
      pickCustomer(r.customer);
      setPartyOpen(false);
      setParty({ name: "", phone: "", city: "", address: "", courierServiceName: "", goodsAddaName: "" });
      qc.invalidateQueries({ queryKey: ["pos-customers"] });
      toast.success("Party saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Party could not be saved");
    } finally {
      setPartySaving(false);
    }
  };
  const [saving, setSaving] = useState(false);
  const [last, setLast] = useState<ReceiptInput | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  // Ready to type or scan at once, without scrolling the customer fields out of view on a phone.
  useEffect(() => { scanRef.current?.focus({ preventScroll: true }); }, []);
  // Keys are written on the screen only while they are switched on (Settings > Billing screen).
  const keysOn = cfg.pos.shortcuts;
  const pageRef = useRef<HTMLDivElement>(null);
  // Held bills / quotations open at the top of the page; bring them into view when a shortcut opens them.
  useEffect(() => { if (docsOpen) pageRef.current?.scrollTo({ top: 0 }); }, [docsOpen]);
  const [camOpen, setCamOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const [dropOpen, setDropOpen] = useState(false);
  const [staged, setStaged] = useState<DbProduct | null>(null);
  const [pendingNew, setPendingNew] = useState<string | null>(null);
  const [savingNew, setSavingNew] = useState(false);
  // Staged product quick-edit fields live inside the expanded search box
  const [sf, setSf] = useState({ qty: "1", price: "", unit: "", size: "", weight: "", amount: "" });
  const [sfPriceManual, setSfPriceManual] = useState(false);
  const resetSf = () => {
    setSf({ qty: "1", price: "", unit: "", size: "", weight: "", amount: "" });
    setSfPriceManual(false);
  };
  // Product shortcut boxes: default hidden, toggle se khulti hain (is device pe yaad rehta hai)
  const [showGrid, setShowGrid] = useState(false);
  useEffect(() => {
    try {
      setShowGrid(localStorage.getItem(GRID_KEY) === "1");
    } catch {
      /* ignore */
    }
  }, []);
  const cfgApplied = useRef(false);
  useEffect(() => {
    if (cfgApplied.current || !posCfg || !Object.keys(posCfg).length) return;
    cfgApplied.current = true;
    setPays([{ method: cfg.defaultPay as PayMethod, amount: "" }]);
    try { if (localStorage.getItem(GRID_KEY) == null) setShowGrid(cfg.pos.showGrid); } catch { /* ignore */ }
  }, [posCfg, cfg]);
  const toggleGrid = () => {
    setShowGrid((v) => {
      try {
        localStorage.setItem(GRID_KEY, v ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !v;
    });
  };


  const matches = useMemo(() => searchProducts(products, term), [products, term]);
  const matchCount = matches.length;
  const results = useMemo(() => matches.slice(0, 24), [matches]);
  const listId = useId();
  const listOpen = dropOpen && !staged && !pendingNew && !!term.trim();

  const add = (p: DbProduct, rateOverride?: RateType, ov?: { qty?: number; price?: number; unit?: string; size?: string; weight?: string }) => {
    const r = rateOverride ?? rate;
    let price = priceFor(p, r) ?? (rateOverride ? priceFor(p, rate) : null);
    const useRate = priceFor(p, r) != null ? r : rate;
    if (ov?.price != null) {
      price = ov.price;
      if (minSaleOn && p.minSalePrice != null && p.minSalePrice > 0 && price < p.minSalePrice) {
        toast.error(`${p.name}: min sale price Rs ${money(p.minSalePrice)} hai — is se kam rate nahi lag sakti`, { duration: 2500 });
        price = p.minSalePrice;
      }
    }
    if (price == null) {
      toast.error(`${p.name} has no ${RATE_TYPES.find((x) => x.id === r)?.label} rate`);
      return;
    }
    const qty = ov?.qty != null && ov.qty > 0 ? ov.qty : 1;
    const wholesalePrice = wholesaleOn && useRate === "sale" ? p.wholesale ?? null : null;
    const wholesaleMinQty = wholesaleOn && useRate === "sale" ? p.wholesaleMinQty ?? null : null;
    const unitOverride = ov?.unit && ov.unit !== p.unit ? ov.unit : undefined;
    setCart((prev) => {
      const key = `${p.name}|${useRate}`;
      const ex = prev.find((l) => l.key === key);
      if (ex && (!ov || (ov.qty != null && ov.price == null && !ov.unit && !ov.size && !ov.weight))) return prev.map((l) => (l.key === key ? withAutoRate({ ...l, qty: Math.round((l.qty + qty) * 1000) / 1000 }) : l));
      return [...prev, withAutoRate({ key: ex ? `${key}|${Date.now()}` : key, ...(p.id ? { productId: p.id } : {}), name: p.name, unit: p.unit, unitOverride, rateType: useRate, price, basePrice: price, wholesalePrice, wholesaleMinQty, minSalePrice: p.minSalePrice ?? null, qty, discount: 0, taxPercent: productTaxPercent(cfg.tax.enabled, p.taxPercent, cfg.tax.defaultPct), taxIncl: cfg.tax.inclusive, sku: p.sku, barcode: p.barcode, size: ov?.size || undefined, weight: ov?.weight || undefined, priceManual: ov?.price != null ? true : undefined })];
    });
    if (cfg.inventory.trackStock && cfg.inventory.warnOutOfStock && p.stock != null && p.stock <= 0) {
      toast.warning(`${p.name}: out of stock (${p.stock}) — ${cfg.inventory.allowNegativeStock ? "stock will go negative" : "negative stock is off, so this bill will be refused"}`);
    } else toast.success(`${p.name} added to cart`, { duration: 1200 });
  };

  // Two-step add: selecting a product first lands its name in the search bar;
  // Enter again or the ⚡ button then adds it to the bill.
  const stage = (p: DbProduct) => {
    setStaged(p);
    setTerm(p.name);
    setHi(-1);
    setDropOpen(false);
    const base = priceFor(p, rate);
    // Qty starts at 1, so a wholesale rate set from qty 1 must apply right away.
    const pr = base != null && rate === "sale" ? autoRate({ qty: 1, price: base, basePrice: base, wholesalePrice: p.wholesale ?? null, wholesaleMinQty: p.wholesaleMinQty ?? null }) : base;
    setSf({ qty: "1", price: pr != null ? String(pr) : "", unit: p.unit || "", size: "", weight: "", amount: pr != null ? String(pr) : "" });
    setSfPriceManual(false);
    scanRef.current?.focus();
  };
  // Pencil "Edit item" saved: carry the new details into lines already on this bill
  // and into the item waiting in the search bar.
  const onItemSaved = (oldName: string, c: Record<string, string>) => {
    const num = (k: string) => (k in c ? (c[k] === "" || !Number.isFinite(Number(c[k])) ? null : Number(c[k])) : undefined);
    const e: ProductEdit = {};
    if (c.name) e.name = c.name;
    if (c.unit) e.unit = c.unit;
    if ("sku" in c) e.sku = c.sku;
    if ("barcode" in c) e.barcode = c.barcode;
    const sp = num("sale_price"), wp = num("wholesale_price"), wq = num("wholesale_min_qty"), mp = num("min_sale_price"), tx = num("tax_percent");
    if (sp !== undefined) e.salePrice = sp;
    if (wp !== undefined) e.wholesalePrice = wp;
    if (wq !== undefined) e.wholesaleMinQty = wq;
    if (mp !== undefined) e.minSalePrice = mp;
    if (tx !== undefined) e.taxPercent = productTaxPercent(cfg.tax.enabled, tx, cfg.tax.defaultPct);
    setCart((prev) => applyProductEdit(prev, oldName, e));
    if (staged && staged.name.toLowerCase() === oldName.toLowerCase()) {
      const next: DbProduct = {
        ...staged,
        name: e.name ?? staged.name,
        unit: e.unit ?? staged.unit,
        sku: e.sku ?? staged.sku,
        barcode: e.barcode ?? staged.barcode,
        sale: sp !== undefined ? sp : staged.sale,
        wholesale: wp !== undefined ? wp : staged.wholesale,
        wholesaleMinQty: wq !== undefined ? wq : staged.wholesaleMinQty,
        minSalePrice: mp !== undefined ? mp : staged.minSalePrice,
        taxPercent: tx !== undefined ? tx : staged.taxPercent,
      };
      setStaged(next);
      if (e.name) setTerm(e.name);
      if (!sfPriceManual) {
        const pr = priceFor(next, rate);
        if (pr != null) setSf((f) => ({ ...f, price: String(pr), amount: String(r2local(pr * (Number(f.qty) || 1))), unit: e.unit ?? f.unit }));
      }
    }
  };
  const r2local = (x: number) => Math.round(x * 100) / 100;
  const sfNum = (s: string) => { const n = Number(s); return Number.isFinite(n) ? n : null; };
  const stagedOverrides = () => {
    const qty = sfNum(sf.qty);
    const price = sf.price.trim() === "" ? null : sfNum(sf.price);
    return { qty: qty != null && qty > 0 ? qty : 1, price: sfPriceManual ? price ?? undefined : undefined, unit: sf.unit.trim() || undefined, size: sf.size.trim() || undefined, weight: sf.weight.trim() || undefined };
  };
  const confirmStaged = () => {
    const t = term.trim().toLowerCase();
    if (staged && t === staged.name.toLowerCase()) {
      add(staged, undefined, stagedOverrides());
      setTerm("");
      setStaged(null);
      setHi(-1);
      resetSf();
      requestAnimationFrame(() => scanRef.current?.focus());
      return;
    }
    if (pendingNew?.toLowerCase() === t) {
      void newOrSave();
      return;
    }
    const exact = results.find((p) => p.name.toLowerCase() === t);
    const pick = exact ?? results[0];
    if (pick) stage(pick);
    else newOrSave();
  };

  // Unsaved name: 1st Enter keeps it in the bar, 2nd Enter / ⚡ saves it to inventory (name only) and adds it to the bill
  const newOrSave = async () => {
    const name = term.trim();
    if (!name) return;
    if (pendingNew?.toLowerCase() !== name.toLowerCase()) {
      setPendingNew(name);
      setSf({ qty: "1", price: "0", unit: "Piece", size: "", weight: "", amount: "0" });
      setSfPriceManual(true);
      setDropOpen(false);
      return;
    }
    if (savingNew) return;
    setSavingNew(true);
    try {
      await createPosProduct({ data: { name } });
      const p: DbProduct = { name, unit: sf.unit.trim() || "Piece", p100: null, p250: null, p500: null, sale: 0, stock: null, customSale: null, customP100: null, customP250: null, customP500: null };
      add(p, "sale", stagedOverrides());
      setTerm(""); setPendingNew(null); setHi(-1); resetSf();
      qc.invalidateQueries();
      toast.success(`${name} saved to inventory — edit rates/stock later`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Product save failed");
    } finally {
      setSavingNew(false);
      scanRef.current?.focus();
    }
  };


  // Barcode ↔ product links (company ke apne barcodes ke liye), is device pe saved
  const [links, setLinks] = useState<Record<string, { name: string; rate: RateType }>>({});
  const [pendingCode, setPendingCode] = useState<string | null>(null);
  useEffect(() => {
    try {
      setLinks(JSON.parse(localStorage.getItem(LINKS_KEY) || "{}"));
    } catch {
      /* ignore */
    }
  }, []);
  // The row Enter would take: the one chosen with the arrows or mouse, otherwise the best match.
  const marked = hi >= 0 ? hi : pendingCode || !results.length ? -1 : 0;
  // Naya barcode link karte waqt boxes khud khul jate hain, warna sirf toggle se
  const gridVisible = showGrid || !!pendingCode;
  const saveLink = (code: string, p: DbProduct) => {
    const next = { ...links, [code]: { name: p.name, rate } };
    setLinks(next);
    try {
      localStorage.setItem(LINKS_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    setPendingCode(null);
    setTerm("");
    add(p);
  };

  const findByCode = (raw: string): { p: DbProduct; rate?: RateType } | null => {
    const code = raw.trim().toUpperCase();
    if (!code) return null;
    const exact = products.filter((p) => p.barcode?.toUpperCase() === code || p.sku?.toUpperCase() === code);
    if (exact.length === 1) return { p: exact[0] };
    if (exact.length > 1) throw new Error("Barcode matches multiple products; give each product a unique barcode or SKU");
    const link = links[code];
    if (link) {
      const p = products.find((x) => x.name === link.name);
      if (p) return { p, rate: link.rate };
    }
    const lower = code.toLowerCase();
    const byName = products.find((x) => x.name.toLowerCase() === lower);
    if (byName) return { p: byName };
    // Labels section wala code: NAAM(10 harf)-PACK, e.g. GLYCERINE-100G
    const [base, suffix = ""] = code.split("-");
    const p = products.find((x) => labelBase(x.name) === base);
    if (p) {
      const g = suffix.replace(/\D/g, "");
      const r: RateType | undefined = g === "100" ? "p100" : g === "250" ? "p250" : g === "500" ? "p500" : undefined;
      return { p, rate: r };
    }
    return null;
  };

  const handleCode = (raw: string) => {
    try {
      const measured = parseWeightBarcode(raw, pfOn("billing", "Scale barcodes") ? cfg.pos.weightBarcode : { ...cfg.pos.weightBarcode, enabled: false });
      if (measured) {
        const matches = products.filter((p) => p.sku === measured.productCode || p.barcode === measured.productCode);
        const p = matches[0];
        if (!p || matches.length !== 1) throw new Error(matches.length > 1 ? "Scale product code matches multiple products" : `Scale product code ${measured.productCode} is not assigned to a product SKU or barcode`);
        const qty = weightInProductUnit(measured.weight, measured.unit, p.unit);
        if (!cfg.inventory.allowFractional && !Number.isInteger(qty)) throw new Error("Enable decimal quantities before scanning fractional weights");
        add(p, "sale", { qty });
        setTerm(""); setPendingCode(null); setStaged(null);
        return true;
      }
    const hit = findByCode(raw);
    if (hit) {
      add(hit.p, hit.rate);
      setTerm("");
      setPendingCode(null);
      return true;
    }
    return false;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Invalid barcode");
      return true;
    }
  };

  // Barcode scanner: code type hota hai + Enter
  const onScan = () => {
    const t = term.trim();
    if (!t) return;
    if (handleCode(t)) return;
    if (results.length === 1) {
      add(results[0]);
      setTerm("");
      return;
    }
    setPendingCode(t.toUpperCase());
    setTerm("");
    toast.error("This barcode is not linked to any product — choose a product below to link it");
  };

  // Scanner input page pe kahin bhi aaye (box focus na ho tab bhi) pakar lein
  const scanAutoRef = useRef(true);
  scanAutoRef.current = cfg.pos.scanAutoAdd;
  const handleCodeRef = useRef(handleCode);
  handleCodeRef.current = handleCode;
  useEffect(() => {
    let buf = "";
    let lastAt = 0;
    const onKey = (e: KeyboardEvent) => {
      if (!activeRef.current) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      const t = Date.now();
      if (t - lastAt > 80) buf = "";
      lastAt = t;
      if (e.key === "Enter" || e.key === "Tab") {
        if (buf.length >= 3) {
          e.preventDefault();
          const code = buf;
          buf = "";
          if (!scanAutoRef.current) { setTerm(code); scanRef.current?.focus(); return; }
          if (!handleCodeRef.current(code)) {
            setPendingCode(code.toUpperCase());
            toast.error("This barcode is not linked to any product — choose a product to link it");
          }
        }
        return;
      }
      if (e.key.length === 1) buf += e.key;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const patch = (key: string, v: Partial<CartLine>) =>
    setCart((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        // Min sale price se neeche rate jaane na dein
        if (minSaleOn && v.price != null && l.minSalePrice != null && l.minSalePrice > 0 && v.price < l.minSalePrice) {
          toast.error(`${l.name}: min sale price Rs ${money(l.minSalePrice)} hai — is se kam rate nahi lag sakti`, { duration: 2500 });
          v = { ...v, price: l.minSalePrice };
        }
        return withAutoRate({ ...l, ...v });
      }),
    );

  const pre = totals(cart, 0, 0);
  const discAmt = billDiscountAmount(discType === "pct" ? (pre.subtotal + pre.taxTotal) * Math.min(100, n(billDiscount)) / 100 : n(billDiscount), pre.subtotal + pre.taxTotal);
  const customChargesOn = pfOn("billing", "Custom invoice charges");
  const baseCustomFields = (customChargesOn ? cfg.printing.customFields : [])
    .map((field, index) => ({
      ...field,
      value: customFieldValues[index] ?? field.value ?? "",
      addToTotal: customFieldTotals[index] ?? field.addToTotal ?? false,
      enabled: customFieldOn[index] ?? false,
    }))
    .filter((field) => field.enabled && (field.value.trim() || field.addToTotal));
  // Payments: sirf ek line aur amount khali = poora us method se
  const payParts: PaymentPart[] = (() => {
    const filled = pays.map((p) => ({ method: p.method, amount: n(p.amount) }));
    return filled.filter((p) => p.amount > 0);
  })();
  const paidNum = payParts.filter((p) => p.method !== "Credit").reduce((s, p) => s + p.amount, 0);
  const preCredit = totals(cart, discAmt, n(delivery), customChargesTotal(baseCustomFields)).total;
  const creditPct = Math.min(100, Math.max(0, n(creditTaxPct)));
  const creditName = (pfOn("billing", "Custom credit charge name") ? creditTaxName.trim() : "") || DEFAULT_CREDIT_TAX.name;
  // Settings switch hides the box; a saved bill that already carries the charge keeps it while being edited.
  const creditShown = cfg.pos.showCreditTax || (!!editing && creditTaxEnabled);
  const creditOn = creditShown && pfOn("billing", "Credit charge on remaining amount");
  const { remaining: creditBase, tax: creditTax } = creditTaxBreakdown(preCredit, paidNum, { enabled: creditTaxEnabled && creditOn, percent: creditPct });
  const billCustomFields = creditTax > 0 ? [...baseCustomFields, { label: `${creditName} (${creditPct}%)`, value: String(creditTax), addToTotal: true, show: true, enabled: true }] : baseCustomFields;
  const customCharges = customChargesTotal(billCustomFields);
  const { subtotal, taxTotal, itemDiscount, total } = totals(cart, discAmt, n(delivery), customCharges);
  const qtyTotal = Math.round(cart.reduce((s, l) => s + (l.qty || 0), 0) * 1000) / 1000;

  const methodLabel = payParts.length ? payParts.map((p) => p.method).join("+") : "Credit";

  const moreCustomer = custMore || customerRef || customerAddress || courierServiceName || goodsAddaName ? "" : "max-md:hidden";
  const phoneDigits = customerPhone.replace(/\D/g, "");
  const { data: balance } = useQuery({
    queryKey: ["pos-balance", phoneDigits],
    queryFn: () => getCustomerBalance({ data: { phone: phoneDigits } }),
    enabled: phoneDigits.length >= 10,
    staleTime: 30_000,
  });

  const ws = me?.workspace;
  // A saved bill opened for editing keeps its own date; an estimate turned into an invoice is a new bill of today.
  const billDate = (kind: "sale" | "quotation") => (editing?.createdAt && (editing.docType === "quotation") === (kind === "quotation") ? new Date(editing.createdAt) : new Date());
  const receipt = (invoiceNumber: string, title = "Invoice"): ReceiptInput => ({
    business: cfg.business.name || ws?.businessName || "HBPOS",
    terms: posCfg.terms || undefined,
    footer: posCfg.receiptFooter || undefined,
    phone: cfg.business.phone || ws?.businessPhone,
    address: cfg.business.address || ws?.businessAddress,
    invoiceNumber,
    title,
    date: billDate(title === "Invoice" ? "sale" : "quotation").toLocaleString("en-PK"),
    customerName: customerName.trim() || undefined,
    customerPhone: customerPhone.trim() || undefined,
    customerAddress: customerAddress.trim() || undefined,
    customerCityArea: customerCityArea.trim() || undefined,
    courierServiceName: courierServiceName.trim() || undefined,
    goodsAddaName: goodsAddaName.trim() || undefined,
    lines: cart,
    billDiscount: discAmt,
    delivery: n(delivery),
    payMode: methodLabel,
    payments: payParts,
    paid: paidNum,
    // The live balance of a saved bill's customer already includes that bill, so an edit keeps the saved figure.
    previousBalance: editing?.docType === "sale" && editing.prev?.phone === phoneDigits ? editing.prev.amount : balance?.found && balance.balance > 0 ? balance.balance : undefined,
    notes: notes.trim() || undefined,
    customFields: billCustomFields,
    currency: cfg.business.currencySymbol || ws?.currency || "Rs",
  });

  const reset = () => {
    // A new bill gets a new reference so a ConfirmFlow push of the previous draft is never reused.
    docRef.current = newRef();
    setCart([]);
    setTerm("");
    setStaged(null);
    setPendingNew(null);
    setHi(-1);
    setDropOpen(false);
    resetSf();
    setBillDiscount("");
    setDiscType("amt");
    setDelivery("");
    setUnlocked(false); setUnlockPin("");
    setPays([{ method: cfg.defaultPay as PayMethod, amount: "" }]);
    setNotes("");
    setCustomFieldValues({});
    setCustomFieldTotals({});
    setCustomFieldOn({});
    setCreditTaxPct(String(savedCreditTax.current.percent));
    setCreditTaxEnabled(savedCreditTax.current.enabled);
    setCreditTaxName(savedCreditTax.current.name);
    setCustomerRef("");
    setSalesman("");
    setCustomPct("");
    if (!cfg.sales.keepCustomerAfterSale) {
      setCustomerName("");
      setCustomerPhone("");
      setCustomerAddress(""); setCustomerCityArea("");
      setCourierServiceName("");
      setGoodsAddaName("");
    }
    setEditing(null);
    setManualNumber(""); cfReserved.current = null;
    // The next bill starts at the top, where the last bill's reprint and edit buttons are.
    pageRef.current?.scrollTo({ top: 0 });
    if (cfg.pos.autoFocusSearch) scanRef.current?.focus({ preventScroll: true });
  };

  const submitLock = useRef(false);
  const docRef = useRef<string>(newRef());
  const [askConvert, convertConfirmEl] = useConvertConfirm();
  const checkout = async (rawKind: "sale" | "held" | "quotation", print: boolean) => {
    const kind = estimate && rawKind === "sale" ? "quotation" : rawKind;
    if (kind === "held" && !pfOn("billing", "Hold / restore bill")) return;
    if (kind === "quotation" && !editing && !pfOn("billing", "Estimate / quotation")) return;
    if (!cart.length || saving || submitLock.current) return;
    if (activeStore.isAllStores) return toast.error("Select a specific store before saving this bill");
    if (customPctShown && customPctBad) return toast.error("Custom commission % must be between 0 and 100");
    if (kind === "sale" && pays.every((p) => !p.amount.trim())) {
      toast.error("Enter paid amount and select payment method before saving");
      payRef.current?.querySelector<HTMLElement>("input")?.focus();
      return;
    }
    if (kind === "sale" && paidNum < total && !customerName.trim() && !customerPhone.trim()) {
      toast.error("Enter customer name or phone for credit / outstanding balance");
      custRef.current?.querySelector<HTMLElement>("input")?.focus();
      return;
    }
    if (kind === "sale" && cart.some((l) => !(l.qty > 0))) {
      toast.error("Every item's quantity must be greater than 0");
      return;
    }
    if (kind === "sale" && !cfg.inventory.allowFractional && cart.some((l) => !Number.isInteger(l.qty))) {
      toast.error("Decimal quantity not allowed (Settings > Inventory)");
      return;
    }
    if (kind === "sale" && editing?.docType === "quotation" && editing.id && !(await askConvert(editing.number))) return;
    if (kind === "sale" && cfg.sales.confirmBeforeSave && !window.confirm(`Save bill? Total Rs ${money(total)}`)) return;
    submitLock.current = true;
    setSaving(true);
    try {
      const title = kind === "quotation" ? (estimate ? "Estimate" : "Quotation") : "Invoice";
      const r = receipt("{{INVOICE}}", title);
      if (editing?.id && !isOnline()) throw new Error("Editing a saved bill needs internet. New bills can be saved offline.");
      const posData = {
          docType: kind,
          docNumber: editing?.docType === "quotation" ? (kind === "sale" ? estimateInvoiceNumber(editing.number) : editing.number) : (cfReserved.current && manualNumber.trim() === cfReserved.current.num && cfReserved.current.kind === "quotation" && kind === "sale" ? estimateInvoiceNumber(cfReserved.current.num) : manualNumber.trim() || undefined),
          customerName: r.customerName,
          phone: r.customerPhone,
          subtotal,
          discountTotal: Math.round((itemDiscount + discAmt) * 100) / 100,
          taxTotal,
          delivery: n(delivery),
          total,
          notes: r.notes,
          convertFromId: editing?.id,
          methodLabel,
          invoiceText: receiptText(r),
          payments: kind === "sale" ? [...payParts, ...(total - paidNum > 0 ? [{ method: "Credit" as const, amount: Math.round((total - paidNum) * 100) / 100 }] : [])] : [],
          items: cart.map((l) => ({
            ...(l.productId ? { productId: l.productId } : {}),
            name: l.name,
            unit: packLabel(l),
            rateType: l.rateType,
            qty: l.qty,
            stockQty: stockDeduction(l),
            rate: l.price,
            discount: l.discount || 0,
            taxPercent: l.taxPercent || 0,
            taxAmount: lineTax(l),
            lineTotal: lineTotal(l),
            note: [l.note, l.weight?.trim() ? `Wt: ${l.weight.trim()}` : "", l.size?.trim() ? `Size: ${l.size.trim()}` : ""].filter(Boolean).join(" · ") || undefined,
          })),
           ui: { cart, billDiscount, discType, delivery, notes, pays, creditTax: { enabled: creditTaxEnabled && creditShown, percent: creditPct, name: creditName }, customerName, customerPhone, customerAddress, customerCityArea, courierServiceName, goodsAddaName, ...(customerRef.trim() ? { customerRef: customerRef.trim() } : {}), ...(salesman ? { salesmanId: salesman } : {}), ...(customPctShown ? { commissionPct: customPct.trim() } : {}), ...(kind === "sale" && r.previousBalance ? { previousBalance: r.previousBalance } : {}), currency: r.currency, customFields: r.customFields },
          clientRef: docRef.current,
          ...(unlocked && unlockPin ? { managerPin: unlockPin } : {}),
      };
      const out = await runOrQueue<Awaited<ReturnType<typeof savePosDoc>>>("posDoc", posData as unknown as Record<string, unknown>, { label: kind === "quotation" ? "Estimate" : kind === "held" ? "Held bill" : "Sale", numberField: "docNumber" });
      const res = isQueued(out)
        ? { id: undefined as unknown as string, invoiceNumber: out.number, duplicate: false, change: Math.max(0, Math.round((paidNum - total) * 100) / 100) }
        : out;
      if (isQueued(out)) toast.info(`Offline — ${out.number} saved on this device, will sync when internet returns`);
      docRef.current = newRef();
      // The server answers with the date an edited bill really has, so paper and record always agree.
      const savedAt = "createdAt" in res && res.createdAt ? new Date(res.createdAt) : new Date();
      const final = { ...r, invoiceNumber: res.invoiceNumber, date: savedAt.toLocaleString("en-PK") };
      let savedDoc: PrintDoc | undefined;
      if (kind === "held") {
        toast.success(`Bill held: ${res.invoiceNumber}`);
      } else {
        setLast(final);
        const doc = receiptToDoc(final, { kind: kind === "quotation" ? "quotation" : "pos", id: res.id, date: savedAt });
        setLastDoc(doc);
        setLastRow(res.id ? { id: res.id, doc_number: res.invoiceNumber, doc_type: kind, customer_name: r.customerName || null, customer_phone: r.customerPhone || null, grand_total: total, created_at: savedAt.toISOString(), payload: JSON.stringify(posData.ui), status: "active" } : null);
        if (!res.duplicate) {
          if (print) void pc.print(doc);
          if (kind === "sale" && cfg.sales.autoPdf) void pc.pdf(doc);
        }
        // Save aur Save + Print dono ke baad PDF preview (Print / Save PDF / WhatsApp / Email)
        if (onSaved) savedDoc = doc; else pc.preview(doc, false, cf.previewActions(res.id, res.invoiceNumber, kind === "sale" ? receiptBook(final, res.id) : undefined));
        toast.success(`${kind === "quotation" ? (estimate ? "Estimate" : "Quotation") : "Sale"} saved: ${res.invoiceNumber}${res.duplicate ? " (already saved)" : ""}${res.change > 0 ? ` — return change Rs ${money(res.change)}` : ""}`);
        setEstimate(false);
      }
      qc.invalidateQueries({ queryKey: ["products"] }); qc.invalidateQueries({ queryKey: ["pos-products"] });
      qc.invalidateQueries({ queryKey: ["pos-docs"] });
      qc.invalidateQueries({ queryKey: ["pos-sales"] });
      qc.invalidateQueries({ queryKey: ["pos-balance"] });
      qc.invalidateQueries({ queryKey: ["pos-customers"] });
      reset();
      if (kind !== "held") onSaved?.(savedDoc);
      return { id: res.id as string | undefined, number: res.invoiceNumber };
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Unable to save invoice. Please try again.");
    } finally {
      submitLock.current = false;
      setSaving(false);
    }
  };

  const openDoc = (d: PosDocRow, asInvoice: boolean) => {
    try {
      const ui = d.payload ? (JSON.parse(d.payload) as Partial<{ cart: CartLine[]; billDiscount: string; discType: "amt" | "pct"; delivery: string; notes: string; creditTax: { enabled: boolean; percent: number; name?: string }; customerName: string; customerPhone: string; customerAddress: string; customerCityArea: string; courierServiceName: string; goodsAddaName: string; customerRef: string; customFields: { label: string; value: string; show?: boolean; sizePt?: number; addToTotal?: boolean }[] }>) : {};
      const legacyTax = (ui.customFields ?? []).find((f) => /^Credit tax \([\d.]+%\)$/.test(f.label));
      const restoredTax = creditTaxSettings(ui.creditTax ?? (legacyTax ? { enabled: true, percent: Number(legacyTax.label.match(/[\d.]+/)?.[0]) } : DEFAULT_CREDIT_TAX));
      setCreditTaxEnabled(restoredTax.enabled);
      setCreditTaxPct(String(restoredTax.percent));
      setCreditTaxName(restoredTax.name);
      setCart(ui.cart ?? []);
      setBillDiscount(ui.billDiscount ?? "");
      setDiscType(ui.discType ?? "amt");
      setDelivery(ui.delivery ?? "");
      setNotes(ui.notes ?? "");
      setCustomerName(ui.customerName ?? d.customer_name ?? "");
      setCustomerPhone(ui.customerPhone ?? d.customer_phone ?? "");
      setCustomerAddress(ui.customerAddress ?? "");
      setCustomerCityArea(ui.customerCityArea ?? "");
      setCustomerRef(ui.customerRef ?? "");
      // A reopened bill keeps the salesman it was saved with.
      setSalesman((ui as { salesmanId?: string }).salesmanId ?? d.salesman_id ?? d.created_by ?? "");
      setCustomPct("");
      if (customPctShown) void getSaleCustomCommission({ data: { id: d.id } }).then((r) => { if (r.pct != null) setCustomPct(String(r.pct)); }).catch(() => {});
      setCourierServiceName(ui.courierServiceName ?? "");
      setGoodsAddaName(ui.goodsAddaName ?? "");
      setCustomFieldValues(Object.fromEntries(cfg.printing.customFields.map((field, index) => {
        const saved = (ui.customFields ?? []).find((f) => f.label === field.label);
        return [index, saved?.value ?? ""];
      })));
      setCustomFieldTotals(Object.fromEntries(cfg.printing.customFields.map((field, index) => {
        const saved = (ui.customFields ?? []).find((f) => f.label === field.label);
        return [index, saved?.addToTotal ?? false];
      })));
      setCustomFieldOn(Object.fromEntries(cfg.printing.customFields.map((field, index) => {
        const saved = (ui.customFields ?? []).find((f) => f.label === field.label);
        return [index, Boolean(saved && (saved.value?.trim() || saved.addToTotal))];
      })));
      const savedPays = (ui as { pays?: { method: string; amount: string }[] }).pays;
      setPays(Array.isArray(savedPays) && savedPays.length ? savedPays.map((p) => ({ method: p.method as PayMethod, amount: String(p.amount ?? "") })) : [{ method: "Cash", amount: "" }]);
      const docType = (d as PosDocRow & { doc_type?: string }).doc_type ?? (docsOpen === "quotation" ? "quotation" : "held");
      // Editing a saved invoice / return keeps its number (the database re-saves under it).
      setManualNumber(docType === "quotation" ? (asInvoice ? estimateInvoiceNumber(d.doc_number) : d.doc_number) : docType === "sale" || docType === "return" ? d.doc_number : "");
      setEditing(asInvoice || docType === "quotation" ? { id: d.id, number: d.doc_number, docType, createdAt: docType === "held" ? undefined : d.created_at, prev: { phone: (ui.customerPhone ?? d.customer_phone ?? "").replace(/\D/g, ""), amount: (ui as { previousBalance?: number }).previousBalance } } : null);
      if (docType === "quotation") setEstimate(!asInvoice);
      setDocsOpen(null);
      toast.success(`${d.doc_number} opened — now Save`);
    } catch {
      toast.error("Could not open bill");
    }
  };

  // POS Invoices se "Convert to Invoice" — estimate wapas kholne ke liye handoff.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("pos-open-doc");
      if (!raw) return;
      sessionStorage.removeItem("pos-open-doc");
      const d = JSON.parse(raw) as PosDocRow & { doc_type?: string; convert?: boolean };
      openDoc(d, true);
      if (d.convert) {
        // Estimate -> Invoice: replace only the QT prefix, retaining the serial.
        setEstimate(false);
        setManualNumber(estimateInvoiceNumber(d.doc_number));
      } else if (d.doc_type === "quotation") setEstimate(true);
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keyboard shortcuts (mouse-free POS). Full list in SHORTCUTS / guide dialog.
  const shortcutsRef = useRef(true);
  shortcutsRef.current = cfg.pos.shortcuts;
  const custRef = useRef<HTMLDivElement>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const keysRef = useRef({ checkout, reset, setEstimate, setPartyOpen, setDocsOpen, setGuideOpen, setCart, pfOn });
  keysRef.current = { checkout, reset, setEstimate, setPartyOpen, setDocsOpen, setGuideOpen, setCart, pfOn };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!activeRef.current) return;
      const k = keysRef.current;
      const key = e.key.toLowerCase();
      const act = (fn: () => void) => { e.preventDefault(); e.stopPropagation(); fn(); };
      if (e.key === "F1" || (e.ctrlKey && key === "/")) return act(() => k.setGuideOpen((o) => !o));
      if (e.key === "Escape") { k.setGuideOpen(false); return; }
      if (!shortcutsRef.current) return;
      const focusPay = () => payRef.current?.querySelector<HTMLElement>("input,select")?.focus();
      const focusCust = () => custRef.current?.querySelector<HTMLElement>("input")?.focus();
      if (e.key === "F2") act(() => k.reset());
      else if (e.key === "F4") act(() => scanRef.current?.focus());
      else if (e.key === "F8") act(focusPay);
      else if (e.key === "F9") act(() => void k.checkout("sale", true));
      else if (e.key === "F10") act(() => void k.checkout("held", false));
      else if (e.ctrlKey && !e.altKey && key === "s") act(() => void k.checkout("sale", true));
      // In a paste box Ctrl+Enter means "add these", never "save the bill".
      else if (e.ctrlKey && e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement)) act(() => void k.checkout("sale", false));
      else if (e.ctrlKey && e.shiftKey && key === "h") act(() => void k.checkout("held", false));
      else if (e.ctrlKey && e.shiftKey && e.key === "Backspace") act(() => k.setCart((p) => p.slice(0, -1)));
      else if (e.altKey && !e.ctrlKey) {
        if (key === "c") act(focusCust);
        else if (key === "s" || key === "i") act(() => scanRef.current?.focus());
        else if (key === "m") act(focusPay);
        else if (key === "p") act(() => k.setPartyOpen((o) => !o));
        else if (key === "e") act(() => { if (k.pfOn("billing", "Estimate / quotation")) k.setEstimate((v) => !v); });
        else if (key === "h") act(() => { if (k.pfOn("billing", "Hold / restore bill")) k.setDocsOpen("held"); });
        else if (key === "q") act(() => { if (k.pfOn("billing", "Estimate / quotation")) k.setDocsOpen("quotation"); });
        else if (key === "n") act(() => k.reset());
        else if (key === "k") act(() => k.setGuideOpen((o) => !o));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  /** Pushes the current (unsaved) bill with the popup's details; nothing is saved in the POS. */
  const pushDraft = (message: string) => {
    if (!cart.length) return toast.error("Add at least one item to the bill first");
    // No number yet: ConfirmFlow reserves the next real number and the bill keeps it, so saving uses the same number.
    const number = (displayedNumber || editing?.number || "").trim() || undefined;
    cf.push({
      label: estimate ? "Estimate" : "Bill",
      draft: {
        clientRef: docRef.current, orderNumber: number, kind: estimate ? "quotation" : "sale", sourceSaleId: editing?.id || undefined,
        name: customerName.trim(), phone: customerPhone.trim(), city: customerCityArea.trim(), address: customerAddress.trim(),
        total, delivery: n(delivery), paid: Math.min(paidNum, total), note: message,
        lines: cart.map((l) => ({ name: l.name, qty: l.qty, rate: l.price, sku: l.sku || undefined, unit: packLabel(l) })),
      },
      // Another courier as shipping method: its booking form opens with this bill's details (linked when the invoice is saved).
      book: estimate ? undefined : receiptBook(receipt(displayedNumber || editing?.number || "Draft"), editing?.id && editing.docType !== "quotation" ? editing.id : null),
      onNumber: (num) => { if (!editing && !manualNumber.trim()) { setManualNumber(num); cfReserved.current = { num, kind: estimate ? "quotation" : "sale" }; toast.message(`${estimate ? "Estimate" : "Invoice"} number ${num} reserved — this bill will save with it`); } },
    });
  };
  const share = async (r: ReceiptInput) => {
    const text = receiptText(r);
    try {
      if (navigator.share) await navigator.share({ title: r.invoiceNumber, text });
      else { await navigator.clipboard.writeText(text); toast.success("Bill copied"); }
    } catch { /* user ne cancel kiya */ }
  };

  const Shell = tabbed ? BareShell : AppShell;
  return (
    <Shell title="POS Billing" subtitle="Counter + phone sales" active="/pos" wide>
      {/* On a low screen (phone keyboard open, landscape) the save bar scrolls with the bill instead of covering it. */}
      <div className="flex min-h-0 flex-1 flex-col [@media(max-height:520px)]:block [@media(max-height:520px)]:overflow-y-auto">
      <div ref={pageRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-4 pt-3 [@media(max-height:520px)]:overflow-visible">
        {tabbed ? null : <PosSubnav />}
        {convertConfirmEl}
        <ProductEditDialog name={editItem} onClose={() => setEditItem(null)} onSaved={onItemSaved} />
        {guideOpen ? <ShortcutGuide onClose={() => setGuideOpen(false)} /> : null}
        {pinNode}
        {pc.node}
        {cf.node}
        {guardNode}
        {waDoc ? <WhatsAppSendDialog doc={waDoc} onClose={() => setWaDoc(null)} /> : null}
        <PosAlerts cfg={cfg} products={products} credit={balance?.found && balance.creditLimit != null && balance.balance + Math.max(0, total - paidNum) > balance.creditLimit ? { limit: balance.creditLimit, after: balance.balance + Math.max(0, total - paidNum) } : null} />
            <BarcodeScannerDialog
              open={camOpen}
              onOpenChange={setCamOpen}
              onCode={(code) => {
                setCamOpen(false);
                if (!handleCode(code)) {
                  setPendingCode(code.toUpperCase());
                  toast.error("This barcode is not linked to any product — choose a product to link it");
                }
                scanRef.current?.focus();
              }}
            />

        {/* 1. What is being made: type, number, date, and ways to open another bill */}
        <section aria-label="Bill" className={CARD}>
          <h1 className="sr-only">{estimate ? "Estimate" : "Sale"}</h1>
          <div className="flex flex-wrap items-center gap-2 p-3">
            <div className="flex gap-1 rounded-lg bg-muted p-1 max-sm:order-first" role="group" aria-label="Document type" title="Switch Invoice / Estimate (Alt+E)">
              <Button type="button" size="sm" variant={estimate ? "ghost" : "default"} aria-pressed={!estimate} onClick={() => setEstimate(false)} className="h-9 min-w-20"><Keyed keys={keysOn && estimate && "Alt+E"}>Invoice</Keyed></Button>
              <Button type="button" size="sm" variant={estimate ? "default" : "ghost"} aria-pressed={estimate} onClick={() => setEstimate(true)} className="h-9 min-w-20" data-pf={pf("billing", "Estimate / quotation")}><Keyed keys={keysOn && !estimate && "Alt+E"}>Estimate</Keyed></Button>
            </div>
            <span className="text-xs text-muted-foreground max-sm:hidden">{editing ? <b className="text-foreground">{displayedNumber || editing.number}</b> : "New"}</span>
                          <input
                aria-label="Invoice number (optional)"
                className="h-9 w-32 rounded-md border border-input bg-background px-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                value={editing?.docType === "quotation" ? displayedNumber : manualNumber}
                readOnly={editing?.docType === "quotation"}
                onChange={(e) => setManualNumber(e.target.value)}
                placeholder="Invoice # (auto)"
                title="Leave empty for automatic number, or type your own invoice number"
              />
            <span className="text-xs tabular-nums text-muted-foreground max-sm:order-first max-sm:ml-auto">{billDate(estimate ? "quotation" : "sale").toLocaleDateString("en-PK")}</span>
                          {salesmanShown ? <label data-pf={pf("access", "Salesman commission")} className="inline-flex items-center gap-1.5 font-medium" title="Who made this sale — their commission is counted on this bill's profit">
                Salesman
                <select aria-label="Salesman" className="h-8 max-w-40 rounded-md border border-input bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring" value={salesman || salesmen?.me || ""} onChange={(e) => setSalesman(e.target.value)}>
                  {salesman && !salesmen?.members.some((m) => m.id === salesman) ? <option value={salesman}>Former staff</option> : null}
                  {salesmen?.members.map((m) => <option key={m.id} value={m.id}>{m.name}{m.id === salesmen.me ? " (me)" : ""}</option>)}
                </select>
              </label> : null}
              {customPctShown ? <label data-pf={pf("access", "Salesman commission")} className="inline-flex items-center gap-1.5 font-medium" title="Custom commission % for this bill only. Leave empty to use the salesman's usual percentage.">
                Custom %
                <input aria-label="Custom commission percent for this bill" inputMode="decimal" maxLength={6} placeholder="Auto" value={customPct} onChange={(e) => setCustomPct(e.target.value.replace(/[^0-9.]/g, ""))} aria-invalid={customPctBad}
                  className={`h-8 w-16 rounded-md border bg-background px-2 text-right text-xs tabular-nums text-foreground focus:outline-none focus:ring-1 focus:ring-ring ${customPctBad ? "border-destructive" : "border-input"}`} />
              </label> : null}
            <div className="bill-tools flex flex-wrap lg:max-2xl:[&>button>svg]:hidden items-center gap-1.5 max-sm:contents lg:ml-auto">
              <StoreSwitcher />
              <Button type="button" size="sm" variant="outline" disabled={!cart.length} onClick={() => pc.preview(toChallan(receiptToDoc(receipt(displayedNumber || editing?.number || "Draft"), { date: billDate(estimate ? "quotation" : "sale") })), false)} title="Delivery order (D-O) for this bill" data-pf={pf("documents", "D-O")}><Truck /> D-O</Button>
              <Button data-pf={pf("billing", "Hold / restore bill")} type="button" variant="outline" size="sm" onClick={() => setDocsOpen("held")} title="Held bills (Alt+H)"><FolderOpen /> <Keyed keys={keysOn && "Alt+H"}>Held bills</Keyed></Button>
              <Button data-pf={pf("billing", "Estimate / quotation")} type="button" variant="outline" size="sm" onClick={() => setDocsOpen("quotation")} title="Quotations (Alt+Q)"><FileText /> <Keyed keys={keysOn && "Alt+Q"}>Quotations</Keyed></Button>
              <Button type="button" variant="outline" size="sm" onClick={() => reset()} title="New bill (F2 / Alt+N)"><RotateCcw /> <Keyed keys={keysOn && "F2 / Alt+N"}>New bill</Keyed></Button>
              <Button type="button" size="sm" variant="outline" className="hidden sm:inline-flex" onClick={() => setGuideOpen(true)} aria-label="Shortcuts (F1)" title="All keyboard shortcuts (F1, Alt+K or Ctrl+/)"><Keyboard /> <Keyed keys="F1 / Alt+K">All keys</Keyed></Button>
            </div>
          </div>
          {editing ? <p className="border-t border-border bg-primary/10 px-4 py-2 text-xs text-foreground">Open: <b>{editing.number}</b> — {editing.docType === "sale" || editing.docType === "return" ? "saving updates it under the same number and adjusts stock." : "this will close when saved."} <button className="underline" onClick={() => { if (editing.docType !== "quotation" && manualNumber.trim() === editing.number) setManualNumber(""); setEditing(null); }}>Detach</button></p> : null}
          {last ? (
              <div className="flex items-center gap-2 overflow-x-auto border-t border-border px-3 py-2 text-sm [&>*]:shrink-0">
                <button type="button" className="font-semibold underline decoration-dotted underline-offset-4 hover:text-primary" title="Preview this bill" onClick={() => lastDoc && pc.preview(lastDoc, true)}>Last: {last.invoiceNumber}</button>
                {lastRow && (lastRow.doc_type === "quotation" || can("edit_sale")) ? <Button data-pf={pf("documents", "Edit / cancel invoice")} size="sm" variant="outline" onClick={() => { if (cart.length) { toast.error("Save or clear the current bill first, then edit the last one"); return; } openDoc(lastRow, lastRow.doc_type !== "quotation"); }}><Pencil /> Edit</Button> : null}
                <Button size="sm" variant="outline" onClick={() => lastDoc && pc.print(lastDoc, { reprint: true })}><Printer /> Reprint</Button>
                <Button size="sm" variant="outline" onClick={() => lastDoc && pc.preview(lastDoc, true, lastDoc.kind === "pos" || lastDoc.kind === "quotation" ? cf.previewActions(lastDoc.id, last.invoiceNumber, lastDoc.kind === "pos" && last ? receiptBook(last, lastDoc.id ?? null) : undefined) : undefined)}><ReceiptText /> Preview</Button>
                <Button data-pf={pf("documents", "PDF download")} size="sm" variant="outline" onClick={() => lastDoc && pc.pdf(lastDoc)}><Download /> PDF</Button>
                <Button size="sm" variant="outline" onClick={() => share(last)}><Share2 /> Share</Button>
                <Button data-pf={pf("documents", "WhatsApp bill sharing")} size="sm" variant="outline" onClick={() => setWaDoc(lastDoc)}><MessageCircle /> WhatsApp</Button>
                {cf.available && (lastDoc?.kind === "pos" || (cf.isConfirmFlow && lastDoc?.kind === "quotation")) && lastDoc.id ? <Button size="sm" variant="outline" disabled={cf.busy === lastDoc.id} onClick={() => cf.push({ saleId: lastDoc.id!, label: last.invoiceNumber, book: lastDoc.kind === "pos" ? receiptBook(last, lastDoc.id!) : undefined })}><Send /> {cf.label}</Button> : null}
              </div>
            ) : null}
          {docsOpen ? <div className="border-t border-border p-3"><DocsList kind={docsOpen} onClose={() => setDocsOpen(null)} onOpen={openDoc} /></div> : null}
        </section>

        {/* 2. Customer */}
        <section aria-label="Customer" className={`${CARD} p-3 sm:p-4`}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <SectionTitle icon={<User className="size-4" />} title="Customer" hint={keysOn && "Alt+C"} />
            {balance?.found && Math.abs(balance.balance) > 0.009 ? (
              <span title="Customer outstanding balance before this bill" className={`inline-flex shrink-0 items-center rounded-full border px-3 py-1 text-xs font-semibold ${balance.balance > 0 ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/40 bg-primary/10 text-primary"}`}>
                {balance.balance > 0 ? "Dues" : "Advance"}: Rs {money(Math.abs(balance.balance))}
              </span>
            ) : null}
            <div className="ml-auto flex items-center gap-1.5">
              <ContactPickButton onPick={(c) => { setCustomerName(c.name); setCustomerPhone(c.phone); clearPickedDetails(); }} />
              <Button type="button" size="sm" variant="outline" aria-expanded={custPaste} onClick={() => setCustPaste((o) => !o)} title="Paste customer details from a message"><ClipboardPaste /> Paste<span className="-ml-1 max-sm:sr-only"> details</span></Button>
              <Button type="button" size="sm" variant="outline" aria-expanded={partyOpen} onClick={() => setPartyOpen((o) => !o)} title="Add new party (Alt+P)"><UserPlus /> <Keyed keys={keysOn && "Alt+P"}>New party</Keyed></Button>
            </div>
          </div>
          <div ref={custRef} className="grid grid-cols-2 gap-2 md:grid-cols-12">
            <Field label="Name" className="col-span-2 md:col-span-4"><PosCustomerSearch field="name" className={fieldCls} value={customerName} onChange={(v) => { setCustomerName(v); clearPickedDetails(); }} onPick={pickCustomer} placeholder="Customer name" /></Field>
            <Field label="Phone" className="md:col-span-3"><PosCustomerSearch field="phone" className={fieldCls} value={customerPhone} onChange={(v) => { setCustomerPhone(v); clearPickedDetails(); }} onPick={pickCustomer} placeholder="Phone" /></Field>
            <Field label="City / Area" className="md:col-span-3"><input aria-label="City / Area" className={fieldCls} value={customerCityArea} onChange={(e) => { pickedCustomer.current = false; setCustomerCityArea(e.target.value); }} placeholder="—" /></Field>
            <Field label="Ref no." pfKey={pf("billing", "Customer rate reference")} className={`md:col-span-2 ${moreCustomer}`}><input aria-label="Customer reference number" title="Customer reference no. — uses this customer's previous rates on any phone" className={fieldCls} value={customerRef} onChange={(e) => setCustomerRef(e.target.value.slice(0, 40))} placeholder="—" /></Field>
            <Field label="Address" className={`max-md:col-span-2 md:col-span-6 ${moreCustomer}`}><input aria-label="Customer address" className={fieldCls} value={customerAddress} onChange={(e) => { pickedCustomer.current = false; setCustomerAddress(e.target.value); }} placeholder="—" /></Field>
            <Field label="Courier" className={`md:col-span-3 ${moreCustomer}`}><input aria-label="Courier service" className={fieldCls} value={courierServiceName} onChange={(e) => { pickedCustomer.current = false; setCourierServiceName(e.target.value); }} placeholder="—" /></Field>
            <Field label="Goods adda" className={`md:col-span-3 ${moreCustomer}`}><input aria-label="Goods adda" className={fieldCls} value={goodsAddaName} onChange={(e) => { pickedCustomer.current = false; setGoodsAddaName(e.target.value); }} placeholder="—" /></Field>
          </div>
          {moreCustomer ? <Button type="button" size="sm" variant="ghost" className="mt-2 w-full md:hidden" onClick={() => setCustMore(true)}><ChevronDown /> Address, courier, goods adda, ref no.</Button> : null}
          <CustomerPasteBox open={custPaste} onOpenChange={setCustPaste} onApply={(c) => {
              if (c.name) setCustomerName(c.name);
              if (c.phone) setCustomerPhone(c.phone);
              if (c.address) setCustomerAddress(c.address);
              if (c.city) setCustomerCityArea(c.city);
              if (c.goodsAdda) setGoodsAddaName(c.goodsAdda);
              if (c.courier) setCourierServiceName(c.courier);
            }} />
            {partyOpen ? (
              <div className="mt-3 rounded-lg border border-primary/40 bg-accent/30 p-3">
                <p className="mb-2 text-sm font-bold text-foreground">Add new party</p>
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
                  <input className={inputCls} placeholder="Name *" value={party.name} onChange={(e) => setParty((p) => ({ ...p, name: e.target.value }))} />
                  <ContactPickButton className="col-span-2 w-full gap-2" onPick={(c) => setParty((p) => ({ ...p, name: c.name || p.name, phone: c.phone }))} />
                  <input className={inputCls} placeholder="Phone *" inputMode="tel" value={party.phone} onChange={(e) => setParty((p) => ({ ...p, phone: e.target.value.replace(/[^\d+\s-]/g, "") }))} />
                  <input className={inputCls} placeholder="City" value={party.city} onChange={(e) => setParty((p) => ({ ...p, city: e.target.value }))} />
                  <input className={inputCls} placeholder="Address" value={party.address} onChange={(e) => setParty((p) => ({ ...p, address: e.target.value }))} />
                  <input className={inputCls} placeholder="Courier service name" value={party.courierServiceName} onChange={(e) => setParty((p) => ({ ...p, courierServiceName: e.target.value }))} />
                  <input className={inputCls} placeholder="Goods adda name" value={party.goodsAddaName} onChange={(e) => setParty((p) => ({ ...p, goodsAddaName: e.target.value }))} />
                </div>
                <div className="mt-2 flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setPartyOpen(false)}>Cancel</Button>
                  <Button type="button" size="sm" disabled={partySaving} onClick={addParty}>{partySaving ? "Saving…" : "Save party"}</Button>
                </div>
              </div>
            ) : null}
        </section>

        {/* 3. Items: search strip, then the bill lines in the same columns */}
        <section aria-label="Items" className={`${CARD} overflow-hidden`}>
          <div className="flex flex-wrap items-center gap-2 p-3 sm:px-4">
            <SectionTitle icon={<Package className="size-4" />} title="Items" hint={keysOn && "F4 / Alt+S"} />
            {cart.length ? <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-bold text-foreground">{cart.length}</span> : null}
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
                            {onlineShown ? <label data-pf={pf("billing", "Online sale / wholesale rates")} className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-xs font-medium ${onlineRates ? "border-primary bg-primary/10 text-foreground" : "border-border"}`} title="On: online sale/wholesale rates. Off: regular rates.">
                <Switch checked={onlineRates} onCheckedChange={setOnlineRates} aria-label="Online rates" />
                Online rates
              </label> : null}
              <Button type="button" size="sm" variant="outline" aria-expanded={itemsPaste} onClick={() => setItemsPaste((o) => !o)}><ListPlus /> Paste<span className="-ml-1 max-sm:sr-only"> items</span></Button>
              <Button type="button" size="sm" variant={showGrid ? "secondary" : "outline"} onClick={toggleGrid} aria-expanded={showGrid} aria-label={showGrid ? "Hide shortcuts" : "Show product shortcuts"} title={showGrid ? "Hide product shortcuts" : "Show product shortcuts"}><LayoutGrid /> <span><span className="max-sm:hidden">Product s</span><span className="sm:hidden">S</span>hortcuts</span></Button>
            </div>
          </div>
                      {pendingCode ? (
              <div className="mx-3 mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-primary bg-accent p-2.5 text-xs text-accent-foreground">
                <span>Barcode <b>{pendingCode}</b> is new — search for a product below and press <b>Link</b>, next time scanning will add it directly.</span>
                <Button size="sm" variant="ghost" onClick={() => { setPendingCode(null); setTerm(""); }}>Cancel</Button>
              </div>
            ) : null}
                    <ItemsPasteBox
            open={itemsPaste}
            onOpenChange={setItemsPaste}
            isKnown={(name) => products.some((x) => x.name.toLowerCase() === name.trim().toLowerCase())}
            onApply={async (items) => {
              for (const it of items) {
                const p = products.find((x) => x.name.toLowerCase() === it.name.trim().toLowerCase());
                if (p) add(p, undefined, { qty: it.qty, price: it.price, unit: it.unit });
              }
            }}
            onCreate={async (it) => {
              await createPosProduct({ data: { name: it.name.trim() } });
              const p = { name: it.name.trim(), unit: it.unit || "Piece", p100: null, p250: null, p500: null, sale: 0, stock: null, customSale: null, customP100: null, customP250: null, customP500: null } as DbProduct;
              add(p, "sale", { qty: it.qty, price: it.price ?? 0, unit: it.unit });
              qc.invalidateQueries();
            }}
            findSimilar={(name) => {
              const words = name.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 2);
              return products
                .filter((x) => words.some((w) => x.name.toLowerCase().includes(w)))
                .slice(0, 8)
                .map((x) => x.name);
            }}
            searchInventory={(t) => {
              const q = t.trim().toLowerCase();
              return q ? products.filter((x) => productHas(x, q)).slice(0, 20).map((x) => x.name) : [];
            }}
            onPickSimilar={(name, it) => {
              const p = products.find((x) => x.name === name);
              if (p) add(p, undefined, { qty: it.qty, price: it.price, unit: it.unit });
            }}
          />
                      {gridVisible ? (
              <div className="grid max-h-[22rem] grid-cols-2 gap-2 overflow-y-auto border-t border-border bg-surface-2/50 p-3 sm:grid-cols-3 lg:grid-cols-5">
                {results.map((p) => {
                  const price = priceFor(p, rate);
                  return (
                    <Button
                      key={p.name}
                      type="button"
                      variant="outline"
                      onClick={() => (pendingCode ? saveLink(pendingCode, p) : add(p))}
                      disabled={price == null}
                      className="h-auto min-h-16 flex-col items-start whitespace-normal p-2.5 text-left"
                    >
                      <p className="line-clamp-2 text-sm font-semibold text-foreground">{p.name}</p>
                      <ItemCode item={p} />
                      <p className="mt-1 text-xs text-muted-foreground">
                        {price != null ? `Rs ${money(price)}` : "No rate"} · stock <span className={p.stock != null && p.stock < 0 ? "font-bold text-destructive" : ""}>{p.stock ?? "-"}</span>
                      </p>
                      {pendingCode ? <p className="mt-1 text-xs font-bold text-primary">Link</p> : null}
                    </Button>
                  );
                })}
                {!results.length ? <p className="col-span-full py-6 text-center text-sm text-muted-foreground">No products found. Set product rates and stock in Inventory.</p> : null}
              </div>
            ) : null}
          <div className="border-t border-border">
                        <div className="overflow-x-auto">
            <div className="md:min-w-[750px]">
              <div className={`mhead mgrid grid ${COLS} border-b border-border bg-surface-2 text-[11px] font-bold uppercase text-muted-foreground`}>
                <span className="px-2 py-3" />
                <span className="px-2 py-3">Item</span>
                <span className="px-2 py-3">Weight</span>
                <span className="px-2 py-3">Size</span>
                <span className="px-2 py-3 text-center">Qty</span>
                <span className="px-2 py-3">Unit</span>
                <span className="px-2 py-3">Price / unit</span>
                <span className="px-2 py-3 text-right">Amount</span>
                <span />
              </div>
              <div className="entry-bar relative">
                 <div className={`billing-entry sale-entry mgrid grid ${COLS} items-center py-2.5 max-md:py-3`}>
                  <span className="px-1 text-center text-xs font-bold text-primary-foreground" aria-hidden="true"><span className="mx-auto grid size-7 place-items-center rounded-full bg-primary">{cart.length + 1}</span></span>
                  <div className="px-1.5">
                  <div data-search-box="" className="item-search flex h-12 min-w-0 items-center gap-1 rounded-xl border-2 border-primary/50 bg-card pl-3 pr-1 shadow-sm transition-colors focus-within:border-primary">
                    {staged ? <CheckCircle2 className="size-5 shrink-0 text-success" /> : <Search className="size-5 shrink-0 text-primary" />}
              <input
                ref={scanRef}
                value={term}
                role="combobox"
                aria-expanded={dropOpen}
                aria-autocomplete="list"
                aria-controls={listOpen ? listId : undefined}
                aria-activedescendant={listOpen && marked >= 0 ? `${listId}-${marked}` : undefined}
                autoComplete="off"
                enterKeyHint="next"
                onChange={(e) => { setTerm(e.target.value); setStaged(null); setPendingNew(null); setHi(-1); setDropOpen(true); resetSf(); }}
                onFocus={() => { if (!staged && !pendingNew) setDropOpen(true); }}
                onBlur={() => setTimeout(() => { if (document.activeElement !== scanRef.current) setDropOpen(false); }, 150)}
                onKeyDown={(e) => {
                  const list = term.trim() ? results : [];
                  if (e.key === "ArrowDown" && list.length) {
                    e.preventDefault(); setDropOpen(true); setHi((h) => (Math.max(h, pendingCode ? -1 : 0) + 1) % list.length);
                  } else if (e.key === "ArrowUp" && list.length) {
                    e.preventDefault(); setHi((h) => (h <= 0 ? list.length - 1 : h - 1));
                  } else if (e.key === "Escape") {
                    setDropOpen(false); setHi(-1);
                  } else if (e.key === "Enter" && term.trim()) {
                    e.preventDefault();
                    const t = term.trim().toLowerCase();
                    const scale = cfg.pos.weightBarcode;
                    const scan = (scale.enabled && pfOn("billing", "Scale barcodes") && !!scale.prefix && t.startsWith(scale.prefix)) || products.some((p) => p.barcode?.toLowerCase() === t || p.sku?.toLowerCase() === t) || !!links[t.toUpperCase()];
                    if (!staged && scan && handleCode(term)) {
                      setDropOpen(false); setHi(-1);
                    } else if (staged && t === staged.name.toLowerCase()) {
                      add(staged, undefined, stagedOverrides()); setTerm(""); setStaged(null); setHi(-1); resetSf();
                    } else if (hi >= 0 && list[hi]) {
                      if (pendingCode) saveLink(pendingCode, list[hi]); else stage(list[hi]);
                    } else if (pendingCode) {
                      onScan();
                    } else {
                      const exact = results.find((p) => p.name.toLowerCase() === t);
                      const pick = exact ?? list[0];
                      if (pick) stage(pick); else newOrSave();
                    }
                  }
                }}
                placeholder="Search or scan item"
                aria-label="Search or scan item"
                className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-base font-semibold text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground"
              />
                  {(term.trim() || staged || pendingNew) ? (
                    <Button type="button" size="icon-sm" variant="ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => { setTerm(""); setStaged(null); setPendingNew(null); setHi(-1); resetSf(); scanRef.current?.focus(); setDropOpen(false); }} aria-label="Clear item search" title="Clear — remove typed or staged item" className="size-9 shrink-0 rounded-lg text-muted-foreground"><X className="size-4" /></Button>
                  ) : null}
                    <Button data-pf={pf("billing", "Barcode scanning")} type="button" size="icon-sm" variant="ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => setCamOpen(true)} aria-label="Scan barcode with camera" title="Scan barcode with camera" className="size-9 shrink-0 rounded-lg bg-primary/10 text-primary"><ScanBarcode className="size-5" /></Button>
                  </div>
                  </div>
                  <div onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.ctrlKey || e.altKey || e.metaKey || savingNew || !(staged || pendingNew)) return;
                    e.preventDefault(); e.stopPropagation(); confirmStaged();
                  }} className="contents">
                  <label className="min-w-0 px-1.5">
                    <span className="sr-only">Weight</span>
                    <input
                      value={sf.weight}
                      placeholder="—"
                      onChange={(e) => setSf((s) => ({ ...s, weight: e.target.value }))}
                      className="h-11 w-full min-w-0 rounded-lg border border-input bg-card px-2 text-sm outline-none placeholder:text-xs focus:border-ring"
                    />
                  </label>
                  <label className="min-w-0 px-1.5">
                    <span className="sr-only">Size</span>
                    <input
                      value={sf.size}
                      placeholder="—"
                      onChange={(e) => setSf((s) => ({ ...s, size: e.target.value }))}
                      className="h-11 w-full min-w-0 rounded-lg border border-input bg-card px-2 text-sm outline-none placeholder:text-xs focus:border-ring"
                    />
                  </label>
                  <label className="min-w-0 px-1.5">
                    <span className="sr-only">Qty</span>
                    <input
                      value={sf.qty}
                      placeholder="0"
                      inputMode="decimal"
                      onChange={(e) => {
                        const qty = e.target.value;
                        setSf((s) => {
                          const q = Number(qty);
                          let nextPrice = s.price;
                          if (staged && !sfPriceManual && Number.isFinite(q)) {
                            const salePrice = priceFor(staged, rate);
                            if (salePrice != null) {
                              nextPrice = String(autoRate({ qty: q, price: salePrice, basePrice: salePrice, wholesalePrice: staged.wholesale ?? null, wholesaleMinQty: staged.wholesaleMinQty ?? null }));
                            }
                          }
                          const pr = Number(nextPrice);
                          return { ...s, qty, price: nextPrice, amount: Number.isFinite(q) && Number.isFinite(pr) && nextPrice !== "" ? String(r2local(q * pr)) : s.amount };
                        });
                      }}
                      className="h-11 w-full min-w-0 rounded-lg border border-input bg-card px-2 text-center text-sm font-semibold outline-none placeholder:text-xs focus:border-ring"
                    />
                  </label>
                  <label className="min-w-0 px-1.5">
                    <span className="sr-only">Unit</span>
                    <UnitSelect
                      value={sf.unit}
                      onChange={(v) => setSf((s) => ({ ...s, unit: v }))}
                      className="h-11 w-full min-w-0 rounded-lg border border-input bg-card px-1 text-sm outline-none placeholder:text-xs focus:border-ring"
                    />
                  </label>
                  <label className="min-w-0 px-1.5">
                    <span className="sr-only">Price/Unit</span>
                    <input
                      value={sf.price}
                      placeholder="0"
                      inputMode="decimal"
                      onChange={(e) => {
                        const price = e.target.value;
                        setSfPriceManual(true);
                        setSf((s) => {
                          const q = Number(s.qty), pr = Number(price);
                          return { ...s, price, amount: Number.isFinite(q) && Number.isFinite(pr) && price !== "" ? String(r2local(q * pr)) : s.amount };
                        });
                      }}
                      className="h-11 w-full min-w-0 rounded-lg border border-input bg-card px-2 text-right text-sm outline-none placeholder:text-xs focus:border-ring"
                    />
                  </label>
                  <label className="min-w-0 px-1.5">
                    <span className="sr-only">Amount</span>
                    <input
                      value={sf.amount}
                      placeholder="0"
                      inputMode="decimal"
                      onChange={(e) => {
                        const amount = e.target.value;
                        setSfPriceManual(true);
                        setSf((s) => {
                          const q = Number(s.qty), am = Number(amount);
                          return { ...s, amount, price: Number.isFinite(q) && q > 0 && Number.isFinite(am) && amount !== "" ? String(r2local(am / q)) : s.price };
                        });
                      }}
                      className="h-11 w-full min-w-0 rounded-lg border border-input bg-card px-2 text-right text-sm font-semibold outline-none focus:border-ring"
                    />
                  </label>
                  </div>
                  <div className="px-1">
                    <Button type="button" size="icon" disabled={savingNew || !term.trim()} onMouseDown={(e) => e.preventDefault()} onClick={confirmStaged} aria-label={staged ? `Add ${staged.name} to bill` : "Select first match"} title={staged ? `Add ${staged.name} to bill` : "Select first match"} className="entry-add h-11 w-full rounded-lg"><span className="flex flex-col items-center"><Zap className="size-5" /><span aria-hidden="true" className="hidden font-mono text-[10px] font-medium leading-none md:block">Enter</span></span></Button>
                  </div>
                </div>
                {staged ? (
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pb-2.5 text-xs text-muted-foreground md:pl-12">
                    <ItemFacts p={staged} low={cfg.inventory.lowStockThreshold} />
                    <span className="font-medium text-foreground">Set qty or price, then press <K>Enter</K> to add</span>
                  </p>
                ) : null}
                {listOpen ? (
                  <BillingItemList anchor={scanRef} highlighted={marked} wide id={listId}
                    header={<p className="flex items-center justify-between gap-2 border-b border-border bg-surface-2 px-3 py-2 text-xs text-muted-foreground"><span className="font-semibold text-foreground">{results.length ? `${matchCount} ${matchCount === 1 ? "item" : "items"} found${matchCount > results.length ? ` · best ${results.length} shown` : ""}` : "No item found"}</span>{pendingCode ? <span>Choose the item for <b>{pendingCode}</b></span> : null}</p>}
                    footer={<p className="hidden items-center gap-3 border-t border-border bg-surface-2 px-3 py-1.5 text-[11px] text-muted-foreground md:flex"><span><K>↑</K> <K>↓</K> move</span><span><K>Enter</K> select</span><span><K>Esc</K> close</span></p>}
                  >
                {results.map((p, i) => (
                    <li
                      key={p.id ?? p.name}
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === marked}
                      onMouseDown={(e) => { e.preventDefault(); if (pendingCode) saveLink(pendingCode, p); else stage(p); }}
                      onMouseMove={() => { if (hi !== i) setHi(i); }}
                      className={`grid cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 rounded-lg border-l-4 px-3 py-2.5 ${i === marked ? "border-primary bg-primary/10" : "border-transparent"}`}
                    >
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold text-foreground">{matchParts(p.name, term).map((x, k) => x.hit ? <mark key={k} className="rounded-sm bg-primary/30 text-foreground">{x.text}</mark> : <span key={k}>{x.text}</span>)}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"><ItemFacts p={p} low={cfg.inventory.lowStockThreshold} all /></p>
                      </div>
                      <div className="text-right">
                        <p className="whitespace-nowrap font-display text-base font-bold tabular-nums text-foreground">{p.sale == null ? "No rate" : `Rs ${money(p.sale)}`}</p>
                        <p className="text-[11px] text-muted-foreground">{p.unit ? `per ${p.unit}` : "—"}</p>
                      </div>
                      <Button type="button" size="icon-sm" variant="ghost" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }} onClick={(e) => { e.stopPropagation(); setEditItem(p.name); setDropOpen(false); }} aria-label={`Edit ${p.name}`} title="Edit item details" className="size-9 shrink-0 rounded-lg text-muted-foreground"><Pencil className="size-4" /></Button>
                    </li>
                ))}
                {!results.length ? <li className="px-3 py-4 text-sm text-muted-foreground"><b className="text-foreground">“{term.trim()}”</b> is not in your inventory. Check the spelling, or press <K>Enter</K> twice to save it as a new item and add it.</li> : null}
                  </BillingItemList>
                ) : null}
                {pendingNew && pendingNew === term.trim() ? <p className="px-3 pb-1 text-xs text-muted-foreground">New item — press Enter again to save and add</p> : null}
              </div>

              {!cart.length ? <p className="flex items-center justify-center gap-2 px-4 py-8 text-center text-sm text-muted-foreground"><Package className="size-5 shrink-0" /> No items yet. Search by name or code above, or scan a barcode.</p> : null}
              {cart.map((l, i) => (
                <CartRow key={l.key} index={i + 1} line={l} focus={focusKey === l.key} onFocused={() => setFocusKey(null)} onDone={() => scanRef.current?.focus()} lockPrice={lockPrice} lockDisc={lockDisc} onUnlock={unlock} onPatch={patch} taxRates={cfg.tax.enabled ? cfg.tax.rates : []} onRemove={() => setCart((p) => p.filter((x) => x.key !== l.key))} onEditItem={(name) => setEditItem(name)} />
              ))}

              <div className="flex items-center justify-between gap-2 border-t border-border bg-surface px-3 py-2 text-xs text-muted-foreground">
                <Button type="button" size="sm" variant="outline" className="h-7 text-xs uppercase" onClick={() => scanRef.current?.focus()}><Plus /> Add row</Button>
                <span className="hidden sm:inline"><K>Enter</K> add item, or go back to search from a line's qty · <K>Tab</K> next field{keysOn ? <> · <K>Ctrl+Shift+Backspace</K> remove last item</> : null}</span>
                <span>{cart.length} {cart.length === 1 ? "item" : "items"}</span>
              </div>
              <div className={`mtotal mgrid grid ${COLS} border-t border-border bg-surface-2 text-sm font-semibold text-foreground`}>
                <span className="col-span-4 px-2 py-2.5 pr-4 text-right text-[11px] font-bold uppercase text-muted-foreground">Total</span>
                <span className="px-2 py-2.5 text-center">{qtyTotal ? money(qtyTotal) : ""}</span>
                <span className="px-2 py-2.5" />
                <span className="px-2 py-2.5" />
                <span className="px-2 py-2.5 text-right">{money(total)}</span>
                <span />
              </div>
            </div>
            </div>
          </div>
        </section>

        {/* 4. Payment and totals */}
        <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)]">
          <div className="space-y-3">
            <section ref={payRef} aria-label="Payment" className={`${CARD} space-y-3 p-3 sm:p-4`}>
              <div className="flex flex-wrap items-center gap-2">
                <SectionTitle icon={<Wallet className="size-4" />} title={`Payment${pays.length > 1 ? " (split)" : ""}`} hint={keysOn && "F8 / Alt+M"} />
                {balance?.found ? <span className={`ml-auto text-xs ${balance.balance > 0 ? "text-destructive" : "text-muted-foreground"}`}>Previous balance: <b>Rs {money(balance.balance)}</b>{balance.creditLimit ? ` · Credit limit Rs ${money(balance.creditLimit)}` : ""}</span> : null}
              </div>
              {pays.map((p, i) => (
                <div key={i} className="grid grid-cols-[minmax(7rem,10rem)_minmax(0,1fr)_auto] items-center gap-2">
                  <Field label="Method"><select className={fieldCls} value={p.method} onChange={(e) => setPays((all) => all.map((x, j) => (j === i ? { ...x, method: e.target.value as PayMethod } : x)))} aria-label="Payment method">
                    {cfg.payMethods.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select></Field>
                  <Field label={p.method === "Credit" ? "Credit amount" : "Received amount"}><input className={`${fieldCls} font-semibold tabular-nums`} value={p.amount} inputMode="decimal" placeholder="0" onChange={(e) => setPays((all) => all.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} aria-label={p.method === "Credit" ? "Credit amount" : "Received amount"} /></Field>
                  {pays.length > 1 ? <Button size="icon" variant="ghost" onClick={() => setPays((all) => all.filter((_, j) => j !== i))} aria-label="Remove"><Trash2 /></Button> : null}
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" variant="outline" onClick={() => setPays((all) => [...all, { method: all.some((x) => x.method === "Cash") ? "Bank" : "Cash", amount: "" }])}><Plus /> Split payment</Button>
                <Button size="sm" variant="outline" onClick={() => setPays([{ method: "Credit", amount: "0" }])}><BookOpen /> Full credit</Button>
                <span className="ml-auto text-sm text-muted-foreground">Remaining{creditOn && creditTaxEnabled ? " (before credit tax)" : ""}: <b aria-label="Remaining amount before credit tax" className="tabular-nums text-foreground">Rs {money(creditBase)}</b></span>
              </div>
            </section>

            <section aria-label="Note and extra charges" className={`${CARD} space-y-3 p-3 sm:p-4`}>
              <Field label="Invoice note (prints on bill)"><input aria-label="Invoice note" className={fieldCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional — will print on bill" /></Field>
              {creditShown ? <div data-pf={pf("billing", "Credit charge on remaining amount")} className="space-y-2 rounded-lg border border-border p-3">
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <span className="min-w-0 flex-1 break-words">{creditName}{creditTaxEnabled ? <span className="ml-2 font-normal text-muted-foreground">{creditPct}% = Rs {money(creditTax)}</span> : null}</span>
                  <Button type="button" size="sm" variant="ghost" className="h-8" aria-expanded={creditOpen} onClick={() => setCreditOpen((o) => !o)}>Settings <ChevronDown className={creditOpen ? "rotate-180" : ""} /></Button>
                  <Switch checked={creditTaxEnabled} onCheckedChange={(on) => { setCreditTaxEnabled(on); if (on && !creditPct) setCreditOpen(true); }} aria-label="Enable credit tax" />
                </div>
                {creditOpen ? <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_auto]">
                  <Field label="Tax / charge name" pfKey={pf("billing", "Custom credit charge name")}><input aria-label="Tax or charge name" className={fieldCls} value={creditTaxName} onChange={(e) => setCreditTaxName(e.target.value)} placeholder="Credit tax" /></Field>
                  <Field label="Tax %"><input aria-label="Credit tax percent" className={fieldCls} value={creditTaxPct} onChange={(e) => setCreditTaxPct(e.target.value)} inputMode="decimal" placeholder="0" /></Field>
                  <Button type="button" variant="outline" className="h-12 max-sm:col-span-2" onClick={saveCreditTaxSettings}><Save /> Save tax settings</Button>
                </div> : null}
              </div> : null}
              {customChargesOn && cfg.printing.customFields.some((field) => field.show !== false) ? (
              <div className="space-y-2 rounded-lg border border-border p-3">
                <p className="text-xs font-bold text-foreground">Custom invoice fields</p>
                {cfg.printing.customFields.map((field, index) => field.show === false ? null : (
                  <label key={`${field.label}-${index}`} className="block text-xs text-muted-foreground">
                    <span className="mb-1 flex items-center justify-between gap-3">
                      <span className="flex items-center gap-1.5 font-medium text-foreground">
                        <input
                          type="checkbox"
                          className="size-3.5"
                          checked={customFieldOn[index] ?? false}
                          onChange={(e) => setCustomFieldOn((values) => ({ ...values, [index]: e.target.checked }))}
                          aria-label={`Include ${field.label.trim() || `custom field ${index + 1}`} on invoice`}
                        />
                        {field.label.trim() || `Custom field ${index + 1}`}
                      </span>
                      <span className="flex items-center gap-1.5 whitespace-nowrap font-medium text-foreground">
                        <input
                          type="checkbox"
                          className="size-3.5"
                          checked={customFieldTotals[index] ?? field.addToTotal ?? false}
                          onChange={(e) => setCustomFieldTotals((values) => ({ ...values, [index]: e.target.checked }))}
                          disabled={!(customFieldOn[index] ?? false)}
                          aria-label={`Add ${field.label.trim() || `custom field ${index + 1}`} to total`}
                        />
                        Add to total
                      </span>
                    </span>
{customFieldOn[index] ? <input
                      className={inputCls}
                      value={customFieldValues[index] ?? field.value ?? ""}
                      onChange={(e) => setCustomFieldValues((values) => ({ ...values, [index]: e.target.value }))}
                      placeholder={(customFieldOn[index] ?? false) ? ((customFieldTotals[index] ?? field.addToTotal) ? "Enter amount" : "Enter value for this invoice") : "Tick to include on invoice"}
                      inputMode={(customFieldTotals[index] ?? field.addToTotal) ? "decimal" : "text"}
                      disabled={!(customFieldOn[index] ?? false)}
                      maxLength={200}
                    /> : null}
                  </label>
                ))}
              </div>
            ) : null}
            </section>
          </div>

          <section aria-label="Bill summary" className={`${CARD} space-y-3 p-3 sm:p-4`}>
            <SectionTitle icon={<ReceiptText className="size-4" />} title="Bill summary" />
            <div className="grid grid-cols-2 gap-2">
              <div data-pf={pf("billing", "Item / bill discounts")} className="relative">
                <Field label="Discount"><input aria-label="Bill discount" className={`${fieldCls} pr-20`} value={billDiscount} readOnly={lockDisc} onFocus={() => { if (lockDisc) void unlock(); }} onChange={(e) => setBillDiscount(e.target.value)} inputMode="decimal" placeholder={lockDisc ? "PIN" : "0"} /></Field>
                <span className="absolute inset-y-0 right-1.5 flex items-center gap-0.5">
                  {(["amt", "pct"] as const).map((k) => (
                    <Button key={k} type="button" size="sm" variant={discType === k ? "default" : "ghost"} aria-pressed={discType === k} onClick={() => setDiscType(k)} className="h-8 min-w-8 px-2 text-xs">{k === "amt" ? "Rs" : "%"}</Button>
                  ))}
                </span>
              </div>
              <div className="relative">
                <Field label="Delivery"><input aria-label="Delivery" className={`${fieldCls} pr-10`} value={delivery} onChange={(e) => setDelivery(e.target.value)} inputMode="decimal" placeholder="0" /></Field>
                <span className="absolute inset-y-0 right-2 flex items-center"><ShippingCalcButton onUse={(a) => setDelivery(String(a))} /></span>
              </div>
            </div>
            <div className="space-y-2 text-sm tabular-nums">
              <Row a="Subtotal" b={`Rs ${money(subtotal)}`} />
              {itemDiscount ? <Row a="Item discounts" b={`- Rs ${money(itemDiscount)}`} /> : null}
              {taxTotal ? <Row a="Tax" b={`Rs ${money(taxTotal)}`} /> : null}
              {discAmt ? <Row a="Bill discount" b={`- Rs ${money(discAmt)}`} /> : null}
              {n(delivery) ? <Row a="Delivery" b={`Rs ${money(n(delivery))}`} /> : null}
              {billCustomFields.map((field, index) => field.show !== false && field.addToTotal && n(field.value) > 0 ? <Row key={`${field.label}-${index}`} a={field.label.trim() || "Custom charge"} b={`Rs ${money(n(field.value))}`} /> : null)}
              <div className="payable-total flex items-center justify-between"><span className="text-sm font-semibold text-foreground">Payable</span><span>Rs {money(total)}</span></div>
              <Row a="Paid" b={`Rs ${money(Math.min(paidNum, total))}`} />
              {paidNum > total ? <Row a="Change due" b={`Rs ${money(paidNum - total)}`} /> : null}
              {paidNum < total ? <Row a="Outstanding (credit)" b={`Rs ${money(total - paidNum)}`} /> : null}
            </div>
            <div className="space-y-2 border-t border-border pt-3">
            {cf.available && (cf.isConfirmFlow || !estimate) ? <Button variant="secondary" className="w-full" disabled={!cart.length || saving || !!cf.busy} onClick={() => pushDraft("")}><Send /> {cf.label}</Button> : null}
            <div data-pf={pf("documents", "WhatsApp bill sharing")}><WaTemplateButton disabled={!cart.length} getReceipt={() => receipt(displayedNumber || editing?.number || "Draft")} actions={cf.available && (cf.isConfirmFlow || !estimate) ? [{ label: cf.label, icon: <Send />, disabled: saving || !!cf.busy, onClick: pushDraft }] : undefined} /></div>
            </div>
          </section>
        </div>
      </div>

        {/* Always in reach: the amount and the save buttons */}
        <div role="region" aria-label="Save bill" className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 rounded-t-xl border border-b-0 border-border bg-card px-3 py-2.5 shadow-[0_-8px_24px_-16px_rgb(36_59_83/0.35)] sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-x-5">
            <div className="min-w-0">
              <p className="text-[11px] text-muted-foreground">Payable · {cart.length} {cart.length === 1 ? "item" : "items"}</p>
              <p className="whitespace-nowrap font-display text-xl font-bold leading-tight tabular-nums text-foreground sm:text-2xl">Rs {money(total)}</p>
            </div>
            {cart.length ? <div className="text-xs max-sm:ml-auto max-sm:text-right">
              <p className="whitespace-nowrap text-muted-foreground">Paid <b className="tabular-nums text-foreground">Rs {money(Math.min(paidNum, total))}</b></p>
              {paidNum > total ? <p className="whitespace-nowrap text-muted-foreground">Change <b className="tabular-nums text-success">Rs {money(paidNum - total)}</b></p>
                : paidNum < total ? <p className="whitespace-nowrap text-muted-foreground">Credit <b className="tabular-nums text-destructive">Rs {money(total - paidNum)}</b></p> : null}
            </div> : null}
          </div>
          <div className="flex items-center gap-1.5 max-sm:w-full">
            <Button variant="outline" className="h-11 max-sm:w-11 max-sm:px-0" disabled={!cart.length || saving} onClick={() => checkout("held", false)} title="Hold bill (F10)" data-pf={pf("billing", "Hold / restore bill")}><Pause /><span className="max-sm:sr-only"><Keyed keys={keysOn && "F10 / Ctrl+Shift+H"}>Hold</Keyed></span></Button>
            <Button variant="outline" className="h-11 max-sm:w-11 max-sm:px-0" disabled={!cart.length || saving} onClick={() => checkout("quotation", false)} title="Save as quotation" data-pf={pf("billing", "Estimate / quotation")}><FileText /><span className="max-sm:sr-only">Quotation</span></Button>
            <Button variant="outline" className="h-11 max-sm:flex-1" disabled={!cart.length || saving} onClick={() => checkout("sale", false)} title="Save without print (Ctrl+Enter)"><Save /> <Keyed keys={keysOn && "Ctrl+Enter"}>Save</Keyed></Button>
            <Button className="h-11 max-sm:flex-[1.6] sm:px-6 sm:text-base" disabled={!cart.length || saving} onClick={() => checkout("sale", true)} title="Save and print (F9 / Ctrl+S)"><Printer /> <Keyed keys={keysOn && "F9 / Ctrl+S"}>{saving ? "Saving…" : "Save + Print"}</Keyed></Button>
          </div>
        </div>
      </div>
    </Shell>
  );
}

/** Cart ki ek line — #, item, weight, size, qty, unit, rate, discount, tax, note aur total sab manually likhe ja sakte hain. */
function CartRow({ index, line, focus, onFocused, onDone, onPatch, onRemove, lockPrice = false, lockDisc = false, onUnlock, taxRates = [], onEditItem }: { index: number; line: CartLine; focus?: boolean; onFocused?: () => void; onDone?: () => void; onPatch: (key: string, v: Partial<CartLine>) => void; onRemove: () => void; lockPrice?: boolean; lockDisc?: boolean; onUnlock?: () => void; taxRates?: { name: string; pct: number }[]; onEditItem?: (name: string) => void }) {
  const [totalText, setTotalText] = useState<string | null>(null);
  const [qtyText, setQtyText] = useState<string | null>(null);
  const [showNote, setShowNote] = useState(!!line.note);
  const qtyRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus && qtyRef.current) { qtyRef.current.focus(); qtyRef.current.select(); onFocused?.(); }
  }, [focus, onFocused]);
  const total = lineTotal(line);
  const code = line.sku || line.barcode;
  const setTotal = (raw: string) => {
    setTotalText(raw);
    const t = line.taxIncl ? n(raw) : n(raw) / (1 + (line.taxPercent || 0) / 100);
    const q = line.qty || 1;
    onPatch(line.key, { price: Math.round(((t + (line.discount || 0)) / q) * 100) / 100, priceManual: true });
  };
  const small = "h-9 min-w-0 rounded-lg border border-border bg-background px-2 text-sm outline-none focus:border-primary";
  return (
    <div className="border-b border-border even:bg-surface/60">
      <div className={`mrow-sale mgrid grid ${COLS} items-center text-sm`}>
        <div className="px-1 text-center text-xs font-semibold text-muted-foreground">{index}</div>
        <div className="flex min-w-0 items-center gap-1 px-2 py-2">
          <div className="min-w-0 flex-1">
            <p className="break-words font-semibold leading-snug text-foreground">{line.name}{isWholesale(line) ? <span className="ml-2 rounded bg-primary/15 px-1.5 py-0.5 align-middle text-[10px] font-bold uppercase text-primary">Wholesale</span> : null}</p>
            {code ? <p title="Item code / Barcode" className="mt-0.5 break-all text-xs tabular-nums text-muted-foreground">{code}</p> : null}
          </div>
          <Button type="button" size="icon-sm" variant="ghost" aria-label={`Edit ${line.name}`} title="Edit item details" className="size-9 shrink-0 rounded-lg text-muted-foreground" onClick={() => onEditItem?.(line.name)}><Pencil className="size-4" /></Button>
        </div>
        <div className="px-2"><input className={`${small} w-full`} value={line.weight ?? ""} placeholder="—" onChange={(e) => onPatch(line.key, { weight: e.target.value })} aria-label="Weight" /></div>
        <div className="px-2"><input className={`${small} w-full`} value={line.size ?? ""} placeholder="—" onChange={(e) => onPatch(line.key, { size: e.target.value })} aria-label="Size" /></div>
        <div className="flex items-center gap-0.5 px-1">
          <Button size="icon-sm" variant="ghost" className="h-9 w-7 shrink-0" onClick={() => onPatch(line.key, { qty: Math.max(0.001, +(line.qty - 1).toFixed(3)) || 1 })} aria-label="Decrease"><Minus /></Button>
          <input ref={qtyRef} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setQtyText(null); onDone?.(); } }} className={`${small} w-full text-center`} value={qtyText ?? String(line.qty)} inputMode="decimal" onChange={(e) => { setQtyText(e.target.value); onPatch(line.key, { qty: n(e.target.value) }); }} onBlur={() => setQtyText(null)} aria-label="Qty" title="Quantity (0.5, 1.25 kg too)" />
          <Button size="icon-sm" variant="ghost" className="h-9 w-7 shrink-0" onClick={() => onPatch(line.key, { qty: +(line.qty + 1).toFixed(3) })} aria-label="Increase"><Plus /></Button>
        </div>
        <div className="px-2"><UnitSelect className={`${small} w-full`} value={line.unitOverride?.trim() || line.unit || ""} onChange={(v) => onPatch(line.key, { unitOverride: v === line.unit ? undefined : v })} /></div>
        <div className="px-2"><input className={`${small} w-full text-right ${isWholesale(line) ? "border-primary text-primary" : ""}`} value={String(line.price)} readOnly={lockPrice} onFocus={() => { if (lockPrice) onUnlock?.(); }} inputMode="decimal" onChange={(e) => onPatch(line.key, { price: n(e.target.value), priceManual: true })} aria-label="Rate" title={line.wholesaleMinQty ? `Wholesale rate applies from qty ${line.wholesaleMinQty}` : undefined} /></div>
        <div className="px-2"><input className={`${small} w-full text-right font-semibold text-foreground`} value={totalText ?? String(total)} readOnly={lockPrice} onFocus={() => { if (lockPrice) onUnlock?.(); }} inputMode="decimal" onChange={(e) => setTotal(e.target.value)} onBlur={() => setTotalText(null)} aria-label="Total" /></div>
        <Button size="icon-sm" variant="ghost" className="mx-auto size-9 text-muted-foreground hover:text-destructive" onClick={onRemove} aria-label="Remove"><Trash2 /></Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 pb-2.5 text-xs text-muted-foreground max-md:gap-x-2 max-md:pt-2.5 md:pl-12">
        {showNote || line.note ? <input className={`${small} h-8 min-w-44 max-w-md flex-1`} value={line.note ?? ""} placeholder="Item note (will print on receipt)" onChange={(e) => onPatch(line.key, { note: e.target.value })} aria-label="Item note" />
          : <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs text-muted-foreground" onClick={() => setShowNote(true)}><StickyNote className="size-3.5" /> <span>Note</span></Button>}
        <label data-pf={pf("billing", "Item / bill discounts")} className="inline-flex items-center gap-1.5">Discount<input className={`${small} h-8 w-20 text-right max-md:w-16`} value={line.discount ? String(line.discount) : ""} placeholder="0" readOnly={lockDisc} onFocus={() => { if (lockDisc) onUnlock?.(); }} inputMode="decimal" onChange={(e) => onPatch(line.key, { discount: n(e.target.value) })} aria-label="Discount" /></label>
        {taxRates.length ? <label data-pf={pf("billing", "Inclusive / exclusive item tax")} className="inline-flex items-center gap-1.5">Tax<select className={`${small} h-8 w-24`} value={line.taxPercent ?? 0} onChange={(e) => onPatch(line.key, { taxPercent: Number(e.target.value) })} aria-label="Tax">{[...taxRates, ...(taxRates.some((t) => t.pct === (line.taxPercent ?? 0)) ? [] : [{ name: `${line.taxPercent}%`, pct: line.taxPercent ?? 0 }])].map((t) => <option key={t.name + t.pct} value={t.pct}>{t.name}</option>)}</select></label> : null}
        {line.priceManual ? <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs text-muted-foreground" title="Go back to the automatic rate" onClick={() => onPatch(line.key, { priceManual: false })}><RotateCcw className="size-3.5" /> Auto rate</Button> : null}
      </div>
    </div>
  );
}

function Row({ a, b, bold }: { a: string; b: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between ${bold ? "text-base font-bold text-foreground" : "text-muted-foreground"}`}>
      <span>{a}</span>
      <span>{b}</span>
    </div>
  );
}

function PosAlerts({ cfg, products, credit }: { cfg: ReturnType<typeof usePosAccess>["cfg"]; products: DbProduct[]; credit: { limit: number; after: number } | null }) {
  const low = cfg.notify.lowStock && cfg.inventory.trackStock ? products.filter((p) => isLowStock(p.stock, p.minStock, cfg.inventory.lowStockThreshold)).length : 0;
  if (!low && !credit) return null;
  return (
    <div className="flex flex-wrap gap-2 text-xs">
      {credit && cfg.notify.creditLimit ? <span className="rounded-full border border-destructive/40 bg-destructive/10 px-3 py-1 text-destructive">Credit limit {money(credit.limit)} — outstanding after this bill {money(credit.after)}{cfg.sales.enforceCreditLimit ? " (will not save)" : ""}</span> : null}
      {low ? <Link to="/inventory" className="rounded-full border border-border bg-muted px-3 py-1 text-foreground">{low} products low stock</Link> : null}
    </div>
  );
}

/** Chhota kbd chip — section-wise shortcut hints ke liye. */
function K({ children }: { children: string }) {
  return <kbd className="whitespace-nowrap rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-foreground">{children}</kbd>;
}

const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  { group: "Navigation", items: [["Tab / Shift+Tab", "Move to next / previous field or button"], ["Enter / Space", "Press the focused button"], ["Alt+C", "Customer name"], ["Alt+S or F4", "Item search"], ["Alt+M or F8", "Payment"], ["B", "Hide / show side menu"], ["Esc", "Close popup / search list"]] },
  { group: "Items", items: [["↑ / ↓", "Move in search results"], ["Enter", "Select item — lands in search bar"], ["Enter again / ⚡", "Add selected item to bill"], ["Enter (in qty)", "Back to search"], ["Ctrl+Shift+Backspace", "Remove last item"]] },
  { group: "Bill", items: [["Alt+E", "Switch Invoice / Estimate"], ["Alt+P", "Add new party"], ["Ctrl+S or F9", "Save + Print"], ["Ctrl+Enter", "Save without print"], ["Ctrl+Shift+H or F10", "Hold bill"], ["Alt+N or F2", "New bill"], ["Alt+W", "Other work — purchase, invoices, stock transfer… (bills stay open)"]] },
  { group: "Lists & help", items: [["Alt+H", "Held bills"], ["Alt+Q", "Quotations / estimates"], ["F1, Alt+K or Ctrl+/", "Open / close this guide"]] },
];

function ShortcutGuide({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="app-popup fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={onClose}>
      <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-border bg-card p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-foreground">Keyboard shortcuts</h2>
          <Button ref={ref} size="sm" variant="outline" onClick={onClose}>Close (Esc)</Button>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          {SHORTCUTS.map((g) => (
            <div key={g.group}>
              <p className="mb-2 text-xs font-bold uppercase text-primary">{g.group}</p>
              <ul className="space-y-1.5">
                {g.items.map(([k, d]) => (
                  <li key={k} className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-muted-foreground">{d}</span>
                    <kbd className="whitespace-nowrap rounded border border-border bg-surface px-2 py-0.5 font-mono text-xs text-foreground">{k}</kbd>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
