// One search box for the whole shop: actions, customers and suppliers, items, bills, and quick sums.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowLeft, Calculator, FileText, MessageCircle, Package, Search, UserRound, type LucideIcon } from "lucide-react";
import { ScanButton } from "@/components/barcode-scanner";
import type { useTxActions } from "@/components/tx-actions";
import { quickSum } from "@/lib/dashboard-board";
import { listInventory, type InvProduct } from "@/lib/inventory.functions";
import { filterParties, sideOf, SIDE_LABEL, type Party } from "@/lib/party-balance";
import { listPosSales } from "@/lib/pos.functions";
import { pf } from "@/lib/plan-gate";
import { findByCode, productCode } from "@/lib/product-codes";
import { searchProducts } from "@/lib/product-search";
import { cn } from "@/lib/utils";
import { matches, type Action } from "./actions";
import { smallBtn, useMoney } from "./parts";

type Row = { key: string; icon: LucideIcon; title: string; sub: ReactNode; right?: ReactNode; run: () => void; extra?: ReactNode };
type Detail = { kind: "item"; item: InvProduct } | { kind: "party"; party: Party } | null;

export function SearchBox({ open, onOpenChange, start, actions, parties, balances, partiesLoading, tx, onReceive, onRemind, onItems, onParties }: {
  open: boolean; onOpenChange: (v: boolean) => void; /** Text to begin with, e.g. a scanned code. */ start: string;
  actions: Action[]; parties: Party[]; partiesLoading: boolean; /** May see what each party owes. */ balances: boolean; tx: ReturnType<typeof useTxActions>;
  onReceive?: (customerId: string) => void; onRemind?: (p: Party) => void; onItems: () => void; onParties: () => void;
}) {
  const money = useMoney();
  const [q, setQ] = useState("");
  const [late, setLate] = useState("");
  const [hi, setHi] = useState(0);
  const [detail, setDetail] = useState<Detail>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) { setQ(start); setLate(start); setHi(0); setDetail(null); } }, [open, start]);
  useEffect(() => { const t = window.setTimeout(() => setLate(q.trim()), 250); return () => window.clearTimeout(t); }, [q]);

  const items = useQuery({ queryKey: ["items-dialog"], queryFn: () => listInventory(), enabled: open, staleTime: 30_000 });
  const bills = useQuery({ queryKey: ["pos-sales", "dash-search", late], queryFn: () => listPosSales({ data: { search: late, limit: 6 } }), enabled: open && late.length >= 2 && !detail, staleTime: 15_000 });
  const products = useMemo(() => items.data?.products ?? [], [items.data]);
  const t = q.trim();

  // A scanned code opens its item straight away.
  const scanned = useRef("");
  useEffect(() => {
    if (!open) { scanned.current = ""; return; }
    if (!start || scanned.current === start || !products.length) return;
    scanned.current = start;
    const p = findByCode(products, start);
    if (p) setDetail({ kind: "item", item: p });
  }, [open, start, products]);

  const close = () => onOpenChange(false);
  const then = (f: () => void) => () => { close(); f(); };
  const sum = quickSum(t);
  const groups = useMemo(() => {
    const out: { title: string; rows: Row[]; note?: string }[] = [];
    if (sum !== null) out.push({ title: "Answer", rows: [{ key: "sum", icon: Calculator, title: sum.toLocaleString("en-PK", { maximumFractionDigits: 4 }), sub: "Press to copy", run: () => { void navigator.clipboard?.writeText(String(sum)).catch(() => {}); close(); } }] });
    const acts = (t ? actions.filter((a) => matches(a, t)) : actions).slice(0, t ? 5 : 8);
    if (acts.length) out.push({ title: t ? "Do this" : "Actions", rows: acts.map((a) => ({ key: `a-${a.id}`, icon: a.icon, title: a.label, sub: a.hint, run: then(a.run) })) });
    if (!t || sum !== null) return out;
    const ps = filterParties(parties, { q: t }).slice(0, 5);
    if (ps.length || partiesLoading) out.push({ title: "Customers & suppliers", note: partiesLoading ? "Loading…" : undefined, rows: ps.map((p) => ({ key: p.key, icon: UserRound, title: p.name, sub: [p.phone, p.city].filter(Boolean).join(" · ") || p.kind, right: balances ? <PartyMoney p={p} /> : null, run: () => setDetail({ kind: "party", party: p }) })) });
    const its = products.filter((p) => p.isActive !== false);
    const found = searchProducts(its, t).slice(0, 6);
    if (found.length || items.isLoading) out.push({ title: "Items", note: items.isLoading ? "Loading…" : undefined, rows: found.map((p) => ({ key: p.id, icon: Package, title: p.name, sub: <>{p.stock > 0 ? `${p.stock} ${p.unit} in stock` : <span className="font-semibold text-destructive">Out of stock</span>}</>, right: <b className="tabular-nums">{money(p.salePrice)}</b>, run: () => setDetail({ kind: "item", item: p }) })) });
    type Bill = { id: string; doc_number: string; doc_type: string; status: string; customer_name: string | null; grand_total: number; created_at: string };
    const bs = (late === t ? bills.data?.sales ?? [] : []) as unknown as Bill[];
    if (bs.length) out.push({ title: "Bills", rows: bs.map((r) => { const x = { kind: "sale" as const, id: r.id, number: r.doc_number, docType: r.doc_type, status: r.status }; return { key: r.id, icon: FileText, title: r.doc_number, sub: `${r.customer_name || "Walk-in"} · ${new Date(r.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}${r.status === "cancelled" ? " · cancelled" : ""}`, right: <b className="tabular-nums">{money(Number(r.grand_total))}</b>, run: () => void tx.preview(x), extra: tx.menu(x) }; }) });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, late, sum, actions, parties, partiesLoading, products, items.isLoading, bills.data, balances, money]);
  const rows = groups.flatMap((g) => g.rows);
  useEffect(() => setHi(0), [t]);
  useEffect(() => { list.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" }); }, [hi]);
  const busy = t.length >= 2 && (late !== t || bills.isFetching);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-foreground/60" />
        <DialogPrimitive.Content aria-describedby={undefined} onEscapeKeyDown={(e) => { if (detail) { e.preventDefault(); setDetail(null); } }}
          className="fixed left-1/2 top-[max(0.75rem,env(safe-area-inset-top))] z-50 flex max-h-[min(40rem,calc(100dvh-1.5rem))] w-[calc(100%-1.5rem)] max-w-2xl -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl outline-none sm:top-[8dvh] sm:max-h-[min(40rem,84dvh)]">
          <DialogPrimitive.Title className="sr-only">Search everything</DialogPrimitive.Title>
          <div className="flex shrink-0 items-center gap-2 border-b border-border p-2.5">
            {detail ? <button type="button" onClick={() => setDetail(null)} aria-label="Back to results" className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-muted"><ArrowLeft className="size-4" /></button> : <Search className="ml-2 size-5 shrink-0 text-muted-foreground" aria-hidden />}
            <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setDetail(null); }} placeholder="Customer, item, bill number, or what you want to do" aria-label="Search customers, items, bills and actions" autoComplete="off"
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(rows.length - 1, h + 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
                else if (e.key === "Enter" && !detail) {
                  e.preventDefault();
                  // A hand scanner types the code and presses Enter.
                  const p = t.length >= 4 ? findByCode(products, t) : undefined;
                  if (p) setDetail({ kind: "item", item: p }); else rows[hi]?.run();
                }
              }}
              className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground" />
            <ScanButton label="Scan an item" size="icon-sm" onCode={(code) => { setQ(code); setLate(code); const p = findByCode(products, code); setDetail(p ? { kind: "item", item: p } : null); }} />
            <button type="button" onClick={close} className="h-10 shrink-0 cursor-pointer rounded-lg px-2.5 text-xs font-semibold text-muted-foreground hover:bg-muted">Close</button>
          </div>
          <div ref={list} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
            {detail?.kind === "item" ? <ItemCard p={detail.item} onMore={then(onItems)} /> : detail?.kind === "party" ? <PartyCard p={detail.party} balances={balances} onReceive={onReceive ? (id) => then(() => onReceive(id))() : undefined} onRemind={onRemind} onMore={then(onParties)} /> : <>
              {(() => { let i = -1; return groups.map((g) => (
                <div key={g.title} className="mb-2">
                  <p className="px-2.5 pb-1 pt-1.5 text-xs font-bold text-muted-foreground">{g.title} {g.note ? <span className="font-normal">{g.note}</span> : null}</p>
                  {g.rows.map((r) => { i++; const n = i; return (
                    <div key={r.key} data-i={n} onPointerMove={() => setHi(n)} className={cn("flex items-center rounded-xl", hi === n && "bg-accent")}>
                      <button type="button" onClick={r.run} className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl px-2.5 py-1.5 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/50">
                        <r.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{r.title}</span><span className="block truncate text-xs text-muted-foreground">{r.sub}</span></span>
                        {r.right ? <span className="shrink-0 text-right text-sm">{r.right}</span> : null}
                      </button>
                      {r.extra}
                    </div>
                  ); })}
                </div>
              )); })()}
              {!rows.length && !busy && !items.isLoading && !partiesLoading ? <p className="py-10 text-center text-sm text-muted-foreground">Nothing found for “{t}”.</p> : null}
              {busy && !rows.length ? <p className="py-10 text-center text-sm text-muted-foreground">Searching…</p> : null}
            </>}
          </div>
          <p className="hidden shrink-0 border-t border-border px-4 py-2 text-[11px] text-muted-foreground sm:block">Arrow keys to move, Enter to open. Type a sum such as 1250*12 to get its answer.</p>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function PartyMoney({ p }: { p: Party }) {
  const money = useMoney();
  const s = sideOf(p.balance);
  return <><b className={cn("block tabular-nums", s === "pay" && "text-destructive")}>{money(Math.abs(p.balance))}</b><span className="block text-[11px] text-muted-foreground">{SIDE_LABEL[s]}</span></>;
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => <div className="rounded-xl border border-border bg-card p-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-0.5 font-display text-lg font-bold tabular-nums">{children}</dd></div>;

function ItemCard({ p, onMore }: { p: InvProduct; onMore: () => void }) {
  const money = useMoney();
  return (
    <div className="space-y-3 p-2">
      <div><h3 className="font-display text-lg font-bold">{p.name}</h3><p className="text-xs text-muted-foreground">{[productCode(p), p.category, p.brand].filter(Boolean).join(" · ") || "No code"}</p></div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Fact label="Sale price">{money(p.salePrice)}</Fact>
        {p.wholesalePrice ? <Fact label={p.wholesaleMinQty ? `Wholesale, from ${p.wholesaleMinQty} ${p.unit}` : "Wholesale"}>{money(p.wholesalePrice)}</Fact> : null}
        <Fact label="In stock, all stores"><span className={p.stock <= 0 ? "text-destructive" : undefined}>{p.stock} {p.unit}</span></Fact>
      </dl>
      <button type="button" className={smallBtn} onClick={onMore}><Package /> Stock history and stores</button>
    </div>
  );
}

function PartyCard({ p, balances, onReceive, onRemind, onMore }: { p: Party; balances: boolean; onReceive?: (id: string) => void; onRemind?: (p: Party) => void; onMore: () => void }) {
  const money = useMoney();
  const s = sideOf(p.balance);
  return (
    <div className="space-y-3 p-2">
      <div><h3 className="font-display text-lg font-bold">{p.name}</h3><p className="text-xs text-muted-foreground">{[p.kind, p.phone, p.city].filter(Boolean).join(" · ")}</p></div>
      {balances ? <dl><Fact label={SIDE_LABEL[s]}><span className={s === "pay" ? "text-destructive" : undefined}>{money(Math.abs(p.balance))}</span></Fact></dl> : null}
      <div className="flex flex-wrap gap-2">
        {p.customerId && onReceive ? <button type="button" data-pf={pf("parties", "Payment In")} className={smallBtn} onClick={() => onReceive(p.customerId!)}><ArrowDownLeft /> Receive payment</button> : null}
        {balances && s === "receive" && p.phone && onRemind ? <button type="button" data-pf={pf("parties", "WhatsApp reminders")} className={smallBtn} onClick={() => onRemind(p)}><MessageCircle /> WhatsApp reminder</button> : null}
        <button type="button" className={smallBtn} onClick={onMore}><UserRound /> Open Parties</button>
      </div>
    </div>
  );
}

/** A hand scanner used anywhere on the dashboard: a fast run of keys ending in Enter, which no person types. */
export function useScanner(onCode: (code: string) => void, on: boolean) {
  const cb = useRef(onCode);
  cb.current = onCode;
  useEffect(() => {
    if (!on) return;
    let buf = "", last = 0;
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest?.("input, textarea, select, [contenteditable=true], [role=dialog]")) { buf = ""; return; }
      const now = e.timeStamp;
      if (now - last > 50) buf = "";
      last = now;
      if (e.key.length === 1) buf += e.key;
      else if (e.key === "Enter" && buf.length >= 4) { e.preventDefault(); e.stopPropagation(); const code = buf; buf = ""; cb.current(code); }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [on]);
}
