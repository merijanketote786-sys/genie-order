import { plainNote } from "@/lib/pos-saved-invoice";
import { fetchAll, fetchAllIn, fetchNewest, LIST_FIRST, LIST_MAX } from "./fetch-all";
import { withStore } from "@/lib/pos-store.server";
import { keepEditDate } from "./keep-edit-date";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { friendlyDbError } from "./pos-errors";
import { normalizeName, resolveLineProducts } from "./product-mapping";

const money = z.number().min(0).max(1e9);
const docInput = z.object({
  docType: z.enum(["sale", "quotation", "held", "return"]),
  docNumber: z.string().trim().max(40).optional(),
  customerId: z.string().uuid().optional(),
  customerName: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  subtotal: money,
  discountTotal: money,
  taxTotal: money,
  delivery: money,
  total: money,
  notes: z.string().max(2000).optional(),
  refSaleId: z.string().uuid().optional(),
  convertFromId: z.string().uuid().optional(),
  methodLabel: z.string().max(120).optional(),
  invoiceText: z.string().max(20000).optional(),
  payments: z.array(z.object({ method: z.string().max(30), amount: money })).max(10),
  items: z
    .array(
      z.object({
        name: z.string().max(300),
        /** The product this line was picked from. The database checks it belongs to this firm. */
        productId: z.string().uuid().optional(),
        /** An intentional custom / non-inventory line (service, charge). Without a product id, a line is refused unless this is true. */
        custom: z.boolean().optional(),
        unit: z.string().max(60).optional(),
        rateType: z.string().max(20).optional(),
        qty: z.number().min(0).max(1e7),
        stockQty: z.number().min(0).max(1e7),
        rate: money,
        discount: money,
        taxPercent: z.number().min(0).max(100),
        taxAmount: money,
        lineTotal: money,
        note: z.string().max(300).optional(),
      }),
    )
    .max(300),
  /** cart/UI state — held bill aur quotation wapas kholne ke liye */
  ui: z.unknown().optional(),
  /** Idempotency key — double click / retry par duplicate bill nahi banta */
  clientRef: z.string().uuid().optional(),
  /** Manager PIN typed to unlock rate/discount changes for this bill; the database verifies it and never stores it. */
  managerPin: z.string().regex(/^\d{4,8}$/).optional(),
});
export type PosDocInput = z.infer<typeof docInput>;

/** Bill / quotation / hold / return — ek database transaction me (stock + payment + invoice record + conversion). */
export const savePosDoc = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => docInput.parse(d))
  .handler(async ({ data, context }) => {
    const supabase = context.supabase as any;
    // A line without a product id is refused by the database unless it is explicitly marked custom (migration 0132).
    // Product ids: a line keeps the id it was picked with. Only a line without one (older held bill / queued entry) is matched by name,
    // by the same normalised name the database indexes; two products for one name is refused, never guessed. The database then rejects
    // any id that is not a product of this firm and any unmatched line that is really a catalog item (migration 0131).
    const needName = data.items.filter((s) => !s.productId);
    const names = [...new Set(needName.map((s) => normalizeName(s.name)))];
    const { data: prods } = names.length ? await supabase.from("products").select("id, name, normalized_name").eq("scope", "pos").in("normalized_name", names) : { data: [] };
    const { data: srcItems } = needName.length && data.convertFromId ? await supabase.from("pos_sale_items").select("name, product_id").eq("sale_id", data.convertFromId) : { data: [] };
    const productIds = resolveLineProducts(data.items, (prods ?? []) as { id: string; name: string; normalized_name: string }[], (srcItems ?? []) as { name: string; product_id: string | null }[]);
    // Re-saving a bill keeps its salesman unless one was chosen again, so an edit by someone else never moves the commission.
    let ui = data.ui ?? null;
    const picked = ui && typeof ui === "object" ? (ui as Record<string, unknown>)["salesmanId"] : undefined;
    if (data.convertFromId && (typeof picked !== "string" || !picked) && (ui === null || (typeof ui === "object" && !Array.isArray(ui)))) {
      const { data: src } = await supabase.from("pos_sales").select("salesman_id, created_by").eq("id", data.convertFromId).maybeSingle();
      const keep = src?.salesman_id ?? src?.created_by;
      if (keep) ui = { ...((ui as Record<string, unknown> | null) ?? {}), salesmanId: keep };
    }
    // The bill being re-saved is named by the server only, so its custom commission % carries over (the database decides).
    if (ui && typeof ui === "object" && !Array.isArray(ui)) {
      const { commissionFrom: _drop, ...rest } = ui as Record<string, unknown>;
      ui = data.convertFromId ? { ...rest, commissionFrom: data.convertFromId } : rest;
    } else if (ui === null && data.convertFromId) ui = { commissionFrom: data.convertFromId };

    const { data: res, error } = await withStore(supabase.rpc("pos_save_doc_v3", {
      _p: {
        doc_type: data.docType,
        doc_number: data.docNumber ?? "",
        client_ref: data.clientRef ?? "",
        manager_pin: data.managerPin ?? "",
        convert_from_id: data.convertFromId ?? "",
        customer_id: data.customerId ?? "",
        customer_name: data.customerName ?? "",
        customer_phone: data.phone ?? "",
        subtotal: data.subtotal,
        discount_total: data.discountTotal,
        tax_total: data.taxTotal,
        delivery: data.delivery,
        grand_total: data.total,
        notes: data.notes ?? "",
        ref_sale_id: data.refSaleId ?? "",
        method_label: data.methodLabel ?? "Cash",
        invoice_text: data.invoiceText ?? "",
        payments: data.payments,
        ui,
        items: data.items.map((i, n) => ({
          product_id: productIds[n]?.id ?? null,
          ...(productIds[n]?.custom ? { custom: true } : {}),
          name: i.name,
          unit: i.unit ?? null,
          rate_type: i.rateType ?? null,
          qty: i.qty,
          stock_qty: i.stockQty,
          rate: i.rate,
          discount: i.discount,
          tax_percent: i.taxPercent,
          tax_amount: i.taxAmount,
          line_total: i.lineTotal,
          note: i.note ?? null,
        })),
      },
    }));
    if (error || !res) {
      console.error("pos_save_sale", error);
      throw new Error(friendlyDbError(error, "Unable to save invoice."));
    }
    // A refused manager PIN comes back as a result (not an error) so the server can keep its failed-attempt count.
    const refused = res as { pin_rejected?: boolean; error?: string };
    if (refused.pin_rejected) throw new Error(refused.error || "Incorrect manager PIN");
    const r = res as { id: string; number: string; payment_status: string; duplicate?: boolean; change?: number };
    // An edited bill is saved again under its number; it keeps the day it was made, and the print shows that day.
    const createdAt = data.convertFromId ? await keepEditDate(supabase, "sale", r.id, data.convertFromId) : undefined;
    return { ok: true, id: r.id, invoiceNumber: r.number, paymentStatus: r.payment_status, duplicate: !!r.duplicate, change: Number(r.change ?? 0), createdAt };
  });

/** Held bills / quotations ki list (sirf open wale). */
export const listPosDocs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ docType: z.enum(["quotation", "held", "sale"]) }).parse(d))
  .handler(async ({ data, context }) => {
    const supabase = context.supabase as any;
    const q = supabase
      .from("pos_sales")
      .select("id, doc_number, customer_name, customer_phone, grand_total, created_at, payload, status, salesman_id, created_by")
      .eq("doc_type", data.docType)
      .order("created_at", { ascending: false })
      .limit(50);
    const { data: rows, error } = data.docType === "sale" ? await q : await q.in("status", ["draft", "completed"]);
    if (error) throw new Error("Failed to load the list");
    type Row = { id: string; doc_number: string; customer_name: string | null; customer_phone: string | null; grand_total: number; created_at: string; payload: unknown; status: string; salesman_id: string | null; created_by: string | null };
    return { docs: ((rows ?? []) as Row[]).map((r) => ({ ...r, grand_total: Number(r.grand_total), payload: r.payload == null ? null : JSON.stringify(r.payload) })) };
  });

/** POS invoice record — sirf POS sales (items + payments ke saath), print/share ke liye. */
export const listPosSales = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ search: z.string().trim().max(80).optional(), estimates: z.boolean().optional(), from: z.string().max(40).optional(), to: z.string().max(40).optional(), limit: z.number().int().min(1).max(LIST_MAX).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const supabase = context.supabase as any;
    // strip PostgREST filter syntax so search text can only be a plain value
    const s = (data.search ?? "").replace(/[,()*%\\:"]/g, " ").trim().slice(0, 100);
    const { rows, more } = await fetchNewest(() => {
      let q = supabase
        .from("pos_sales")
        .select("id, doc_number, doc_type, status, payment_status, customer_name, customer_phone, subtotal, discount_total, tax_total, delivery, grand_total, paid_total, balance, notes, created_at, payload, salesman_id, created_by")
        .in("doc_type", data.estimates ? ["quotation"] : ["sale", "return"]);
      // Converted estimates live on as invoices only, so hide them from the Estimates list.
      if (data.estimates) q = q.neq("status", "converted");
      if (s) q = q.or(`doc_number.ilike.%${s}%,customer_name.ilike.%${s}%,customer_phone.ilike.%${s}%`);
      if (data.from) q = q.gte("created_at", data.from);
      if (data.to) q = q.lte("created_at", data.to);
      return q;
    }, data.limit ?? LIST_FIRST);
    const ids = rows.map((r: { id: string }) => r.id);
    // 200 bills easily hold more than 1000 lines, so the lines are read page by page too.
    const [items, pays] = await Promise.all([
      fetchAllIn(ids, (part) => supabase.from("pos_sale_items").select("id, sale_id, name, sku, unit, qty, rate, discount, tax_percent, tax_amount, line_total, note").in("sale_id", part)),
      fetchAllIn(ids, (part) => supabase.from("pos_payments").select("id, sale_id, method, amount, kind, status").in("sale_id", part).eq("status", "completed")),
    ]);
    type Item = { sale_id: string; name: string; sku: string | null; unit: string | null; qty: number; rate: number; discount: number; tax_percent: number; tax_amount: number; line_total: number; note: string | null };
    type Pay = { sale_id: string; method: string; amount: number; kind: string; status: string };
    const itemsOf = new Map<string, Item[]>();
    for (const it of items as Item[]) itemsOf.set(it.sale_id, [...(itemsOf.get(it.sale_id) ?? []), it]);
    const paysOf = new Map<string, Pay[]>();
    for (const p of pays as Pay[]) paysOf.set(p.sale_id, [...(paysOf.get(p.sale_id) ?? []), p]);
    return {
      more,
      sales: (rows as any).map((r: Record<string, unknown>) => ({
        ...r,
        notes: plainNote(r.notes),
        items: itemsOf.get(r.id as string) ?? [],
        payments: paysOf.get(r.id as string) ?? [],
      })),
    };
  });

/** Ek sale/return ka poora record (items + payments) — edit popup ke liye. */
export const getSaleForEdit = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const supabase = context.supabase as any;
    const { data: r, error } = await supabase
      .from("pos_sales")
      .select("id, doc_number, doc_type, status, payment_status, customer_name, customer_phone, subtotal, discount_total, tax_total, delivery, grand_total, paid_total, balance, notes, created_at, payload")
      .eq("id", data.id)
      .maybeSingle();
    if (error || !r) throw new Error("Invoice not found");
    const [{ data: items }, { data: pays }] = await Promise.all([
      supabase.from("pos_sale_items").select("sale_id, name, sku, unit, qty, rate, discount, tax_percent, tax_amount, line_total, note").eq("sale_id", data.id),
      supabase.from("pos_payments").select("sale_id, method, amount, kind, status").eq("sale_id", data.id).eq("status", "completed"),
    ]);
    return { sale: { ...r, notes: plainNote(r.notes), items: items ?? [], payments: pays ?? [] } };
  });

/** Held bill wapas kholne par band (converted) mark karein. */
export const closePosDoc = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as any).rpc("pos_close_doc", { _id: data.id });
    if (error) throw new Error(friendlyDbError(error, "Failed to update."));
    return { ok: true };
  });

/** Estimate / held bill ko record se hamesha ke liye delete karein (invoices sirf cancel hoti hain). */
export const deletePosDoc = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await withStore((context.supabase as any).rpc("pos_delete_doc_v2", { _id: data.id }));
    if (error) throw new Error(friendlyDbError(error, "Failed to delete."));
    return { ok: true };
  });

/** Customer ka purana baqaya: opening + POS udhaar − returns/receipts. */
export const getCustomerBalance = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ phone: z.string().max(30) }).parse(d))
  .handler(async ({ data, context }) => {
    const supabase = context.supabase as any;
    const phone = data.phone.replace(/\D/g, "");
    if (phone.length < 10) return { found: false, balance: 0, creditLimit: null as number | null, customerId: null as string | null };
    const { data: c } = await supabase.from("customers").select("id, opening_balance, credit_limit").eq("phone", phone).maybeSingle();
    if (!c) return { found: false, balance: 0, creditLimit: null, customerId: null };
    const [sales, pays] = await Promise.all([
      fetchAll(() => supabase.from("pos_sales").select("id, doc_type, balance, grand_total, paid_total").eq("customer_id", c.id).in("doc_type", ["sale", "return"]).neq("status", "cancelled")),
      fetchAll(() => supabase.from("pos_payments").select("id, amount").eq("customer_id", c.id).eq("kind", "receipt").eq("status", "completed")),
    ]);
    let bal = Number(c.opening_balance ?? 0);
    for (const s of sales) bal += s.doc_type === "sale" ? Number(s.balance) : -(Number(s.grand_total) - Number(s.paid_total));
    for (const p of pays) bal -= Number(p.amount);
    return { found: true, balance: Math.round(bal * 100) / 100, creditLimit: c.credit_limit == null ? null : Number(c.credit_limit), customerId: c.id as string };
  });

/** Purana API (backward compat) — naya code savePosDoc use kare. */
export const savePosSale = savePosDoc;
