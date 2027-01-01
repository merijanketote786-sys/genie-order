// New transfer: pick the two stores, add items, then move the stock at once or send a request to the other store.
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownUp, Building2, CheckCircle2, ClipboardList, Copy, Inbox, MessageCircle, Package, PackagePlus, Pencil, Plus, Printer, Search, Store, Trash2, Warehouse, X, Zap } from "lucide-react";
import { toast } from "sonner";
import { ScanButton } from "@/components/barcode-scanner";
import { usePlanOn } from "@/components/plan-gate";
import { usePosAccess } from "@/components/pos-access";
import type { usePrintCenter } from "@/components/print-center";
import { useActiveStore } from "@/components/store-switcher";
import { Button } from "@/components/ui/button";
import { listInventory } from "@/lib/inventory.functions";
import { pf } from "@/lib/plan-gate";
import { findByCode, productCode } from "@/lib/product-codes";
import { productHas } from "@/lib/product-search";
import { fmtQty, parseQty, readDraft, refillList, type DraftItem } from "@/lib/transfer-board";
import { transferDoc, transferShareText } from "@/lib/transfer-doc";
import { createTransferOrder, getTransferStock, listTransferTargets, sendTransferNow, updateTransferOrder, type TransferRequest } from "@/lib/transfer-orders.functions";
import { cn } from "@/lib/utils";
import { openWhatsApp } from "@/lib/whatsapp-open";
import { card, copyText, Empty, errText, field, QtyBox, refreshTransfers, type CloseAsk, type DocInput } from "./parts";

export const DRAFT_KEY = "pos-transfer-draft";
const MODE_KEY = "pos-transfer-mode";
export type Seed = { from?: string; to?: string; note?: string; items: DraftItem[]; refill?: boolean };
type Done = { now: boolean; doc: DocInput & { id: string } };
type StockMap = Record<string, Record<string, number>>;

/** The database answers for at most 500 items at a time. */
async function loadStock(stores: string[], ids: string[]): Promise<StockMap> {
  const parts: string[][] = [];
  for (let i = 0; i < ids.length; i += 500) parts.push(ids.slice(i, i + 500));
  const got = await Promise.all(parts.map((products) => getTransferStock({ data: { stores, products } }) as Promise<StockMap>));
  const out: StockMap = {};
  for (const g of got) for (const [s, m] of Object.entries(g)) out[s] = { ...out[s], ...m };
  return out;
}

export function NewTransfer({ seed, editing, pc, askClose, save, onChanged, onEdited, onOrders }: {
  seed: Seed | null; editing: TransferRequest | null; pc: ReturnType<typeof usePrintCenter>; askClose: (a: CloseAsk) => void;
  /** Filled with this form's save, for the "unsaved entries" warning. */
  save: RefObject<(() => Promise<void>) | null>;
  /** Tells the page that an edit has unsaved changes. */
  onChanged: (dirty: boolean) => void; onEdited: () => void; onOrders: () => void;
}) {
  const qc = useQueryClient();
  const pfOn = usePlanOn();
  const { cfg } = usePosAccess();
  const { store: activeStore, stores: allowed } = useActiveStore();
  const targets = useQuery({ queryKey: ["transfer-targets"], queryFn: () => listTransferTargets(), staleTime: 60_000 });
  const inv = useQuery({ queryKey: ["inventory"], queryFn: () => listInventory() });
  const products = useMemo(() => (inv.data?.products ?? []).filter((p) => p.isActive !== false), [inv.data]);

  const storeOn = pfOn("stock_transfer", "Store transfer orders"), firmOn = pfOn("stock_transfer", "Sister-firm transfer orders");
  const firms = useMemo(() => (targets.data ?? []).filter((f) => (f.current ? storeOn : firmOn)), [targets.data, storeOn, firmOn]);
  const firm = (targets.data ?? []).find((f) => f.current);
  const firmId = firm?.firmId ?? "";
  // Only stores this user may work in can receive, or send at once.
  const mine = useMemo(() => (firm?.stores ?? []).filter((s) => allowed.some((a) => a.id === s.id)), [firm, allowed]);
  const isMine = (id: string) => mine.some((s) => s.id === id);

  const start = editing
    ? { from: editing.fromStoreId, to: editing.toStoreId, note: editing.note ?? "", items: editing.items.map((l) => ({ id: l.product_id, name: l.name, unit: l.unit, qty: fmtQty(Number(l.qty)) })) }
    : seed;
  const [from, setFrom] = useState(start?.from ?? "");
  const [to, setTo] = useState(start?.to ?? "");
  const [note, setNote] = useState(start?.note ?? "");
  const [items, setItems] = useState<DraftItem[]>(start?.items ?? []);
  const [mode, setModeState] = useState<"now" | "ask">("ask");
  const [restored, setRestored] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [refillOpen, setRefillOpen] = useState(!!seed?.refill);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const lock = useRef(false);
  const ready = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => { try { if (localStorage.getItem(MODE_KEY) === "now") setModeState("now"); } catch { /* ignore */ } }, []);
  const setMode = (m: "now" | "ask") => { setModeState(m); try { localStorage.setItem(MODE_KEY, m); } catch { /* ignore */ } };

  // First opening: bring back the unfinished list of this firm, then pick sensible stores.
  useEffect(() => {
    if (ready.current || !firmId || !allowed.length) return;
    ready.current = true;
    if (editing) return;
    let f = from, t = to;
    if (!seed) {
      let raw: string | null = null;
      try { raw = localStorage.getItem(DRAFT_KEY); } catch { /* ignore */ }
      const d = readDraft(raw, firmId);
      if (d) { f = d.from; t = d.to; setItems(d.items); setNote(d.note); setRestored(true); }
    }
    if (!isMine(t)) t = (mine.find((s) => s.id === activeStore?.id && s.id !== f) ?? mine.find((s) => s.id !== f))?.id ?? "";
    const senders = firms.flatMap((x) => x.stores);
    if (f === t || !senders.some((s) => s.id === f)) f = senders.find((s) => s.id !== t)?.id ?? "";
    setFrom(f); setTo(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firmId, mine, allowed.length]);

  useEffect(() => {
    if (editing || done || !ready.current || !firmId) return;
    try {
      if (items.length) localStorage.setItem(DRAFT_KEY, JSON.stringify({ firm: firmId, from, to, note, items }));
      else localStorage.removeItem(DRAFT_KEY);
    } catch { /* ignore */ }
  }, [editing, done, firmId, from, to, note, items]);

  const snapshot = JSON.stringify([note, items]);
  const first = useRef(snapshot);
  const dirty = !!editing && snapshot !== first.current;
  useEffect(() => { onChanged(dirty); }, [dirty, onChanged]);

  const findStore = (id: string) => { for (const f of targets.data ?? []) { const s = f.stores.find((x) => x.id === id); if (s) return { ...s, firm: f }; } return null; };
  const fromStore = findStore(from), toStore = findStore(to);
  const fromName = fromStore ? (fromStore.firm.current ? fromStore.name : `${fromStore.name} (${fromStore.firm.firmName})`) : "";
  const toName = toStore?.name ?? "";
  const otherFirm = !!fromStore && !fromStore.firm.current;

  // Picking the store that is already on the other side swaps the two.
  const pickFrom = (id: string) => { if (id === to) setTo(isMine(from) ? from : mine.find((s) => s.id !== id)?.id ?? ""); setFrom(id); };
  const pickTo = (id: string) => { if (id === from) setFrom(to); setTo(id); };

  const nowOn = pfOn("stock_transfer", "Instant transfer between own stores") && pfOn("stock_transfer", "Fulfil transfer order");
  const canNow = nowOn && !editing && isMine(from);
  const sendNow = canNow && mode === "now";

  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    // Same ranking as Billing: exact item code/barcode first, then name/code/category matches.
    const exact = products.filter((p) => p.barcode.toLowerCase() === t || p.sku.toLowerCase() === t);
    const words = t.split(/\s+/).filter(Boolean);
    return [...exact, ...products.filter((p) => !exact.includes(p) && words.every((w) => productHas(p, w)))].slice(0, 24);
  }, [q, products]);
  useEffect(() => setHi(0), [q]);

  const ids = useMemo(() => Array.from(new Set([...items.map((i) => i.id), ...matches.map((m) => m.id)])).sort(), [items, matches]);
  const stock = useQuery({
    queryKey: ["store-stock", "sto", from, to, ids.join(",")], queryFn: () => loadStock([from, to], ids),
    enabled: !!from && !!to && ids.length > 0, staleTime: 15_000, placeholderData: (p) => p,
  }).data;
  const at = (store: string, id: string) => (stock?.[store]?.[id] == null ? null : Number(stock[store][id]));
  const show = (n: number | null) => (n == null ? (stock ? "—" : "…") : fmtQty(n));

  const refill = useQuery({
    queryKey: ["store-stock", "sto-refill", from, to, products.length], queryFn: () => loadStock([from, to], products.map((p) => p.id)),
    enabled: refillOpen && !!from && !!to && products.length > 0, staleTime: 15_000,
  });
  const refillRows = useMemo(
    () => refillList(products, refill.data?.[from], refill.data?.[to], cfg.inventory.lowStockThreshold).filter((r) => !items.some((i) => i.id === r.id)),
    [products, refill.data, from, to, cfg.inventory.lowStockThreshold, items]);

  const setQty = (id: string, qty: string) => setItems((x) => x.map((i) => (i.id === id ? { ...i, qty } : i)));
  const focusQty = (id: string) => setTimeout(() => document.querySelector<HTMLInputElement>(`[data-qty="new-${id}"]`)?.focus(), 50);
  /** Scanning the same item again counts one more. */
  const addItem = (p: { id: string; name: string; unit: string }, scanned = false) => {
    setItems((x) => {
      const old = x.find((i) => i.id === p.id);
      if (old) return scanned ? x.map((i) => (i.id === p.id ? { ...i, qty: fmtQty((parseQty(i.qty) || 0) + 1) } : i)) : x;
      return [...x, { id: p.id, name: p.name, unit: p.unit, qty: scanned ? "1" : "" }];
    });
    setQ("");
    if (scanned) searchRef.current?.focus(); else focusQty(p.id);
  };
  const addByCode = (code: string) => {
    const p = findByCode(products, code);
    if (!p) { setQ(code); toast.error(`No item with code ${code}`); return; }
    addItem(p, true); toast.success(`${p.name} added`);
  };
  const clear = () => {
    const old = items;
    setItems([]); setRestored(false); setTried(false);
    toast("List cleared", { action: { label: "Undo", onClick: () => setItems(old) } });
  };

  const rows = items.map((i) => {
    const qty = parseQty(i.qty), have = at(from, i.id), have2 = at(to, i.id);
    const over = qty > 0 && have != null && qty > have;
    return { ...i, n: qty, have, have2, over, missing: !(qty > 0), bad: Number.isNaN(qty) || (sendNow && over) || (tried && !(qty > 0)) };
  });
  const total = rows.reduce((a, r) => a + (r.n > 0 ? r.n : 0), 0);
  const overCount = rows.filter((r) => r.over).length;

  const submit = async () => {
    if (lock.current) return;
    setTried(true);
    if (!from || !to) { toast.error("Select both stores"); return; }
    if (!rows.length) { toast.error("Add at least one item"); searchRef.current?.focus(); return; }
    const miss = rows.find((r) => r.missing);
    if (miss) { toast.error(`Enter a quantity for ${miss.name}, or remove it`); focusQty(miss.id); return; }
    lock.current = true; setBusy(true);
    const list = rows.map((r) => ({ productId: r.id, qty: r.n }));
    try {
      if (editing) {
        await updateTransferOrder({ data: { id: editing.id, note, items: list } });
        first.current = snapshot; onChanged(false);
        toast.success(`${editing.refNo} updated`);
        void refreshTransfers(qc); onEdited();
        return;
      }
      if (sendNow) {
        // The screen's stock can be a few seconds old; look again before an order number is used.
        const live = (await loadStock([from], list.map((i) => i.productId)))[from] ?? {};
        const short = rows.find((r) => r.n > Number(live[r.id] ?? 0));
        if (short) { void qc.invalidateQueries({ queryKey: ["store-stock"] }); toast.error(`${fromName} has only ${fmtQty(Number(live[short.id] ?? 0))} ${short.unit} of ${short.name}`); focusQty(short.id); return; }
      }
      const body = { data: { fromStore: from, toStore: to, note, items: list } };
      const r = sendNow ? await sendTransferNow(body) : await createTransferOrder(body);
      setDone({ now: sendNow, doc: { id: r.id, refNo: r.refNo, status: sendNow ? "completed" : "open", createdAt: new Date(), from: fromName, to: toName, note, items: rows.map((x) => ({ name: x.name, unit: x.unit, qty: x.n, sent_qty: sendNow ? x.n : 0 })) } });
      try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
      setItems([]); setNote(""); setRestored(false); setTried(false);
      void refreshTransfers(qc);
    } catch (e) {
      // With the connection gone we cannot know whether the save went through, so never invite a blind second try.
      const lost = e instanceof TypeError || !navigator.onLine;
      toast.error(lost ? "Connection lost. Check Orders before you try again: the transfer may already be saved." : errText(e, "Transfer could not be saved"), lost ? { duration: 12_000 } : undefined);
      void refreshTransfers(qc);
    } finally { lock.current = false; setBusy(false); }
  };

  save.current = submit;

  if (done) return <DoneCard done={done} pc={pc} onNew={() => setDone(null)} onOrders={onOrders} onCancel={() => askClose({ id: done.doc.id, refNo: done.doc.refNo, reject: false, done: () => setDone(null) })} />;
  if (targets.isError || inv.isError) return <Empty icon={<X />} title="Could not load"><p>Stores or items did not load.</p><Button size="sm" variant="outline" className="mt-2" onClick={() => { void targets.refetch(); void inv.refetch(); }}>Try again</Button></Empty>;
  if (!targets.data) return <div className="space-y-3" aria-label="Loading"><div className="h-28 animate-pulse rounded-xl bg-muted" /><div className="h-64 animate-pulse rounded-xl bg-muted" /></div>;
  if (!mine.length || !firms.some((f) => f.stores.some((s) => s.id !== to))) return (
    <Empty icon={<Warehouse />} title="You need two stores">Stock moves from one store to another. Add a second store or godown first: in Inventory, press the gear button beside the store name.</Empty>
  );

  const StoreIcon = ({ kind }: { kind?: string }) => (kind === "godown" ? <Warehouse className="size-4" /> : <Store className="size-4" />);
  const storeBox = "flex min-w-0 items-center gap-2.5 rounded-lg border border-border bg-background px-3 py-2 focus-within:border-primary";
  const storeSelect = "-ml-1 w-[calc(100%+0.25rem)] min-w-0 cursor-pointer truncate bg-transparent text-base font-bold text-foreground shadow-none! outline-none disabled:cursor-default sm:text-sm [&_*]:bg-popover [&_*]:text-popover-foreground";

  return (
    <div className="grid min-w-0 gap-3 @4xl:grid-cols-[minmax(0,1fr)_20rem] @4xl:items-start">
      <div className="min-w-0 space-y-3">
        {editing ? (
          <p className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary bg-card px-3 py-2 text-sm text-foreground">
            <span>Editing <b>{editing.refNo}</b>. The stores stay the same.</span>
            <Button size="sm" variant="ghost" onClick={onEdited}><X /> Stop editing</Button>
          </p>
        ) : null}
        {restored && items.length ? (
          <p className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-accent px-3 py-1.5 text-sm text-accent-foreground">
            <span>Your unfinished list is back.</span><Button size="sm" variant="ghost" onClick={clear}><Trash2 /> Start fresh</Button>
          </p>
        ) : null}

        <section className={card} aria-label="Stores">
          <div className="grid items-center gap-2 @xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
            <label className={storeBox}>
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sidebar text-sidebar-foreground"><StoreIcon kind={fromStore?.kind} /></span>
              <span className="min-w-0 flex-1"><span className="block text-xs text-muted-foreground">From (sends stock)</span>
                <select className={storeSelect} disabled={!!editing} value={from} onChange={(e) => pickFrom(e.target.value)} aria-label="Sending store">
                  {firms.map((f) => <optgroup key={f.firmId} label={f.current ? `${f.firmName} (this firm)` : f.firmName}>{f.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>)}
                </select>
              </span>
            </label>
            <Button type="button" variant="outline" size="icon" className="mx-auto rounded-full @xl:[&_svg]:rotate-90" disabled={!!editing || !isMine(from)} onClick={() => { setFrom(to); setTo(from); }} aria-label="Swap the two stores" title="Swap the two stores"><ArrowDownUp /></Button>
            <label className={storeBox}>
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-success/15 text-success"><StoreIcon kind={toStore?.kind} /></span>
              <span className="min-w-0 flex-1"><span className="block text-xs text-muted-foreground">To (receives stock)</span>
                <select className={storeSelect} disabled={!!editing} value={to} onChange={(e) => pickTo(e.target.value)} aria-label="Receiving store">
                  {mine.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </span>
            </label>
          </div>
          {otherFirm ? <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Building2 className="size-3.5 shrink-0" /> Other firm: items are matched by name, so the same item name must exist there.</p> : null}
        </section>

        <section className={cn(card, "space-y-3")} aria-label="Items">
          <div className="relative">
            <div className="flex gap-2">
              <label className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-background px-3 focus-within:border-primary focus-within:ring-3 focus-within:ring-ring/20">
                <Search className="size-4 shrink-0 text-muted-foreground" />
                <input ref={searchRef} className="min-w-0 flex-1 bg-transparent text-base text-foreground shadow-none! outline-none sm:text-sm" placeholder="Item name, code or barcode" value={q} onChange={(e) => setQ(e.target.value)}
                  aria-label="Search item" autoComplete="off" role="combobox" aria-expanded={matches.length > 0} aria-controls="transfer-items"
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown" && matches.length) { e.preventDefault(); setHi((i) => Math.min(i + 1, matches.length - 1)); }
                    else if (e.key === "ArrowUp" && matches.length) { e.preventDefault(); setHi((i) => Math.max(i - 1, 0)); }
                    else if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); }
                    else if (e.key === "Enter" && q.trim()) {
                      e.preventDefault();
                      const code = findByCode(products, q);
                      const p = code ?? matches[hi];
                      if (p) addItem(p, !!code); else toast.error(`No item matches "${q.trim()}"`);
                    }
                  }} />
                {q ? <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="-mr-2 grid size-9 shrink-0 cursor-pointer place-items-center text-muted-foreground"><X className="size-4" /></button> : null}
              </label>
              <ScanButton label="Scan barcode to add item" className="size-12 shrink-0" onCode={addByCode} />
            </div>
            {matches.length ? (
              <ul id="transfer-items" role="listbox" className="absolute inset-x-0 z-20 mt-1 max-h-80 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-lg">
                {matches.map((p, n) => (
                  <li key={p.id} role="option" aria-selected={n === hi}>
                    <button type="button" tabIndex={-1} onMouseEnter={() => setHi(n)} onClick={() => addItem(p)} className={cn("flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-left", n === hi && "bg-accent")}>
                      <span className="min-w-0"><span className="block text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{p.name}</span><span className="block truncate text-xs text-muted-foreground">{[productCode(p), p.category].filter(Boolean).join(" · ")}</span></span>
                      <span data-pf={pf("stock_transfer", "From / To stock lookup")} className="shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                        <span className={cn("block font-bold", (at(from, p.id) ?? 1) <= 0 ? "text-destructive" : "text-foreground")}>{show(at(from, p.id))} {p.unit}</span><span className="block">{fromStore?.name}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : q.trim() && !inv.isLoading ? <p className="absolute inset-x-0 z-20 mt-1 rounded-xl border border-border bg-popover p-4 text-center text-sm text-muted-foreground shadow-lg">No item matches "{q.trim()}"</p> : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-foreground">Items {items.length ? `(${items.length})` : ""}</p>
            <span className="flex gap-1.5">
              {items.length ? <Button size="sm" variant="ghost" onClick={clear}><Trash2 /> Clear</Button> : null}
              <Button data-pf={pf("stock_transfer", "Low stock refill list")} size="sm" variant="outline" aria-expanded={refillOpen} onClick={() => setRefillOpen((o) => !o)}><PackagePlus /> Low stock items</Button>
            </span>
          </div>

          {refillOpen ? (
            <div data-pf={pf("stock_transfer", "Low stock refill list")}>
              <RefillPanel key={`${from}-${to}`} rows={refillRows} loading={refill.isLoading || inv.isLoading} hidden={!!refill.data && !refill.data[from]} toName={toName} fromName={fromName}
                onClose={() => setRefillOpen(false)} onAdd={(add) => { setItems((x) => [...x, ...add.filter((a) => !x.some((i) => i.id === a.id)).map((a) => ({ id: a.id, name: a.name, unit: a.unit, qty: fmtQty(a.qty) }))]); setRefillOpen(false); toast.success(`${add.length} ${add.length === 1 ? "item" : "items"} added`); }} />
            </div>
          ) : null}

          {rows.length ? (
            <ul className="divide-y divide-border">
              {rows.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1 basis-52">
                    <p className="text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{r.name}</p>
                    <p data-pf={pf("stock_transfer", "From / To stock lookup")} className="mt-0.5 flex flex-wrap gap-x-3 text-xs tabular-nums text-muted-foreground">
                      <Change name={fromStore?.name ?? "From"} now={show(r.have)} after={r.have != null && r.n > 0 ? r.have - r.n : null} /><Change name={toName || "To"} now={show(r.have2)} after={r.have2 != null && r.n > 0 ? r.have2 + r.n : null} />
                    </p>
                    {r.over ? <p className={cn("mt-0.5 text-xs font-semibold", sendNow ? "text-destructive" : "text-muted-foreground")}>{sendNow ? `Only ${fmtQty(Math.max(0, r.have ?? 0))} ${r.unit} in stock` : `The sender has only ${fmtQty(Math.max(0, r.have ?? 0))} ${r.unit} now`}</p> : null}
                  </div>
                  <span className="ml-auto flex items-center gap-1">
                    {r.have != null && r.have > 0 && r.n !== r.have ? <Button size="sm" variant="ghost" className="px-2" title={`All ${fmtQty(r.have)} ${r.unit}`} onClick={() => setQty(r.id, fmtQty(r.have!))}>All</Button> : null}
                    <QtyBox inputKey={`new-${r.id}`} value={r.qty} onChange={(v) => setQty(r.id, v)} label={r.name} unit={r.unit} bad={r.bad} onEnter={() => searchRef.current?.focus()} />
                    <Button size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label={`Remove ${r.name}`} onClick={() => setItems((x) => x.filter((i) => i.id !== r.id))}><Trash2 /></Button>
                  </span>
                </li>
              ))}
            </ul>
          ) : !refillOpen ? <Empty icon={<Package />} title="No items yet">Search or scan above, or press Low stock items to fill the list for you.</Empty> : null}
          {/* On a phone the note sits with the items, so the fixed bar stays small. */}
          <input className={cn(field, "@4xl:hidden")} placeholder="Note (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
        </section>
      </div>

      <section className={cn(card, "sticky bottom-0 z-10 space-y-3 shadow-[var(--shadow-elegant)] @4xl:top-0 @4xl:bottom-auto")} aria-label="Finish">
        {nowOn && !editing ? (
          <div data-pf={pf("stock_transfer", "Instant transfer between own stores")} role="radiogroup" aria-label="How to transfer" className="grid grid-cols-2 gap-1 rounded-lg border border-border bg-background p-1 @4xl:grid-cols-1">
            {([["now", Zap, "Transfer now", "Stock moves at once"], ["ask", Inbox, "Send a request", "The other store sends it"]] as const).map(([id, Icon, label, hint]) => {
              const on = (sendNow ? "now" : "ask") === id, off = id === "now" && !canNow;
              return (
                <button key={id} type="button" role="radio" aria-checked={on} disabled={off} onClick={() => setMode(id)}
                  className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left disabled:cursor-not-allowed disabled:opacity-50", on ? "bg-sidebar text-sidebar-foreground" : "text-foreground hover:bg-accent")}>
                  <Icon className="size-4 shrink-0" /><span className="min-w-0"><span className="block text-sm font-semibold">{label}</span><span className={cn("hidden text-xs @4xl:block", on ? "text-sidebar-muted" : "text-muted-foreground")}>{off ? "Only between your own stores" : hint}</span></span>
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="hidden space-y-2 @4xl:block">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">From</dt><dd className="text-right font-semibold [overflow-wrap:anywhere]">{fromName || "—"}</dd>
            <dt className="text-muted-foreground">To</dt><dd className="text-right font-semibold [overflow-wrap:anywhere]">{toName || "—"}</dd>
            <dt className="text-muted-foreground">Items</dt><dd className="text-right font-semibold tabular-nums">{items.length}</dd>
            <dt className="text-muted-foreground">Total quantity</dt><dd className="text-right font-semibold tabular-nums">{fmtQty(total)}</dd>
          </dl>
          {overCount && !sendNow ? <p className="rounded-lg bg-warning/20 p-2 text-xs text-foreground">{overCount === 1 ? "1 item asks" : `${overCount} items ask`} for more than the sender has now.</p> : null}
        </div>
        <input className={cn(field, "hidden @4xl:block")} placeholder="Note (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
        <Button className="w-full" onClick={() => void submit()} disabled={busy || !items.length}>
          {busy ? "Saving…" : editing ? <><Pencil /> Save changes</> : sendNow ? <><Zap /> Transfer {items.length || ""} {items.length === 1 ? "item" : "items"} now</> : <><Inbox /> Send request{items.length ? ` (${items.length})` : ""}</>}
        </Button>
      </section>
    </div>
  );
}

function Change({ name, now, after }: { name: string; now: string; after: number | null }) {
  return <span>{name}: <b className="text-foreground">{now}</b>{after != null ? <> → <b className={after < 0 ? "text-destructive" : "text-success"}>{fmtQty(after)}</b></> : null}</span>;
}

function RefillPanel({ rows, loading, hidden, toName, fromName, onAdd, onClose }: {
  rows: ReturnType<typeof refillList>; loading: boolean; /** The sender's stock is not visible to this user. */ hidden: boolean; toName: string; fromName: string;
  onAdd: (rows: ReturnType<typeof refillList>) => void; onClose: () => void;
}) {
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  // Low items start ticked; empty ones do not, because a store may never have kept them.
  const on = (r: (typeof rows)[number]) => picked[r.id] ?? !r.out;
  const chosen = rows.filter(on);
  const all = rows.length > 0 && chosen.length === rows.length;
  return (
    <div className="space-y-2 rounded-xl border border-primary p-3">
      <div className="flex items-start justify-between gap-2">
        <div><p className="text-sm font-semibold text-foreground">Low or finished in {toName}</p><p className="text-xs text-muted-foreground">Only items {fromName} has. Quantity fills up to double the item's minimum stock; you can change it later.</p></div>
        <Button size="icon-sm" variant="ghost" aria-label="Close low stock items" onClick={onClose}><X /></Button>
      </div>
      {loading ? <div className="h-24 animate-pulse rounded-lg bg-muted" /> : hidden ? <p className="py-4 text-center text-sm text-muted-foreground">You do not have access to the stock of {fromName}.</p>
        : !rows.length ? <p className="py-4 text-center text-sm text-muted-foreground">Nothing to fill: {toName} is not low on anything that {fromName} has.</p> : (
          <>
            <ul className="max-h-72 divide-y divide-border overflow-y-auto">
              {rows.map((r) => (
                <li key={r.id}><label className="flex min-h-12 cursor-pointer items-center gap-3 py-1.5">
                  <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={on(r)} onChange={(e) => setPicked((p) => ({ ...p, [r.id]: e.target.checked }))} />
                  <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-foreground [overflow-wrap:anywhere]">{r.name}</span><span className="block text-xs text-muted-foreground"><b className={r.out ? "text-destructive" : "text-foreground"}>{r.out ? "Finished" : `${fmtQty(r.have)} left`}</b> · sender has {fmtQty(r.available)}</span></span>
                  <span className="shrink-0 text-sm font-bold tabular-nums text-foreground">+{fmtQty(r.qty)} <span className="text-xs font-normal text-muted-foreground">{r.unit}</span></span>
                </label></li>
              ))}
            </ul>
            <div className="flex flex-wrap justify-between gap-2">
              <Button size="sm" variant="ghost" onClick={() => setPicked(Object.fromEntries(rows.map((r) => [r.id, !all])))}>{all ? "Untick all" : "Tick all"}</Button>
              <Button size="sm" disabled={!chosen.length} onClick={() => onAdd(chosen)}><Plus /> Add {chosen.length} {chosen.length === 1 ? "item" : "items"}</Button>
            </div>
          </>
        )}
    </div>
  );
}

function DoneCard({ done, pc, onNew, onOrders, onCancel }: { done: Done; pc: ReturnType<typeof usePrintCenter>; onNew: () => void; onOrders: () => void; onCancel: () => void }) {
  const share = pf("stock_transfer", "Transfer print / PDF / WhatsApp");
  return (
    <section className={cn(card, "mx-auto max-w-lg space-y-4 py-6 text-center")} aria-live="polite">
      <span className="mx-auto grid size-14 place-items-center rounded-full bg-success/15 text-success"><CheckCircle2 className="size-7" /></span>
      <div>
        <h2 className="font-display text-lg font-bold text-foreground">{done.now ? "Stock transferred" : "Request sent"}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{done.now ? `${done.doc.items.length} ${done.doc.items.length === 1 ? "item" : "items"} moved from ${done.doc.from} to ${done.doc.to}.` : `No stock has moved yet. Give this reference to ${done.doc.from}; they enter it in Send to release the stock.`}</p>
      </div>
      <button type="button" onClick={() => void copyText(done.doc.refNo)} title="Copy reference" className="mx-auto flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-border bg-background px-5 py-3 font-display text-3xl font-bold tracking-wider text-foreground">{done.doc.refNo}<Copy className="size-4 text-muted-foreground" /></button>
      <div className="flex flex-wrap justify-center gap-2">
        <Button data-pf={share} variant="outline" onClick={() => openWhatsApp(null, transferShareText(done.doc))}><MessageCircle /> WhatsApp</Button>
        <Button data-pf={share} variant="outline" onClick={() => pc.preview(transferDoc(done.doc))}><Printer /> Print</Button>
        <Button variant="outline" onClick={onOrders}><ClipboardList /> Orders</Button>
      </div>
      <Button className="w-full" autoFocus onClick={onNew}><Plus /> New transfer</Button>
      {!done.now ? <Button data-pf={pf("stock_transfer", "Cancel / reject transfer order")} size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={onCancel}>Cancel this request</Button> : null}
    </section>
  );
}
