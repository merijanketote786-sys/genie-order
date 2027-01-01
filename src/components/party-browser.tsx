// Combined parties browser: sales and purchase records shown together by phone.
// List and party side by side where there is room; on a phone the party replaces the list, with a Back button.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, ChevronRight, Pencil, Search, UserPlus, Users, X } from "lucide-react";
import { toast } from "sonner";
import { ContactPickButton } from "@/components/contact-pick-button";
import { PartyPanel, type PartyAction } from "@/components/party-panel";
import { Amount, PartyAvatar, partyInput } from "@/components/party-parts";
import { rs } from "@/components/pos-subnav";
import { usePrintCenter } from "@/components/print-center";
import { Button } from "@/components/ui/button";
import { listSuppliers, saveSupplier } from "@/lib/business.functions";
import { listCustomerBalances } from "@/lib/ledger.functions";
import { filterParties, mergeParties, partyTotals, type Party, type PartyFilter, type PartySort } from "@/lib/party-balance";
import { pf } from "@/lib/plan-gate";
import { saveParty } from "@/lib/records.functions";
import { cn } from "@/lib/utils";

/** Shared Parties browser. Set enabled=false inside dialogs until they open. */
export function PartyBrowser({ enabled = true }: { enabled?: boolean }) {
  const qc = useQueryClient();
  const pc = usePrintCenter();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<PartyFilter>("all");
  const [sort, setSort] = useState<PartySort>("name");
  const [picked, setPicked] = useState<{ party: Party; action: PartyAction | null } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [add, setAdd] = useState({ name: "", phone: "" });
  const [saving, setSaving] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const c = useQuery({ queryKey: ["customer-balances", "pos"], queryFn: () => listCustomerBalances({ data: { posOnly: true } }), enabled, staleTime: 15_000 });
  const s = useQuery({ queryKey: ["suppliers"], queryFn: () => listSuppliers(), enabled, staleTime: 15_000 });
  const loading = c.isLoading || s.isLoading;
  const failed = c.isError || s.isError;

  const all = useMemo(() => mergeParties(c.data?.customers ?? [], s.data?.suppliers ?? []), [c.data, s.data]);
  const totals = useMemo(() => partyTotals(all), [all]);
  const list = useMemo(() => filterParties(all, { q, filter, sort }), [all, q, filter, sort]);
  // Always the live record, so a saved payment or adjustment shows at once.
  const was = picked?.party;
  const sel = was ? all.find((p) => (!!was.customerId && p.customerId === was.customerId) || (!!was.supplierId && p.supplierId === was.supplierId)) ?? was : null;

  const open = (party: Party, action: PartyAction | null = null) => setPicked({ party, action });
  const openKey = picked ? picked.party.customerId ?? picked.party.supplierId ?? "" : "";
  const lastKey = useRef("");
  useEffect(() => {
    // Only the phone layout replaces the list; there the party starts at its top, and Back returns to the same row.
    const phone = listRef.current?.offsetParent === null;
    if (openKey && phone) top.current?.scrollIntoView({ block: "start" });
    else if (!openKey && lastKey.current) listRef.current?.querySelector(`[data-party="${lastKey.current}"]`)?.scrollIntoView({ block: "center" });
    lastKey.current = openKey;
  }, [openKey]);

  const addParty = async () => {
    const name = add.name.trim(), phone = add.phone.trim();
    if (!name) { toast.error("Party name is required"); return; }
    const num = phone.replace(/\D/g, "").slice(-10);
    const same = num.length >= 7 ? all.find((p) => p.phone.replace(/\D/g, "").slice(-10) === num) : undefined;
    // Saving over it would clear the address of the party that already has this number.
    if (same) { toast.info(`${same.name} already has this phone number`); setAddOpen(false); open(same); return; }
    setSaving(true);
    try {
      const made: Party = { key: "", name, phone, kind: "", balance: 0 };
      if (phone) made.customerId = (await saveParty({ data: { name, phone } })).customer.id;
      else made.supplierId = (await saveSupplier({ data: { name } })).id;
      toast.success("Party added");
      setAdd({ name: "", phone: "" }); setAddOpen(false);
      await Promise.all([qc.invalidateQueries({ queryKey: ["customer-balances"] }), qc.invalidateQueries({ queryKey: ["suppliers"] })]);
      open(made);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not add party"); }
    setSaving(false);
  };

  const tiles = [
    { id: "all", label: "All parties", value: String(totals.all), note: "Customers and suppliers", icon: Users, tone: "text-foreground", chip: "bg-sidebar text-sidebar-foreground" },
    { id: "receive", label: "To receive", value: rs(totals.toReceive), note: `${totals.receive} parties`, icon: ArrowDownLeft, tone: "text-success", chip: "bg-success/15 text-success" },
    { id: "pay", label: "To pay", value: rs(totals.toPay), note: `${totals.pay} parties`, icon: ArrowUpRight, tone: "text-destructive", chip: "bg-destructive/15 text-destructive" },
    { id: "settled", label: "Settled", value: String(totals.settled), note: "Zero balance", icon: CheckCircle2, tone: "text-foreground", chip: "bg-muted text-muted-foreground" },
  ] as const;

  return (
    <>
    {/* Outside the container below: a size container would trap the full-screen print preview. */}
    {pc.node}
    <div ref={top} className="@container/parties min-w-0 scroll-mt-3">
      <div className={cn("mb-3 grid-cols-2 gap-2 @3xl:grid @3xl:grid-cols-4", sel ? "hidden" : "grid")} role="group" aria-label="Filter parties">
        {tiles.map((t) => (
          <button key={t.id} type="button" aria-pressed={filter === t.id} onClick={() => setFilter(t.id)}
            className={cn("flex min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30", filter === t.id ? "border-primary ring-1 ring-primary" : "border-border")}>
            <span className={cn("hidden size-9 shrink-0 place-items-center rounded-lg @md:grid", t.chip)}><t.icon className="size-4" /></span>
            <span className="min-w-0">
              <span className="block text-xs font-medium text-muted-foreground">{t.label}</span>
              <span className={cn("block truncate text-base font-bold tabular-nums", t.tone)} title={t.value}>{loading ? "…" : t.value}</span>
              <span className="block truncate text-[11px] text-muted-foreground">{loading ? " " : t.note}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="grid min-w-0 gap-3 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
        <section aria-label="Parties" className={cn("min-w-0 space-y-2 self-start rounded-xl border border-border bg-card p-3 @3xl:sticky @3xl:top-0 @3xl:block", sel && "hidden")}>
          <div className="flex gap-2">
            <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-background px-3 focus-within:border-primary">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <input className="min-w-0 flex-1 bg-transparent text-sm outline-none" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && list[0]) open(list[0]); if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); } }} placeholder="Name, phone or city" aria-label="Search party" />
              {q ? <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="-mr-2 grid size-9 shrink-0 cursor-pointer place-items-center text-muted-foreground"><X className="size-4" /></button> : null}
            </label>
            <Button data-pf={pf("parties", "Add / edit party")} className="shrink-0" aria-expanded={addOpen} onClick={() => setAddOpen((o) => !o)}><UserPlus /> New</Button>
          </div>

          {addOpen ? (
            <form className="space-y-2 rounded-lg border border-primary p-3" onSubmit={(e) => { e.preventDefault(); void addParty(); }}>
              <div className="flex items-center justify-between"><p className="text-sm font-semibold">New party</p><ContactPickButton onPick={(x) => setAdd((a) => ({ name: x.name || a.name, phone: x.phone }))} /></div>
              <label className="block text-xs text-muted-foreground">Name *<input autoFocus maxLength={120} className={partyInput} value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} /></label>
              <label className="block text-xs text-muted-foreground">Phone (optional)<input className={partyInput} inputMode="tel" maxLength={20} value={add.phone} onChange={(e) => setAdd({ ...add, phone: e.target.value.replace(/[^\d+\s-]/g, "") })} /></label>
              <div className="flex gap-2"><Button className="flex-1" disabled={saving}>{saving ? "Saving…" : "Save party"}</Button><Button type="button" variant="ghost" disabled={saving} onClick={() => setAddOpen(false)}>Cancel</Button></div>
            </form>
          ) : null}

          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span aria-live="polite">{loading ? "Loading…" : `${list.length} ${list.length === 1 ? "party" : "parties"}`}</span>
            <label className="flex items-center gap-1">Sort
              <select className="h-9 cursor-pointer rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary" value={sort} onChange={(e) => setSort(e.target.value as PartySort)}>
                <option value="name">Name A to Z</option><option value="high">Highest balance</option><option value="low">Lowest balance</option>
              </select>
            </label>
          </div>

          <ul ref={listRef} className="-mx-1 space-y-0.5 px-1 @3xl:max-h-[max(18rem,calc(100dvh-22rem))] @3xl:overflow-y-auto">
            {loading ? Array.from({ length: 6 }, (_, i) => <li key={i} className="h-14 animate-pulse rounded-lg bg-muted" />) : null}
            {failed ? <li className="space-y-2 py-6 text-center text-sm text-muted-foreground"><p>Parties could not be loaded.</p><Button size="sm" variant="outline" onClick={() => { void c.refetch(); void s.refetch(); }}>Try again</Button></li> : null}
            {!loading && !failed && !list.length ? (
              <li className="space-y-2 py-8 text-center text-sm text-muted-foreground">
                <p>{all.length ? "No party matches." : "No parties yet. Press New to add one."}</p>
                {all.length ? <Button size="sm" variant="outline" onClick={() => { setQ(""); setFilter("all"); }}>Show all parties</Button> : null}
              </li>
            ) : null}
            {list.map((p) => {
              const on = sel?.key === p.key;
              return (
                <li key={p.key} data-party={p.customerId ?? p.supplierId} className={cn("group flex items-center rounded-lg border [contain-intrinsic-size:auto_3.75rem] [content-visibility:auto]", on ? "border-primary bg-accent" : "border-transparent hover:bg-accent/60")}>
                  <button type="button" aria-current={on || undefined} onClick={() => open(p)} className="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/40">
                    <PartyAvatar name={p.name} />
                    <span className="min-w-0 flex-1">
                      <b className="block truncate text-sm font-semibold text-foreground">{p.name}</b>
                      <span className="block truncate text-xs text-muted-foreground">{[p.phone || "No phone", p.city].filter(Boolean).join(" · ")}</span>
                    </span>
                    <Amount value={p.balance} className="shrink-0 text-right" />
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground @3xl:hidden" />
                  </button>
                  <Button data-pf={pf("parties", "Add / edit party")} type="button" size="icon-sm" variant="ghost" className="hidden shrink-0 text-muted-foreground @3xl:inline-flex" onClick={() => open(p, "edit")} aria-label={`Edit details for ${p.name}`} title="Edit details"><Pencil /></Button>
                </li>
              );
            })}
          </ul>
        </section>

        {sel ? (
          <PartyPanel key={openKey} party={sel} enabled={enabled} pc={pc} ask={picked!} onBack={() => setPicked(null)} />
        ) : (
          <section className="hidden min-h-72 place-content-center justify-items-center gap-2 rounded-xl border border-dashed border-border bg-card p-6 text-center @3xl:grid">
            <span className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground"><Users className="size-5" /></span>
            <p className="text-sm font-semibold text-foreground">Select a party</p>
            <p className="max-w-64 text-xs text-muted-foreground">Balance, payments, statement and all transactions open here.</p>
          </section>
        )}
      </div>
    </div>
    </>
  );
}
