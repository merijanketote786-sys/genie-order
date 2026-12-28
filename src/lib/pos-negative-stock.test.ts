import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { friendlyDbError } from "./pos-errors";

// H1: negative-stock enforcement (migration 0128). The real pos_move_stock (0032 -> 0128), the real manufacturing function (0116)
// and the real check wrapper / row lock (0128) run against a small database; the save function is a faithful stand-in for the
// stock part of the live pos_save_sale (0043): cancel-and-restore on edit, then pos_move_stock per item with kind 'sale' / 'sale_return'.
const WS = "00000000-0000-0000-0000-0000000000aa";
const OTHER_WS = "00000000-0000-0000-0000-0000000000bb";
const CASHIER = "00000000-0000-0000-0000-000000000003";
const MAIN = "20000000-0000-0000-0000-000000000001";
const SHOP2 = "20000000-0000-0000-0000-000000000002";
const OIL = "10000000-0000-0000-0000-000000000001";
const RICE = "10000000-0000-0000-0000-000000000002";   // kg product, sold in packs
const SOAP = "10000000-0000-0000-0000-000000000003";   // manufactured from OIL
const FOREIGN = "10000000-0000-0000-0000-0000000000ff";
const sql = (f: string) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), "utf8");

let shared: PGlite | null = null;
after(async () => { await shared?.close(); });

async function setup() {
  if (!shared) {
    const db = new PGlite();
    shared = db;
    const s32 = sql("0032_pos_multi_store.sql");
    const i = s32.indexOf("CREATE OR REPLACE FUNCTION public.pos_move_stock(");
    const move32 = s32.slice(i, s32.indexOf("END $function$;", i) + "END $function$;".length);
    const s43 = sql("0043_allow_negative_stock.sql");
    const k = s43.indexOf("CREATE OR REPLACE FUNCTION public.pos_manufacture(");
    const mfg1 = s43.slice(k, s43.indexOf("END $function$;", k) + "END $function$;".length);
    const s116 = sql("0116_mfg_loss_batch_products_tags.sql");
    const j = s116.indexOf("CREATE OR REPLACE FUNCTION public.pos_manufacture_v2(");
    const mfg = s116.slice(j, s116.indexOf("END $function$;", j) + "END $function$;".length);
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
      CREATE TABLE public.profiles (id uuid PRIMARY KEY, workspace_id uuid NOT NULL);
      CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT workspace_id FROM public.profiles WHERE id = auth.uid() $$;
      CREATE FUNCTION public.is_active_team_member(_u uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = _u) $$;
      CREATE FUNCTION public.pos_can(p text) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.deny', true), '') <> p $$;
      CREATE TABLE public.audit_log(workspace_id uuid, action text, entity text, entity_id uuid, details jsonb, created_by uuid);
      CREATE TABLE public.pos_settings (workspace_id uuid PRIMARY KEY, config jsonb NOT NULL DEFAULT '{}');
      CREATE TABLE public.pos_stores (id uuid PRIMARY KEY, workspace_id uuid NOT NULL, name text, is_default boolean DEFAULT false, is_active boolean DEFAULT true);
      CREATE TABLE public.products (id uuid PRIMARY KEY, workspace_id uuid NOT NULL, name text, scope text DEFAULT 'pos', unit text DEFAULT 'piece', stock numeric DEFAULT 0, purchase_price numeric DEFAULT 0, is_active boolean DEFAULT true);
      CREATE TABLE public.pos_store_stock (workspace_id uuid, store_id uuid, product_id uuid, qty numeric NOT NULL DEFAULT 0, UNIQUE (store_id, product_id));
      CREATE TABLE public.stock_movements (workspace_id uuid, product_id uuid, kind text, qty numeric, ref_id uuid, note text, created_by uuid, store_id uuid, created_at timestamptz DEFAULT clock_timestamp());
      CREATE TABLE public.pos_recipes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid, product_id uuid, output_qty numeric, materials jsonb DEFAULT '[]', expenses jsonb DEFAULT '[]', outputs jsonb DEFAULT '[]', updated_by uuid, updated_at timestamptz);
      CREATE TABLE public.pos_sales (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, doc_type text NOT NULL, status text NOT NULL DEFAULT 'completed', doc_number text, client_ref uuid, ref_sale_id uuid);
      CREATE TABLE public.pos_sale_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sale_id uuid NOT NULL, workspace_id uuid, product_id uuid, name text, qty numeric, stock_qty numeric);
      -- the store the request is for = the x-pos-store header; here a test setting, falling back to the default store
      CREATE FUNCTION public.pos_request_store(_ws uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT coalesce(nullif(current_setting('test.store', true), '')::uuid, (SELECT id FROM public.pos_stores WHERE workspace_id = _ws AND is_default)) $$;
      ${move32}
      REVOKE ALL ON FUNCTION public.pos_move_stock(uuid, uuid, numeric, text, uuid, text) FROM PUBLIC, anon, authenticated;   -- as 0016 does live
      -- 0127 stand-ins (the C2 checks themselves are covered by pos-sale-validation tests)
      CREATE FUNCTION public.pos_check_sale_payload_core(_p jsonb) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;
      CREATE FUNCTION public.pos_audit_trusted(_a text, _e text, _id uuid, _d jsonb) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;
      -- cancel (0022): restore sale stock, take returned stock back out
      CREATE FUNCTION public.pos_cancel_sale_core(_id uuid, _reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f$
      DECLARE ws uuid := public.current_workspace(); s record; it record; BEGIN
        SELECT * INTO s FROM public.pos_sales WHERE id = _id AND workspace_id = ws FOR UPDATE;
        IF s IS NULL OR s.status = 'cancelled' THEN RAISE EXCEPTION 'Invoice not found or already cancelled'; END IF;
        FOR it IN SELECT * FROM public.pos_sale_items WHERE sale_id = _id LOOP
          PERFORM public.pos_move_stock(ws, it.product_id, CASE s.doc_type WHEN 'sale' THEN it.stock_qty ELSE -it.stock_qty END, 'cancel', _id, 'Cancel ' || s.doc_number);
        END LOOP;
        UPDATE public.pos_sales SET status = 'cancelled' WHERE id = _id; END $f$;
      -- stand-in for pos_save_sale_unchecked: the stock part of 0043
      CREATE FUNCTION public.pos_save_sale_unchecked(_p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f$
      DECLARE ws uuid := public.current_workspace(); cfg jsonb; dtype text := coalesce(_p->>'doc_type','sale'); sid uuid; it jsonb; prod uuid; sign int;
        edit_id uuid := nullif(_p->>'convert_from_id','')::uuid; cref uuid := nullif(_p->>'client_ref','')::uuid; ex uuid; num text := 'N-' || substr(gen_random_uuid()::text, 1, 6); pr record; BEGIN
        SELECT config INTO cfg FROM public.pos_settings WHERE workspace_id = ws; cfg := coalesce(cfg, '{}'::jsonb);
        IF cref IS NOT NULL THEN SELECT id INTO ex FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref; IF FOUND THEN RETURN jsonb_build_object('id', ex, 'duplicate', true); END IF; END IF;
        IF edit_id IS NOT NULL THEN PERFORM 1 FROM public.pos_sales WHERE id = edit_id AND workspace_id = ws AND doc_type IN ('sale','return') AND status <> 'cancelled';
          IF FOUND THEN PERFORM public.pos_cancel_sale_core(edit_id, 'Edited'); END IF; END IF;
        INSERT INTO public.pos_sales(workspace_id, doc_type, doc_number, client_ref, ref_sale_id) VALUES (ws, dtype, num, cref, nullif(_p->>'ref_sale_id','')::uuid) RETURNING id INTO sid;
        sign := CASE dtype WHEN 'sale' THEN -1 WHEN 'return' THEN 1 ELSE 0 END;
        FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
          prod := nullif(it->>'product_id','')::uuid;
          IF prod IS NOT NULL THEN SELECT purchase_price INTO pr FROM public.products WHERE id = prod AND workspace_id = ws FOR UPDATE; IF NOT FOUND THEN prod := NULL; END IF; END IF;
          INSERT INTO public.pos_sale_items(sale_id, workspace_id, product_id, name, qty, stock_qty) VALUES (sid, ws, prod, it->>'name', (it->>'qty')::numeric, coalesce((it->>'stock_qty')::numeric, 0));
          IF sign <> 0 AND coalesce(cfg->'inventory'->>'trackStock','true') <> 'false' THEN
            PERFORM public.pos_move_stock(ws, prod, sign * coalesce((it->>'stock_qty')::numeric, 0), CASE dtype WHEN 'sale' THEN 'sale' ELSE 'sale_return' END, sid, num);
          END IF;
        END LOOP;
        RETURN jsonb_build_object('id', sid, 'number', num); END $f$;
      -- the wrappers as 0125 installs them (without the PIN part)
      CREATE FUNCTION public.pos_save_sale(_p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f$
      BEGIN PERFORM public.pos_check_sale_payload(_p); RETURN public.pos_save_sale_unchecked(_p - 'manager_pin'); END $f$;
      CREATE FUNCTION public.pos_save_doc_v3(_p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f$
      BEGIN PERFORM public.pos_check_sale_payload(_p); RETURN public.pos_save_sale_unchecked(_p - 'manager_pin'); END $f$;
      GRANT EXECUTE ON FUNCTION public.pos_save_sale(jsonb), public.pos_save_doc_v3(jsonb) TO authenticated;
      ${mfg}
      GRANT EXECUTE ON FUNCTION public.pos_manufacture_v2(uuid, numeric, numeric, jsonb, text) TO authenticated;
      ${mfg1}
      GRANT EXECUTE ON FUNCTION public.pos_manufacture(uuid, numeric, text) TO authenticated;
      INSERT INTO public.profiles VALUES ('${CASHIER}', '${WS}');
      INSERT INTO public.pos_stores VALUES ('${MAIN}', '${WS}', 'Main', true, true), ('${SHOP2}', '${WS}', 'Shop 2', false, true);
    `);
    await db.exec(sql("0128_pos_negative_stock_enforcement.sql"));
    await db.exec(sql("0129_pos_manufacture_v2_unit_ambiguity_fix.sql"));
    await db.exec(sql("0130_pos_stock_lock_order.sql"));
  }
  const db = shared;
  await db.exec(`TRUNCATE public.pos_store_stock, public.stock_movements, public.pos_sales, public.pos_sale_items, public.products, public.pos_recipes, public.audit_log, public.pos_settings;
    RESET test.store; RESET test.deny; SET test.uid = '${CASHIER}';
    INSERT INTO public.products(id, workspace_id, name, stock, purchase_price) VALUES
      ('${OIL}', '${WS}', 'Oil', 10, 100), ('${RICE}', '${WS}', 'Rice', 1, 50), ('${SOAP}', '${WS}', 'Soap', 0, 0), ('${FOREIGN}', '${OTHER_WS}', 'Foreign', 5, 1);
    INSERT INTO public.pos_store_stock VALUES ('${WS}', '${MAIN}', '${OIL}', 10), ('${WS}', '${MAIN}', '${RICE}', 1), ('${OTHER_WS}', '${MAIN}', '${FOREIGN}', 5);`);
  const setNeg = (allow: boolean | null, track = true) => db.query(`INSERT INTO public.pos_settings VALUES ('${WS}', $1) ON CONFLICT (workspace_id) DO UPDATE SET config = EXCLUDED.config`,
    [JSON.stringify({ inventory: { trackStock: track, ...(allow === null ? {} : { allowNegativeStock: allow }) } })]);
  const bill = (items: { product_id: string; qty: number; stock_qty?: number }[], extra: Record<string, unknown> = {}) =>
    ({ doc_type: "sale", items: items.map((i) => ({ name: "x", ...i, stock_qty: i.stock_qty ?? i.qty })), ...extra });
  const rpc = async (fn: string, p: unknown) => (await db.query<{ r: Record<string, unknown> }>(`SELECT public.${fn}($1::jsonb) AS r`, [JSON.stringify(p)])).rows[0]!.r;
  const stock = async (p: string, store = MAIN) => Number((await db.query<{ q: string }>(`SELECT coalesce((SELECT qty FROM public.pos_store_stock WHERE store_id = $1 AND product_id = $2), 0) AS q`, [store, p])).rows[0]!.q);
  const total = async (p: string) => Number((await db.query<{ s: string }>(`SELECT stock AS s FROM public.products WHERE id = $1`, [p])).rows[0]!.s);
  const counts = async () => ({ sales: (await db.query("SELECT 1 FROM public.pos_sales")).rows.length, moves: (await db.query("SELECT 1 FROM public.stock_movements")).rows.length });
  return { db, setNeg, bill, rpc, stock, total, counts };
}
const INSUFFICIENT = /Insufficient stock: Oil \(available \d+/;

test("1. [off] a sale within the available stock is saved and takes the stock out of that store", async () => {
  const { setNeg, bill, rpc, stock, total } = await setup();
  await setNeg(false);
  const r = await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 4 }]));
  assert.ok(r.id);
  assert.deepEqual([await stock(OIL), await total(OIL)], [6, 6]);
});

test("2. [off] a sale above the available stock is refused with nothing saved or moved", async () => {
  const { setNeg, bill, rpc, stock, total, counts } = await setup();
  await setNeg(false);
  await assert.rejects(rpc("pos_save_sale", bill([{ product_id: OIL, qty: 11 }])), INSUFFICIENT);
  assert.deepEqual([await stock(OIL), await total(OIL)], [10, 10]);
  assert.deepEqual(await counts(), { sales: 0, moves: 0 });
});

test("3. [off] selling exactly everything is fine; one more is refused; the same product on several lines is added up", async () => {
  const { setNeg, bill, rpc, stock, counts } = await setup();
  await setNeg(false);
  await assert.rejects(rpc("pos_save_sale", bill([{ product_id: OIL, qty: 6 }, { product_id: OIL, qty: 6 }])), INSUFFICIENT);
  assert.deepEqual(await counts(), { sales: 0, moves: 0 }, "no half-saved bill");
  await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 6 }, { product_id: OIL, qty: 4 }]));
  assert.equal(await stock(OIL), 0);
  await assert.rejects(rpc("pos_save_sale", bill([{ product_id: OIL, qty: 1 }])), INSUFFICIENT);
  assert.equal(await stock(OIL), 0);
});

test("4. [off] two bills competing for the same stock: only one wins (the stock row is locked and re-checked at the moment of deduction)", async () => {
  const { setNeg, bill, rpc, stock, counts } = await setup();
  await setNeg(false);
  const results = await Promise.allSettled([1, 2, 3].map(() => rpc("pos_save_sale", bill([{ product_id: OIL, qty: 6 }]))));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected").length, 2);
  assert.equal(await stock(OIL), 4);
  assert.equal((await counts()).sales, 1);
});

test("5. [off] Standard POS and Quick POS use the same database entry points; a free quantity counts as stock that leaves", async () => {
  const { setNeg, bill, rpc, stock } = await setup();
  await setNeg(false);
  // both screens call savePosDoc -> pos_save_doc_v3 (checked below); Quick POS 'free qty': pay for 3, hand over 4
  await assert.rejects(rpc("pos_save_doc_v3", bill([{ product_id: OIL, qty: 3, stock_qty: 11 }])), INSUFFICIENT);
  await rpc("pos_save_doc_v3", bill([{ product_id: OIL, qty: 3, stock_qty: 4 }, { product_id: OIL, qty: 6, stock_qty: 6 }]));
  assert.equal(await stock(OIL), 0);
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  assert.match(read("./pos.functions.ts"), /rpc\("pos_save_doc_v3"/);
  assert.match(read("../routes/_authenticated/pos.tsx"), /runOrQueue<[^>]*typeof savePosDoc[^]*?"posDoc"/);
  assert.match(read("../routes/_authenticated/quick-pos.tsx"), /runOrQueue<[^>]*typeof savePosDoc[^]*?"posDoc"/);
});

test("6. [off] a direct RPC call cannot get around it, and the internals are not callable by clients", async () => {
  const { db, setNeg, bill, rpc, stock } = await setup();
  await setNeg(false);
  await assert.rejects(rpc("pos_save_sale", bill([{ product_id: OIL, qty: 50, stock_qty: 50 }], { manager_pin: "1234", customer_id: null })), INSUFFICIENT);
  assert.equal(await stock(OIL), 10);
  const can = async (f: string, role: string) => (await db.query<{ ok: boolean }>(`SELECT has_function_privilege('${role}', '${f}', 'EXECUTE') AS ok`)).rows[0]!.ok;
  for (const role of ["authenticated", "anon"]) {
    assert.equal(await can("public.pos_lock_stock_rows(jsonb)", role), false);
    assert.equal(await can("public.pos_check_sale_payload(jsonb)", role), false);
  }
  assert.equal(await can("public.pos_move_stock(uuid,uuid,numeric,text,uuid,text)", "authenticated"), false, "not granted by 0128 (it was never client-callable)");
});

test("7. [off] an offline bill replayed after the stock is gone is refused whole, stays retryable, and goes through once stock is back (same client_ref, never twice)", async () => {
  const { setNeg, bill, rpc, stock, counts } = await setup();
  await setNeg(false);
  await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 10 }]));            // someone else sold everything meanwhile
  const queued = bill([{ product_id: OIL, qty: 3 }], { client_ref: "30000000-0000-0000-0000-000000000001" });
  await assert.rejects(rpc("pos_save_doc_v3", queued), INSUFFICIENT);            // replay 1: refused
  assert.deepEqual(await counts(), { sales: 1, moves: 1 }, "nothing from the queued bill was written");
  await assert.rejects(rpc("pos_save_doc_v3", queued), INSUFFICIENT);            // replay 2: same, no drift
  await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 5 }], { doc_type: "return", ref_sale_id: null })); // goods come back
  const ok = await rpc("pos_save_doc_v3", queued);
  assert.ok(ok.id && !ok.duplicate);
  assert.equal((await rpc("pos_save_doc_v3", queued)).duplicate, true, "a repeat replay is answered, not re-deducted");
  assert.equal(await stock(OIL), 2);
});

test("8. [off] stock is per store: another store's stock does not help, and one store's sale does not touch the other", async () => {
  const { db, setNeg, bill, rpc, stock, total } = await setup();
  await setNeg(false);
  await db.exec(`INSERT INTO public.pos_store_stock VALUES ('${WS}', '${SHOP2}', '${OIL}', 0)`);
  await db.exec(`SET test.store = '${SHOP2}'`);
  await assert.rejects(rpc("pos_save_sale", bill([{ product_id: OIL, qty: 1 }])), INSUFFICIENT, "Shop 2 has none, Main has 10");
  await db.exec(`SET test.store = '${MAIN}'`);
  await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 10 }]));
  assert.deepEqual([await stock(OIL, MAIN), await stock(OIL, SHOP2), await total(OIL)], [0, 0, 0]);
  // stock added to Shop 2 only (e.g. a transfer) is spendable there and nowhere else
  await db.exec(`UPDATE public.pos_store_stock SET qty = 5 WHERE store_id = '${SHOP2}'; UPDATE public.products SET stock = 5 WHERE id = '${OIL}'`);
  await assert.rejects(rpc("pos_save_sale", bill([{ product_id: OIL, qty: 1 }])), INSUFFICIENT, "back at Main: still none");
  await db.exec(`SET test.store = '${SHOP2}'`);
  await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 5 }]));
  assert.deepEqual([await stock(OIL, MAIN), await stock(OIL, SHOP2)], [0, 0]);
});

test("9. [off] product ownership: another business's product is never touched or counted", async () => {
  const { setNeg, bill, rpc, stock } = await setup();
  await setNeg(false);
  await rpc("pos_save_sale", bill([{ product_id: FOREIGN, qty: 3 }]));            // unknown to this business: treated as a free-text line, as today
  assert.equal(await stock(FOREIGN), 5, "the other business's stock is unchanged");
  assert.equal(Number((await (shared as PGlite).query<{ s: string }>(`SELECT stock AS s FROM public.products WHERE id = '${FOREIGN}'`)).rows[0]!.s), 5);
});

test("10. returns, cancellations and invoice edits restore stock and are never blocked by the rule", async () => {
  const { db, setNeg, bill, rpc, stock } = await setup();
  await setNeg(false);
  const sale = await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 10 }]));
  assert.equal(await stock(OIL), 0);
  // a return adds stock even at zero
  const ret = await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 2 }], { doc_type: "return", ref_sale_id: sale.id }));
  assert.equal(await stock(OIL), 2);
  // cancelling the return takes the 2 back out: allowed, never refused (stock-in-hand business rule is unchanged)
  await db.query("SELECT public.pos_cancel_sale_core($1, 'x')", [ret.id]);
  assert.equal(await stock(OIL), 0);
  // editing the invoice is judged against the restored stock: same quantity works, one more does not and leaves the old invoice intact
  const edited = await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 10 }], { convert_from_id: sale.id }));
  assert.equal(await stock(OIL), 0);
  await assert.rejects(rpc("pos_save_sale", bill([{ product_id: OIL, qty: 11 }], { convert_from_id: edited.id })), INSUFFICIENT);
  assert.equal((await db.query<{ status: string }>("SELECT status FROM public.pos_sales WHERE id = $1", [edited.id])).rows[0]!.status, "completed", "failed edit rolled back, the old invoice stands");
  assert.equal(await stock(OIL), 0);
  // cancelling the sale restores everything
  await db.query("SELECT public.pos_cancel_sale_core($1, 'x')", [edited.id]);
  assert.equal(await stock(OIL), 10);
  // returns are also unaffected by a negative balance caused earlier
  await db.exec(`UPDATE public.pos_store_stock SET qty = -3 WHERE product_id = '${OIL}'`);
  await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 1 }], { doc_type: "return", ref_sale_id: sale.id }));
  assert.equal(await stock(OIL), -2);
  await assert.rejects(rpc("pos_save_sale", bill([{ product_id: OIL, qty: 1 }])), INSUFFICIENT, "an already-negative item cannot be sold further");
});

test("11. manufacturing: raw-material consumption follows the setting (refused when off and short, allowed within stock, unchanged when on)", async () => {
  const { db, setNeg, rpc, stock, total } = await setup();
  await db.exec(`INSERT INTO public.pos_recipes(workspace_id, product_id, output_qty, materials) VALUES ('${WS}', '${SOAP}', 1, '[{"product_id":"${OIL}","qty":2}]')`);
  const make = (q: number) => db.query("SELECT public.pos_manufacture_v2($1, $2, 0, '[]', '')", [SOAP, q]);
  await setNeg(false);
  await make(3);                                                  // needs 6 of 10: fine
  assert.deepEqual([await stock(OIL), await stock(SOAP)], [4, 3]);
  await assert.rejects(make(3), /Insufficient stock: Oil \(available 4\)/);   // needs 6 of 4
  assert.deepEqual([await stock(OIL), await stock(SOAP), await total(OIL)], [4, 3, 4], "nothing consumed, nothing produced");
  await make(2);                                                  // exactly the rest
  assert.equal(await stock(OIL), 0);
  await setNeg(true);                                             // enabled: old behaviour, may go negative
  await make(1);
  assert.equal(await stock(OIL), -2);
  await setNeg(null);                                             // never configured: same as enabled
  await make(1);
  assert.equal(await stock(OIL), -4);
  void rpc;
});

test("12. enabled / not configured / tracking off: existing behaviour is untouched", async () => {
  const { setNeg, bill, rpc, stock, total, counts } = await setup();
  await setNeg(true);
  await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 15 }]));
  assert.deepEqual([await stock(OIL), await total(OIL)], [-5, -5], "negative stock allowed when the setting is on");
  await setNeg(null);
  await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 1 }]));
  assert.equal(await stock(OIL), -6, "setting never saved = allowed, as before");
  await setNeg(false, false);                                      // negative off BUT stock tracking off: no stock moves, nothing to refuse
  const before = (await counts()).moves;
  await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 99 }]));
  assert.equal((await counts()).moves, before);
  assert.equal(await stock(OIL), -6);
});

test("13. pack sizes, kg/litre conversions and decimal noise: the check uses the stock that really leaves", async () => {
  const { setNeg, bill, rpc, stock } = await setup();
  await setNeg(false);
  // Rice has 1 kg: four 250 g packs (stock_qty 0.25 each) take it exactly to zero, a fifth is refused
  for (let i = 0; i < 4; i++) await rpc("pos_save_sale", bill([{ product_id: RICE, qty: 1, stock_qty: 0.25 }]));
  assert.equal(await stock(RICE), 0);
  await assert.rejects(rpc("pos_save_sale", bill([{ product_id: RICE, qty: 1, stock_qty: 0.25 }])), /Insufficient stock: Rice \(available 0\)/);
  // 0.1 + 0.2 style noise from the screen (0.30000000000000004) does not refuse a bill for exactly 0.3 kg in stock
  await (shared as PGlite).exec(`UPDATE public.pos_store_stock SET qty = 0.3 WHERE product_id = '${RICE}'`);
  await rpc("pos_save_sale", bill([{ product_id: RICE, qty: 1, stock_qty: 0.30000000000000004 }]));
  // but a real shortfall of a gram is refused
  await (shared as PGlite).exec(`UPDATE public.pos_store_stock SET qty = 0.3 WHERE product_id = '${RICE}'`);
  await assert.rejects(rpc("pos_save_sale", bill([{ product_id: RICE, qty: 1, stock_qty: 0.301 }])), /Insufficient stock: Rice/);
});

test("14. the ordered row lock tolerates odd payloads and also runs when negative stock is allowed", async () => {
  const { db, setNeg } = await setup();
  for (const allow of [false, true]) {
    await setNeg(allow);
    await db.query("SELECT public.pos_lock_stock_rows($1::jsonb)", [JSON.stringify({ doc_type: "sale", items: "garbage", convert_from_id: "nope" })]);
    await db.query("SELECT public.pos_lock_stock_rows($1::jsonb)", [JSON.stringify({ doc_type: "sale", items: [{ product_id: "not-a-uuid" }, { product_id: OIL }, { product_id: RICE }, { product_id: OIL }, { product_id: null }] })]);
    await db.query("SELECT public.pos_lock_stock_rows($1::jsonb)", [JSON.stringify({ doc_type: "return", ref_sale_id: "x", items: [] })]);
  }
});

test("15. 0128 is additive, needs 0127, keeps the 0032 body, and the live save still deducts through pos_move_stock", () => {
  const m = sql("0128_pos_negative_stock_enforcement.sql");
  assert.doesNotMatch(m, /\bDROP\s+(TABLE|FUNCTION|COLUMN)\b|\bDELETE\s+FROM\b|\bTRUNCATE\b|\bALTER\s+TABLE\b/i);
  assert.match(m, /0127 must be applied before 0128/);
  assert.match(m, /allowNegativeStock/);
  // everything the 0032 function did is still there
  for (const line of ["UPDATE public.products SET stock = coalesce(stock,0) + _qty WHERE id = _product AND workspace_id = _ws;",
    "kind <> 'cancel' AND store_id IS NOT NULL ORDER BY created_at LIMIT 1;", "ON CONFLICT (store_id, product_id) DO UPDATE SET qty = pos_store_stock.qty + EXCLUDED.qty",
    "INSERT INTO public.stock_movements(workspace_id, product_id, kind, qty, ref_id, note, created_by, store_id)"]) assert.ok(m.includes(line), line);
  // only sale / manufacture consumption is guarded; returns, cancels, purchases are positive or other kinds
  assert.match(m, /_qty < 0 AND _kind IN \('sale', 'manufacture_out'\)/);
  // the live sale function (0043 + runtime patches) deducts with these kinds
  const live = sql("0043_allow_negative_stock.sql");
  assert.match(live, /pos_move_stock\(ws, prod, sign \* coalesce\(\(it->>'stock_qty'\)::numeric,0\),\s*CASE dtype WHEN 'sale' THEN 'sale' ELSE 'sale_return' END/);
  assert.match(sql("0116_mfg_loss_batch_products_tags.sql"), /pos_move_stock\(ws, \(m->>'product_id'\)::uuid, -need, 'manufacture_out'/);
  const j = JSON.parse(readFileSync(new URL("../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8")) as { entries: { tag: string }[] };
  assert.ok(j.entries.some((e) => e.tag === "0128_pos_negative_stock_enforcement"));
  // the 0127 wrapper's audit behaviour is preserved
  assert.match(m, /pos_audit_trusted\('pin_override', 'pos_sale', NULL/);
});


// ===================== H1 final review: lock order, edits, manufacturing, callers, offline =====================
const SOAP2 = "10000000-0000-0000-0000-000000000004";
const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const recipe = (db: PGlite, product: string, mats: [string, number][]) =>
  db.query("INSERT INTO public.pos_recipes(workspace_id, product_id, output_qty, materials) VALUES ($1, $2, 1, $3::jsonb)", [WS, product, JSON.stringify(mats.map(([p, q]) => ({ product_id: p, qty: q })))]);
/** Every stock figure must equal "what it was + everything that moved", and never be negative when negative stock is off. */
async function invariants(db: PGlite, ids: string[], start: Record<string, number>, allowNegative = false) {
  for (const p of ids) {
    const q = Number((await db.query<{ q: string }>("SELECT coalesce((SELECT qty FROM public.pos_store_stock WHERE store_id = $1 AND product_id = $2), 0) AS q", [MAIN, p])).rows[0]!.q);
    const moved = Number((await db.query<{ m: string }>("SELECT coalesce(sum(qty), 0) AS m FROM public.stock_movements WHERE product_id = $1", [p])).rows[0]!.m);
    const total = Number((await db.query<{ s: string }>("SELECT stock AS s FROM public.products WHERE id = $1", [p])).rows[0]!.s);
    assert.equal(q, start[p]! + moved, `store stock = start + movements for ${p}`);
    assert.equal(total, q, `products.stock agrees with the store stock for ${p}`);
    if (!allowNegative) assert.ok(q >= -0.0001, `${p} never negative (${q})`);
  }
}

test("16. [unit ambiguity] the 0116 statement 'SET purchase_price = unit' is ambiguous against products.unit; 0129 fixes only the variable name", async () => {
  const { db, setNeg } = await setup();
  await setNeg(true);
  await db.exec(`INSERT INTO public.pos_recipes(workspace_id, product_id, output_qty, materials) VALUES ('${WS}', '${SOAP}', 1, '[{"product_id":"${OIL}","qty":1}]')`);
  // the function exactly as 0116 defines it, under another name, against a products table that has a "unit" column like the live one
  const s116 = sql("0116_mfg_loss_batch_products_tags.sql");
  const i = s116.indexOf("CREATE OR REPLACE FUNCTION public.pos_manufacture_v2(");
  const old = s116.slice(i, s116.indexOf("END $function$;", i) + 15).replace("pos_manufacture_v2(", "pos_manufacture_v2_as_0116(");
  await db.exec(old);
  await assert.rejects(db.query("SELECT public.pos_manufacture_v2_as_0116($1, 1, 0, '[]', '')", [SOAP]), /column reference "unit" is ambiguous/);
  const r = (await db.query<{ r: { unitCost: number; mainQty: number } }>("SELECT public.pos_manufacture_v2($1, 2, 0, '[]', '') AS r", [SOAP])).rows[0]!.r;
  assert.deepEqual([r.mainQty, r.unitCost], [2, 100]);
  // nothing but the variable name differs
  const fixed = sql("0129_pos_manufacture_v2_unit_ambiguity_fix.sql");
  const body = (t: string) => t.slice(t.indexOf("AS $function$"), t.indexOf("END $function$;")).replace(/\bunit_cost\b/g, "unit");
  assert.equal(body(fixed).replace(/--[^\n]*/g, "").replace(/\s+/g, " "), body(s116.slice(i)).replace(/--[^\n]*/g, "").replace(/\s+/g, " "));
  assert.doesNotMatch(fixed, /\bDROP\b|\bDELETE\b|\bTRUNCATE\b/i);
});

test("17. manufacturing: two batches with the same materials listed in opposite order, a limited stock, and a sale competing with a batch", async () => {
  const { db, setNeg, bill, rpc, stock } = await setup();
  await setNeg(false);
  await db.exec(`INSERT INTO public.products(id, workspace_id, name, stock) VALUES ('${SOAP2}', '${WS}', 'Soap 2', 0)`);
  await recipe(db, SOAP, [[OIL, 2], [RICE, 1]]);          // Oil then Rice
  await recipe(db, SOAP2, [[RICE, 1], [OIL, 2]]);         // Rice then Oil  (opposite order)
  await db.exec(`UPDATE public.products SET stock = 4 WHERE id = '${OIL}'; UPDATE public.pos_store_stock SET qty = 4 WHERE product_id = '${OIL}'`);   // oil 4, rice 1
  const start = { [OIL]: 4, [RICE]: 1, [SOAP]: 0, [SOAP2]: 0 };
  const make = (p: string, q: number) => db.query("SELECT public.pos_manufacture_v2($1, $2, 0, '[]', '')", [p, q]).then(() => "ok", (e) => String((e as Error).message));
  // each batch needs 1 rice, rice is 1: exactly one wins, the other is refused whole
  const res = await Promise.all([make(SOAP, 1), make(SOAP2, 1), make(SOAP, 1)]);
  assert.equal(res.filter((r) => r === "ok").length, 1);
  assert.ok(res.filter((r) => r !== "ok").every((r) => /Insufficient stock: Rice/.test(r)), res.join(" | "));
  await invariants(db, [OIL, RICE, SOAP, SOAP2], start);
  assert.equal(await stock(RICE), 0);
  // a sale and a batch fighting for the same oil: the oil that is left is spent once, never twice
  await db.exec(`UPDATE public.pos_store_stock SET qty = 2 WHERE product_id = '${OIL}'; UPDATE public.products SET stock = 2 WHERE id = '${OIL}'; UPDATE public.pos_store_stock SET qty = 5 WHERE product_id = '${RICE}'; UPDATE public.products SET stock = 5 WHERE id = '${RICE}'`);
  await db.exec("TRUNCATE public.stock_movements");
  const start2 = { [OIL]: 2, [RICE]: 5, [SOAP]: await stock(SOAP), [SOAP2]: await stock(SOAP2) };
  const both = await Promise.all([make(SOAP, 1), rpc("pos_save_sale", bill([{ product_id: OIL, qty: 2 }])).then(() => "ok", (e) => String((e as Error).message))]);
  assert.equal(both.filter((r) => r === "ok").length, 1, both.join(" | "));
  assert.equal(await stock(OIL), 0);
  await invariants(db, [OIL, RICE, SOAP, SOAP2], start2);
  // the older entry point behaves the same and is also guarded
  await db.exec(`UPDATE public.pos_store_stock SET qty = 1 WHERE product_id = '${OIL}'; UPDATE public.products SET stock = 1 WHERE id = '${OIL}'`);
  await assert.rejects(db.query("SELECT public.pos_manufacture($1, 1, '')", [SOAP]), /Insufficient stock: Oil \(available 1\)/);
});

test("18. manufacturing wrappers: permission is checked before any lock; the original functions are no longer client-callable; rows are locked", async () => {
  const { db, setNeg } = await setup();
  await setNeg(false);
  await recipe(db, SOAP, [[RICE, 1], [OIL, 2]]);
  await db.exec("SET test.deny = 'manufacture'");
  await assert.rejects(db.query("SELECT public.pos_manufacture_v2($1, 1, 0, '[]', '')", [SOAP]), /No permission to change stock/);
  await assert.rejects(db.query("SELECT public.pos_manufacture($1, 1, '')", [SOAP]), /No permission to change stock/);
  await db.exec("RESET test.deny");
  const can = async (f: string, role: string) => (await db.query<{ ok: boolean }>(`SELECT has_function_privilege('${role}', '${f}', 'EXECUTE') AS ok`)).rows[0]!.ok;
  for (const role of ["authenticated", "anon"]) {
    for (const f of ["pos_manufacture_v2_core(uuid,numeric,numeric,jsonb,text)", "pos_manufacture_core(uuid,numeric,text)", "pos_cancel_sale_core(uuid,text)", "pos_cancel_sale_core_inner(uuid,text)", "pos_lock_products(uuid,uuid[])", "pos_lock_recipe_rows(uuid,jsonb)"])
      assert.equal(await can(`public.${f}`, role), false, `${role} ${f}`);
  }
  assert.equal(await can("public.pos_manufacture_v2(uuid,numeric,numeric,jsonb,text)", "authenticated"), true);
  assert.equal(await can("public.pos_manufacture_v2(uuid,numeric,numeric,jsonb,text)", "anon"), false);
  // the batch product, every material and every batch product end up row-locked by the wrapper's first step
  await db.exec(`INSERT INTO public.products(id, workspace_id, name, stock) VALUES ('${SOAP2}', '${WS}', 'Soap 2', 0)`);
  const locked = await db.transaction(async (tx) => {
    await tx.query("SELECT public.pos_lock_recipe_rows($1, $2::jsonb)", [SOAP, JSON.stringify([{ product_id: SOAP2, qty: 1 }, { product_id: "junk" }])]);
    return (await tx.query<{ id: string; l: boolean }>("SELECT id, xmax::text = (txid_current() % 4294967296)::text AS l FROM public.products WHERE workspace_id = $1 ORDER BY id", [WS])).rows;
  });
  assert.deepEqual(locked.filter((r) => r.l).map((r) => r.id).sort(), [OIL, RICE, SOAP, SOAP2].sort());
  assert.deepEqual(locked.filter((r) => !r.l).map((r) => r.id), []);
  // every lock statement in the stock path sorts before it locks (the property that prevents opposite-order deadlocks)
  for (const f of ["0128_pos_negative_stock_enforcement.sql", "0130_pos_stock_lock_order.sql"]) {
    const m = sql(f);
    const stmts = m.match(/PERFORM 1 FROM [^;]*FOR UPDATE;/g) ?? [];
    assert.ok(stmts.length > 0);
    for (const st of stmts.filter((x) => /ANY\(/.test(x))) assert.match(st, /ORDER BY id FOR UPDATE/, st);
  }
});

test("19. invoice edit: products removed, added and kept are all handled; locks cover the old and the new invoice; a refused edit changes nothing", async () => {
  const { db, setNeg, bill, rpc, stock } = await setup();
  await setNeg(false);
  await db.exec(`UPDATE public.products SET stock = 10 WHERE id = '${RICE}'; UPDATE public.pos_store_stock SET qty = 10 WHERE product_id = '${RICE}'; UPDATE public.products SET stock = 3 WHERE id = '${SOAP}'; INSERT INTO public.pos_store_stock VALUES ('${WS}', '${MAIN}', '${SOAP}', 3) ON CONFLICT DO NOTHING`);
  const start = { [OIL]: 10, [RICE]: 10, [SOAP]: 3 };
  const first = await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 6 }, { product_id: RICE, qty: 4 }]));   // oil 4, rice 6
  // edit: Rice removed, Soap added, Oil kept but changed (6 -> 9)
  const second = await rpc("pos_save_sale", bill([{ product_id: SOAP, qty: 3 }, { product_id: OIL, qty: 9 }], { convert_from_id: first.id }));
  assert.deepEqual([await stock(OIL), await stock(RICE), await stock(SOAP)], [1, 10, 0]);
  await invariants(db, [OIL, RICE, SOAP], start);
  // refused edit (Oil would need 11 of the 10 available once the old 9 is given back): old invoice stays, nothing moves
  const before = [await stock(OIL), await stock(RICE), await stock(SOAP)];
  await assert.rejects(rpc("pos_save_sale", bill([{ product_id: OIL, qty: 11 }, { product_id: RICE, qty: 1 }], { convert_from_id: second.id })), /Insufficient stock: Oil/);
  assert.deepEqual([await stock(OIL), await stock(RICE), await stock(SOAP)], before);
  assert.equal((await db.query<{ status: string }>("SELECT status FROM public.pos_sales WHERE id = $1", [second.id])).rows[0]!.status, "completed");
  await invariants(db, [OIL, RICE, SOAP], start);
  // the pre-lock names the replaced invoice, its products and the new products (and an estimate locks nothing but the invoice it replaces)
  const probe = (p: unknown) => db.transaction(async (tx) => {
    await tx.query("SELECT public.pos_lock_stock_rows($1::jsonb)", [JSON.stringify(p)]);
    return (await tx.query<{ id: string }>("SELECT id FROM public.products WHERE workspace_id = $1 AND xmax::text = (txid_current() % 4294967296)::text", [WS])).rows.map((r) => r.id).sort();
  });
  assert.deepEqual(await probe(bill([{ product_id: RICE, qty: 1 }], { convert_from_id: second.id })), [OIL, RICE, SOAP].sort());   // old: soap+oil, new: rice
  assert.deepEqual(await probe({ doc_type: "quotation", items: [{ product_id: RICE, qty: 1 }] }), [], "an estimate takes no stock rows");
  const sales = await db.transaction(async (tx) => {
    await tx.query("SELECT public.pos_lock_stock_rows($1::jsonb)", [JSON.stringify(bill([{ product_id: RICE, qty: 1 }], { convert_from_id: second.id }))]);
    return (await tx.query<{ id: string }>("SELECT id FROM public.pos_sales WHERE xmax::text = (txid_current() % 4294967296)::text")).rows.map((r) => r.id);
  });
  assert.deepEqual(sales, [second.id], "the invoice row is locked first, as cancel does");
});

test("20. invoice edit racing a new sale, and bills with the products in opposite order: stock is spent once and never goes negative", async () => {
  const { db, setNeg, bill, rpc } = await setup();
  await setNeg(false);
  const orig = await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 6 }]));            // oil 4
  const start = { [OIL]: 10, [RICE]: 1, [SOAP]: 0, [SOAP2]: 0 };
  await db.exec(`INSERT INTO public.products(id, workspace_id, name, stock) VALUES ('${SOAP}', '${WS}', 'Soap', 0) ON CONFLICT DO NOTHING`);
  const attempt = (p: unknown) => rpc("pos_save_sale", p).then(() => "ok", (e) => String((e as Error).message));
  // edit 6 -> 8 and a fresh sale of 3 at the same moment: oil is 4 now, 10 after the edit gives back 6; 8 + 3 > 10, so exactly one fits
  const res = await Promise.all([attempt(bill([{ product_id: OIL, qty: 8 }], { convert_from_id: orig.id })), attempt(bill([{ product_id: OIL, qty: 3 }]))]);
  assert.equal(res.filter((r) => r === "ok").length >= 1, true, res.join(" | "));
  assert.ok(res.filter((r) => r !== "ok").every((r) => /Insufficient stock: Oil/.test(r)));
  await invariants(db, [OIL, RICE], { [OIL]: 10, [RICE]: 1 });
  // opposite product order, many at once
  await db.exec(`UPDATE public.pos_store_stock SET qty = 100; UPDATE public.products SET stock = 100; TRUNCATE public.stock_movements`);
  const many = await Promise.all(Array.from({ length: 24 }, (_, i) => attempt(bill(i % 2 ? [{ product_id: OIL, qty: 5 }, { product_id: RICE, qty: 5 }] : [{ product_id: RICE, qty: 5 }, { product_id: OIL, qty: 5 }]))));
  const okCount = many.filter((r) => r === "ok").length;
  assert.equal(okCount, 20, "100 / 5 = exactly 20 bills fit");
  await invariants(db, [OIL, RICE], { [OIL]: 100, [RICE]: 100 });
  void start;
});

test("21. offline replay: refused bill is untouched and retryable, the same client_ref never deducts twice, and a success clears the entry", async () => {
  const { db, setNeg, bill, rpc, stock } = await setup();
  await setNeg(false);
  const ref = "30000000-0000-0000-0000-0000000000aa";
  const queued = bill([{ product_id: OIL, qty: 8 }], { client_ref: ref });
  await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 5 }]));                              // the shop sold some meanwhile: oil 5
  for (let i = 0; i < 3; i++) await assert.rejects(rpc("pos_save_doc_v3", queued), /Insufficient stock: Oil \(available 5\)/);
  assert.equal(await stock(OIL), 5);
  assert.equal((await db.query("SELECT 1 FROM public.pos_sales WHERE client_ref = $1", [ref])).rows.length, 0, "no trace of the refused bill on the server");
  await rpc("pos_save_sale", bill([{ product_id: OIL, qty: 4 }], { doc_type: "return", ref_sale_id: null })); // stock is back: oil 9
  // five replays of the same bill at once (a retry timer plus a manual Sync): one invoice, one deduction
  const res = await Promise.allSettled(Array.from({ length: 5 }, () => rpc("pos_save_doc_v3", queued)));
  assert.equal(res.every((r) => r.status === "fulfilled"), true);
  assert.equal(new Set(res.map((r) => (r as PromiseFulfilledResult<{ id: string }>).value.id)).size, 1, "all five answers name the same invoice");
  assert.equal((await db.query("SELECT 1 FROM public.pos_sales WHERE client_ref = $1", [ref])).rows.length, 1);
  assert.equal(await stock(OIL), 1, "deducted once: 9 - 8");
  // the client side: the entry is only removed on success, only ever carries the latest message, and is never discarded automatically
  const q = read("./offline-queue.ts");
  const ok = q.slice(q.indexOf("await deps.send(rec"), q.indexOf("res.sent++;"));
  assert.match(ok, /await deps\.store\.remove\(rec\.id\)/, "only a confirmed answer removes exactly this record");
  assert.match(q, /await deps\.store\.patch\(rec\.id, \{ error: msg, errorKind: "rejected"/, "a refusal only records the message and the backoff, the entry stays");
  assert.equal((read("./offline-sync.ts").match(/removeOutboxItem\(/g) ?? []).length, 1, "defined once, never called inside the sync loop");
  assert.match(read("../components/offline-status.tsx"), /window\.confirm\(`Discard/);
  assert.match(read("../components/offline-status.tsx"), /Insufficient stock\/i\.test\(i\.error\)/);
  // wording the person sees
  assert.equal(friendlyDbError({ message: "Insufficient stock: Oil (available 5)" }, "Could not save."), "Insufficient stock: Oil (available 5)");
  assert.match(friendlyDbError({ message: "deadlock detected" }, "Could not save."), /Another bill or batch is using the same items/);
});

test("22. exempt movements are never refused; only sale and manufacturing consumption are guarded (store stock empty or already negative)", async () => {
  const { db, setNeg, stock } = await setup();
  await setNeg(false);
  await db.exec(`UPDATE public.pos_store_stock SET qty = 0 WHERE product_id = '${OIL}'; UPDATE public.products SET stock = 0 WHERE id = '${OIL}'`);
  const mv = (q: number, kind: string) => db.query("SELECT public.pos_move_stock($1, $2, $3, $4, NULL, 'test')", [WS, OIL, q, kind]).then(() => "ok", (e) => String((e as Error).message));
  // restoring / receiving stock
  for (const [q, k] of [[2, "sale_return"], [2, "purchase"], [1, "opening"], [1, "adjust_in"], [3, "manufacture_in"], [1, "cancel"]] as const) assert.equal(await mv(q, k), "ok", k);
  assert.equal(await stock(OIL), 10);
  // taking stock out by something other than a sale or a batch: allowed even beyond what is there (a correction, a return to the supplier, a cancelled return)
  for (const [q, k] of [[-4, "adjust_out"], [-4, "damage"], [-4, "purchase_return"], [-4, "cancel"], [-4, "transfer_out"]] as const) assert.equal(await mv(q, k), "ok", k);
  assert.equal(await stock(OIL), -10);
  // guarded kinds
  for (const k of ["sale", "manufacture_out"]) assert.match(await mv(-1, k), /Insufficient stock: Oil/, k);
  assert.equal(await stock(OIL), -10, "refused movements leave no trace");
  await db.exec(`UPDATE public.pos_store_stock SET qty = 5 WHERE product_id = '${OIL}'; UPDATE public.products SET stock = 5 WHERE id = '${OIL}'`);
  assert.equal(await mv(-5, "sale"), "ok");
  assert.match(await mv(-0.5, "manufacture_out"), /Insufficient stock/);
  await setNeg(true);
  assert.equal(await mv(-3, "sale"), "ok", "allowed when the setting is on");
});

test("23. caller inventory: every pos_move_stock call in the migrations uses a classified movement kind (a new kind must be classified here)", () => {
  const dir = new URL("../../drizzle/migrations/", import.meta.url);
  // kind -> [direction, enforced when negative stock is off]
  const KINDS: Record<string, [string, boolean]> = {
    sale: ["out", true], manufacture_out: ["out", true],
    sale_return: ["in", false], purchase: ["in", false], manufacture_in: ["in", false], opening: ["in", false], adjust_in: ["in", false],
    cancel: ["restores (a sale) or takes back (a return / purchase)", false], purchase_return: ["out", false], adjust_out: ["out", false], damage: ["out", false],
  };
  const seen = new Set<string>();
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql"))) {
    const text = readFileSync(new URL(f, dir), "utf8");
    for (const m of text.matchAll(/pos_move_stock\(([^;]*?)\);/g)) {
      if (/CREATE|_ws uuid/.test(m[1]!)) continue;
      for (const t of m[1]!.matchAll(/'([a-z]+(?:_[a-z]+)*)'/g)) if (!["x"].includes(t[1]!)) seen.add(t[1]!);
    }
  }
  const unknown = [...seen].filter((k) => !(k in KINDS) && !/^(purchase|bulk|update)$/.test(k));
  const notes = unknown.filter((k) => !["naya", "item"].includes(k));
  assert.deepEqual(notes.filter((k) => /_(out|in|return)$|^(sale|cancel|damage|adjust)/.test(k)), [], "unclassified stock-movement kind");
  // the guard in 0128 is exactly the 'out' kinds marked true above
  const guarded = Object.entries(KINDS).filter(([, v]) => v[1]).map(([k]) => k).sort();
  assert.deepEqual(guarded, ["manufacture_out", "sale"]);
  assert.match(sql("0128_pos_negative_stock_enforcement.sql"), /_kind IN \('sale', 'manufacture_out'\)/);
  // callers that must be exempt: stock restoration and corrections go through other kinds
  assert.match(sql("0022_pos_audit_hardening.sql"), /'cancel'/);
  assert.match(sql("0020_pos_roles_permissions_settings.sql"), /_kind NOT IN \('adjust_in','adjust_out','damage','opening'\)/);
});

test("24. 0129 / 0130 are additive, ordered after 0128, and keep the original functions behind the wrappers", () => {
  const fix = sql("0129_pos_manufacture_v2_unit_ambiguity_fix.sql");
  const lock = sql("0130_pos_stock_lock_order.sql");
  for (const m of [fix, lock]) assert.doesNotMatch(m, /\bDROP\s+(TABLE|FUNCTION|COLUMN)\b|\bDELETE\s+FROM\b|\bTRUNCATE\b|\bALTER\s+TABLE\b/i);
  assert.match(fix, /0116 must be applied before 0129/);
  assert.match(lock, /0128 must be applied before 0130/);
  assert.match(lock, /RENAME TO pos_cancel_sale_core_inner/);
  assert.match(lock, /RENAME TO pos_manufacture_v2_core/);
  assert.match(lock, /No permission to change stock/);
  const j = JSON.parse(read("../../drizzle/migrations/meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  const tags = j.entries.map((e) => e.tag);
  assert.ok(tags.indexOf("0128_pos_negative_stock_enforcement") < tags.indexOf("0129_pos_manufacture_v2_unit_ambiguity_fix"));
  assert.ok(tags.indexOf("0129_pos_manufacture_v2_unit_ambiguity_fix") < tags.indexOf("0130_pos_stock_lock_order"));
  const whens = j.entries.map((e) => e.when);
  assert.deepEqual([...whens].sort((a, b) => a - b), whens, "journal order is chronological");
});
