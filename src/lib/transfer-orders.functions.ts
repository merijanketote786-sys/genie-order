import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

type Sb = any;

export type TransferLine = { line: number; product_id: string; name: string; unit: string; qty: number; sent_qty: number; found?: boolean; available?: number };
export type TransferTarget = { firmId: string; firmName: string; current: boolean; stores: Array<{ id: string; name: string; kind: string }> };
export type TransferStatus = "open" | "completed" | "cancelled" | "rejected";
export type TransferRequest = {
  id: string; refNo: string; status: TransferStatus; createdAt: string; closedAt: string | null;
  fromFirm: string; fromStore: string; toStore: string; otherFirm: boolean; note: string | null; closeNote: string | null; items: TransferLine[];
  fromStoreId?: string; toStoreId?: string; editedAt?: string | null;
};
export type TransferIncoming = {
  id: string; refNo: string | null; status: TransferStatus; createdAt: string; closedAt: string | null;
  toFirm: string; toStore: string; fromStore: string; otherFirm: boolean; itemCount: number; editedAt?: string | null;
};
export type OpenedTransfer = {
  id: string; refNo: string; status: TransferStatus; createdAt: string; closedAt: string | null;
  fromStore: string; toStore: string; toFirm: string; otherFirm: boolean; note: string | null; closeNote: string | null; items: TransferLine[];
};

const ref = z.string().trim().min(1, "Reference number darj karein").max(40);
const fail = (e: { message?: string } | null, fallback: string) => { throw new Error(e?.message || fallback); };

/** Stores (of this firm and its sister firms) that can be asked for stock. */
export const listTransferTargets = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await (context.supabase as Sb).rpc("pos_transfer_order_targets");
    if (error) fail(error, "Failed to load stores");
    return (data ?? []) as TransferTarget[];
  });

/** Orders this firm raised + orders waiting at this firm's stores. */
export const listTransferOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await (context.supabase as Sb).rpc("pos_list_transfer_orders");
    if (error) fail(error, "Failed to load transfer orders");
    return (data ?? { requests: [], incoming: [] }) as { requests: TransferRequest[]; incoming: TransferIncoming[] };
  });

/** Receiving store raises a transfer order against the sending store. No stock moves. */
export const createTransferOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    fromStore: z.string().uuid(), toStore: z.string().uuid(), note: z.string().max(200),
    items: z.array(z.object({ productId: z.string().uuid(), qty: z.number().positive().max(1e7) })).min(1).max(500),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: r, error } = await (context.supabase as Sb).rpc("pos_create_transfer_order", {
      _p: { from_store: data.fromStore, to_store: data.toStore, note: data.note, items: data.items.map((i) => ({ product_id: i.productId, qty: i.qty })) },
    });
    if (error) fail(error, "Transfer order save nahi hua");
    return r as { id: string; refNo: string };
  });

/** Sending store opens an order by its reference number. */
export const openTransferOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ ref }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: r, error } = await (context.supabase as Sb).rpc("pos_open_transfer_order", { _ref: data.ref });
    if (error) fail(error, "Transfer order nahi mila");
    return r as OpenedTransfer;
  });

/** Sending store transfers stock against the order; the reference is checked again in the database. */
export const fulfilTransferOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    ref, note: z.string().max(200),
    items: z.array(z.object({ line: z.number().int().positive(), qty: z.number().min(0).max(1e7) })).min(1).max(500),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: r, error } = await (context.supabase as Sb).rpc("pos_fulfil_transfer_order", { _ref: data.ref, _items: data.items, _note: data.note });
    if (error) fail(error, "Transfer failed");
    return r as { refNo: string; count: number };
  });

/** Requester cancels its open order; sender rejects it (needs the reference). */
export const closeTransferOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), ref: z.string().trim().max(40).nullable(), reason: z.string().max(200) }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as Sb).rpc("pos_close_transfer_order", { _id: data.id, _ref: data.ref || null, _reason: data.reason });
    if (error) fail(error, "Transfer order band nahi hua");
    return { ok: true };
  });

/** Requester edits its own waiting order (items + note); the order is marked edited. */
export const updateTransferOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    id: z.string().uuid(), note: z.string().max(200),
    items: z.array(z.object({ productId: z.string().uuid(), qty: z.number().positive().max(1e7) })).min(1).max(500),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: r, error } = await (context.supabase as Sb).rpc("pos_update_transfer_order", {
      _id: data.id, _p: { note: data.note, items: data.items.map((i) => ({ product_id: i.productId, qty: i.qty })) },
    });
    if (error) fail(error, "Transfer order update nahi hua");
    return r as { id: string; refNo: string };
  });

/** Available qty per store per product (sister-firm stores matched by item name). */
export const getTransferStock = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ stores: z.array(z.string().uuid()).max(10), products: z.array(z.string().uuid()).max(500) }).parse(d))
  .handler(async ({ data, context }) => {
    if (!data.stores.length || !data.products.length) return {} as Record<string, Record<string, number>>;
    const { data: r, error } = await (context.supabase as Sb).rpc("pos_transfer_stock", { _stores: data.stores, _products: data.products });
    if (error) fail(error, "Stock load nahi hua");
    return (r ?? {}) as Record<string, Record<string, number>>;
  });
