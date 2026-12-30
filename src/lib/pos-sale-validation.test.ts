import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { totals, lineTax, lineTotal, stockDeduction, packLabel, customChargesTotal, type CartLine } from "./pos";
import { billDiscountAmount } from "./pos-tax";
import { quickSaleData, quickCharges } from "./quick-pos";

const WS = "00000000-0000-0000-0000-0000000000aa";
const OTHER_WS = "00000000-0000-0000-0000-0000000000bb";
const ADMIN = "00000000-0000-0000-0000-000000000001";
const MANAGER = "00000000-0000-0000-0000-000000000002";
const CASHIER = "00000000-0000-0000-0000-000000000003";
const OTHER_ADMIN = "00000000-0000-0000-0000-000000000007";
const SOAP = "10000000-0000-0000-0000-000000000001"; // sale 100, wholesale 90 from 10, minimum 80, staff 100g 12
const OIL = "10000000-0000-0000-0000-000000000002"; // sale 200, no minimum
const TEA = "10000000-0000-0000-0000-000000000003"; // sold by the kg, staff 100g pack 100
const FOREIGN = "10000000-0000-0000-0000-000000000009"; // belongs to another business
const PIN = "1234";

const sql = (f: string) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), "utf8");

async function setup() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    CREATE TABLE public.profiles (id uuid PRIMARY KEY, full_name text, is_active boolean NOT NULL DEFAULT true, workspace_id uuid NOT NULL);
    CREATE TABLE public.user_roles (user_id uuid NOT NULL, workspace_id uuid NOT NULL, role text NOT NULL);
    CREATE TABLE public.audit_log (workspace_id uuid, action text, entity text, entity_id uuid, details jsonb, created_by uuid);
    CREATE TABLE public.pos_settings (workspace_id uuid PRIMARY KEY, config jsonb NOT NULL DEFAULT '{}', pin_hash text);
    CREATE TABLE public.pos_stores (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, name text, is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE public.pos_member_roles (workspace_id uuid NOT NULL, user_id uuid NOT NULL, role text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), perms text[], store_ids uuid[], default_store_id uuid, PRIMARY KEY (workspace_id, user_id));
    CREATE TABLE public.workspace_subscriptions (workspace_id uuid PRIMARY KEY, features_off jsonb NOT NULL DEFAULT '[]'::jsonb);
    CREATE TABLE public.products (id uuid PRIMARY KEY, workspace_id uuid NOT NULL, name text, scope text NOT NULL DEFAULT 'pos', unit text NOT NULL DEFAULT 'piece',
      sale_price numeric, custom_sale_price numeric, wholesale_price numeric, wholesale_min_qty numeric, min_sale_price numeric,
      p100_staff_price numeric, p250_staff_price numeric, p500_staff_price numeric, custom_p100_price numeric, custom_p250_price numeric, custom_p500_price numeric);
    CREATE TABLE public.pos_sales (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, doc_type text NOT NULL, status text NOT NULL DEFAULT 'completed',
      client_ref uuid, customer_id uuid, customer_phone text, created_at timestamptz NOT NULL DEFAULT now(),
      ref_sale_id uuid, grand_total numeric NOT NULL DEFAULT 0, delivery numeric NOT NULL DEFAULT 0, payload jsonb);
    CREATE TABLE public.pos_sale_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sale_id uuid NOT NULL, name text, rate numeric, product_id uuid, qty numeric NOT NULL DEFAULT 1, stock_qty numeric NOT NULL DEFAULT 1, line_total numeric NOT NULL DEFAULT 0);
    CREATE TABLE public.customers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, phone text, name text);
    CREATE FUNCTION public.pos_find_customer(_ws uuid, _phone text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT c.id FROM public.customers c WHERE c.workspace_id = _ws AND c.phone = _phone LIMIT 1 $$;
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT p.workspace_id FROM public.profiles p WHERE p.id = auth.uid() $$;
    CREATE FUNCTION public.has_role(_user_id uuid, _role text) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id WHERE ur.user_id = _user_id AND ur.role = _role AND ur.workspace_id = p.workspace_id AND p.is_active) $$;
    CREATE FUNCTION public.is_active_team_member(_user_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user_id AND p.is_active AND p.workspace_id = (SELECT p2.workspace_id FROM public.profiles p2 WHERE p2.id = auth.uid())) $$;
    CREATE FUNCTION public.firm_root(_ws uuid) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT _ws $$;
    CREATE FUNCTION public.pos_verify_pin(_pin text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT _pin = '${PIN}' $$; -- bcrypt PIN check is covered by its own migration
    CREATE FUNCTION public.pos_role(_uid uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'manager'::text $$;
    -- Stand-ins for the existing save functions. They behave like the originals where it matters here:
    -- the sale save refuses a discount without apply_discount; v2/v3 route to pos_save_sale except in-place estimate edits.
    CREATE FUNCTION public.pos_save_sale(_p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
      IF coalesce((_p->>'discount_total')::numeric, 0) > 0 AND coalesce(_p->>'doc_type','sale') = 'sale' AND NOT public.pos_can('apply_discount') THEN RAISE EXCEPTION 'Discount permission required'; END IF;
      RETURN jsonb_build_object('saved', true, 'pin_kept', _p ? 'manager_pin', 'total', _p->>'grand_total'); END $$;
    CREATE FUNCTION public.pos_save_doc_v3(_p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
      IF coalesce(_p->>'doc_type','sale') = 'quotation' AND nullif(_p->>'convert_from_id','') IS NOT NULL THEN RETURN jsonb_build_object('inplace', true); END IF;
      RETURN public.pos_save_sale(_p); END $$;
    CREATE FUNCTION public.pos_save_doc_v2(_p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
      IF coalesce(_p->>'doc_type','sale') = 'quotation' AND nullif(_p->>'convert_from_id','') IS NOT NULL THEN RETURN jsonb_build_object('inplace', true); END IF;
      RETURN public.pos_save_sale(_p); END $$;
    GRANT EXECUTE ON FUNCTION public.pos_save_sale(jsonb), public.pos_save_doc_v3(jsonb), public.pos_save_doc_v2(jsonb) TO authenticated;

    INSERT INTO public.profiles VALUES ('${ADMIN}', 'Admin', true, '${WS}'), ('${MANAGER}', 'Manager', true, '${WS}'), ('${CASHIER}', 'Cashier', true, '${WS}'), ('${OTHER_ADMIN}', 'Other', true, '${OTHER_WS}');
    INSERT INTO public.user_roles VALUES ('${ADMIN}', '${WS}', 'admin'), ('${MANAGER}', '${WS}', 'staff'), ('${CASHIER}', '${WS}', 'staff'), ('${OTHER_ADMIN}', '${OTHER_WS}', 'admin');
    INSERT INTO public.pos_member_roles (workspace_id, user_id, role) VALUES ('${WS}', '${MANAGER}', 'manager'), ('${WS}', '${CASHIER}', 'cashier');
    INSERT INTO public.pos_settings (workspace_id, config) VALUES ('${WS}', '{}');
    INSERT INTO public.products (id, workspace_id, name, sale_price, wholesale_price, wholesale_min_qty, min_sale_price, p100_staff_price, unit) VALUES
      ('${TEA}', '${WS}', 'Tea', 1000, NULL, NULL, NULL, 100, 'kg'), ('${SOAP}', '${WS}', 'Soap', 100, 90, 10, 80, 12, 'piece'), ('${OIL}', '${WS}', 'Oil', 200, NULL, NULL, NULL, NULL, 'piece'), ('${FOREIGN}', '${OTHER_WS}', 'Foreign', 50, NULL, NULL, NULL, NULL, 'piece');
  `);
  await db.exec(sql("0115_quick_pos_staff_permission.sql"));
  await db.exec(sql("0040_pos_member_custom_perms.sql"));
  await db.exec(sql("0121_pos_default_role_staff.sql"));
  await db.exec(sql("0122_pos_server_side_sale_validation.sql"));
  await db.exec(sql("0123_pos_c2_stock_returns_customer_rate.sql"));
  const as = (uid: string) => db.exec(`SET test.uid = '${uid}'`);
  const call = async (fn: string, p: unknown) => (await db.query<{ r: Record<string, unknown> }>(`SELECT public.${fn}($1::jsonb) AS r`, [JSON.stringify(p)])).rows[0]!.r;
  return { db, as, save: (p: unknown) => call("pos_save_sale", p), saveV3: (p: unknown) => call("pos_save_doc_v3", p), saveV2: (p: unknown) => call("pos_save_doc_v2", p) };
}

const ids: Record<string, string> = { Soap: SOAP, Oil: OIL, Foreign: FOREIGN, Tea: TEA };

/** Standard POS: builds the document exactly like pos.tsx does (same helpers, same totals). */
function standardBill(cart: CartLine[], o: { billDiscount?: string; discType?: "amt" | "pct"; delivery?: number; charges?: { label: string; value: string }[]; pin?: string; ids?: Record<string, string> } = {}) {
  const pre = totals(cart, 0, 0);
  const n = (s?: string) => Number(s) || 0;
  const discAmt = billDiscountAmount(o.discType === "pct" ? ((pre.subtotal + pre.taxTotal) * Math.min(100, n(o.billDiscount))) / 100 : n(o.billDiscount), pre.subtotal + pre.taxTotal);
  const fields = (o.charges ?? []).map((c) => ({ ...c, addToTotal: true, show: true, enabled: true }));
  const t = totals(cart, discAmt, o.delivery ?? 0, customChargesTotal(fields));
  return {
    doc_type: "sale", subtotal: t.subtotal, discount_total: Math.round((t.itemDiscount + discAmt) * 100) / 100, tax_total: t.taxTotal, delivery: o.delivery ?? 0, grand_total: t.total,
    payments: [{ method: "Cash", amount: t.total }],
    items: cart.map((l) => ({ product_id: (o.ids ?? ids)[l.name] ?? "", name: l.name, unit: packLabel(l), rate_type: l.rateType, qty: l.qty, stock_qty: stockDeduction(l), rate: l.price, discount: l.discount || 0, tax_percent: l.taxPercent || 0, tax_amount: lineTax(l), line_total: lineTotal(l) })),
    ui: { cart, billDiscount: o.billDiscount ?? "", discType: o.discType ?? "amt", delivery: String(o.delivery ?? ""), customFields: fields, creditTax: { enabled: false, percent: 0, name: "Credit tax" } },
    manager_pin: o.pin ?? "",
  };
}
const line = (name: string, price: number, qty: number, extra: Partial<CartLine> = {}): CartLine => ({ key: name, name, unit: "piece", rateType: "sale", price, qty, discount: 0, taxPercent: 0, ...extra });

/** Quick POS: the document comes from quickSaleData (what quick-pos.tsx sends), mapped to the RPC shape like savePosDoc does. */
function quickBill(cart: CartLine[], o: { charges?: string; billDiscount?: { amount: number; ui: { billDiscount: string; discType: "amt" | "pct" } }; pin?: string } = {}) {
  const pre = totals(cart, o.billDiscount?.amount ?? 0, 0, customChargesTotal(quickCharges(o.charges ?? "") ?? []));
  const d = quickSaleData({ cart, subtotal: pre.subtotal, taxTotal: pre.taxTotal, itemDiscount: pre.itemDiscount, total: pre.total, customerName: "", customerPhone: "",
    pay: { payments: [{ method: "Cash", amount: pre.total }], methodLabel: "Cash", paid: pre.total } as never, method: "Cash", currency: "Rs", invoiceText: "", clientRef: "", creditTaxName: "Credit tax",
    billDiscount: o.billDiscount, charges: quickCharges(o.charges ?? "") ?? [], managerPin: o.pin });
  return {
    doc_type: d.docType, subtotal: d.subtotal, discount_total: d.discountTotal, tax_total: d.taxTotal, delivery: d.delivery, grand_total: d.total, payments: d.payments, ui: d.ui,
    items: d.items.map((i) => ({ product_id: ids[i.name] ?? "", name: i.name, unit: i.unit, rate_type: i.rateType, qty: i.qty, stock_qty: i.stockQty, rate: i.rate, discount: i.discount, tax_percent: i.taxPercent, tax_amount: i.taxAmount, line_total: i.lineTotal })),
    manager_pin: d.managerPin ?? "",
  };
}

const rejects = (p: Promise<unknown>, re: RegExp) => assert.rejects(p, re);

test("1. a normal sale at catalog rates is accepted for a cashier (retail, wholesale quantity, tax, staff pack rate)", async () => {
  const { db, as, save } = await setup();
  try {
    await as(CASHIER);
    assert.equal((await save(standardBill([line("Soap", 100, 2), line("Oil", 200, 1)]))).saved, true);
    assert.equal((await save(standardBill([line("Soap", 90, 10)]))).saved, true, "wholesale rate at the minimum quantity");
    assert.equal((await save(standardBill([line("Oil", 200, 3, { taxPercent: 17 })]))).saved, true, "tax added on top");
    assert.equal((await save(standardBill([line("Oil", 200, 3, { taxPercent: 17, taxIncl: true })]))).saved, true, "tax included in the rate");
    assert.equal((await save(standardBill([line("Soap", 12, 3, { rateType: "p100" })]))).saved, true, "staff 100g rate");
    assert.equal((await save(standardBill([line("Soap", 100, 1)], { delivery: 150, charges: [{ label: "Packing", value: "25" }] }))).saved, true, "delivery and a listed charge");
  } finally { await db.close(); }
});

test("2. a cashier cannot use a custom price; a manager PIN sent with the bill unlocks it, and only for that bill", async () => {
  const { db, as, save } = await setup();
  try {
    await as(CASHIER);
    await rejects(save(standardBill([line("Oil", 150, 1)])), /Rate change needs the edit-price permission or a manager PIN/);
    await rejects(save(standardBill([line("Oil", 150, 1)], { pin: "9999" })), /Incorrect manager PIN/);
    const ok = await save(standardBill([line("Oil", 150, 1)], { pin: PIN }));
    assert.equal(ok.saved, true);
    assert.equal(ok.pin_kept, false, "the PIN is never passed on to the stored document");
    // the unlock does not leak into the rest of the session or to other permissions
    assert.equal((await db.query<{ v: string }>("SELECT coalesce(current_setting('pos.pin_override', true), '') AS v")).rows[0]!.v, "");
    assert.equal((await db.query<{ c: boolean }>("SELECT public.pos_can('edit_stock') AS c")).rows[0]!.c, false);
    assert.equal((await db.query<{ c: boolean }>("SELECT public.pos_can('edit_price') AS c")).rows[0]!.c, false);
    // a typed (non-catalog) line is a custom price too
    await rejects(save({ ...standardBill([line("Oil", 200, 1)]), items: [{ ...standardBill([line("Oil", 200, 1)]).items[0]!, product_id: "", name: "Typed item" }] }), /Rate change needs/);
  } finally { await db.close(); }
});

test("3. a cashier cannot give a discount; the PIN unlocks it up to the configured cap", async () => {
  const { db, as, save } = await setup();
  try {
    await as(CASHIER);
    await rejects(save(standardBill([line("Oil", 200, 1, { discount: 10 })])), /Discount permission required/);
    await rejects(save(standardBill([line("Oil", 200, 2)], { billDiscount: "20", discType: "amt" })), /Discount permission required/);
    assert.equal((await save(standardBill([line("Oil", 200, 1, { discount: 10 })], { pin: PIN }))).saved, true, "PIN lets the discount through to the save");
    await db.exec(`UPDATE public.pos_settings SET config = '{"sales":{"maxCashierDiscountPct":10}}' WHERE workspace_id = '${WS}'`);
    await db.exec("CREATE OR REPLACE FUNCTION public.pos_role(_uid uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'cashier'::text $$");
    await rejects(save(standardBill([line("Oil", 200, 1, { discount: 40 })], { pin: PIN })), /Discount exceeds the allowed maximum of 10%/);
    assert.equal((await save(standardBill([line("Oil", 200, 1, { discount: 15 })], { pin: PIN }))).saved, true);
  } finally { await db.close(); }
});

test("4. a manipulated line total is rejected, whoever sends it", async () => {
  const { db, as, save } = await setup();
  try {
    for (const who of [CASHIER, MANAGER, ADMIN]) {
      await as(who);
      const b = standardBill([line("Oil", 200, 2)]);
      await rejects(save({ ...b, items: [{ ...b.items[0]!, line_total: 1 }] }), /Line total does not match/);
      await rejects(save({ ...b, items: [{ ...b.items[0]!, qty: 1 }] }), /Line total does not match/);
      await rejects(save({ ...b, items: [{ ...b.items[0]!, tax_amount: 30 }] }), /Line total does not match/);
    }
  } finally { await db.close(); }
});

test("5. a manipulated grand total, subtotal, tax or hidden discount is rejected", async () => {
  const { db, as, save } = await setup();
  try {
    await as(ADMIN);
    const b = standardBill([line("Oil", 200, 2, { taxPercent: 17 })]);
    await rejects(save({ ...b, grand_total: 100 }), /Bill total does not match/);
    await rejects(save({ ...b, grand_total: b.grand_total + 500 }), /Bill total does not match/);
    await rejects(save({ ...b, subtotal: 1 }), /Bill total does not match/);
    await rejects(save({ ...b, tax_total: 0 }), /Bill total does not match/);
    await rejects(save({ ...b, discount_total: 0, grand_total: b.grand_total - 50 }), /Bill total does not match/);
    await rejects(save({ ...b, delivery: 0, grand_total: b.grand_total - 100 }), /Bill total does not match/);
    await rejects(save({ ...b, delivery: 100 }), /Bill total does not match/);
    await rejects(save({ ...b, ui: { ...b.ui, customFields: [{ label: "x", value: "100", addToTotal: true, show: true }] } }), /Bill total does not match/);
  } finally { await db.close(); }
});

test("6. negative values are rejected", async () => {
  const { db, as, save } = await setup();
  try {
    await as(ADMIN);
    const b = standardBill([line("Oil", 200, 1)]);
    await rejects(save({ ...b, items: [{ ...b.items[0]!, rate: -200, line_total: -200 }] }), /Invalid line/);
    await rejects(save({ ...b, items: [{ ...b.items[0]!, qty: -1 }] }), /Invalid line/);
    await rejects(save({ ...b, items: [{ ...b.items[0]!, discount: -5 }] }), /Invalid line/);
    await rejects(save({ ...b, grand_total: -1 }), /Invalid amount/);
    await rejects(save({ ...b, delivery: -10 }), /Invalid amount/);
    await rejects(save({ ...b, items: [{ ...b.items[0]!, tax_percent: 500 }] }), /Invalid line/);
  } finally { await db.close(); }
});

test("7. the minimum sale price holds for everyone, including after line and bill discounts", async () => {
  const { db, as, save } = await setup();
  try {
    for (const who of [ADMIN, MANAGER]) {
      await as(who);
      await rejects(save(standardBill([line("Soap", 70, 1)])), /below its minimum sale price/);
      await rejects(save(standardBill([line("Soap", 100, 1, { discount: 30 })])), /below its minimum sale price/);
      await rejects(save(standardBill([line("Soap", 100, 2)], { billDiscount: "50", discType: "pct" })), /below its minimum sale price/);
      assert.equal((await save(standardBill([line("Soap", 100, 1, { discount: 20 })]))).saved, true, "exactly at the minimum is fine");
    }
    // the plan switch for the minimum price turns the rule off for a business, as it does in the screens
    await db.exec(`INSERT INTO public.workspace_subscriptions VALUES ('${WS}', '["detail:billing:minimum-sale-price"]')`);
    assert.equal((await save(standardBill([line("Soap", 70, 1)]))).saved, true);
  } finally { await db.close(); }
});

test("8. an excessive percentage discount is rejected", async () => {
  const { db, as, save } = await setup();
  try {
    await as(MANAGER);
    const b = standardBill([line("Oil", 200, 1)], { billDiscount: "10", discType: "pct" });
    assert.equal((await save(b)).saved, true);
    await rejects(save({ ...b, ui: { ...b.ui, billDiscount: "150" } }), /Discount exceeds/);
    await rejects(save({ ...b, discount_total: 120, grand_total: 80 }), /Discount exceeds the percentage entered/);
    await rejects(save({ ...b, discount_total: 500, grand_total: 0 }), /Discount exceeds the bill total/);
    await rejects(save({ ...b, items: [{ ...b.items[0]!, discount: 300, line_total: 0 }], discount_total: 300 }), /Invalid line: discount is more than the line amount/);
  } finally { await db.close(); }
});

test("9. a product from another business cannot be injected", async () => {
  const { db, as, save, saveV3 } = await setup();
  try {
    for (const who of [CASHIER, ADMIN]) {
      await as(who);
      const b = standardBill([line("Foreign", 50, 1)]);
      await rejects(save(b), /Product does not belong to this business/);
      await rejects(saveV3(b), /Product does not belong to this business/);
    }
    // a product that no longer exists anywhere is a typed line: fine for an admin, a custom price for a cashier
    const gone = standardBill([line("Gone", 10, 1)], { ids: { Gone: "10000000-0000-0000-0000-0000000000ff" } });
    await as(ADMIN); assert.equal((await save(gone)).saved, true);
    await as(CASHIER); await rejects(save(gone), /Rate change needs/);
  } finally { await db.close(); }
});

test("10. managers and admins can set their own prices", async () => {
  const { db, as, save } = await setup();
  try {
    await as(MANAGER);
    assert.equal((await save(standardBill([line("Oil", 150, 1, { priceManual: true })]))).saved, true);
    assert.equal((await save(standardBill([line("Soap", 95, 2, { priceManual: true })], { billDiscount: "5", discType: "amt" }))).saved, true);
    await as(ADMIN);
    assert.equal((await save(standardBill([line("Oil", 175.5, 3, { taxPercent: 17 })]))).saved, true);
    assert.equal((await save(standardBill([line("Oil", 250, 1)], { delivery: 200 }))).saved, true);
  } finally { await db.close(); }
});

test("11. Quick POS documents follow the same rules", async () => {
  const { db, as, save } = await setup();
  try {
    await as(CASHIER);
    assert.equal((await save(quickBill([line("Soap", 100, 2), line("Oil", 200, 1)], { charges: "50" }))).saved, true);
    await rejects(save(quickBill([line("Oil", 120, 1)])), /Rate change needs/);
    assert.equal((await save(quickBill([line("Oil", 120, 1)], { pin: PIN }))).saved, true);
    await rejects(save(quickBill([line("Oil", 200, 1, { discount: 20 })])), /Discount permission required/);
    const q = quickBill([line("Oil", 200, 2)]);
    await rejects(save({ ...q, grand_total: 1 }), /Bill total does not match/);
    await rejects(save({ ...q, items: [{ ...q.items[0]!, line_total: 10 }] }), /Line total does not match/);
    await as(MANAGER);
    assert.equal((await save(quickBill([line("Oil", 150, 1)], { billDiscount: { amount: 10, ui: { billDiscount: "10", discType: "amt" } } }))).saved, true);
  } finally { await db.close(); }
});

test("12. Standard POS: percentage discount, delivery and charges for a manager; a cashier is held to the cashier rules", async () => {
  const { db, as, save } = await setup();
  try {
    const b = standardBill([line("Oil", 200, 3, { taxPercent: 17 }), line("Soap", 100, 1)], { billDiscount: "7.5", discType: "pct", delivery: 120, charges: [{ label: "Packing", value: "40" }] });
    await as(MANAGER);
    assert.equal((await save(b)).saved, true);
    await as(CASHIER);
    await rejects(save(b), /Discount permission required/);
    assert.equal((await save({ ...b, manager_pin: PIN })).saved, true);
  } finally { await db.close(); }
});

test("13. the original save functions cannot be called directly any more", async () => {
  const { db } = await setup();
  try {
    const priv = async (fn: string, role: string) => (await db.query<{ ok: boolean }>(`SELECT has_function_privilege('${role}', '${fn}', 'EXECUTE') AS ok`)).rows[0]!.ok;
    for (const fn of ["public.pos_save_sale_unchecked(jsonb)", "public.pos_save_doc_v3_unchecked(jsonb)", "public.pos_save_doc_v2_unchecked(jsonb)", "public.pos_check_sale_payload(jsonb)"]) {
      assert.equal(await priv(fn, "authenticated"), false, `${fn} must not be callable by app users`);
      assert.equal(await priv(fn, "anon"), false);
    }
    for (const fn of ["public.pos_save_sale(jsonb)", "public.pos_save_doc_v3(jsonb)", "public.pos_save_doc_v2(jsonb)"]) {
      assert.equal(await priv(fn, "authenticated"), true);
      assert.equal(await priv(fn, "anon"), false);
    }
    assert.equal((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'pos_price_history'")).rows[0]!.n, 0);
    assert.equal(await priv("public.pos_log_price_change()", "authenticated"), false);
  } finally { await db.close(); }
});

test("14. estimates and the v2 / v3 entry points are checked too", async () => {
  const { db, as, saveV3, saveV2 } = await setup();
  try {
    await as(CASHIER);
    const src = (await db.query<{ id: string }>(`INSERT INTO public.pos_sales (workspace_id, doc_type) VALUES ('${WS}', 'quotation') RETURNING id`)).rows[0]!.id;
    const est = { ...standardBill([line("Oil", 200, 2)]), doc_type: "quotation", convert_from_id: src };
    assert.equal((await saveV3(est)).inplace, true);
    assert.equal((await saveV2(est)).inplace, true);
    const bad = { ...est, grand_total: 1 };
    await rejects(saveV3(bad), /Bill total does not match/);
    await rejects(saveV2(bad), /Bill total does not match/);
    await rejects(saveV3({ ...standardBill([line("Oil", 100, 2)]), doc_type: "quotation", convert_from_id: src }), /Rate change needs/);
    // a tampered invoice sent through v3 reaches pos_save_sale and is rejected there
    await rejects(saveV3({ ...standardBill([line("Oil", 200, 2)]), grand_total: 1 }), /Bill total does not match/);
    await rejects(saveV2({ ...standardBill([line("Oil", 200, 2)]), grand_total: 1 }), /Bill total does not match/);
  } finally { await db.close(); }
});

test("15. a price changed in the last 7 days still lets a bill saved offline sync; older prices do not", async () => {
  const { db, as, save } = await setup();
  try {
    await db.exec(`UPDATE public.products SET sale_price = 120 WHERE id = '${OIL}'`); // old price 200 is logged
    await as(CASHIER);
    assert.equal((await save(standardBill([line("Oil", 200, 1)]))).saved, true, "yesterday's price");
    assert.equal((await save(standardBill([line("Oil", 120, 1)]))).saved, true, "today's price");
    await rejects(save(standardBill([line("Oil", 150, 1)])), /Rate change needs/);
    await db.exec(`UPDATE public.pos_price_history SET changed_at = now() - interval '8 days'`);
    await rejects(save(standardBill([line("Oil", 200, 1)])), /Rate change needs/);
  } finally { await db.close(); }
});

test("16. the customer's last invoiced rate follows the saved customer only; the document being edited keeps its rate", async () => {
  const { db, as, save } = await setup();
  try {
    const CUST = "30000000-0000-0000-0000-000000000001", CUST2 = "30000000-0000-0000-0000-000000000002", FOREIGN_CUST = "30000000-0000-0000-0000-000000000003";
    await db.exec(`INSERT INTO public.customers (id, workspace_id, phone) VALUES ('${CUST}', '${WS}', '03001234567'), ('${CUST2}', '${WS}', '03009999999'), ('${FOREIGN_CUST}', '${OTHER_WS}', '03005555555')`);
    const sale = (await db.query<{ id: string }>(`INSERT INTO public.pos_sales (workspace_id, doc_type, customer_id, customer_phone) VALUES ('${WS}', 'sale', '${CUST}', '03001234567') RETURNING id`)).rows[0]!.id;
    await db.exec(`INSERT INTO public.pos_sale_items (sale_id, name, rate) VALUES ('${sale}', 'Oil', 170)`);
    await as(CASHIER);
    const bill = (rate: number) => standardBill([line("Oil", rate, 1)]);
    assert.equal((await save({ ...bill(170), customer_id: CUST })).saved, true, "the customer's own last rate, by id");
    assert.equal((await save({ ...bill(170), customer_phone: "0300-1234567" })).saved, true, "a phone that is the saved customer's own number resolves to that same customer");
    await rejects(save({ ...bill(170), customer_id: CUST2 }), /Rate change needs/);
    await rejects(save({ ...bill(170), customer_phone: "03009999999" }), /Rate change needs/);
    await rejects(save({ ...bill(171), customer_id: CUST }), /Rate change needs/);
    await rejects(save({ ...bill(170), customer_phone: "03007777777" }), /Rate change needs/); // unknown number: no customer, no history
    await rejects(save({ ...bill(170), customer_id: FOREIGN_CUST }), /Customer does not belong to this business/);
    // an old sale that only carries the phone text (no customer link) proves nothing
    const loose = (await db.query<{ id: string }>(`INSERT INTO public.pos_sales (workspace_id, doc_type, customer_phone) VALUES ('${WS}', 'sale', '03009999999') RETURNING id`)).rows[0]!.id;
    await db.exec(`INSERT INTO public.pos_sale_items (sale_id, name, rate) VALUES ('${loose}', 'Oil', 60)`);
    await rejects(save({ ...bill(60), customer_phone: "03009999999" }), /Rate change needs/);
    assert.equal((await save({ ...bill(170), convert_from_id: sale })).saved, true, "editing keeps the document's own rate");
    // a quotation is not trusted as a source of customer rates
    const q = (await db.query<{ id: string }>(`INSERT INTO public.pos_sales (workspace_id, doc_type, customer_id) VALUES ('${WS}', 'quotation', '${CUST2}') RETURNING id`)).rows[0]!.id;
    await db.exec(`INSERT INTO public.pos_sale_items (sale_id, name, rate) VALUES ('${q}', 'Oil', 10)`);
    await rejects(save({ ...bill(10), customer_id: CUST2 }), /Rate change needs/);
  } finally { await db.close(); }
});

test("17. retrying a bill that is already saved is not re-judged; returns keep their own rules", async () => {
  const { db, as, save } = await setup();
  try {
    const ref = "20000000-0000-0000-0000-000000000001";
    await db.exec(`INSERT INTO public.pos_sales (workspace_id, doc_type, client_ref) VALUES ('${WS}', 'sale', '${ref}')`);
    await as(CASHIER);
    const odd = { ...standardBill([line("Oil", 5, 1)]), client_ref: ref };
    assert.equal((await save(odd)).saved, true);
    await rejects(save({ ...odd, client_ref: "", doc_type: "return" }), /Original invoice not found/); // returns are judged against their invoice (tests 21-24)
  } finally { await db.close(); }
});

test("18. running the migration again changes nothing", async () => {
  const { db, as, save } = await setup();
  try {
    await db.exec(sql("0122_pos_server_side_sale_validation.sql"));
    await db.exec(sql("0123_pos_c2_stock_returns_customer_rate.sql"));
    await as(CASHIER);
    assert.equal((await save(standardBill([line("Oil", 200, 1)]))).saved, true);
    await rejects(save(standardBill([line("Oil", 20, 1)])), /Rate change needs/);
  } finally { await db.close(); }
});

test("19. the browser sends the PIN with the bill and the server function forwards it", () => {
  const fn = readFileSync(new URL("./pos.functions.ts", import.meta.url), "utf8");
  assert.match(fn, /managerPin: z\.string\(\)\.regex\(\/\^\\d\{4,8\}\$\/\)\.optional\(\)/);
  assert.match(fn, /manager_pin: data\.managerPin \?\? ""/);
  const std = readFileSync(new URL("../routes/_authenticated/pos.tsx", import.meta.url), "utf8");
  const quick = readFileSync(new URL("../routes/_authenticated/quick-pos.tsx", import.meta.url), "utf8");
  assert.match(std, /managerPin: unlockPin/);
  assert.match(quick, /managerPin: unlockPin/);
  assert.equal((std.match(/setUnlocked\(true\)/g) ?? []).length, (std.match(/setUnlockPin\(pin\)/g) ?? []).length);
  assert.equal((quick.match(/setUnlocked\(true\)/g) ?? []).length, (quick.match(/setUnlockPin\(pin\)/g) ?? []).length);
});

// ---------- C2 follow-up: stock quantity, returns, customer rates ----------

test("20. stock_qty can never be less than the quantity sold (pack sizes, kg products, free quantity, typed lines)", async () => {
  const { db, as, save } = await setup();
  try {
    const withStock = (cart: CartLine[], stock: unknown, i = 0) => {
      const b = standardBill(cart);
      b.items[i] = { ...b.items[i]!, stock_qty: stock as number };
      return b;
    };
    const tooLow = /stock quantity does not match the quantity sold/;
    for (const who of [CASHIER, MANAGER, ADMIN]) {
      await as(who);
      assert.equal((await save(standardBill([line("Soap", 100, 3)]))).saved, true, "honest stock");
      await rejects(save(withStock([line("Soap", 100, 3)], 0)), tooLow);
      await rejects(save(withStock([line("Soap", 100, 3)], 1)), tooLow);
      await rejects(save(withStock([line("Soap", 100, 3)], null)), tooLow);
      await rejects(save(withStock([line("Soap", 100, 3)], -3)), /impossible stock quantity/);
      await rejects(save(withStock([line("Soap", 100, 3)], 1e12)), /impossible stock quantity/);
      await rejects(save(withStock([line("Oil", 200, 1), line("Soap", 100, 3)], 0.5, 1)), tooLow); // the second line is checked too
    }
    await as(CASHIER);
    // a staff pack of a kg product removes qty x grams/1000; the same pack rate of a piece product removes qty
    const tea = line("Tea", 100, 2, { rateType: "p100", unit: "kg" });
    assert.equal(stockDeduction(tea), 0.2);
    assert.equal((await save(standardBill([tea]))).saved, true, "0.2 kg for two 100g packs");
    await rejects(save(withStock([tea], 0.1)), tooLow);
    await rejects(save(withStock([tea], 0)), tooLow);
    assert.equal((await save(standardBill([line("Tea", 1000, 2, { unit: "kg" })]))).saved, true, "whole kilos at the sale rate");
    await rejects(save(withStock([line("Tea", 1000, 2, { unit: "kg" })], 0.2)), tooLow);
    assert.equal((await save(standardBill([line("Soap", 12, 3, { rateType: "p100" })]))).saved, true, "a pack rate on a piece product is still qty");
    await rejects(save(withStock([line("Soap", 12, 3, { rateType: "p100" })], 0.3)), tooLow);
    // the cashier cannot rename the unit on the bill to dodge the pack size: the product's own unit decides
    const renamed = standardBill([tea]);
    renamed.items[0] = { ...renamed.items[0]!, unit: "piece", stock_qty: 2 * 0.1 - 0.15 };
    await rejects(save(renamed), tooLow);
    // free quantity (Quick POS) is stock leaving without a charge: more than qty is allowed
    assert.equal((await save(standardBill([line("Soap", 100, 2, { freeQty: 3 })]))).saved, true);
    assert.equal(stockDeduction(line("Soap", 100, 2, { freeQty: 3 })), 5);
    // Quick POS documents carry the same stock rule
    const q = quickBill([line("Soap", 100, 2)]);
    q.items[0] = { ...q.items[0]!, stock_qty: 0 };
    await rejects(save(q), tooLow);
    assert.equal((await save(quickBill([line("Soap", 100, 2)]))).saved, true);
    // estimates and held bills are checked the same way
    await rejects(save({ ...withStock([line("Soap", 100, 3)], 0), doc_type: "quotation" }), tooLow);
    // a typed line (no catalog product) has nothing to compare with; it only has to be sane
    await as(MANAGER);
    const typed = standardBill([line("Typed item", 10, 1)]);
    assert.equal((await save(typed)).saved, true);
    await rejects(save({ ...typed, items: [{ ...typed.items[0]!, stock_qty: -1 }] }), /impossible stock quantity/);
  } finally { await db.close(); }
});

/** A saved invoice with two lines (and an invoice-level discount), as a return is built from it. */
async function seedInvoice(db: PGlite, o: { ws?: string; customer?: string | null; grand?: number; delivery?: number; status?: string } = {}) {
  const ws = o.ws ?? WS;
  const sale = (await db.query<{ id: string }>(`INSERT INTO public.pos_sales (workspace_id, doc_type, status, customer_id, grand_total, delivery)
    VALUES ('${ws}', 'sale', '${o.status ?? "completed"}', ${o.customer ? `'${o.customer}'` : "NULL"}, ${o.grand ?? 600}, ${o.delivery ?? 0}) RETURNING id`)).rows[0]!.id;
  const a = (await db.query<{ id: string }>(`INSERT INTO public.pos_sale_items (sale_id, name, rate, product_id, qty, stock_qty, line_total) VALUES ('${sale}', 'Oil', 200, '${OIL}', 2, 2, 400) RETURNING id`)).rows[0]!.id;
  const b = (await db.query<{ id: string }>(`INSERT INTO public.pos_sale_items (sale_id, name, rate, product_id, qty, stock_qty, line_total) VALUES ('${sale}', 'Tea', 100, '${TEA}', 2, 0.2, 200) RETURNING id`)).rows[0]!.id;
  return { sale, a, b };
}
/** What saveSalesReturn sends for the chosen lines. */
function returnBill(inv: { sale: string; a: string; b: string }, picks: { item: "a" | "b"; qty: number }[], o: { mode?: "refund" | "credit"; customer?: string; factor?: number } = {}) {
  const f = o.factor ?? 1;
  const meta = { a: { name: "Oil", product: OIL, qty: 2, stock: 2, line: 400 }, b: { name: "Tea", product: TEA, qty: 2, stock: 0.2, line: 200 } };
  const r2 = (n: number) => Math.round(n * 100 + 1e-9) / 100;
  const items = picks.map((p) => {
    const m = meta[p.item];
    const unitRefund = r2((m.line / m.qty) * f);
    return { product_id: m.product, name: m.name, unit: "piece", rate_type: "sale", qty: p.qty, stock_qty: Math.round((m.stock / m.qty) * p.qty * 1000) / 1000, rate: unitRefund, line_total: r2(unitRefund * p.qty) };
  });
  const total = r2(items.reduce((s, i) => s + i.line_total, 0));
  return {
    doc_type: "return", ref_sale_id: inv.sale, customer_id: o.customer ?? "", customer_name: "", customer_phone: "",
    subtotal: total, grand_total: total, ui: { lines: picks.map((p) => ({ itemId: inv[p.item], qty: p.qty })) }, items,
    payments: o.mode === "credit" ? [{ method: "Credit", amount: total }] : [{ method: "Cash", amount: total }],
  };
}

test("21. a normal return is accepted (refund and account credit, discounted invoice, partial quantities)", async () => {
  const { db, as, save } = await setup();
  try {
    const CUST = "30000000-0000-0000-0000-000000000001";
    await db.exec(`INSERT INTO public.customers (id, workspace_id, phone) VALUES ('${CUST}', '${WS}', '0300')`);
    await as(CASHIER);
    const walkIn = await seedInvoice(db);
    assert.equal((await save(returnBill(walkIn, [{ item: "a", qty: 1 }, { item: "b", qty: 2 }]))).saved, true);
    const member = await seedInvoice(db, { customer: CUST });
    assert.equal((await save(returnBill(member, [{ item: "a", qty: 2 }], { mode: "credit", customer: CUST }))).saved, true, "account credit for a saved customer");
    assert.equal((await save(returnBill(member, [{ item: "a", qty: 2 }], { customer: CUST }))).saved, true, "cash refund for a saved customer");
    // the invoice had a bill discount of 10% and delivery: refunds follow the amounts the customer really paid
    const disc = await seedInvoice(db, { grand: 560, delivery: 20 });
    assert.equal((await save(returnBill(disc, [{ item: "a", qty: 1 }, { item: "b", qty: 1 }], { factor: 0.9 }))).saved, true);
    // a return that is edited through the document editor keeps the same rules
    assert.equal((await save({ ...returnBill(walkIn, [{ item: "b", qty: 1 }]), convert_from_id: "" })).saved, true);
  } finally { await db.close(); }
});

test("22. a return cannot inflate rates, totals, refunds or stock, and cannot leave the invoice", async () => {
  const { db, as, save } = await setup();
  try {
    const CUST = "30000000-0000-0000-0000-000000000001";
    await db.exec(`INSERT INTO public.customers (id, workspace_id, phone) VALUES ('${CUST}', '${WS}', '0300')`);
    await as(CASHIER);
    const inv = await seedInvoice(db);
    const ok = () => returnBill(inv, [{ item: "a", qty: 1 }]);
    const edit = (f: (b: ReturnType<typeof ok>) => void) => { const b = structuredClone(ok()); f(b); return b; };
    await rejects(save(edit((b) => { b.items[0]!.rate = 900; b.items[0]!.line_total = 900; b.subtotal = 900; b.grand_total = 900; b.payments = [{ method: "Cash", amount: 900 }]; })), /Return rate does not match/);
    await rejects(save(edit((b) => { b.items[0]!.line_total = 900; })), /Line total does not match/);
    await rejects(save(edit((b) => { b.grand_total = 900; })), /Bill total does not match/);
    await rejects(save(edit((b) => { b.payments = [{ method: "Cash", amount: 900 }]; })), /Refund amount does not match/);
    await rejects(save(edit((b) => { b.items[0]!.stock_qty = 0; })), /stock quantity does not match/);
    await rejects(save(edit((b) => { b.items[0]!.stock_qty = 5; })), /stock quantity does not match/);
    await rejects(save(edit((b) => { b.items[0]!.qty = 2; })), /quantity does not match its invoice line/);
    await rejects(save(returnBill(inv, [{ item: "a", qty: 3 }])), /exceeds sold quantity/);
    await rejects(save(returnBill(inv, [{ item: "a", qty: 1.5 }, { item: "a", qty: 1 }])), /exceeds sold quantity/); // the same line twice
    await rejects(save(edit((b) => { b.items[0]!.product_id = TEA; })), /does not match the original invoice/);
    await rejects(save(edit((b) => { b.items[0]!.name = "Gold"; })), /does not match the original invoice/);
    await rejects(save(edit((b) => { b.items[0]!.product_id = ""; })), /does not match the original invoice/);
    await rejects(save(edit((b) => { (b as Record<string, unknown>).discount_total = 5; })), /no discount, tax or delivery/);
    await rejects(save(edit((b) => { (b.ui as { lines: unknown[] }).lines = []; })), /refer to a line of the original invoice/);
    await rejects(save(edit((b) => { (b as { ui: unknown }).ui = {}; })), /refer to a line of the original invoice/);
    await rejects(save(edit((b) => { (b.ui as { lines: { itemId: string }[] }).lines[0]!.itemId = "40000000-0000-0000-0000-000000000009"; })), /not on the original invoice/);
    await rejects(save(edit((b) => { b.items[0]!.qty = -1; })), /Invalid return/);
    await rejects(save(edit((b) => { b.items = []; })), /no items/);
    // customer and credit rules
    await rejects(save(edit((b) => { b.customer_id = CUST; })), /customer of the original invoice/);
    await rejects(save({ ...returnBill(inv, [{ item: "a", qty: 1 }], { mode: "credit" }) }), /needs a saved customer/);
    await rejects(save(edit((b) => { b.payments = [{ method: "Credit", amount: 100 }, { method: "Cash", amount: 100 }]; })), /cannot be mixed|needs a saved customer/);
    // another business's invoice, an invoice that is not a sale, a cancelled invoice
    const foreign = await seedInvoice(db, { ws: OTHER_WS });
    await rejects(save(returnBill(foreign, [{ item: "a", qty: 1 }])), /Original invoice not found/);
    const gone = await seedInvoice(db, { status: "cancelled" });
    await rejects(save(returnBill(gone, [{ item: "a", qty: 1 }])), /Original invoice not found or cancelled/);
    await db.exec(`UPDATE public.pos_sales SET doc_type = 'quotation' WHERE id = '${inv.sale}'`);
    await rejects(save(ok()), /Original invoice not found/);
    await rejects(save({ ...ok(), ref_sale_id: "" }), /Original invoice not found/);
    // managers and admins are held to the same arithmetic
    await db.exec(`UPDATE public.pos_sales SET doc_type = 'sale' WHERE id = '${inv.sale}'`);
    for (const who of [MANAGER, ADMIN]) {
      await as(who);
      await rejects(save(edit((b) => { b.items[0]!.line_total = 900; b.grand_total = 900; b.subtotal = 900; b.payments = [{ method: "Cash", amount: 900 }]; })), /Line total does not match|Return rate/);
    }
  } finally { await db.close(); }
});

test("23. what was already returned counts against the invoice (across returns and across retries)", async () => {
  const { db, as, save } = await setup();
  try {
    await as(CASHIER);
    const inv = await seedInvoice(db);
    // an earlier return of 1 Oil is on file, with the lines saved the way saveSalesReturn stores them
    await db.exec(`INSERT INTO public.pos_sales (workspace_id, doc_type, ref_sale_id, payload) VALUES ('${WS}', 'return', '${inv.sale}', '{"lines":[{"itemId":"${inv.a}","qty":1}]}')`);
    assert.equal((await save(returnBill(inv, [{ item: "a", qty: 1 }]))).saved, true, "the last unit");
    await rejects(save(returnBill(inv, [{ item: "a", qty: 1.5 }])), /exceeds sold quantity/);
    // a cancelled return no longer counts
    await db.exec(`UPDATE public.pos_sales SET status = 'cancelled' WHERE doc_type = 'return' AND ref_sale_id = '${inv.sale}'`);
    assert.equal((await save(returnBill(inv, [{ item: "a", qty: 2 }]))).saved, true);
    // a retry of a return that is already saved is answered by the save (duplicate), not re-judged
    const ref = "20000000-0000-0000-0000-0000000000f1";
    await db.exec(`INSERT INTO public.pos_sales (workspace_id, doc_type, client_ref) VALUES ('${WS}', 'return', '${ref}')`);
    assert.equal((await save({ ...returnBill(inv, [{ item: "a", qty: 2 }]), client_ref: ref })).saved, true);
  } finally { await db.close(); }
});

test("24. the new migration is additive, locked down and safe to run twice", async () => {
  const { db, as, save } = await setup();
  try {
    const m = sql("0123_pos_c2_stock_returns_customer_rate.sql");
    assert.doesNotMatch(m, /\bDROP\s+(TABLE|FUNCTION|COLUMN)\b|\bDELETE\s+FROM\b|\bTRUNCATE\b|\bUPDATE\s+public\./i);
    await db.exec(m);
    const priv = async (fn: string, role: string) => (await db.query<{ ok: boolean }>(`SELECT has_function_privilege('${role}', '${fn}', 'EXECUTE') AS ok`)).rows[0]!.ok;
    for (const role of ["authenticated", "anon"]) {
      assert.equal(await priv("public.pos_check_return_payload(jsonb)", role), false);
      assert.equal(await priv("public.pos_check_sale_payload(jsonb)", role), false);
    }
    assert.equal(await priv("public.pos_save_sale(jsonb)", "authenticated"), true);
    await as(CASHIER);
    assert.equal((await save(standardBill([line("Oil", 200, 1)]))).saved, true);
    await rejects(save({ ...standardBill([line("Soap", 100, 3)]), items: [{ ...standardBill([line("Soap", 100, 3)]).items[0]!, stock_qty: 0 }] }), /stock quantity/);
    // the pre-flight refuses to run before 0122
    const bare = new PGlite();
    try { await assert.rejects(bare.exec(m), /0122 must be applied before 0123/); } finally { await bare.close(); }
  } finally { await db.close(); }
});
