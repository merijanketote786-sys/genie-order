import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { friendlyDbError } from "./pos-errors";
import { normalizeName, resolveLineProducts, ProductMappingError } from "./product-mapping";
import { findByCode } from "./product-codes";

// H3: product mapping and stock-deduction bypass (migration 0131), on top of the H1 migrations 0128-0130. (Harness shared with the H1 tests.)
// H1 note: negative-stock enforcement (migration 0128). The real pos_move_stock (0032 -> 0128), the real manufacturing function (0116)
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
      CREATE TABLE public.products (id uuid PRIMARY KEY, workspace_id uuid NOT NULL, name text, normalized_name text GENERATED ALWAYS AS (lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))) STORED, scope text DEFAULT 'pos', unit text DEFAULT 'piece', stock numeric DEFAULT 0, purchase_price numeric DEFAULT 0, is_active boolean DEFAULT true);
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
    // stand-ins for the live purchase / unlinked-return saves (0114 / 0125): they keep the old "unknown product becomes NULL" behaviour
    await db.exec(`
      CREATE FUNCTION public.pos_save_purchase(_p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f$
      DECLARE ws uuid := public.current_workspace(); it jsonb; prod uuid; sign int := CASE WHEN _p->>'doc_type' = 'purchase_return' THEN -1 ELSE 1 END; BEGIN
        FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
          prod := nullif(it->>'product_id','')::uuid;
          IF prod IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.products x WHERE x.id = prod AND x.workspace_id = ws) THEN prod := NULL; END IF;
          PERFORM public.pos_move_stock(ws, prod, sign * (it->>'qty')::numeric, CASE WHEN sign = 1 THEN 'purchase' ELSE 'purchase_return' END, NULL, 'P');
        END LOOP; RETURN jsonb_build_object('ok', true); END $f$;
      GRANT EXECUTE ON FUNCTION public.pos_save_purchase(jsonb) TO authenticated;
      CREATE FUNCTION public.pos_save_unlinked_return(_p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f$
      DECLARE ws uuid := public.current_workspace(); it jsonb; prod uuid; BEGIN
        FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
          prod := nullif(it->>'product_id','')::uuid;
          IF prod IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.products x WHERE x.id = prod AND x.workspace_id = ws) THEN prod := NULL; END IF;
          PERFORM public.pos_move_stock(ws, prod, (it->>'stock_qty')::numeric, 'sale_return', NULL, 'R');
        END LOOP; RETURN jsonb_build_object('ok', true); END $f$;
      GRANT EXECUTE ON FUNCTION public.pos_save_unlinked_return(jsonb) TO authenticated;
    `);
    await db.exec(sql("0131_pos_product_mapping_guard.sql"));
    await db.exec(sql("0132_pos_explicit_custom_lines.sql"));
  }
  const db = shared;
  await db.exec(`TRUNCATE public.pos_store_stock, public.stock_movements, public.pos_sales, public.pos_sale_items, public.products, public.pos_recipes, public.audit_log, public.pos_settings;
    RESET test.store; RESET test.deny; SET test.uid = '${CASHIER}';
    INSERT INTO public.products(id, workspace_id, name, stock, purchase_price) VALUES
      ('${OIL}', '${WS}', 'Oil', 10, 100), ('${RICE}', '${WS}', 'Rice', 1, 50), ('${SOAP}', '${WS}', 'Soap', 0, 0), ('${FOREIGN}', '${OTHER_WS}', 'Foreign', 5, 1);
    INSERT INTO public.pos_store_stock VALUES ('${WS}', '${MAIN}', '${OIL}', 10), ('${WS}', '${MAIN}', '${RICE}', 1), ('${OTHER_WS}', '${MAIN}', '${FOREIGN}', 5);`);
  const setNeg = (allow: boolean | null, track = true) => db.query(`INSERT INTO public.pos_settings VALUES ('${WS}', $1) ON CONFLICT (workspace_id) DO UPDATE SET config = EXCLUDED.config`,
    [JSON.stringify({ inventory: { trackStock: track, ...(allow === null ? {} : { allowNegativeStock: allow }) } })]);
  const bill = (items: { product_id: string | null; qty: number; stock_qty?: number; name?: string }[], extra: Record<string, unknown> = {}) =>
    ({ doc_type: "sale", items: items.map((i) => ({ name: "zz custom", ...i, stock_qty: i.stock_qty ?? i.qty })), ...extra });
  const rpc = async (fn: string, p: unknown) => (await db.query<{ r: Record<string, unknown> }>(`SELECT public.${fn}($1::jsonb) AS r`, [JSON.stringify(p)])).rows[0]!.r;
  const stock = async (p: string, store = MAIN) => Number((await db.query<{ q: string }>(`SELECT coalesce((SELECT qty FROM public.pos_store_stock WHERE store_id = $1 AND product_id = $2), 0) AS q`, [store, p])).rows[0]!.q);
  const total = async (p: string) => Number((await db.query<{ s: string }>(`SELECT stock AS s FROM public.products WHERE id = $1`, [p])).rows[0]!.s);
  const counts = async () => ({ sales: (await db.query("SELECT 1 FROM public.pos_sales")).rows.length, moves: (await db.query("SELECT 1 FROM public.stock_movements")).rows.length });
  return { db, setNeg, bill, rpc, stock, total, counts };
}
const INSUFFICIENT = /Insufficient stock: Oil \(available \d+/;
const GHOST = "10000000-0000-0000-0000-0000000000ee";   // a well-formed id that is no product anywhere
const REF = "30000000-0000-0000-0000-000000000001";
const refused = (re: RegExp) => (e: unknown) => re.test(String((e as Error).message));
const line = (product_id: string | null, qty: number, name: string, stock_qty?: number, custom?: unknown) => ({ product_id, qty, name, stock_qty, ...(custom === undefined ? {} : { custom }) });

// ------------------------------------------------------------------ database (0131 on top of 0128-0130)
test("M1. a valid product id is saved and takes its stock out of the request's store", async () => {
  const { bill, rpc, stock, total } = await setup();
  const r = await rpc("pos_save_sale", bill([line(OIL, 3, "Oil")]));
  assert.ok(r.id);
  assert.deepEqual([await stock(OIL), await total(OIL)], [7, 7]);
});

test("M2. a product id that does not exist is refused (it used to become a typed line with no stock movement)", async () => {
  const { bill, rpc, stock, counts } = await setup();
  await assert.rejects(rpc("pos_save_sale", bill([line(GHOST, 2, "Oil")])), refused(/Product not found in this business: Oil/));
  assert.equal(await stock(OIL), 10);
  assert.deepEqual(await counts(), { sales: 0, moves: 0 });
});

test("M3. a null / empty product id for an item that IS in the product list is refused, however the name is spelled", async () => {
  const { bill, rpc, stock, counts } = await setup();
  for (const [id, name] of [[null, "Oil"], ["", "Oil"], [null, "  oil "], [null, "OIL"], [null, "Rice  "]] as const) {
    await assert.rejects(rpc("pos_save_sale", bill([line(id as string | null, 1, name)])), refused(/in your product list but was sent without its product reference/), `${id}/${name}`);
  }
  assert.equal(await stock(OIL), 10);
  assert.deepEqual(await counts(), { sales: 0, moves: 0 });
});

test("M4. a product of another business is refused and never touched", async () => {
  const { bill, rpc, db, counts } = await setup();
  await assert.rejects(rpc("pos_save_sale", bill([line(FOREIGN, 1, "Foreign")])), refused(/Product not found in this business: Foreign/));
  assert.equal(Number((await db.query<{ s: string }>("SELECT stock AS s FROM public.products WHERE id = $1", [FOREIGN])).rows[0]!.s), 5);
  assert.deepEqual(await counts(), { sales: 0, moves: 0 });
});

test("M5. an explicit custom line (not in the product list) is saved with no stock movement; a malformed id is refused", async () => {
  const { bill, rpc, counts } = await setup();
  const r = await rpc("pos_save_sale", bill([line(null, 1, "Gift wrapping", 1, true)]));
  assert.ok(r.id);
  assert.deepEqual(await counts(), { sales: 1, moves: 0 });
  await assert.rejects(rpc("pos_save_sale", bill([line("not-a-uuid", 1, "Oil")])), refused(/Invalid product reference for Oil/));
});

test("M6. stock tracking turned off: products still validate, nothing moves, custom lines still work", async () => {
  const { setNeg, bill, rpc, stock, counts } = await setup();
  await setNeg(null, false);
  assert.ok((await rpc("pos_save_sale", bill([line(OIL, 4, "Oil"), line(null, 1, "Service charge", 1, true)]))).id);
  assert.equal(await stock(OIL), 10);
  assert.equal((await counts()).moves, 0);
  await assert.rejects(rpc("pos_save_sale", bill([line(GHOST, 1, "Oil")])), refused(/Product not found/));
  await assert.rejects(rpc("pos_save_sale", bill([line(null, 1, "Oil")])), refused(/without its product reference/));
});

test("M7. the same product on several lines, pack quantities and a free quantity are all deducted exactly (stock_qty is what leaves)", async () => {
  const { bill, rpc, stock, total } = await setup();
  await rpc("pos_save_sale", bill([line(OIL, 1, "Oil", 1), line(OIL, 2, "Oil", 0.5), line(OIL, 1, "Oil", 3)]));   // 1 + 0.5 + 3 (3 = 1 sold + 2 free)
  assert.deepEqual([await stock(OIL), await total(OIL)], [5.5, 5.5]);
  await assert.rejects(rpc("pos_save_sale", bill([line(OIL, 1, "Oil", 1), line(GHOST, 1, "Oil", 1)])), refused(/Product not found/));   // one bad line refuses the whole bill
  assert.equal(await stock(OIL), 5.5);
});

test("M8. Standard POS and Quick POS (both pos_save_doc_v3 / pos_save_sale) and a direct RPC call are judged identically", async () => {
  const { bill, rpc, stock } = await setup();
  await rpc("pos_save_doc_v3", bill([line(OIL, 1, "Oil")]));
  await rpc("pos_save_sale", bill([line(OIL, 1, "Oil")]));
  assert.equal(await stock(OIL), 8);
  for (const fn of ["pos_save_doc_v3", "pos_save_sale"]) {
    await assert.rejects(rpc(fn, bill([line(null, 1, "Oil")])), refused(/without its product reference/));
    await assert.rejects(rpc(fn, bill([line(GHOST, 1, "Oil")])), refused(/Product not found/));
  }
  assert.equal(await stock(OIL), 8);
});

test("M9. offline replay: a queued bill built without product ids is refused exactly like a live one, stays retryable, and a corrected replay deducts once", async () => {
  const { bill, rpc, stock, counts } = await setup();
  const ref = "40000000-0000-0000-0000-000000000001";
  const queued = bill([line(null, 2, "Oil")], { client_ref: ref });
  await assert.rejects(rpc("pos_save_doc_v3", queued), refused(/without its product reference/));
  assert.deepEqual(await counts(), { sales: 0, moves: 0 });            // nothing half-saved: the entry can be retried
  const fixed = bill([line(OIL, 2, "Oil")], { client_ref: ref });
  assert.ok((await rpc("pos_save_doc_v3", fixed)).id);
  assert.equal(await stock(OIL), 8);
  assert.equal((await rpc("pos_save_doc_v3", fixed)).duplicate, true);   // a replay of a saved bill is answered, never deducted twice
  assert.equal((await rpc("pos_save_doc_v3", queued)).duplicate, true);
  assert.equal(await stock(OIL), 8);
});

test("M10. sales returns: mapped lines restore stock; unmapped catalog items are refused; a typed line of the original bill may be returned as typed", async () => {
  const { db, bill, rpc, stock } = await setup();
  await rpc("pos_save_sale", bill([line(OIL, 4, "Oil")]));
  assert.equal(await stock(OIL), 6);
  const sale = (await db.query<{ id: string }>("SELECT id FROM public.pos_sales LIMIT 1")).rows[0]!.id;
  const ret = (items: ReturnType<typeof line>[]) => bill(items, { doc_type: "return", ref_sale_id: sale });
  await rpc("pos_save_sale", ret([line(OIL, 1, "Oil")]));
  assert.equal(await stock(OIL), 7);
  await assert.rejects(rpc("pos_save_sale", ret([line(null, 1, "Oil")])), refused(/without its product reference/));
  await assert.rejects(rpc("pos_save_sale", ret([line(GHOST, 1, "Oil")])), refused(/Product not found/));
  // an old bill saved before this fix, with a typed line that is really a catalog item
  await db.query("INSERT INTO public.pos_sales(id, workspace_id, doc_type, doc_number) VALUES ($1, $2, 'sale', 'OLD-1')", [REF, WS]);
  await db.query("INSERT INTO public.pos_sale_items(sale_id, workspace_id, product_id, name, qty, stock_qty) VALUES ($1, $2, NULL, 'Rice', 1, 1)", [REF, WS]);
  await rpc("pos_save_sale", bill([line(null, 1, "Rice")], { doc_type: "return", ref_sale_id: REF }));
  await assert.rejects(rpc("pos_save_sale", bill([line(null, 1, "Oil")], { doc_type: "return", ref_sale_id: REF })), refused(/without its product reference/));
});

test("M11. cancellation and invoice edit keep their stock rules (stock goes back; the edit is judged with the new mapping)", async () => {
  const { bill, rpc, stock, db } = await setup();
  const r = await rpc("pos_save_sale", bill([line(OIL, 4, "Oil")]));
  assert.equal(await stock(OIL), 6);
  await db.query("SELECT public.pos_cancel_sale_core($1, 'x')", [r.id]);
  assert.equal(await stock(OIL), 10);
  const a = await rpc("pos_save_sale", bill([line(OIL, 4, "Oil")]));
  await assert.rejects(rpc("pos_save_doc_v3", bill([line(null, 4, "Oil")], { convert_from_id: a.id })), refused(/without its product reference/));
  assert.equal(await stock(OIL), 6);                                   // the refused edit left the original bill untouched
  await rpc("pos_save_doc_v3", bill([line(OIL, 2, "Oil")], { convert_from_id: a.id }));
  assert.equal(await stock(OIL), 8);
});

test("M12. unlinked returns and purchases use the same rule; purchase returns too", async () => {
  const { bill, rpc, stock } = await setup();
  const doc = (items: ReturnType<typeof line>[], extra: Record<string, unknown> = {}) => ({ items: items.map((i) => ({ ...i, stock_qty: i.qty })), ...extra });
  await rpc("pos_save_purchase", doc([line(OIL, 5, "Oil")], { doc_type: "purchase" }));
  assert.equal(await stock(OIL), 15);
  await rpc("pos_save_purchase", doc([line(OIL, 2, "Oil")], { doc_type: "purchase_return" }));
  assert.equal(await stock(OIL), 13);
  for (const fn of ["pos_save_purchase", "pos_save_unlinked_return"]) {
    await assert.rejects(rpc(fn, doc([line(GHOST, 1, "Oil")], { doc_type: "purchase" })), refused(/Product not found in this business/), fn);
    await assert.rejects(rpc(fn, doc([line(null, 1, "Oil")], { doc_type: "purchase" })), refused(/without its product reference/), fn);
    await assert.rejects(rpc(fn, doc([line(FOREIGN, 1, "Foreign")], { doc_type: "purchase" })), refused(/Product not found in this business/), fn);
    assert.ok((await rpc(fn, doc([line(null, 1, "Packing tape", 1, true)], { doc_type: "purchase" }))).ok, `${fn}: an explicit custom line still works`);
    await assert.rejects(rpc(fn, doc([line(null, 1, "Packing tape")], { doc_type: "purchase" })), refused(/not marked as a custom line/), `${fn}: no designation, no custom line`);
  }
  assert.equal(await stock(OIL), 13);
  assert.ok((await rpc("pos_save_unlinked_return", doc([line(RICE, 1, "Rice")]))).ok);
  assert.equal(await stock(RICE), 2);
  void bill;
});

test("M13. pos_move_stock itself no longer skips a sale / return / purchase / manufacturing movement for a product that is not the firm's; cancellations still do", async () => {
  const { db, stock } = await setup();
  await assert.rejects(db.query("SELECT public.pos_move_stock($1, $2, -1, 'sale', NULL, 'x')", [WS, GHOST]), /Product not found in this business - stock was not changed/);
  await assert.rejects(db.query("SELECT public.pos_move_stock($1, $2, -1, 'sale', NULL, 'x')", [WS, FOREIGN]), /stock was not changed/);
  await assert.rejects(db.query("SELECT public.pos_move_stock($1, $2, 1, 'manufacture_in', NULL, 'x')", [WS, GHOST]), /stock was not changed/);
  await db.query("SELECT public.pos_move_stock($1, $2, 1, 'cancel', NULL, 'x')", [WS, GHOST]);   // unchanged
  await db.query("SELECT public.pos_move_stock($1, NULL, -1, 'sale', NULL, 'x')", [WS]);        // a typed line (NULL) is a no-op, as before
  assert.equal(await stock(OIL), 10);
  assert.equal((await db.query("SELECT has_function_privilege('authenticated', 'public.pos_move_stock(uuid,uuid,numeric,text,uuid,text)', 'EXECUTE') AS b")).rows[0]!["b" as never], false);
});

test("M14. manufacturing stock movements keep working (materials consumed, product made) and a missing material is still refused", async () => {
  const { db, stock } = await setup();
  await db.query("INSERT INTO public.pos_recipes(workspace_id, product_id, output_qty, materials) VALUES ($1, $2, 1, $3::jsonb)", [WS, SOAP, JSON.stringify([{ product_id: OIL, qty: 2 }])]);
  await db.query("SELECT public.pos_manufacture_v2($1, 2, 0, '[]', '')", [SOAP]);
  assert.equal(await stock(OIL), 6);
  assert.equal(await stock(SOAP), 2);
  await db.query("UPDATE public.pos_recipes SET materials = $1::jsonb", [JSON.stringify([{ product_id: GHOST, qty: 1 }])]);
  await assert.rejects(db.query("SELECT public.pos_manufacture_v2($1, 1, 0, '[]', '')", [SOAP]), /raw material no longer exists/);
  assert.equal(await stock(SOAP), 2);
});

test("M15. the new functions are not client-callable, the wrapped ones still are, and a duplicate product name cannot exist in the database", async () => {
  const { db } = await setup();
  const can = async (sig: string, role: string) => (await db.query<{ b: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS b", [role, sig])).rows[0]!.b;
  for (const f of ["pos_check_line_products(jsonb,text)", "pos_save_purchase_h3_inner(jsonb)", "pos_save_unlinked_return_h3_inner(jsonb)", "pos_move_stock_h3_inner(uuid,uuid,numeric,text,uuid,text)", "pos_check_sale_payload(jsonb)"]) {
    assert.equal(await can(`public.${f}`, "authenticated"), false, f);
  }
  for (const f of ["pos_save_purchase(jsonb)", "pos_save_unlinked_return(jsonb)", "pos_save_sale(jsonb)", "pos_save_doc_v3(jsonb)"]) {
    assert.equal(await can(`public.${f}`, "authenticated"), true, f);
    if (f.startsWith("pos_save_purchase") || f.startsWith("pos_save_unlinked")) assert.equal(await can(`public.${f}`, "anon"), false, f);   // revoked by 0131 itself
  }
  // the live database has this unique index (0024); a normalized name therefore matches at most one product per firm and scope
  assert.match(sql("0024_products_pos_scope.sql"), /UNIQUE INDEX IF NOT EXISTS products_ws_norm_scope_key ON public\.products \(workspace_id, normalized_name, scope\)/);
});

test("M16. 0131 is additive, ordered after 0130, journaled once, changes no table and leaves 0128-0130 as they were", () => {
  const m = sql("0131_pos_product_mapping_guard.sql");
  assert.doesNotMatch(m, /\b(CREATE|ALTER|DROP)\s+TABLE\b|\bDROP\s+(FUNCTION|COLUMN|INDEX)\b|\bDELETE\s+FROM\b|\bTRUNCATE\b|\bUPDATE\s+public\./i);
  assert.match(m, /0128 must be applied before 0131/);
  assert.match(m, /RENAME TO pos_save_purchase_h3_inner/);
  assert.match(m, /RENAME TO pos_save_unlinked_return_h3_inner/);
  assert.match(m, /RENAME TO pos_move_stock_h3_inner/);
  assert.equal([...m.matchAll(/SECURITY DEFINER SET search_path TO 'public'/g)].length, 5);
  const j = JSON.parse(readFileSync(new URL("../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8")) as { entries: { idx: number; tag: string; when: number }[] };
  const tags = j.entries.map((e) => e.tag);
  assert.equal(tags.filter((t) => t === "0131_pos_product_mapping_guard").length, 1);
  assert.equal(tags.indexOf("0131_pos_product_mapping_guard"), tags.indexOf("0130_pos_stock_lock_order") + 1);
  const a = j.entries.find((e) => e.tag === "0130_pos_stock_lock_order")!, b = j.entries.find((e) => e.tag === "0131_pos_product_mapping_guard")!;
  assert.ok(b.when > a.when && b.idx === a.idx + 1);
});

// ------------------------------------------------------------------ application (pure rules and wiring)
test("A1. name matching ignores case and spacing, keeps an id the line already has, and leaves unknown names as typed lines", () => {
  const cat = [{ id: "p1", name: "Olive Oil", normalized_name: "olive oil" }, { id: "p2", name: "Rice" }];
  assert.equal(normalizeName("  Olive   OIL "), "olive oil");
  assert.deepEqual(resolveLineProducts([{ name: " olive  oil" }, { name: "RICE" }, { name: "Gift" }, { name: "Gift", custom: true }, { name: "Rice", productId: "p9" }, { name: "Rice", custom: true }], cat).map((r) => [r.id, r.custom]),
    [["p1", false], ["p2", false], [null, false], [null, true], ["p9", false], ["p2", false]]);   // unknown name is NOT custom unless said; a catalog name can not be labelled custom
});

test("A2. two different products for one name are refused, never guessed; the same product twice is fine", () => {
  assert.throws(() => resolveLineProducts([{ name: "Oil" }], [{ id: "a", name: "Oil" }, { id: "b", name: "oil" }]), ProductMappingError);
  assert.deepEqual(resolveLineProducts([{ name: "Oil" }, { name: "Oil" }], [{ id: "a", name: "Oil" }]).map((r) => r.id), ["a", "a"]);
});

test("A3. when an invoice is re-saved, its own saved lines decide the product (even if the item was renamed since); ambiguity falls back to the catalog", () => {
  assert.deepEqual(resolveLineProducts([{ name: "Old Name" }], [], [{ name: "old name", product_id: "p1" }]).map((r) => r.id), ["p1"]);
  assert.deepEqual(resolveLineProducts([{ name: "Oil" }], [{ id: "c", name: "Oil" }], [{ name: "Oil", product_id: "a" }, { name: "Oil", product_id: "b" }]).map((r) => r.id), ["c"]);
});

test("A4. barcode / item code lookup: a valid code finds its product, a code shared by two products finds none (never the first)", () => {
  const list = [{ name: "A", sku: "111", barcode: "111" }, { name: "B", sku: "B1", barcode: "222" }, { name: "C", sku: "C1", barcode: "222" }];
  assert.equal(findByCode(list, " 111 ")?.name, "A");
  assert.equal(findByCode(list, "b1")?.name, "B");
  assert.equal(findByCode(list, "222"), undefined);
  assert.equal(findByCode(list, "999"), undefined);
});

test("A5. wiring: the server no longer maps bill lines by exact name or turns a miss into null; Standard POS, Quick POS and the product list carry ids; the replay uses the same server function", () => {
  const fn = readFileSync(new URL("./pos.functions.ts", import.meta.url), "utf8");
  assert.doesNotMatch(fn, /idOf\.get\(i\.name\) \?\? null/);
  assert.doesNotMatch(fn, /\.in\("name", names\)/);
  assert.match(fn, /resolveLineProducts\(/);
  assert.match(fn, /productId: z\.string\(\)\.uuid\(\)\.optional\(\)/);
  assert.match(readFileSync(new URL("../routes/_authenticated/pos.tsx", import.meta.url), "utf8"), /\.\.\.\(l\.productId \? \{ productId: l\.productId \} : \{\}\)/);
  assert.match(readFileSync(new URL("../routes/_authenticated/pos.tsx", import.meta.url), "utf8"), /\.\.\.\(p\.id \? \{ productId: p\.id \} : \{\}\)/);
  const q = readFileSync(new URL("./quick-pos.ts", import.meta.url), "utf8");
  assert.match(q, /\.\.\.\(p\.id \? \{ productId: p\.id \} : \{\}\)/);
  assert.match(q, /\.\.\.\(l\.productId \? \{ productId: l\.productId \} : \{\}\)/);
  assert.match(readFileSync(new URL("./products.functions.ts", import.meta.url), "utf8"), /"id, name, unit, sale_price/);
  assert.match(readFileSync(new URL("./offline-sync.ts", import.meta.url), "utf8"), /posDoc: savePosDoc/);   // replay = the same server function and so the same database checks
});

// ------------------------------------------------------------------ H3 final gap: custom lines must be explicit (migration 0132)
const NOT_CUSTOM = /not a product in your list and is not marked as a custom line/;

test("C1. a typo of a real product name, sent without an id, is refused (the original bypass) - nothing saved, nothing moved", async () => {
  const { bill, rpc, stock, counts } = await setup();
  for (const name of ["Olve Oil", "Oil1", "Ricce", "oi l"]) {
    await assert.rejects(rpc("pos_save_sale", bill([line(null, 1, name)])), refused(NOT_CUSTOM), name);
    await assert.rejects(rpc("pos_save_doc_v3", bill([line("", 1, name)])), refused(NOT_CUSTOM), name);
  }
  assert.equal(await stock(OIL), 10);
  assert.deepEqual(await counts(), { sales: 0, moves: 0 });
});

test("C2. an unknown name with no custom designation is refused; only the JSON boolean true designates a custom line", async () => {
  const { bill, rpc, counts } = await setup();
  await assert.rejects(rpc("pos_save_sale", bill([line(null, 1, "Delivery help")])), refused(NOT_CUSTOM));
  for (const bad of [false, "true", 1, "yes", null]) {
    await assert.rejects(rpc("pos_save_sale", bill([line(null, 1, "Delivery help", 1, bad)])), refused(NOT_CUSTOM), String(bad));
  }
  assert.equal((await counts()).sales, 0);
  assert.ok((await rpc("pos_save_sale", bill([line(null, 1, "Delivery help", 1, true)]))).id);
});

test("C3. an explicit custom line cannot be used to hide a catalog item, and cannot carry a product id", async () => {
  const { bill, rpc, stock } = await setup();
  await assert.rejects(rpc("pos_save_sale", bill([line(null, 1, "Oil", 1, true)])), refused(/without its product reference/));
  await assert.rejects(rpc("pos_save_sale", bill([line(null, 1, " RICE ", 1, true)])), refused(/without its product reference/));
  await assert.rejects(rpc("pos_save_sale", bill([line(OIL, 1, "Oil", 1, true)])), refused(/cannot be both a catalog product and a custom line/));
  assert.equal(await stock(OIL), 10);
});

test("C4. a catalog line with the right id and a custom line together: the product is deducted, the custom line moves nothing", async () => {
  const { bill, rpc, stock, counts } = await setup();
  await rpc("pos_save_sale", bill([line(OIL, 2, "Oil"), line(null, 1, "Installation", 1, true)]));
  assert.equal(await stock(OIL), 8);
  assert.deepEqual(await counts(), { sales: 1, moves: 1 });
});

test("C5. invalid and foreign ids are still refused, also next to a valid custom line", async () => {
  const { bill, rpc, counts } = await setup();
  await assert.rejects(rpc("pos_save_sale", bill([line(GHOST, 1, "Oil"), line(null, 1, "Installation", 1, true)])), refused(/Product not found/));
  await assert.rejects(rpc("pos_save_sale", bill([line(FOREIGN, 1, "Foreign")])), refused(/Product not found/));
  assert.deepEqual(await counts(), { sales: 0, moves: 0 });
});

test("C6. offline replay: a queued bill with catalog + custom lines replays like a live one; an old queued record with a missing id and a typo is refused whole and stays retryable", async () => {
  const { bill, rpc, stock, counts } = await setup();
  const ok = bill([line(OIL, 1, "Oil"), line(null, 1, "Gift wrap", 1, true)], { client_ref: "50000000-0000-0000-0000-000000000001" });
  assert.ok((await rpc("pos_save_doc_v3", ok)).id);
  assert.equal((await rpc("pos_save_doc_v3", ok)).duplicate, true);
  assert.equal(await stock(OIL), 9);
  const old = bill([line(null, 1, "Olive Oyl")], { client_ref: "50000000-0000-0000-0000-000000000002" });   // queued before ids existed, name misspelled
  await assert.rejects(rpc("pos_save_doc_v3", old), refused(NOT_CUSTOM));
  assert.equal((await counts()).sales, 1);
  assert.equal(await stock(OIL), 9);
});

test("C7. returns: a no-product line copied from the original bill still returns; a new no-product line does not; mapped returns are unaffected", async () => {
  const { db, bill, rpc, stock } = await setup();
  await db.query("INSERT INTO public.pos_sales(id, workspace_id, doc_type, doc_number) VALUES ($1, $2, 'sale', 'OLD-2')", [REF, WS]);
  await db.query("INSERT INTO public.pos_sale_items(sale_id, workspace_id, product_id, name, qty, stock_qty) VALUES ($1, $2, NULL, 'Old service', 1, 1), ($1, $2, NULL, 'Rice', 1, 1)", [REF, WS]);
  const ret = (items: ReturnType<typeof line>[]) => bill(items, { doc_type: "return", ref_sale_id: REF });
  assert.ok((await rpc("pos_save_sale", ret([line(null, 1, "Old service")]))).id);              // saved as custom before; copying it is allowed
  assert.ok((await rpc("pos_save_sale", ret([line(null, 1, "Rice")]))).id);                     // old catalog-named no-product line (pre-fix data)
  await assert.rejects(rpc("pos_save_sale", ret([line(null, 1, "Brand new typo")])), refused(NOT_CUSTOM));
  assert.ok((await rpc("pos_save_sale", ret([line(OIL, 1, "Oil")]))).id);
  assert.equal(await stock(OIL), 11);
});

test("C8. invoice edit: lines copied from the saved invoice keep working; a new typo or a typo carried in through an estimate is refused", async () => {
  const { db, bill, rpc, stock } = await setup();
  // a saved invoice from before the fix: one mapped line, one no-product line
  const a = await rpc("pos_save_sale", bill([line(OIL, 2, "Oil")]));
  await db.query("INSERT INTO public.pos_sale_items(sale_id, workspace_id, product_id, name, qty, stock_qty) VALUES ($1, $2, NULL, 'Legacy service', 1, 1)", [a.id, WS]);
  assert.ok((await rpc("pos_save_doc_v3", bill([line(OIL, 2, "Oil"), line(null, 1, "Legacy service")], { convert_from_id: a.id }))).id);
  assert.equal(await stock(OIL), 8);
  const b = (await db.query<{ id: string }>("SELECT id FROM public.pos_sales WHERE status = 'completed' AND doc_type = 'sale' AND doc_number NOT LIKE '%old%' LIMIT 1")).rows[0]!.id;
  await assert.rejects(rpc("pos_save_doc_v3", bill([line(OIL, 2, "Oil"), line(null, 1, "Olve Oil")], { convert_from_id: b })), refused(NOT_CUSTOM));
  assert.equal(await stock(OIL), 8);                                                              // the refused edit did not touch the original
  // an estimate (not stock-moving, not checked on save) with a typo line is saved, but can not become an invoice with that line
  await db.query("INSERT INTO public.pos_sales(id, workspace_id, doc_type, status, doc_number) VALUES ($1, $2, 'quotation', 'completed', 'QT-1')", [REF, WS]);
  await db.query("INSERT INTO public.pos_sale_items(sale_id, workspace_id, product_id, name, qty, stock_qty) VALUES ($1, $2, NULL, 'Olve Oil', 1, 1)", [REF, WS]);
  await assert.rejects(rpc("pos_save_doc_v3", bill([line(null, 1, "Olve Oil")], { convert_from_id: REF })), refused(NOT_CUSTOM));
});

test("C9. purchases and unlinked returns need the explicit designation too; held bills and estimates are judged when they become a sale", async () => {
  const { bill, rpc } = await setup();
  const doc = (items: ReturnType<typeof line>[], extra: Record<string, unknown> = {}) => ({ items: items.map((i) => ({ ...i, stock_qty: i.qty })), ...extra });
  for (const fn of ["pos_save_purchase", "pos_save_unlinked_return"]) {
    await assert.rejects(rpc(fn, doc([line(null, 1, "Olve Oil")], { doc_type: "purchase" })), refused(NOT_CUSTOM), fn);
    assert.ok((await rpc(fn, doc([line(null, 1, "Freight", 1, true)], { doc_type: "purchase" }))).ok, fn);
  }
  assert.ok((await rpc("pos_save_sale", bill([line(null, 1, "Olve Oil")], { doc_type: "held" }))).id);
  await assert.rejects(rpc("pos_save_sale", bill([line(null, 1, "Olve Oil")], { doc_type: "sale" })), refused(NOT_CUSTOM));
});

test("C10. 0132 is additive, needs 0131, replaces only the check function, and is journaled right after 0131", () => {
  const m = sql("0132_pos_explicit_custom_lines.sql");
  assert.doesNotMatch(m, /\b(CREATE|ALTER|DROP)\s+TABLE\b|\bDROP\b|\bDELETE\s+FROM\b|\bTRUNCATE\b|\bUPDATE\s+public\.|RENAME TO/i);
  assert.match(m, /0131 must be applied before 0132/);
  assert.equal([...m.matchAll(/CREATE OR REPLACE FUNCTION/g)].length, 1);
  assert.match(m, /REVOKE ALL ON FUNCTION public\.pos_check_line_products\(jsonb, text\) FROM PUBLIC, anon, authenticated/);
  const j = JSON.parse(readFileSync(new URL("../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8")) as { entries: { idx: number; tag: string; when: number }[] };
  const tags = j.entries.map((e) => e.tag);
  assert.equal(tags.indexOf("0132_pos_explicit_custom_lines"), tags.indexOf("0131_pos_product_mapping_guard") + 1);
  assert.ok(j.entries[j.entries.length - 1]!.when > j.entries[j.entries.length - 2]!.when);
});

test("C11. wiring: the server function forwards an explicit custom flag only, purchases forward it too, and the save never turns a miss into a custom line", () => {
  const fn = readFileSync(new URL("./pos.functions.ts", import.meta.url), "utf8");
  assert.match(fn, /custom: z\.boolean\(\)\.optional\(\)/);
  assert.match(fn, /\.\.\.\(productIds\[n\]\?\.custom \? \{ custom: true \} : \{\}\)/);
  assert.match(readFileSync(new URL("./business.functions.ts", import.meta.url), "utf8"), /custom: z\.boolean\(\)\.optional\(\), name:/);
  assert.match(readFileSync(new URL("./product-mapping.ts", import.meta.url), "utf8"), /custom: i\.custom === true/);
});
