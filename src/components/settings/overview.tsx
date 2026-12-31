import { ArrowRight, Banknote, Bell, BookUser, Boxes, CalendarCheck, Check, ChevronRight, CircleAlert, DatabaseBackup, FileText, Hash, History, Palette, Percent, Printer, ScanBarcode, ShoppingCart, SlidersHorizontal, Store, Truck, Users, type LucideIcon } from "lucide-react";
import { GROUPS, SECTIONS, type SectionId } from "@/components/settings/schema";
import { invoiceFieldCount } from "@/components/settings/sections";
import { PRINT_TEMPLATES } from "@/components/settings/print-templates";
import { resolveCfg, type PosConfig } from "@/lib/pos-config";

export const SECTION_ICON: Record<SectionId, LucideIcon> = {
  business: Store, numbering: Hash, pos: ScanBarcode, sales: ShoppingCart, payments: Banknote, taxes: Percent, purchases: Truck, inventory: Boxes, customers: BookUser,
  invoices: FileText, printing: Palette, printers: Printer, users: Users, attendance: CalendarCheck, notifications: Bell, backup: DatabaseBackup, audit: History, advanced: SlidersHorizontal,
};

/** What is set now, in a few words. Sections whose state is not in the settings show their description. */
function summary(id: SectionId, draft: PosConfig, hasPin: boolean): string | null {
  const c = resolveCfg(draft);
  switch (id) {
    case "business": return [c.business.name, c.business.phone].filter(Boolean).join(" · ") || null;
    case "numbering": return `Invoices start with ${draft.numbering?.salePrefix || "INV-"}`;
    case "pos": return `Scan to add ${c.pos.scanAutoAdd ? "on" : "off"} · Shortcuts ${c.pos.shortcuts ? "on" : "off"}`;
    case "sales": return `Credit limit ${c.sales.enforceCreditLimit ? "enforced" : "not enforced"} · Discount ${c.sales.maxCashierDiscountPct == null ? "no limit" : `up to ${c.sales.maxCashierDiscountPct}%`}`;
    case "payments": return `${c.payMethods.length} methods · ${c.defaultPay} first`;
    case "taxes": return c.tax.enabled ? `On · ${c.tax.defaultPct}% on a new item` : "Off";
    case "inventory": return c.inventory.trackStock ? `Low stock at ${c.inventory.lowStockThreshold}` : "Stock tracking off";
    case "customers": return `New customer limit: ${c.customers.defaultCreditLimit == null ? "none" : c.customers.defaultCreditLimit.toLocaleString("en-US")}`;
    case "invoices": return `${invoiceFieldCount(draft)} items shown`;
    case "printing": return PRINT_TEMPLATES.find((t) => t.id === draft.printing?.preset)?.name ?? "No design picked yet";
    case "printers": return c.printers.length ? `${c.printers.length} added` : "None added";
    case "users": return `Manager PIN ${hasPin ? "set" : "not set"}`;
    case "notifications": return `${[c.notify.lowStock, c.notify.creditLimit, c.notify.printErrors, c.notify.paymentReminders].filter(Boolean).length} of 4 on`;
    case "advanced": return `${c.business.dateFormat.toUpperCase()} · ${c.business.timezone}`;
    default: return null;
  }
}

export function SettingsOverview({ draft, hasPin, admin, sections, onOpen }: { draft: PosConfig; hasPin: boolean; admin: boolean; sections: SectionId[]; onOpen: (id: SectionId) => void }) {
  const c = resolveCfg(draft);
  const steps = ([
    { done: !!c.business.name, label: "Add your shop name", to: "business" },
    { done: !!c.business.phone && !!c.business.address, label: "Add your phone and address", to: "business" },
    { done: !!c.business.logo, label: "Add your logo", to: "business" },
    { done: !!draft.printing?.preset, label: "Pick a print design", to: "printing" },
    { done: c.printers.length > 0, label: "Add your printer", to: "printers" },
    { done: hasPin, label: "Set a manager PIN", to: "users" },
  ] as { done: boolean; label: string; to: SectionId }[]).filter((s) => sections.includes(s.to));
  const done = steps.filter((s) => s.done).length;

  return (
    <div className="space-y-5">
      {admin && done < steps.length ? (
        <section className="rounded-xl border border-border bg-card p-4" aria-label="Finish setting up">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1 basis-48">
              <h2 className="text-sm font-bold text-foreground">Finish setting up your shop</h2>
              <p className="text-xs text-muted-foreground">{done} of {steps.length} done</p>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted sm:w-48" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done} aria-label="Setup progress"><div className="h-full rounded-full bg-primary" style={{ width: `${(done / steps.length) * 100}%` }} /></div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {steps.filter((s) => !s.done).map((s) => (
              <button key={s.label} type="button" onClick={() => onOpen(s.to)} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground hover:border-primary">
                <CircleAlert className="size-4 text-muted-foreground" />{s.label}<ArrowRight className="size-3.5 text-muted-foreground" />
              </button>
            ))}
          </div>
        </section>
      ) : admin && steps.length ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Check className="size-4 text-success" /> Your shop is fully set up.</p>
      ) : null}
      {GROUPS.map((g) => {
        const list = SECTIONS.filter((s) => (s.group ?? "System") === g && sections.includes(s.id));
        if (!list.length) return null;
        return (
          <section key={g} aria-label={g}>
            <h2 className="mb-2 px-1 text-sm font-bold text-foreground">{g}</h2>
            <div className="grid overflow-hidden rounded-xl border border-border bg-card max-md:divide-y max-md:divide-border md:grid-cols-2 md:gap-3 md:overflow-visible md:rounded-none md:border-0 md:bg-transparent 2xl:grid-cols-3">
              {list.map((s) => {
                const Icon = SECTION_ICON[s.id];
                const now = summary(s.id, draft, hasPin);
                return (
                  <button key={s.id} type="button" onClick={() => onOpen(s.id)} className="group flex min-h-16 min-w-0 items-center gap-3 px-4 py-3 text-left hover:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary md:rounded-xl md:border md:border-border md:bg-card md:hover:border-primary md:hover:bg-card">
                    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/15 text-foreground"><Icon className="size-5" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-foreground">{s.label}</span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">{now ?? s.hint}</span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
