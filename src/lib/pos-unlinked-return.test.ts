import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const WS = "00000000-0000-0000-0000-0000000000aa";
const OTHER_WS = "00000000-0000-0000-0000-0000000000bb";
const CASHIER = "00000000-0000-0000-0000-000000000003";
const NO_RETURN = "00000000-0000-0000-0000-000000000004";
const OIL = "10000000-0000-0000-0000-000000000002"; // sale 200, custom sale price none
const SOAP = "10000000-0000-0000-0000-000000000001"; // sale 100, custom sale price 80 (current price = 80)
const FOREIGN = "10000000-0000-0000-0000-000000000009";
const CUST = "30000000-0000-0000-0000-000000000001";
const PIN = "1234";
const sql = (f: string) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), "utf8");

async function setup() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    CREATE TABLE public.profiles (id uuid PRIMARY KEY, workspace_id uuid NOT NULL);
    CREATE TABLE public.audit_log (workspace_id uuid, action text, entity text, entity_id uuid, details jsonb, created_by uuid);
    CREATE TABLE public.products (id uuid PRIMARY KEY, workspace_id uuid NOT NULL, name text, scope text NOT NULL DEFAULT 'pos', is_active boolean NOT NULL DEFAULT true, sale_price numeric, custom_sale_price numeric);
    CREATE TABLE public.customers (id uuid PRIMARY KEY, workspace_id uuid NOT NULL, is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE public.pos_sales (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, doc_type text NOT NULL, client_ref uuid, grand_total numeric, customer_id uuid, payload jsonb, created_by uuid);
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT workspace_id FROM public.profiles WHERE id = auth.uid() $$;
    CREATE FUNCTION public.is_active_team_member(_u uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = _u) $$;
    CREATE FUNCTION public.pos_can(_p text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() <> '${NO_RETURN}'::uuid $$;
    CREATE FUNCTION public.pos_verify_pin(_pin text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT _pin = '${PIN}' $$;
    -- Stand-in for the live function (0031 + 0102): same checks and the same server-side totals; it records the return.
    CREATE FUNCTION public.pos_save_unlinked_return(_p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
    DECLARE ws uuid := public.current_workspace(); it jsonb; pr record; total numeric := 0; sid uuid; cref uuid := nullif(_p->>'client_ref','')::uuid; ex record;
    BEGIN
      IF NOT public.pos_can('return_sale') THEN RAISE EXCEPTION 'Return permission required'; END IF;
      IF cref IS NOT NULL THEN SELECT id, grand_total INTO ex FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref;
        IF FOUND THEN RETURN jsonb_build_object('id', ex.id, 'duplicate', true, 'total', ex.grand_total); END IF; END IF;
      FOR it IN SELECT * FROM jsonb_array_elements(_p->'items') LOOP
        IF nullif(it->>'product_id','') IS NULL OR (it->>'qty')::numeric <= 0 OR (it->>'rate')::numeric < 0 THEN RAISE EXCEPTION 'Invalid return item'; END IF;
        SELECT id INTO pr FROM public.products WHERE id = (it->>'product_id')::uuid AND workspace_id = ws AND scope = 'pos' AND is_active;
        IF NOT FOUND THEN RAISE EXCEPTION 'Select an active POS product'; END IF;
        total := total + round((it->>'qty')::numeric * (it->>'rate')::numeric, 2);
      END LOOP;
      INSERT INTO public.pos_sales(workspace_id, doc_type, client_ref, grand_total, created_by, payload) VALUES (ws, 'return', cref, total, auth.uid(), _p - 'manager_pin') RETURNING id INTO sid;
      RETURN jsonb_build_object('id', sid, 'number', 'SR-1', 'total', total, 'saw_pin', _p ? 'manager_pin');
    END $$;
    GRANT EXECUTE ON FUNCTION public.pos_save_unlinked_return(jsonb) TO authenticated;
    INSERT INTO public.profiles VALUES ('${CASHIER}', '${WS}'), ('${NO_RETURN}', '${WS}');
    INSERT INTO public.products (id, workspace_id, name, sale_price, custom_sale_price) VALUES
      ('${OIL}', '${WS}', 'Oil', 200, NULL), ('${SOAP}', '${WS}', 'Soap', 100, 80), ('${FOREIGN}', '${OTHER_WS}', 'Foreign', 50, NULL);
    INSERT INTO public.customers VALUES ('${CUST}', '${WS}');
  `);
  await db.exec(sql("0124_pos_unlinked_return_price_guard.sql"));
  await db.exec(`SET test.uid = '${CASHIER}'`);
  const save = async (p: unknown) => (await db.query<{ r: Record<string, unknown> }>("SELECT public.pos_save_unlinked_return($1::jsonb) AS r", [JSON.stringify(p)])).rows[0]!.r;
  return { db, save };
}
const item = (product_id: string, rate: number, qty = 1, name = "x") => ({ product_id, name, unit: "piece", qty, rate });
const body = (items: unknown[], extra: Record<string, unknown> = {}) => ({ mode: "refund", method: "Cash", client_ref: crypto.randomUUID(), items, ...extra });
const rejects = (p: Promise<unknown>, re: RegExp) => assert.rejects(p, re);

test("a return at or below the current sale price needs no PIN (custom sale price is the current price)", async () => {
  const { db, save } = await setup();
  try {
    assert.equal((await save(body([item(OIL, 200, 2, "Oil")]))).total, 400, "at the current price");
    assert.equal((await save(body([item(OIL, 150, 1, "Oil")]))).total, 150, "below it");
    assert.equal((await save(body([item(SOAP, 80, 1, "Soap")]))).total, 80, "the current price is the custom sale price, not the base price");
    assert.equal((await save(body([item(OIL, 0, 1, "Oil")]))).total, 0 + 0, "a zero rate is not above the price");
    assert.equal((await db.query("SELECT 1 FROM public.audit_log WHERE action = 'return_rate_override'")).rows.length, 0, "nothing to approve, nothing recorded");
  } finally { await db.close(); }
});

test("above the current sale price needs a valid manager PIN, checked on the server", async () => {
  const { db, save } = await setup();
  try {
    await rejects(save(body([item(OIL, 250)])), /Refund above the current sale price needs a manager PIN/);
    await rejects(save(body([item(SOAP, 100)])), /Refund above the current sale price needs a manager PIN/); // 100 is the base price, 80 is current
    await rejects(save(body([item(OIL, 250)], { manager_pin: "9999" })), /Incorrect manager PIN/);
    await rejects(save(body([item(OIL, 200.01)], { manager_pin: "" })), /needs a manager PIN/);
    await rejects(save(body([item(OIL, 200, 1), item(OIL, 250, 1)])), /needs a manager PIN/); // one line above is enough
    assert.equal((await db.query("SELECT 1 FROM public.pos_sales")).rows.length, 0, "nothing was saved by the refusals");
    const ok = await save(body([item(OIL, 250, 2, "Oil")], { manager_pin: PIN }));
    assert.equal(ok.total, 500);
    assert.equal(ok.saw_pin, false, "the PIN is never passed on to the saved return");
  } finally { await db.close(); }
});

test("a PIN-approved refund is audited: requested and approved rate, cashier, approval, nothing secret", async () => {
  const { db, save } = await setup();
  try {
    const r = await save(body([item(OIL, 250, 2, "Oil"), item(SOAP, 80, 1, "Soap")], { manager_pin: PIN }));
    const rows = (await db.query<{ entity_id: string; created_by: string; details: Record<string, unknown> }>("SELECT entity_id, created_by, details FROM public.audit_log WHERE action = 'return_rate_override'")).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.entity_id, r.id);
    assert.equal(rows[0]!.created_by, CASHIER);
    const d = rows[0]!.details as { cashier_user_id: string; approved_by: string; total: number; lines: { requested_rate: number; approved_rate: number; current_sale_price: number; above_price: boolean }[] };
    assert.equal(d.cashier_user_id, CASHIER);
    assert.match(d.approved_by, /manager PIN/);
    assert.equal(d.total, 580);
    assert.deepEqual(d.lines.map((l) => [l.requested_rate, l.approved_rate, l.current_sale_price, l.above_price]), [[250, 250, 200, true], [80, 80, 80, false]]);
    assert.doesNotMatch(JSON.stringify(rows), new RegExp(PIN));
    // a retry of the same saved return neither re-judges it nor records a second approval
    const again = await save({ ...body([item(OIL, 250, 2, "Oil")], { manager_pin: PIN }), client_ref: (await db.query<{ c: string }>("SELECT client_ref AS c FROM public.pos_sales WHERE id = $1", [r.id])).rows[0]!.c });
    assert.equal(again.duplicate, true);
    assert.equal((await db.query("SELECT 1 FROM public.audit_log WHERE action = 'return_rate_override'")).rows.length, 1);
  } finally { await db.close(); }
});

test("a free-text item (no catalog product) needs the PIN; the existing function still refuses it afterwards", async () => {
  const { db, save } = await setup();
  try {
    await rejects(save(body([item("", 10)])), /item without a catalog product needs a manager PIN/);
    await rejects(save(body([{ unit: "piece", qty: 1, rate: 10, name: "Typed" }])), /item without a catalog product needs a manager PIN/);
    await rejects(save(body([item("10000000-0000-0000-0000-0000000000ff", 10)])), /without a catalog product needs a manager PIN/); // a product that does not exist
    await rejects(save(body([item("", 10)], { manager_pin: "9999" })), /Incorrect manager PIN/);
    // with a valid PIN the guard lets it through; the live function itself still requires an active POS product
    await rejects(save(body([item("", 10)], { manager_pin: PIN })), /Invalid return item/);
  } finally { await db.close(); }
});

test("another business's product is refused outright, with or without a PIN", async () => {
  const { db, save } = await setup();
  try {
    await rejects(save(body([item(FOREIGN, 1)])), /Product does not belong to this business/);
    await rejects(save(body([item(FOREIGN, 1)], { manager_pin: PIN })), /Product does not belong to this business/);
  } finally { await db.close(); }
});

test("manipulated totals, payments and values are refused", async () => {
  const { db, save } = await setup();
  try {
    const ok = [item(OIL, 100, 2, "Oil")]; // 200
    assert.equal((await save(body(ok, { total: 200, payments: [{ method: "Cash", amount: 200 }] }))).total, 200, "consistent figures pass");
    await rejects(save(body(ok, { total: 5000 })), /Bill total does not match its items/);
    await rejects(save(body(ok, { grand_total: 1 })), /Bill total does not match its items/);
    await rejects(save(body(ok, { payments: [{ method: "Cash", amount: 5000 }] })), /Refund amount does not match/);
    await rejects(save(body(ok, { payments: [{ method: "Cash", amount: 300 }, { method: "Cash", amount: -100 }] })), /negative values/);
    await rejects(save(body([item(OIL, -5, 1, "Oil")])), /Invalid return item/);
    await rejects(save(body([item(OIL, 100, -1, "Oil")])), /Invalid return item/);
    await rejects(save(body([item(OIL, 100, 0, "Oil")])), /Invalid return item/);
    await rejects(save(body([item(OIL, 100, 1, "Oil")].concat(Array(300).fill(item(OIL, 1))))), /1 to 300/);
    await rejects(save(body([])), /1 to 300/);
    await rejects(save({ mode: "refund", method: "Cash", items: "nope" }), /1 to 300/);
    // the PIN cannot be used to push inconsistent totals through
    await rejects(save(body([item(OIL, 250, 1, "Oil")], { manager_pin: PIN, total: 1 })), /Bill total does not match/);
  } finally { await db.close(); }
});

test("direct RPC calls follow the same rules: permission first, original function unreachable, safe to re-run", async () => {
  const { db, save } = await setup();
  try {
    await db.exec(`SET test.uid = '${NO_RETURN}'`);
    await rejects(save(body([item(OIL, 250)], { manager_pin: PIN })), /Return permission required/);
    await rejects(save(body([item(OIL, 250)], { manager_pin: "0000" })), /Return permission required/); // no PIN oracle without the permission
    await db.exec(`SET test.uid = ''`);
    await rejects(save(body([item(OIL, 1)])), /Return permission required/);
    await db.exec(`SET test.uid = '${CASHIER}'`);
    const priv = async (fn: string, role: string) => (await db.query<{ ok: boolean }>(`SELECT has_function_privilege('${role}', '${fn}', 'EXECUTE') AS ok`)).rows[0]!.ok;
    for (const role of ["authenticated", "anon"]) assert.equal(await priv("public.pos_save_unlinked_return_unchecked(jsonb)", role), false);
    assert.equal(await priv("public.pos_save_unlinked_return(jsonb)", "authenticated"), true);
    assert.equal(await priv("public.pos_save_unlinked_return(jsonb)", "anon"), false);
    // running the migration again changes nothing
    await db.exec(sql("0124_pos_unlinked_return_price_guard.sql"));
    await rejects(save(body([item(OIL, 250)])), /needs a manager PIN/);
    assert.equal((await save(body([item(OIL, 200)]))).total, 200);
    // customer / mode choices stay the original function's business
    assert.equal((await save(body([item(OIL, 100)], { mode: "credit", customer_id: CUST }))).total, 100);
  } finally { await db.close(); }
});

test("the migration is additive; the server function and the screen carry the PIN", () => {
  const m = sql("0124_pos_unlinked_return_price_guard.sql");
  assert.doesNotMatch(m, /\bDROP\s+(TABLE|FUNCTION|COLUMN)\b|\bDELETE\s+FROM\b|\bTRUNCATE\b|\bUPDATE\s+public\./i);
  assert.match(m, /RENAME TO pos_save_unlinked_return_unchecked/);
  const fn = readFileSync(new URL("./business.functions.ts", import.meta.url), "utf8");
  assert.match(fn, /managerPin: z\.string\(\)\.regex\(\/\^\\d\{4,8\}\$\/\)\.optional\(\)/);
  assert.match(fn, /manager_pin: data\.managerPin \?\? ""/);
  const ui = readFileSync(new URL("../routes/_authenticated/returns.tsx", import.meta.url), "utf8");
  assert.match(ui, /\.\.\.\(managerPin \? \{ managerPin \} : \{\}\)/);
  const j = JSON.parse(readFileSync(new URL("../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8")) as { entries: { tag: string }[] };
  const tags = j.entries.map((e) => e.tag);
  assert.ok(tags.includes("0124_pos_unlinked_return_price_guard") && tags.indexOf("0124_pos_unlinked_return_price_guard") > tags.indexOf("0123_pos_c2_stock_returns_customer_rate"));
});
