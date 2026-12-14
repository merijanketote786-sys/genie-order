import { usePlanOn } from "@/components/plan-gate";
import { pf } from "@/lib/plan-gate";
import { useEffect, useMemo, useRef, useState } from "react";
import { openWhatsApp } from "@/lib/whatsapp-open";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowRightLeft, Pencil, Ban, Building2, ClipboardList, Copy, Eye, Inbox, MessageCircle, PackageCheck, Search, Send, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScanButton } from "@/components/barcode-scanner";
import { findByCode } from "@/lib/product-codes";
import { listInventory } from "@/lib/inventory.functions";
import { useActiveStore } from "@/components/store-switcher";
import { usePrintCenter, type PreviewAction } from "@/components/print-center";
import type { PrintDoc } from "@/lib/print/render";
import { transferDoc, transferShareText } from "@/lib/transfer-doc";
import {
  closeTransferOrder, createTransferOrder, getTransferStock, updateTransferOrder, fulfilTransferOrder, listTransferOrders, listTransferTargets, openTransferOrder,
  type OpenedTransfer, type TransferLine, type TransferRequest, type TransferStatus,
} from "@/lib/transfer-orders.functions";

const inp = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground";
const fmtQty = (n: number) => Number(n.toFixed(3)).toString();
const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

function StatusBadge({ s, edited }: { s: TransferStatus; edited?: boolean }) {
  const map: Record<TransferStatus, string> = {
    open: "bg-accent text-accent-foreground",
    completed: "bg-primary/15 text-foreground",
    cancelled: "bg-muted text-muted-foreground",
    rejected: "bg-destructive/15 text-destructive",
  };
  const label: Record<TransferStatus, string> = { open: "Waiting", completed: "Transferred", cancelled: "Cancelled", rejected: "Rejected" };
  return <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${map[s]}`}>{s === "open" && edited ? "Edited" : label[s]}</span>;
}

const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => toast.success("Copied"), () => toast.error("Copy failed"));
const whatsapp = (t: string) => openWhatsApp(null, t);

const refresh = (qc: ReturnType<typeof useQueryClient>) =>
  ["transfer-orders", "store-stock", "inventory", "stock-ledger"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

/** Print preview layered above the stock-transfer dialog (a nested dialog keeps focus and clicks working). */
function useTransferPreview() {
  const pc = usePrintCenter();
  const node = pc.open ? (
    <DialogPrimitive.Root open onOpenChange={(v) => { if (!v) pc.close(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content aria-describedby={undefined} onInteractOutside={(e) => e.preventDefault()} className="outline-none">
          <DialogPrimitive.Title className="sr-only">Stock transfer order preview</DialogPrimitive.Title>
          {pc.node}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  ) : null;
  return { show: (doc: PrintDoc, actions?: PreviewAction[]) => pc.preview(doc, false, actions), node };
}

/* In-app reason box: window.prompt() is unsupported in the desktop (Electron) app and throws. */
type ReasonAsk = { title: string; confirm: string; resolve: (v: string | null) => void };
let showReason: ((a: ReasonAsk) => void) | null = null;
const askReason = (title: string, confirm: string) =>
  new Promise<string | null>((resolve) => { if (showReason) showReason({ title, confirm, resolve }); else resolve(""); });

function ReasonPromptHost() {
  const [ask, setAsk] = useState<ReasonAsk | null>(null);
  const [text, setText] = useState("");
  useEffect(() => {
    showReason = (a) => { setText(""); setAsk(a); };
    return () => { showReason = null; };
  }, []);
  const finish = (v: string | null) => { ask?.resolve(v); setAsk(null); };
  return (
    <DialogPrimitive.Root open={!!ask} onOpenChange={(v) => { if (!v) finish(null); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-foreground/50 p-4">
        <DialogPrimitive.Content aria-describedby={undefined}
          className="w-full max-w-sm space-y-3 rounded-xl border border-border bg-background p-4 shadow-lg outline-none">
          <DialogPrimitive.Title className="text-base font-semibold text-foreground">{ask?.title}</DialogPrimitive.Title>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); finish(text.trim()); }}>
            <textarea autoFocus rows={3} maxLength={200} value={text} onChange={(e) => setText(e.target.value)}
              placeholder="Reason (optional)" aria-label="Reason (optional)"
              className="w-full min-w-0 rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground" />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => finish(null)}>Back</Button>
              <Button type="submit" variant="destructive"><Ban /> {ask?.confirm}</Button>
            </div>
          </form>
        </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

const cancelOrder = async (qc: ReturnType<typeof useQueryClient>, id: string, refNo: string) => {
  const reason = await askReason(`Cancel ${refNo}?`, "Cancel order");
  if (reason === null) return false;
  try { await closeTransferOrder({ data: { id, ref: null, reason } }); toast.success(`${refNo} cancelled`); refresh(qc); return true; }
  catch (e) { toast.error((e as Error).message); return false; }
};

/** Stock transfer works only through transfer orders: the receiving store requests, the sending store enters the reference to send. */
export function StockTransferOrders() {
  const [tabRaw, setTab] = useState<"request" | "send" | "orders">("send");
  const fulfilOn = usePlanOn()("stock_transfer", "Fulfil transfer order");
  const tab = tabRaw === "send" && !fulfilOn ? "request" : tabRaw;
  const [editing, setEditing] = useState<TransferRequest | null>(null);
  const { data: lists } = useQuery({ queryKey: ["transfer-orders"], queryFn: () => listTransferOrders(), staleTime: 15_000 });
  const waiting = (lists?.incoming ?? []).filter((o) => o.status === "open").length;
  return (
    <div className="min-w-0 space-y-3">
      <div className="grid grid-cols-3 gap-1.5" role="tablist" aria-label="Stock transfer">
        <Button data-pf={pf("stock_transfer", "Fulfil transfer order")} size="sm" role="tab" aria-selected={tab === "send"} variant={tab === "send" ? "default" : "outline"} onClick={() => setTab("send")}>
          <Send /> Send{waiting ? <span className="rounded-full bg-secondary px-1.5 text-[10px] text-secondary-foreground">{waiting}</span> : null}
        </Button>
        <Button size="sm" role="tab" aria-selected={tab === "request"} variant={tab === "request" ? "default" : "outline"} onClick={() => { setEditing(null); setTab("request"); }}><Inbox /> Request</Button>
        <Button size="sm" role="tab" aria-selected={tab === "orders"} variant={tab === "orders" ? "default" : "outline"} onClick={() => setTab("orders")}><ClipboardList /> My orders</Button>
      </div>
      {tab === "send" ? <SendTab /> : tab === "request" ? <RequestTab key={editing?.id ?? "new"} editing={editing} onCreated={() => { setEditing(null); setTab("orders"); }} /> : <OrdersTab onEdit={(o) => { setEditing(o); setTab("request"); }} />}
      <ReasonPromptHost />
    </div>
  );
}

/* ---------------- Request (receiving store) ---------------- */
function RequestTab({ onCreated, editing }: { onCreated: () => void; editing: TransferRequest | null }) {
  const qc = useQueryClient();
  const { store: activeStore, stores: allowedStores } = useActiveStore();
  const { data: targets } = useQuery({ queryKey: ["transfer-targets"], queryFn: () => listTransferTargets(), staleTime: 60_000 });
  const { data: inv } = useQuery({ queryKey: ["inventory"], queryFn: () => listInventory() });
  const mine = (targets ?? []).find((f) => f.current);
  // Receiving store: only stores this user may work in.
  const myStores = (mine?.stores ?? []).filter((s) => allowedStores.some((a) => a.id === s.id));
  const [to, setTo] = useState(editing?.toStoreId ?? "");
  const [from, setFrom] = useState(editing?.fromStoreId ?? "");
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState(editing?.note ?? "");
  const [items, setItems] = useState<Array<{ id: string; name: string; unit: string; qty: string }>>(
    () => (editing?.items ?? []).map((l) => ({ id: l.product_id, name: l.name, unit: l.unit, qty: fmtQty(Number(l.qty)) })));
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ ref: string; text: string } | null>(null);
  const pv = useTransferPreview();

  useEffect(() => {
    if (editing) return;
    if (!to && myStores.length) setTo(myStores.find((s) => s.id === activeStore?.id)?.id ?? myStores[0].id);
  }, [myStores, activeStore, to]);
  // Plan switches: own-firm stores and sister firms can be offered separately.
  const pfOn = usePlanOn();
  const storeOn = pfOn("stock_transfer", "Store transfer orders"), firmOn = pfOn("stock_transfer", "Sister-firm transfer orders");
  const fromOptions = (targets ?? []).filter((f) => (f.current ? storeOn : firmOn)).map((f) => ({ ...f, stores: f.stores.filter((s) => s.id !== to) })).filter((f) => f.stores.length);
  useEffect(() => {
    if (editing) return;
    if (fromOptions.length && !fromOptions.some((f) => f.stores.some((s) => s.id === from))) setFrom(fromOptions[0].stores[0].id);
  }, [fromOptions, from]);

  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    // Same ranking as Billing: exact item code/barcode first, then name/code/category matches.
    const all = inv?.products ?? [];
    const exact = all.filter((p) => p.barcode.toLowerCase() === t || p.sku.toLowerCase() === t);
    const words = t.split(/\s+/).filter(Boolean);
    const rest = all.filter((p) => !exact.includes(p) && words.every((w) => [p.name, p.sku, p.barcode, p.category].some((v) => v.toLowerCase().includes(w))));
    return [...exact, ...rest].slice(0, 24);
  }, [q, inv]);
  useEffect(() => setHi(0), [q]);
  const stockIds = useMemo(() => Array.from(new Set([...items.map((i) => i.id), ...matches.map((m) => m.id)])).sort(), [items, matches]);
  const { data: stock } = useQuery({
    queryKey: ["store-stock", "sto", from, to, stockIds.join(",")],
    queryFn: () => getTransferStock({ data: { stores: [from, to].filter(Boolean), products: stockIds } }),
    enabled: !!from && !!to && stockIds.length > 0, staleTime: 15_000, placeholderData: (p) => p,
  });
  const qtyAt = (store: string, id: string) => (stock?.[store]?.[id] == null ? null : Number(stock[store][id]));
  const shortName = (id: string) => {
    for (const f of targets ?? []) { const s = f.stores.find((x) => x.id === id); if (s) return s.name; }
    return "";
  };
  const StockPair = ({ id, unit }: { id: string; unit: string }) => {
    const f = qtyAt(from, id), t = qtyAt(to, id);
    return (
      <span data-pf={pf("stock_transfer", "From / To stock lookup")} className="block text-[11px] text-muted-foreground">
        {shortName(from) || "From"}: <b className={f != null && f <= 0 ? "text-destructive" : "text-foreground"}>{f == null ? (stock ? "—" : "…") : fmtQty(f)}</b>
        {" · "}{shortName(to) || "To"}: <b className="text-foreground">{t == null ? (stock ? "—" : "…") : fmtQty(t)}</b> {unit}
      </span>
    );
  };
  const addItem = (p: { id: string; name: string; unit: string }) => {
    setItems((x) => (x.some((i) => i.id === p.id) ? x : [...x, { id: p.id, name: p.name, unit: p.unit, qty: "" }]));
    setQ("");
    setTimeout(() => document.querySelector<HTMLInputElement>(`[data-sto-qty="${p.id}"]`)?.focus(), 50);
  };
  const addByCode = (code: string) => {
    const p = findByCode(inv?.products ?? [], code);
    if (!p) { setQ(code); return toast.error(`No item with code ${code}`); }
    addItem(p); toast.success(`${p.name} added`);
  };
  const fromLabel = () => {
    for (const f of targets ?? []) { const s = f.stores.find((x) => x.id === from); if (s) return f.current ? s.name : `${s.name} (${f.firmName})`; }
    return "";
  };

  const submit = async () => {
    const list = items.map((i) => ({ productId: i.id, qty: Number(i.qty) })).filter((i) => i.qty > 0);
    if (!to || !from) return toast.error("Select both stores");
    if (!list.length) return toast.error("Add items with a quantity");
    if (list.length !== items.length) return toast.error("Enter a quantity for every item, or remove it");
    setBusy(true);
    try {
      const r = editing
        ? await updateTransferOrder({ data: { id: editing.id, note, items: list } })
        : await createTransferOrder({ data: { fromStore: from, toStore: to, note, items: list } });
      if (editing) {
        await qc.invalidateQueries({ queryKey: ["transfer-orders"] });
        refresh(qc);
        toast.success(`Transfer order ${r.refNo} updated — marked Edited`);
        onCreated();
        return;
      }
      const toName = myStores.find((s) => s.id === to)?.name ?? "";
      const lines = items.map((i) => ({ name: i.name, qty: Number(i.qty), unit: i.unit }));
      const text = transferShareText({ refNo: r.refNo, status: "open", createdAt: new Date(), from: fromLabel(), to: toName, note, items: lines });
      setDone({ ref: r.refNo, text });
      pv.show(transferDoc({ id: r.id, refNo: r.refNo, status: "open", createdAt: new Date(), from: fromLabel(), to: toName, note, items: lines }), [
        { label: "Copy ref", icon: <Copy className="size-4" />, onClick: () => copy(r.refNo) },
        { label: "Send reference", icon: <Send className="size-4" />, onClick: () => whatsapp(text) },
        { label: "Cancel order", icon: <Ban className="size-4" />, danger: true, onClick: () => { void cancelOrder(qc, r.id, r.refNo).then((ok) => { if (ok) { setDone(null); onCreated(); } }); } },
      ]);
      setItems([]); setNote("");
      refresh(qc);
      toast.success(editing ? `Transfer order ${r.refNo} updated` : `Transfer order ${r.refNo} sent`);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  if (done) return (
    <div className="space-y-3 rounded-lg border border-border p-4 text-center">
      <PackageCheck className="mx-auto size-8 text-primary" />
      <p className="text-sm text-muted-foreground">Transfer order saved. Share this reference with the sending store — stock moves only after they enter it.</p>
      <p className="font-display text-3xl font-bold tracking-wider text-foreground" aria-label="Reference number">{done.ref}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="outline" onClick={() => copy(done.ref)}><Copy /> Copy</Button>
        <Button data-pf={pf("stock_transfer", "Transfer print / PDF / WhatsApp")} variant="secondary" onClick={() => whatsapp(done.text)}><MessageCircle /> WhatsApp</Button>
        <Button onClick={() => { setDone(null); onCreated(); }}>Done</Button>
      </div>
      {pv.node}
    </div>
  );
  if (!targets) return <p className="py-6 text-center text-sm text-muted-foreground">Loading stores…</p>;
  if (!fromOptions.length) return <p className="py-6 text-center text-sm text-muted-foreground">Add at least 2 stores/godowns (or another firm) to request stock.</p>;

  return (
    <div className="min-w-0 space-y-3">
      {editing ? (
        <p className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-accent px-2 py-1.5 text-xs text-accent-foreground">
          <span>Editing <b>{editing.refNo}</b> — stores stay the same; change items, quantities or note.</span>
          <Button size="sm" variant="ghost" onClick={onCreated}><X /> Stop editing</Button>
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">Request stock for your store. The sending store will see this order and can transfer only with its reference number.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="min-w-0 text-xs text-muted-foreground">From (sending store)
          <select className={inp} disabled={!!editing} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Sending store">
            {fromOptions.map((f) => (
              <optgroup key={f.firmId} label={f.current ? `${f.firmName} (this firm)` : f.firmName}>
                {f.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-xs text-muted-foreground">To (my receiving store)
          <select className={inp} disabled={!!editing} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Receiving store">
            {myStores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      </div>
      {fromOptions.find((f) => f.stores.some((s) => s.id === from) && !f.current) ? (
        <p className="flex items-center gap-1 text-xs text-muted-foreground"><Building2 className="size-3" /> Other firm: items are matched by name in that firm.</p>
      ) : null}
      <div className="relative">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2 top-2.5 size-4 text-muted-foreground" />
            <input ref={searchRef} className={`${inp} pl-8`} placeholder="Search item, item code or scan barcode" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search item"
              autoComplete="off" role="combobox" aria-expanded={matches.length > 0}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && matches.length) { e.preventDefault(); setHi((i) => Math.min(i + 1, matches.length - 1)); }
                else if (e.key === "ArrowUp" && matches.length) { e.preventDefault(); setHi((i) => Math.max(i - 1, 0)); }
                else if (e.key === "Escape") setQ("");
                else if (e.key === "Enter" && q.trim()) {
                  e.preventDefault();
                  const p = findByCode(inv?.products ?? [], q) ?? matches[hi];
                  if (p) addItem(p); else toast.error(`No item matches "${q.trim()}"`);
                }
              }} />
          </div>
          <ScanButton label="Scan barcode to add item" size="icon-sm" className="h-9 w-9 shrink-0" onCode={addByCode} />
        </div>
        {matches.length ? (
          <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-border bg-popover shadow-lg" role="listbox">
            {matches.map((p, idx) => (
              <li key={p.id} role="option" aria-selected={idx === hi}>
                <button type="button" onMouseEnter={() => setHi(idx)}
                  className={`flex w-full items-start justify-between gap-2 px-3 py-1.5 text-left text-sm ${idx === hi ? "bg-muted" : ""}`} onClick={() => addItem(p)}>
                  <span className="min-w-0 break-words text-foreground">{p.name}
                    <span className="block text-[11px] text-muted-foreground">{[p.sku, p.category].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="shrink-0 text-right"><StockPair id={p.id} unit={p.unit} /></span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {items.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 p-2 sm:flex-nowrap">
            <span className="min-w-0 flex-1 basis-full break-words text-sm text-foreground sm:basis-auto">{i.name}<StockPair id={i.id} unit={i.unit} /></span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              <input className="h-9 w-20 rounded-md border border-input bg-background px-2 text-right text-sm text-foreground" inputMode="decimal" data-sto-qty={i.id} placeholder="Qty" value={i.qty} aria-label={`Qty ${i.name}`}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); searchRef.current?.focus(); } }}
                onChange={(e) => setItems((x) => x.map((y) => (y.id === i.id ? { ...y, qty: e.target.value } : y)))} />
              <span className="w-10 truncate text-xs text-muted-foreground">{i.unit}</span>
              <Button size="icon-sm" variant="ghost" aria-label={`Remove ${i.name}`} onClick={() => setItems((x) => x.filter((y) => y.id !== i.id))}><Trash2 /></Button>
            </span>
          </li>
        ))}
        {!items.length ? <li className="py-4 text-center text-xs text-muted-foreground">No items yet.</li> : null}
      </ul>
      <input className={inp} placeholder="Note (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
      <Button className="w-full" onClick={submit} disabled={busy}>{editing ? <><Pencil /> Save changes</> : <><Inbox /> Create transfer order</>}</Button>
    </div>
  );
}

/* ---------------- Send (sending store) ---------------- */
function SendTab() {
  const qc = useQueryClient();
  const { data: lists } = useQuery({ queryKey: ["transfer-orders"], queryFn: () => listTransferOrders(), staleTime: 15_000 });
  const [ref, setRef] = useState("");
  const [order, setOrder] = useState<OpenedTransfer | null>(null);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const refInput = useRef<HTMLInputElement>(null);
  const pv = useTransferPreview();

  const showOrder = (o: OpenedTransfer) => pv.show(
    transferDoc({ id: o.id, refNo: o.refNo, status: o.status, createdAt: o.createdAt, from: o.fromStore, to: o.otherFirm ? `${o.toStore} (${o.toFirm})` : o.toStore, note: o.note, closeNote: o.closeNote, items: o.items }),
    o.status === "open" ? [
      { label: "Transfer stock", icon: <ArrowRightLeft className="size-4" />, onClick: () => setTimeout(() => document.querySelector<HTMLInputElement>("[data-sto-send]")?.focus(), 50) },
      { label: "Reject", icon: <Ban className="size-4" />, danger: true, onClick: () => void reject(o) },
    ] : undefined,
  );

  const open = async (value = ref) => {
    if (!value.trim()) { refInput.current?.focus(); return toast.error("Enter the transfer order reference number"); }
    setBusy(true);
    try {
      const o = await openTransferOrder({ data: { ref: value } });
      setOrder(o); setRef(o.refNo); setNote("");
      setQty(Object.fromEntries(o.items.map((l) => [l.line, fmtQty(Math.max(0, Math.min(l.qty, Number(l.available ?? 0))))])));
      showOrder(o);
    } catch (e) { setOrder(null); toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const close = () => { setOrder(null); setRef(""); setQty({}); setTimeout(() => refInput.current?.focus(), 50); };

  const send = async () => {
    if (!order) return;
    const items = order.items.map((l) => ({ line: l.line, qty: Number(qty[l.line] || 0) }));
    if (items.some((i) => !Number.isFinite(i.qty) || i.qty < 0)) return toast.error("Check the quantities");
    const over = order.items.find((l) => Number(qty[l.line] || 0) > l.qty);
    if (over) return toast.error(`Cannot send more than ordered: ${over.name}`);
    if (!items.some((i) => i.qty > 0)) return toast.error("Enter a quantity for at least one item");
    setBusy(true);
    try {
      const r = await fulfilTransferOrder({ data: { ref: order.refNo, note, items } });
      toast.success(`${r.count} items transferred against ${r.refNo}`);
      refresh(qc); close();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const reject = async (o: OpenedTransfer | null = order) => {
    if (!o) return;
    const reason = await askReason(`Reject ${o.refNo}?`, "Reject order");
    if (reason === null) return;
    setBusy(true);
    try { await closeTransferOrder({ data: { id: o.id, ref: o.refNo, reason } }); toast.success(`${o.refNo} rejected`); refresh(qc); close(); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const waiting = (lists?.incoming ?? []).filter((o) => o.status === "open");
  const history = (lists?.incoming ?? []).filter((o) => o.status !== "open").slice(0, 10);

  return (
    <div className="min-w-0 space-y-3">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void open(); }}>
        <input ref={refInput} className={`${inp} h-10 flex-1 font-semibold uppercase tracking-wide`} placeholder="Reference no. e.g. STO-00012" value={ref} autoFocus
          onChange={(e) => { setRef(e.target.value); if (order) setOrder(null); }} aria-label="Transfer order reference number" autoComplete="off" />
        <ScanButton label="Scan reference" size="icon-sm" className="h-10 w-10 shrink-0" onCode={(c) => { setRef(c); void open(c); }} />
        <Button type="submit" className="h-10" disabled={busy}><Search /> Open</Button>
      </form>
      {!order ? <p className="text-xs text-muted-foreground">Stock can be transferred only against a transfer order. Enter the reference number given by the receiving store.</p> : null}

      {order ? (
        <div className="space-y-3 rounded-lg border border-border p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-display text-lg font-bold text-foreground">{order.refNo} <StatusBadge s={order.status} /></p>
              <p className="text-xs text-muted-foreground">{order.fromStore} → {order.toStore}{order.otherFirm ? ` (${order.toFirm})` : ""} · {fmtDate(order.createdAt)}</p>
              {order.note ? <p className="mt-1 text-xs text-foreground">Note: {order.note}</p> : null}
            </div>
            <div className="flex shrink-0 gap-1">
              <Button data-pf={pf("stock_transfer", "Transfer print / PDF / WhatsApp")} size="sm" variant="outline" onClick={() => showOrder(order)}><Eye /> Preview</Button>
              <Button size="icon-sm" variant="ghost" aria-label="Close order" onClick={close}><X /></Button>
            </div>
          </div>
          <ul className="divide-y divide-border rounded-md border border-border">
            {order.items.map((l: TransferLine) => {
              const short = Number(l.available ?? 0) < l.qty;
              return (
                <li key={l.line} className="grid grid-cols-[1fr_auto] items-center gap-2 p-2 sm:grid-cols-[1fr_auto_auto]">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{l.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      Ordered {fmtQty(l.qty)} {l.unit} · <span className={short ? "font-semibold text-destructive" : ""}>In stock {fmtQty(Number(l.available ?? 0))}</span>
                      {l.found === false ? <span className="font-semibold text-destructive"> · Item not in this firm</span> : null}
                      {order.status !== "open" ? ` · Sent ${fmtQty(l.sent_qty)}` : null}
                    </p>
                  </div>
                  {order.status === "open" ? (
                    <label className="flex items-center gap-1 text-xs text-muted-foreground">Send
                      <input className={`${inp} w-20 text-right`} inputMode="decimal" value={qty[l.line] ?? ""} disabled={l.found === false} data-sto-send={l.line}
                        onChange={(e) => setQty((x) => ({ ...x, [l.line]: e.target.value }))} aria-label={`Send qty ${l.name}`} />
                    </label>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {order.status === "open" ? (
            <>
              <input className={inp} placeholder="Note (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} aria-label="Transfer note" />
              <div className="grid grid-cols-[auto_1fr] gap-2">
                <Button data-pf={pf("stock_transfer", "Cancel / reject transfer order")} variant="outline" onClick={() => void reject()} disabled={busy}>Reject</Button>
                <Button data-pf={pf("stock_transfer", "Fulfil transfer order")} onClick={send} disabled={busy}><ArrowRightLeft /> Transfer stock</Button>
              </div>
            </>
          ) : <p className="text-xs text-muted-foreground">This order is already closed{order.closeNote ? ` — ${order.closeNote}` : ""}.</p>}
        </div>
      ) : null}

      <section className="space-y-1.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Orders waiting at your stores ({waiting.length})</h3>
        {waiting.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {waiting.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
                <span className="min-w-0 text-foreground">{o.fromStore} → <b>{o.toStore}</b>{o.otherFirm ? <span className="text-muted-foreground"> ({o.toFirm})</span> : null}</span>
                <span className="text-xs text-muted-foreground">{o.itemCount} item{o.itemCount === 1 ? "" : "s"} · {fmtDate(o.createdAt)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-muted-foreground">No orders waiting.</p>}
        {waiting.length ? <p className="text-[11px] text-muted-foreground">Ask the receiving store for the reference number to open an order.</p> : null}
      </section>
      {history.length ? (
        <section className="space-y-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recently handled</h3>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {history.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
                <span className="min-w-0 text-foreground"><b>{o.refNo}</b> · {o.fromStore} → {o.toStore}</span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">{fmtDate(o.closedAt)} <StatusBadge s={o.status} edited={!!o.editedAt} /></span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {pv.node}
    </div>
  );
}

/* ---------------- My orders (receiving store) ---------------- */
function OrdersTab({ onEdit }: { onEdit: (o: TransferRequest) => void }) {
  const qc = useQueryClient();
  const { data: lists, isLoading } = useQuery({ queryKey: ["transfer-orders"], queryFn: () => listTransferOrders(), staleTime: 15_000 });
  const [busy, setBusy] = useState<string | null>(null);
  const pv = useTransferPreview();
  const cancel = async (id: string, refNo: string) => {
    setBusy(id);
    try { await cancelOrder(qc, id, refNo); } finally { setBusy(null); }
  };
  const rows = lists?.requests ?? [];
  if (isLoading) return <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>;
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">No transfer orders yet. Use Request to ask another store for stock.</p>;
  return (
    <>
    <ul className="space-y-2">
      {rows.map((o) => {
        const fromName = o.otherFirm ? `${o.fromStore} (${o.fromFirm})` : o.fromStore;
        const text = transferShareText({ refNo: o.refNo, status: o.status, createdAt: o.createdAt, from: fromName, to: o.toStore, note: o.note, closeNote: o.closeNote, items: o.items });
        const preview = () => pv.show(
          transferDoc({ id: o.id, refNo: o.refNo, status: o.status, createdAt: o.createdAt, from: fromName, to: o.toStore, note: o.note, closeNote: o.closeNote, items: o.items }),
          o.status === "open" ? [
            { label: "Copy ref", icon: <Copy className="size-4" />, onClick: () => copy(o.refNo) },
            { label: "Send reference", icon: <Send className="size-4" />, onClick: () => whatsapp(text) },
            { label: "Cancel order", icon: <Ban className="size-4" />, danger: true, onClick: () => void cancel(o.id, o.refNo) },
          ] : undefined,
        );
        return (
          <li key={o.id} className="space-y-1.5 rounded-lg border border-border p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-display text-base font-bold text-foreground">{o.refNo} <StatusBadge s={o.status} edited={!!o.editedAt} /></span>
              <span className="text-xs text-muted-foreground">{fmtDate(o.createdAt)}</span>
            </div>
            <p className="text-xs text-muted-foreground">From <b className="text-foreground">{o.fromStore}</b>{o.otherFirm ? ` (${o.fromFirm})` : ""} → {o.toStore}</p>
            <ul className="text-xs text-foreground">
              {o.items.map((l) => (
                <li key={l.line} className="flex justify-between gap-2">
                  <span className="min-w-0">{l.name}</span>
                  <span className="shrink-0 text-muted-foreground">{o.status === "completed" ? `${fmtQty(l.sent_qty)} / ` : ""}{fmtQty(l.qty)} {l.unit}</span>
                </li>
              ))}
            </ul>
            {o.closeNote ? <p className="text-xs text-muted-foreground">Note: {o.closeNote}</p> : null}
            <div className="flex flex-wrap gap-1.5">
              <Button data-pf={pf("stock_transfer", "Transfer print / PDF / WhatsApp")} size="sm" variant="outline" onClick={preview}><Eye /> Preview</Button>
              {o.status === "open" ? (
                <>
                  <Button data-pf={pf("stock_transfer", "Edit open transfer order")} size="sm" variant="outline" onClick={() => onEdit(o)}><Pencil /> Edit</Button>
                  <Button size="sm" variant="outline" onClick={() => copy(o.refNo)}><Copy /> Copy ref</Button>
                  <Button data-pf={pf("stock_transfer", "Transfer print / PDF / WhatsApp")} size="sm" variant="secondary" onClick={() => whatsapp(text)}><MessageCircle /> WhatsApp</Button>
                  <Button data-pf={pf("stock_transfer", "Cancel / reject transfer order")} size="sm" variant="ghost" disabled={busy === o.id} onClick={() => cancel(o.id, o.refNo)}><X /> Cancel</Button>
                </>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
    {pv.node}
    </>
  );
}
