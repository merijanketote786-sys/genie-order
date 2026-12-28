import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const WS = "00000000-0000-0000-0000-0000000000aa";
const ADMIN = "00000000-0000-0000-0000-000000000001";
const MANAGER = "00000000-0000-0000-0000-000000000002";
const CASHIER = "00000000-0000-0000-0000-000000000003";
const CASHIER2 = "00000000-0000-0000-0000-000000000004";
const OIL = "10000000-0000-0000-0000-000000000002"; // sale 200
const PIN = "1234";
const WRONG = "7391"; // distinctive, so a leak is easy to spot
const sql = (f: string) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), "utf8");

// One database for the whole file (a fresh WASM database per test exhausts memory when the full suite runs in parallel);
// every test starts from a reset of the mutable state.
let shared: PGlite | null = null;
after(async () => { await shared?.close(); });
async function setup(through = "0125_pos_pin_bruteforce_guard.sql") {
  if (shared) {
    const d = shared;
    await d.exec(`TRUNCATE public.pos_pin_guard, public.pos_secret_guard, public.audit_log, public.pos_sales, public.pos_sale_items, public.pos_mfg_unlocks, public.pos_firms;
      DELETE FROM public.profiles WHERE id NOT IN ('${ADMIN}', '${MANAGER}', '${CASHIER}', '${CASHIER2}');
      UPDATE public.pos_settings SET pin_hash = extensions.crypt('${PIN}', extensions.gen_salt('bf')), mfg_pin_hash = NULL, config = '{}';
      UPDATE public.pos_member_roles SET perms = NULL;
      UPDATE public.profiles SET workspace_id = '${WS}';
      RESET test.uid`);
    return tools(d);
  }
  const db = new PGlite({ extensions: { pgcrypto } });
  shared = db;
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    CREATE TABLE public.profiles (id uuid PRIMARY KEY, full_name text, is_active boolean NOT NULL DEFAULT true, workspace_id uuid NOT NULL);
    CREATE TABLE public.user_roles (user_id uuid NOT NULL, workspace_id uuid NOT NULL, role text NOT NULL);
    CREATE TABLE public.audit_log (workspace_id uuid, action text, entity text, entity_id uuid, details jsonb, created_by uuid);
    CREATE TABLE public.pos_settings (workspace_id uuid PRIMARY KEY, config jsonb NOT NULL DEFAULT '{}', pin_hash text, mfg_pin_hash text, updated_at timestamptz, updated_by uuid);
    CREATE TABLE public.pos_stores (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, name text, is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE public.pos_member_roles (workspace_id uuid NOT NULL, user_id uuid NOT NULL, role text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), perms text[], store_ids uuid[], default_store_id uuid, PRIMARY KEY (workspace_id, user_id));
    CREATE TABLE public.workspace_subscriptions (workspace_id uuid PRIMARY KEY, features_off jsonb NOT NULL DEFAULT '[]'::jsonb);
    CREATE TABLE public.products (id uuid PRIMARY KEY, workspace_id uuid NOT NULL, name text, scope text NOT NULL DEFAULT 'pos', unit text NOT NULL DEFAULT 'piece', is_active boolean NOT NULL DEFAULT true,
      sale_price numeric, custom_sale_price numeric, wholesale_price numeric, wholesale_min_qty numeric, min_sale_price numeric,
      p100_staff_price numeric, p250_staff_price numeric, p500_staff_price numeric, custom_p100_price numeric, custom_p250_price numeric, custom_p500_price numeric);
    CREATE TABLE public.customers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, phone text, name text);
    CREATE TABLE public.pos_sales (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, doc_type text NOT NULL, status text NOT NULL DEFAULT 'completed',
      client_ref uuid, customer_id uuid, customer_phone text, created_at timestamptz NOT NULL DEFAULT now(), ref_sale_id uuid, grand_total numeric NOT NULL DEFAULT 0, delivery numeric NOT NULL DEFAULT 0, payload jsonb);
    CREATE TABLE public.pos_sale_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sale_id uuid NOT NULL, name text, rate numeric, product_id uuid, qty numeric NOT NULL DEFAULT 1, stock_qty numeric NOT NULL DEFAULT 1, line_total numeric NOT NULL DEFAULT 0);
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT p.workspace_id FROM public.profiles p WHERE p.id = auth.uid() $$;
    CREATE FUNCTION public.has_role(_user_id uuid, _role text) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id WHERE ur.user_id = _user_id AND ur.role = _role AND ur.workspace_id = p.workspace_id AND p.is_active) $$;
    CREATE FUNCTION public.is_active_team_member(_user_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user_id AND p.is_active AND p.workspace_id = (SELECT p2.workspace_id FROM public.profiles p2 WHERE p2.id = auth.uid())) $$;
    CREATE FUNCTION public.firm_root(_ws uuid) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT _ws $$;
    CREATE FUNCTION public.pos_role(_uid uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'manager'::text $$;
    CREATE FUNCTION public.pos_find_customer(_ws uuid, _phone text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT c.id FROM public.customers c WHERE c.workspace_id = _ws AND c.phone = _phone LIMIT 1 $$;
    -- The pre-H2 PIN check (0020): STABLE, no counting.
    CREATE FUNCTION public.pos_verify_pin(_pin text) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions AS $$
      DECLARE h text; BEGIN SELECT pin_hash INTO h FROM public.pos_settings WHERE workspace_id = public.current_workspace(); RETURN h IS NOT NULL AND coalesce(_pin,'') <> '' AND extensions.crypt(_pin, h) = h; END $$;
    CREATE FUNCTION public.pos_cancel_sale_core(_id uuid, _reason text) RETURNS void LANGUAGE sql AS $$ UPDATE public.pos_sales SET status = 'cancelled' WHERE id = _id $$;
    CREATE FUNCTION public.pos_cancel_sale_pin(_id uuid, _reason text, _pin text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
      BEGIN IF NOT public.pos_verify_pin(_pin) THEN RAISE EXCEPTION 'PIN ghalat'; END IF; PERFORM public.pos_cancel_sale_core(_id, coalesce(_reason,'') || ' (PIN override)'); END $$;
    GRANT EXECUTE ON FUNCTION public.pos_cancel_sale_pin(uuid, text, text), public.pos_verify_pin(text) TO authenticated;
    -- Stand-ins for the manufacturing / firm / settings PIN functions as they are live today (0039/0114, 0073, 0023).
    CREATE TABLE public.pos_mfg_unlocks (user_id uuid NOT NULL, workspace_id uuid NOT NULL, expires_at timestamptz NOT NULL, PRIMARY KEY (user_id, workspace_id));
    CREATE TABLE public.pos_firms (id uuid PRIMARY KEY, owner_id uuid NOT NULL, root_id uuid, name text, pin_hash text);
    CREATE FUNCTION public.pos_is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin') AND public.is_active_team_member(auth.uid()) $$;
    CREATE FUNCTION public.pos_verify_mfg_pin(_pin text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
      DECLARE h text; BEGIN
        IF NOT (public.pos_is_admin() OR public.pos_can('mfg_settings')) THEN RETURN false; END IF;
        SELECT mfg_pin_hash INTO h FROM pos_settings WHERE workspace_id = public.current_workspace();
        IF h IS NULL THEN RETURN true; END IF;
        IF coalesce(_pin,'') = '' OR extensions.crypt(_pin, h) <> h THEN RETURN false; END IF;
        INSERT INTO public.pos_mfg_unlocks(user_id, workspace_id, expires_at) VALUES (auth.uid(), public.current_workspace(), now() + interval '8 hours')
        ON CONFLICT (user_id, workspace_id) DO UPDATE SET expires_at = EXCLUDED.expires_at; RETURN true; END $$;
    CREATE FUNCTION public.pos_switch_firm(_id uuid, _pin text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
      DECLARE uid uuid := auth.uid(); h text; BEGIN
        IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
        IF NOT (_id = uid AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND workspace_id = uid AND role = 'admin'))
           AND NOT EXISTS (SELECT 1 FROM public.pos_firms WHERE id = _id AND owner_id = uid) THEN RAISE EXCEPTION 'Firm not found'; END IF;
        SELECT pin_hash INTO h FROM public.pos_firms WHERE id = _id;
        IF h IS NOT NULL AND (coalesce(_pin, '') = '' OR extensions.crypt(_pin, h) <> h) THEN RAISE EXCEPTION 'Firm PIN required'; END IF;
        UPDATE public.profiles SET workspace_id = _id WHERE id = uid;
        INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, created_by) VALUES (_id, 'switch', 'firm', _id, uid); END $$;
    CREATE FUNCTION public.pos_save_settings(_config jsonb, _pin text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
      DECLARE ws uuid := public.current_workspace(); BEGIN
        IF NOT public.pos_can('settings') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
        INSERT INTO public.pos_settings(workspace_id, config, updated_by) VALUES (ws, coalesce(_config,'{}'::jsonb), auth.uid())
        ON CONFLICT (workspace_id) DO UPDATE SET config = EXCLUDED.config, updated_at = now(), updated_by = auth.uid();
        IF _pin IS NOT NULL THEN
          IF _pin = '' THEN UPDATE public.pos_settings SET pin_hash = NULL WHERE workspace_id = ws;
          ELSE UPDATE public.pos_settings SET pin_hash = extensions.crypt(_pin, extensions.gen_salt('bf')) WHERE workspace_id = ws; END IF;
        END IF; END $$;
    GRANT EXECUTE ON FUNCTION public.pos_verify_mfg_pin(text), public.pos_switch_firm(uuid, text), public.pos_save_settings(jsonb, text), public.pos_is_admin() TO authenticated;
    -- Stand-ins for the live save functions: a sale is stored; an edit cancels the old bill FIRST, then saves (like 0114).
    CREATE FUNCTION public.pos_save_sale(_p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$ DECLARE sid uuid; BEGIN
      IF coalesce((_p->>'discount_total')::numeric, 0) > 0 AND coalesce(_p->>'doc_type','sale') = 'sale' AND NOT public.pos_can('apply_discount') THEN RAISE EXCEPTION 'Discount permission required'; END IF;
      INSERT INTO public.pos_sales(workspace_id, doc_type, grand_total, payload) VALUES (public.current_workspace(), coalesce(_p->>'doc_type','sale'), coalesce((_p->>'grand_total')::numeric,0), _p) RETURNING id INTO sid;
      RETURN jsonb_build_object('id', sid, 'saved', true); END $$;
    CREATE FUNCTION public.pos_save_doc_v3(_p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
      IF coalesce(_p->>'doc_type','sale') = 'quotation' AND nullif(_p->>'convert_from_id','') IS NOT NULL THEN RETURN jsonb_build_object('inplace', true); END IF;
      IF nullif(_p->>'convert_from_id','') IS NOT NULL THEN PERFORM public.pos_cancel_sale_core((_p->>'convert_from_id')::uuid, 'edit'); END IF;
      RETURN public.pos_save_sale(_p - 'convert_from_id'); END $$;
    CREATE FUNCTION public.pos_save_doc_v2(_p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RETURN public.pos_save_sale(_p); END $$;
    GRANT EXECUTE ON FUNCTION public.pos_save_sale(jsonb), public.pos_save_doc_v3(jsonb), public.pos_save_doc_v2(jsonb) TO authenticated;
    CREATE FUNCTION public.pos_save_unlinked_return(_p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
    DECLARE total numeric := 0; it jsonb; sid uuid; BEGIN
      FOR it IN SELECT * FROM jsonb_array_elements(_p->'items') LOOP total := total + round((it->>'qty')::numeric * (it->>'rate')::numeric, 2); END LOOP;
      INSERT INTO public.pos_sales(workspace_id, doc_type, grand_total, payload) VALUES (public.current_workspace(), 'return', total, _p) RETURNING id INTO sid;
      RETURN jsonb_build_object('id', sid, 'number', 'SR-1', 'total', total); END $$;
    GRANT EXECUTE ON FUNCTION public.pos_save_unlinked_return(jsonb) TO authenticated;

    INSERT INTO public.profiles VALUES ('${ADMIN}', 'Admin', true, '${WS}'), ('${MANAGER}', 'Manager', true, '${WS}'), ('${CASHIER}', 'Cashier', true, '${WS}'), ('${CASHIER2}', 'Cashier 2', true, '${WS}');
    INSERT INTO public.user_roles VALUES ('${ADMIN}', '${WS}', 'admin'), ('${MANAGER}', '${WS}', 'staff'), ('${CASHIER}', '${WS}', 'staff'), ('${CASHIER2}', '${WS}', 'staff');
    INSERT INTO public.pos_member_roles (workspace_id, user_id, role) VALUES ('${WS}', '${MANAGER}', 'manager'), ('${WS}', '${CASHIER}', 'cashier'), ('${WS}', '${CASHIER2}', 'cashier');
    INSERT INTO public.pos_settings (workspace_id, config, pin_hash) VALUES ('${WS}', '{}', extensions.crypt('${PIN}', extensions.gen_salt('bf')));
    INSERT INTO public.products (id, workspace_id, name, sale_price) VALUES ('${OIL}', '${WS}', 'Oil', 200);
  `);
  for (const f of ["0115_quick_pos_staff_permission.sql", "0040_pos_member_custom_perms.sql", "0121_pos_default_role_staff.sql", "0122_pos_server_side_sale_validation.sql", "0123_pos_c2_stock_returns_customer_rate.sql", "0124_pos_unlinked_return_price_guard.sql"]) await db.exec(sql(f));
  if (through) await db.exec(sql(through));
  await db.exec(sql("0126_pos_secret_pin_guards.sql"));
  return tools(db);
}
function tools(db: PGlite) {
  const as = (uid: string) => db.exec(`SET test.uid = '${uid}'`);
  const rpc = async (fn: string, args: unknown[]) => (await db.query<{ r: unknown }>(`SELECT public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) AS r`, args as never[])).rows[0]!.r;
  const verify = (pin: string) => rpc("pos_verify_pin", [pin]) as Promise<boolean>;
  const check = (pin: string) => rpc("pos_pin_check", [pin]) as Promise<{ ok: boolean; locked?: boolean; retry_after?: number }>;
  const bill = (pin: string, rate = 150) => ({ doc_type: "sale", subtotal: rate, discount_total: 0, tax_total: 0, delivery: 0, grand_total: rate, payments: [{ method: "Cash", amount: rate }],
    items: [{ product_id: OIL, name: "Oil", unit: "piece", rate_type: "sale", qty: 1, stock_qty: 1, rate, discount: 0, tax_percent: 0, tax_amount: 0, line_total: rate }],
    ui: { cart: [], billDiscount: "", discType: "amt", delivery: "", customFields: [], creditTax: { enabled: false, percent: 0, name: "Credit tax" } }, manager_pin: pin });
  const save = (p: unknown) => rpc("pos_save_sale", [JSON.stringify(p)].map((x) => x)) as Promise<Record<string, unknown>>;
  const guard = async (uid: string) => (await db.query<{ fails: number; locked_until: string | null; lockouts: number }>(`SELECT fails, locked_until, lockouts FROM public.pos_pin_guard WHERE workspace_id = '${WS}' AND user_id = '${uid}'`)).rows[0];
  const expire = (uid: string) => db.exec(`UPDATE public.pos_pin_guard SET locked_until = clock_timestamp() - interval '1 second' WHERE workspace_id = '${WS}' AND user_id = '${uid}'`);
  const lockSecs = async (uid: string) => Number((await db.query<{ s: number }>(`SELECT extract(epoch FROM locked_until - clock_timestamp())::int AS s FROM public.pos_pin_guard WHERE workspace_id = '${WS}' AND user_id = '${uid}'`)).rows[0]!.s);
  return { db, as, rpc, verify, check, bill, save, guard, expire, lockSecs };
}
const rejected = (r: Record<string, unknown>) => r.pin_rejected === true;

test("1. repeated wrong PINs trigger a progressive lockout; the correct PIN is refused while locked", async () => {
  const { db, as, verify, check, guard, expire, lockSecs } = await setup();
  try {
    await as(CASHIER);
    for (let i = 0; i < 5; i++) assert.equal(await verify(WRONG), false);
    assert.equal((await guard(CASHIER))!.locked_until, null, "five wrong PINs are free");
    assert.equal(await verify(PIN), true, "the correct PIN still works before the limit");
    assert.equal((await guard(CASHIER))!.fails, 0, "and clears the counter");
    for (let i = 0; i < 6; i++) assert.equal(await verify(WRONG), false);
    assert.ok((await lockSecs(CASHIER)) > 50 && (await lockSecs(CASHIER)) <= 60, "the sixth wrong PIN locks for a minute");
    assert.equal(await verify(PIN), false, "even the correct PIN is refused during the lockout");
    const c = await check(PIN);
    assert.deepEqual([c.ok, c.locked], [false, true]);
    assert.ok(c.retry_after! > 0 && c.retry_after! <= 60);
    const before = await guard(CASHIER);
    await verify(WRONG); await verify(PIN);
    assert.equal((await guard(CASHIER))!.fails, before!.fails, "attempts during a lock do not extend it");
    // progressive: 1, 2, 4, 8, 16, 32, then 60 minutes
    const expected = [120, 240, 480, 960, 1920, 3600, 3600];
    for (const e of expected) {
      await expire(CASHIER);
      await verify(WRONG);
      const s = await lockSecs(CASHIER);
      assert.ok(s > e - 10 && s <= e, `next lock is ${e}s, got ${s}`);
    }
  } finally { /* shared database, closed after the file */ }
});

test("2. the lockout expires, the correct PIN works again and resets the counter", async () => {
  const { db, as, verify, guard, expire } = await setup();
  try {
    await as(CASHIER);
    for (let i = 0; i < 6; i++) await verify(WRONG);
    assert.equal(await verify(PIN), false);
    await expire(CASHIER);
    assert.equal(await verify(PIN), true);
    const g = (await guard(CASHIER))!;
    assert.deepEqual([g.fails, g.locked_until], [0, null]);
    // an idle counter also fades after 12 hours without failures
    for (let i = 0; i < 4; i++) await verify(WRONG);
    await db.exec(`UPDATE public.pos_pin_guard SET last_fail_at = clock_timestamp() - interval '13 hours' WHERE workspace_id = '${WS}' AND user_id = '${CASHIER}'`);
    await verify(WRONG);
    assert.equal((await guard(CASHIER))!.fails, 1);
  } finally { /* shared database, closed after the file */ }
});

test("3. the failure counter survives a refused sale (nothing is saved, nothing rolls back)", async () => {
  const { db, as, bill, save, guard, verify } = await setup();
  try {
    await as(CASHIER);
    const r = await save(bill(WRONG));
    assert.equal(rejected(r), true);
    assert.equal(r.error, "Incorrect manager PIN");
    assert.equal((await guard(CASHIER))!.fails, 1, "counted, although the save refused");
    assert.equal((await db.query("SELECT 1 FROM public.pos_sales")).rows.length, 0, "nothing was saved");
    assert.equal((await save(bill(PIN))).saved, true, "the right PIN saves");
    assert.equal((await guard(CASHIER))!.fails, 0);
    // an error unrelated to the PIN raises as before and never reaches the PIN check
    await assert.rejects(save({ ...bill(WRONG), grand_total: 9999 }), /Bill total does not match/);
    assert.equal((await guard(CASHIER))!.fails, 0);
    // a bill that needs no PIN never touches the counter even if a stale PIN is attached
    assert.equal((await save({ ...bill(WRONG, 200) })).saved, true);
    assert.equal((await guard(CASHIER))!.fails, 0);
    void verify;
  } finally { /* shared database, closed after the file */ }
});

test("4. every PIN route shares one counter: verify, check, sale, estimate/edit, v2, unlinked return, cancel", async () => {
  const { db, as, rpc, bill, save, verify, check, guard } = await setup();
  try {
    await as(CASHIER);
    await verify(WRONG);                                                   // 1 pos_verify_pin
    await check(WRONG);                                                    // 2 pos_pin_check
    assert.equal(rejected(await save(bill(WRONG))), true);                // 3 pos_save_sale
    assert.equal(rejected((await rpc("pos_save_doc_v3", [JSON.stringify(bill(WRONG))])) as Record<string, unknown>), true); // 4 v3
    assert.equal(rejected((await rpc("pos_save_doc_v2", [JSON.stringify(bill(WRONG))])) as Record<string, unknown>), true); // 5 v2
    const unl = { mode: "refund", method: "Cash", items: [{ product_id: OIL, name: "Oil", unit: "piece", qty: 1, rate: 250 }], manager_pin: WRONG };
    assert.equal(rejected((await rpc("pos_save_unlinked_return", [JSON.stringify(unl)])) as Record<string, unknown>), true);
    assert.equal((await guard(CASHIER))!.fails, 6, "unlinked return counted as the 6th, which locks");
    // now locked: every route reports it
    const msg = /Manager PIN is locked for \d+ minute/;
    assert.match(String((await save(bill(PIN))).error), msg);
    assert.match(String(((await rpc("pos_save_doc_v3", [JSON.stringify(bill(PIN))])) as Record<string, unknown>).error), msg);
    assert.match(String(((await rpc("pos_save_doc_v2", [JSON.stringify(bill(PIN))])) as Record<string, unknown>).error), msg);
    assert.match(String(((await rpc("pos_save_unlinked_return", [JSON.stringify({ ...unl, manager_pin: PIN })])) as Record<string, unknown>).error), msg);
    const sale = (await db.query<{ id: string }>(`INSERT INTO public.pos_sales (workspace_id, doc_type) VALUES ('${WS}', 'sale') RETURNING id`)).rows[0]!.id;
    const c = (await rpc("pos_cancel_sale_with_pin", [sale, "x", PIN])) as Record<string, unknown>;
    assert.deepEqual([c.ok, c.pin_rejected], [false, true]);
    assert.match(String(c.error), msg);
    assert.equal((await db.query<{ status: string }>(`SELECT status FROM public.pos_sales WHERE id = '${sale}'`)).rows[0]!.status, "completed", "the bill was not cancelled");
    assert.equal(await verify(PIN), false);
    assert.equal((await check(PIN)).locked, true);
    // the estimate-in-place path
    assert.match(String(((await rpc("pos_save_doc_v3", [JSON.stringify({ ...bill(PIN), doc_type: "quotation", convert_from_id: sale })])) as Record<string, unknown>).error), msg);
    // after the lock, the cancel route works again with the right PIN and the bill is cancelled
    await db.exec(`UPDATE public.pos_pin_guard SET locked_until = clock_timestamp() - interval '1 second' WHERE user_id = '${CASHIER}'`);
    assert.equal(((await rpc("pos_cancel_sale_with_pin", [sale, "x", PIN])) as Record<string, unknown>).ok, true);
    assert.equal((await db.query<{ status: string }>(`SELECT status FROM public.pos_sales WHERE id = '${sale}'`)).rows[0]!.status, "cancelled");
  } finally { /* shared database, closed after the file */ }
});

test("5. a refused PIN on an invoice edit leaves the old invoice untouched", async () => {
  const { db, as, rpc, bill } = await setup();
  try {
    await as(CASHIER);
    const old = (await db.query<{ id: string }>(`INSERT INTO public.pos_sales (workspace_id, doc_type) VALUES ('${WS}', 'sale') RETURNING id`)).rows[0]!.id;
    const r = (await rpc("pos_save_doc_v3", [JSON.stringify({ ...bill(WRONG), convert_from_id: old })])) as Record<string, unknown>;
    assert.equal(rejected(r), true);
    assert.equal((await db.query<{ status: string }>(`SELECT status FROM public.pos_sales WHERE id = '${old}'`)).rows[0]!.status, "completed", "not cancelled by the refused edit");
    assert.equal((await db.query("SELECT 1 FROM public.pos_sales WHERE doc_type = 'sale' AND id <> $1", [old])).rows.length, 0);
    const ok = (await rpc("pos_save_doc_v3", [JSON.stringify({ ...bill(PIN), convert_from_id: old })])) as Record<string, unknown>;
    assert.equal(ok.saved, true);
    assert.equal((await db.query<{ status: string }>(`SELECT status FROM public.pos_sales WHERE id = '${old}'`)).rows[0]!.status, "cancelled", "replaced by the edit");
  } finally { /* shared database, closed after the file */ }
});

test("6. one user's lockout never locks the business; a business-wide backstop and an admin reset exist", async () => {
  const { db, as, verify, check, guard, rpc } = await setup();
  try {
    await as(CASHIER);
    for (let i = 0; i < 8; i++) await verify(WRONG);
    assert.equal(await verify(PIN), false, "the attacker is locked");
    await as(MANAGER);
    assert.equal(await verify(PIN), true, "a manager is not affected by someone else's lock");
    await as(CASHIER2);
    assert.equal((await check(PIN)).ok, true);
    // many accounts together trip the business backstop (40 wrong in 15 minutes)
    const extra = Array.from({ length: 9 }, (_, i) => `00000000-0000-0000-0000-0000000001${String(i).padStart(2, "0")}`);
    for (const u of extra) {
      await db.exec(`INSERT INTO public.profiles VALUES ('${u}', 'x', true, '${WS}')`);
      await as(u);
      for (let i = 0; i < 5; i++) await verify(WRONG);
    }
    await as(MANAGER);
    const c = await check(PIN);
    assert.deepEqual([c.ok, c.locked], [false, true], "business cool-down pauses everyone briefly");
    assert.ok(c.retry_after! <= 300);
    // an admin (manage_users) clears it; a plain cashier cannot
    await as(CASHIER);
    await assert.rejects(rpc("pos_pin_clear_lockout", [null]), /Ijazat nahi/);
    await as(ADMIN);
    await rpc("pos_pin_clear_lockout", [null]);
    await as(MANAGER);
    assert.equal(await verify(PIN), true);
    await as(CASHIER);
    assert.equal(await verify(PIN), true, "cleared user can verify again");
    assert.equal((await guard(CASHIER))!.fails, 0);
    assert.equal((await db.query("SELECT 1 FROM public.audit_log WHERE action = 'pin_lock_cleared'")).rows.length, 1);
    assert.equal((await db.query("SELECT 1 FROM public.audit_log WHERE action = 'pin_business_cooldown'")).rows.length, 1);
  } finally { /* shared database, closed after the file */ }
});

test("7. parallel guesses cannot get past the limit", async () => {
  const { db, as, verify, guard } = await setup();
  try {
    await as(CASHIER);
    const results = await Promise.all(Array.from({ length: 25 }, () => verify(WRONG)));
    assert.ok(results.every((r) => r === false));
    assert.equal((await guard(CASHIER))!.fails, 6, "only six wrong PINs were ever evaluated; the rest were blocked");
    const bad = (await db.query<{ n: string }>("SELECT count(*) AS n FROM public.audit_log WHERE action = 'pin_failed'")).rows[0]!.n;
    assert.equal(Number(bad), 6);
    // a burst that includes the correct PIN is refused once locked
    const mixed = await Promise.all([verify(PIN), verify(WRONG), verify(PIN)]);
    assert.deepEqual(mixed, [false, false, false]);
  } finally { /* shared database, closed after the file */ }
});

test("8. wrong PINs look the same however close they are; no PIN or hash is logged or stored", async () => {
  const { db, as, check, bill, save, rpc, guard } = await setup();
  try {
    await as(CASHIER);
    const near = await save(bill("1235"));
    const far = await save(bill(WRONG));
    assert.deepEqual(near, far, "identical answers for a near miss and a far miss");
    assert.deepEqual(await check("1233"), await check("0000"));
    await rpc("pos_save_unlinked_return", [JSON.stringify({ mode: "refund", method: "Cash", items: [{ product_id: OIL, name: "Oil", qty: 1, rate: 999 }], manager_pin: "5555" })]);
    await save(bill(PIN));
    const hash = (await db.query<{ h: string }>(`SELECT pin_hash AS h FROM public.pos_settings WHERE workspace_id = '${WS}'`)).rows[0]!.h;
    const dump = JSON.stringify([
      (await db.query("SELECT * FROM public.audit_log")).rows,
      (await db.query("SELECT * FROM public.pos_pin_guard")).rows,
      (await db.query("SELECT payload FROM public.pos_sales")).rows,
      near, far,
    ]);
    for (const secret of [PIN, WRONG, "1235", "1233", "5555", hash]) assert.ok(!dump.includes(secret), `${secret.length === hash.length ? "hash" : "PIN " + secret} leaked into logs or stored documents`);
    void guard;
    const details = (await db.query<{ details: Record<string, unknown> }>("SELECT details FROM public.audit_log WHERE action = 'pin_failed' LIMIT 1")).rows[0]!.details;
    assert.deepEqual(Object.keys(details).sort(), ["attempt", "locked_seconds"]);
  } finally { /* shared database, closed after the file */ }
});

test("9. the guard is locked down for app users and the old raising cancel route is closed", async () => {
  const { db } = await setup();
  try {
    const fn = async (f: string, role: string) => (await db.query<{ ok: boolean }>(`SELECT has_function_privilege('${role}', '${f}', 'EXECUTE') AS ok`)).rows[0]!.ok;
    for (const role of ["authenticated", "anon"]) {
      assert.equal(await fn("public.pos_pin_attempt(text)", role), false);
      assert.equal(await fn("public.pos_pin_message(text)", role), false);
      assert.equal(await fn("public.pos_check_sale_payload(jsonb)", role), false);
      assert.equal(await fn("public.pos_cancel_sale_pin(uuid,text,text)", role), false, "it raised on a wrong PIN, which would undo the count");
      assert.equal((await db.query<{ ok: boolean }>(`SELECT has_table_privilege('${role}', 'public.pos_pin_guard', 'SELECT,INSERT,UPDATE,DELETE') AS ok`)).rows[0]!.ok, false);
    }
    assert.equal(await fn("public.pos_verify_pin(text)", "authenticated"), true);
    assert.equal(await fn("public.pos_pin_check(text)", "authenticated"), true);
    assert.equal(await fn("public.pos_cancel_sale_with_pin(uuid,text,text)", "authenticated"), true);
    assert.equal(await fn("public.pos_pin_check(text)", "anon"), false);
    assert.equal((await db.query<{ r: boolean }>("SELECT relrowsecurity AS r FROM pg_class WHERE oid = 'public.pos_pin_guard'::regclass")).rows[0]!.r, true);
  } finally { /* shared database, closed after the file */ }
});

test("10. a business with no PIN set has nothing to guess; users outside the business are denied; re-running changes nothing", async () => {
  const { db, as, verify, guard } = await setup();
  try {
    await as(CASHIER);
    await db.exec(`UPDATE public.pos_settings SET pin_hash = NULL`);
    for (let i = 0; i < 10; i++) assert.equal(await verify(WRONG), false);
    assert.equal((await guard(CASHIER))!.fails, 0, "nothing is counted when no PIN exists");
    await db.exec(`SET test.uid = ''`);
    assert.equal(await verify(PIN), false);
    await db.exec(sql("0125_pos_pin_bruteforce_guard.sql"));
    await as(CASHIER);
    assert.equal(await verify(WRONG), false);
  } finally { /* shared database, closed after the file */ }
});

test("11. 0125 is additive and refuses to run before 0122-0124", async () => {
  const m = sql("0125_pos_pin_bruteforce_guard.sql");
  assert.doesNotMatch(m, /\bDROP\s+(TABLE|FUNCTION|COLUMN)\b|\bDELETE\s+FROM\b|\bTRUNCATE\b/i);
  for (const t of m.match(/ALTER\s+TABLE\s+\S+/gi) ?? []) assert.match(t, /public\.pos_pin_guard/, "only the new table is altered");
  assert.match(m, /pg_advisory_xact_lock/);
  assert.match(m, /FOR UPDATE/);
  const bare = new PGlite();
  try { await assert.rejects(bare.exec(m), /0122, 0123 and 0124 must be applied before 0125/); } finally { await bare.close(); }
  const j = JSON.parse(readFileSync(new URL("../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8")) as { entries: { tag: string }[] };
  assert.ok(j.entries.map((e) => e.tag).includes("0125_pos_pin_bruteforce_guard"));
});

test("12. the app turns a refused PIN into an error, and no screen calls the old raising routes", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  assert.match(read("./pos.functions.ts"), /if \(refused\.pin_rejected\) throw new Error/);
  assert.match(read("./business.functions.ts"), /if \(refused\.pin_rejected\) throw new Error/);
  const acc = read("./pos-access.functions.ts");
  assert.match(acc, /rpc\("pos_pin_check"/);
  assert.match(acc, /rpc\("pos_cancel_sale_with_pin"/);
  assert.doesNotMatch(acc, /rpc\("pos_cancel_sale_pin"/);
  assert.doesNotMatch(acc, /rpc\("pos_verify_pin"/);
  assert.match(read("./pos-errors.ts"), /Manager PIN is locked/);
  // a refused PIN is used once on the device: the outbox drops it and shows the Approve box
  assert.equal((read("./offline-queue.ts").match(/vault\.drop\(rec\.id\)/g) ?? []).length, 2);
});

// ---------- Part 2: manufacturing PIN, firm-switch PIN, PIN changes, offline build ----------
const FIRM_B = "50000000-0000-0000-0000-0000000000b1";
const FIRM_PIN = "4321";
const MFG_PIN = "2468";
const secretRow = async (db: PGlite, scope: string, subject: string, uid: string) =>
  (await db.query<{ fails: number; locked_until: string | null }>(`SELECT fails, locked_until FROM public.pos_secret_guard WHERE scope = '${scope}' AND subject_id = '${subject}' AND user_id = '${uid}'`)).rows[0];

test("13. manufacturing PIN: same progressive lockout, counted even when the unlock never happens, and separate from the manager PIN", async () => {
  const { db, as, rpc, verify } = await setup();
  try {
    await db.exec(`UPDATE public.pos_settings SET mfg_pin_hash = extensions.crypt('${MFG_PIN}', extensions.gen_salt('bf'))`);
    const mfg = (pin: string) => rpc("pos_verify_mfg_pin", [pin]) as Promise<boolean>;
    const mfgCheck = (pin: string) => rpc("pos_mfg_pin_check", [pin]) as Promise<{ ok: boolean; locked?: boolean; retry_after?: number }>;
    await as(ADMIN);
    for (let i = 0; i < 5; i++) assert.equal(await mfg(WRONG), false);
    assert.equal((await secretRow(db, "mfg", WS, ADMIN))!.locked_until, null, "five wrong PINs are free");
    assert.equal(await mfg(MFG_PIN), true, "the right PIN still works and opens the 8 hour unlock");
    assert.equal((await db.query("SELECT 1 FROM public.pos_mfg_unlocks WHERE user_id = $1", [ADMIN])).rows.length, 1);
    assert.equal((await secretRow(db, "mfg", WS, ADMIN))!.fails, 0);
    await db.exec("TRUNCATE public.pos_mfg_unlocks");
    for (let i = 0; i < 6; i++) await mfg(WRONG);
    assert.equal(await mfg(MFG_PIN), false, "locked: even the right PIN is refused");
    assert.equal((await db.query("SELECT 1 FROM public.pos_mfg_unlocks")).rows.length, 0, "and nothing is unlocked");
    const c = await mfgCheck(MFG_PIN);
    assert.deepEqual([c.ok, c.locked], [false, true]);
    await db.exec(`UPDATE public.pos_secret_guard SET locked_until = clock_timestamp() - interval '1 second' WHERE scope = 'mfg'`);
    assert.equal(await mfg(MFG_PIN), true, "the lock expires");
    // independent counters: a locked manager PIN does not lock manufacturing, and the other way round
    for (let i = 0; i < 6; i++) await verify(WRONG);
    assert.equal(await verify(PIN), false);
    assert.equal(await mfg(MFG_PIN), true);
    for (let i = 0; i < 6; i++) await mfg(WRONG);
    await db.exec(`UPDATE public.pos_pin_guard SET locked_until = NULL, fails = 0`);
    assert.equal(await verify(PIN), true, "manager PIN unaffected by the manufacturing lock");
    // users who may not even try are refused without creating a counter
    await db.exec(`UPDATE public.pos_secret_guard SET locked_until = NULL, fails = 0`);
    await as(CASHIER2);
    assert.equal(await mfg(MFG_PIN), false);
    assert.equal(await secretRow(db, "mfg", WS, CASHIER2), undefined);
    // no PIN set: open, as before
    await db.exec(`UPDATE public.pos_settings SET mfg_pin_hash = NULL`);
    await as(ADMIN);
    assert.equal(await mfg(""), true);
    // grants
    const fn = async (f: string, role: string) => (await db.query<{ ok: boolean }>(`SELECT has_function_privilege('${role}', '${f}', 'EXECUTE') AS ok`)).rows[0]!.ok;
    for (const role of ["authenticated", "anon"]) {
      assert.equal(await fn("public.pos_secret_attempt(text,uuid,text,text)", role), false);
      assert.equal(await fn("public.pos_mfg_try(text)", role), false);
      assert.equal((await db.query<{ ok: boolean }>(`SELECT has_table_privilege('${role}', 'public.pos_secret_guard', 'SELECT,INSERT,UPDATE,DELETE') AS ok`)).rows[0]!.ok, false);
    }
    assert.equal(await fn("public.pos_verify_mfg_pin(text)", "authenticated"), true, "existing callers keep working");
  } finally { /* shared database */ }
});

test("14. firm-switch PIN: guarded per firm and user; refusals are returned; the old raising function is closed", async () => {
  const { db, as, rpc } = await setup();
  try {
    await db.exec(`INSERT INTO public.pos_firms (id, owner_id, root_id, name, pin_hash) VALUES ('${FIRM_B}', '${ADMIN}', '${ADMIN}', 'Firm B', extensions.crypt('${FIRM_PIN}', extensions.gen_salt('bf')))`);
    const sw = (pin: string | null) => rpc("pos_switch_firm_guarded", [FIRM_B, pin]) as Promise<{ ok: boolean; error?: string; pin_rejected?: boolean }>;
    const ws = async () => (await db.query<{ w: string }>(`SELECT workspace_id AS w FROM public.profiles WHERE id = '${ADMIN}'`)).rows[0]!.w;
    await as(ADMIN);
    const first = await sw(WRONG);
    assert.deepEqual([first.ok, first.pin_rejected, first.error], [false, true, "Incorrect firm PIN"]);
    assert.equal((await secretRow(db, "firm", FIRM_B, ADMIN))!.fails, 1, "counted although the switch was refused");
    assert.deepEqual((await sw(null)).error, "Firm PIN required");
    assert.equal((await secretRow(db, "firm", FIRM_B, ADMIN))!.fails, 1, "asking without a PIN is not a guess");
    for (let i = 0; i < 5; i++) await sw(WRONG);
    const locked = await sw(FIRM_PIN);
    assert.match(String(locked.error), /Firm PIN is locked for \d+ minute/);
    assert.equal(await ws(), WS, "still in the old firm: a locked switch moves nothing");
    // parallel guesses cannot pass the limit
    await db.exec(`UPDATE public.pos_secret_guard SET locked_until = NULL, fails = 0`);
    await Promise.all(Array.from({ length: 20 }, () => sw(WRONG)));
    assert.equal((await secretRow(db, "firm", FIRM_B, ADMIN))!.fails, 6);
    // expiry, then the right PIN switches and resets
    await db.exec(`UPDATE public.pos_secret_guard SET locked_until = clock_timestamp() - interval '1 second' WHERE scope = 'firm'`);
    assert.deepEqual((await sw(FIRM_PIN)).ok, true);
    assert.equal(await ws(), FIRM_B);
    assert.equal((await secretRow(db, "firm", FIRM_B, ADMIN))!.fails, 0);
    // someone who does not own the firm is refused before any counter exists
    await as(CASHIER);
    await assert.rejects(rpc("pos_switch_firm_guarded", [FIRM_B, WRONG]), /Firm not found/);
    assert.equal(await secretRow(db, "firm", FIRM_B, CASHIER), undefined);
    // the raising original cannot be called directly any more
    const fn = async (f: string, role: string) => (await db.query<{ ok: boolean }>(`SELECT has_function_privilege('${role}', '${f}', 'EXECUTE') AS ok`)).rows[0]!.ok;
    for (const role of ["authenticated", "anon"]) assert.equal(await fn("public.pos_switch_firm(uuid,text)", role), false);
    assert.equal(await fn("public.pos_switch_firm_guarded(uuid,text)", "authenticated"), true);
    // no PIN or hash in the log
    const dump = JSON.stringify((await db.query("SELECT * FROM public.audit_log")).rows) + JSON.stringify((await db.query("SELECT * FROM public.pos_secret_guard")).rows);
    for (const secret of [FIRM_PIN, WRONG, MFG_PIN]) assert.ok(!dump.includes(secret));
    assert.equal((await db.query("SELECT 1 FROM public.audit_log WHERE action = 'firm_pin_failed'")).rows.length > 0, true);
  } finally { /* shared database */ }
});

test("15. changing the manager PIN needs the owner, or the current PIN; a 'settings' user cannot silently replace it", async () => {
  const { db, as, rpc, verify, guard } = await setup();
  try {
    const hashOf = async () => (await db.query<{ h: string | null }>(`SELECT pin_hash AS h FROM public.pos_settings WHERE workspace_id = '${WS}'`)).rows[0]!.h;
    const before = await hashOf();
    // CASHIER2 is given the 'settings' permission by the admin (custom perms) but is not an admin
    await db.exec(`UPDATE public.pos_member_roles SET perms = ARRAY['view_pos','create_sale','settings'] WHERE user_id = '${CASHIER2}'`);
    await as(CASHIER2);
    await assert.rejects(rpc("pos_save_settings", [JSON.stringify({}), "9999"]), /Only the owner\/admin can change the manager PIN/);
    await assert.rejects(rpc("pos_save_settings", [JSON.stringify({}), ""]), /Only the owner\/admin can change the manager PIN/);
    assert.equal(await hashOf(), before, "the PIN is untouched");
    await rpc("pos_save_settings", [JSON.stringify({ pos: { x: 1 } }), null]); // ordinary settings still save
    assert.deepEqual((await db.query<{ c: unknown }>(`SELECT config AS c FROM public.pos_settings WHERE workspace_id = '${WS}'`)).rows[0]!.c, { pos: { x: 1 } });
    // the dedicated flow: wrong / missing current PIN is refused and counted, nothing changes
    const bad = (await rpc("pos_set_manager_pin", ["9999", WRONG])) as { ok: boolean; pin_rejected?: boolean };
    assert.deepEqual([bad.ok, bad.pin_rejected], [false, true]);
    assert.equal(((await rpc("pos_set_manager_pin", ["9999", null])) as { pin_rejected?: boolean }).pin_rejected, true);
    assert.equal((await guard(CASHIER2))!.fails, 2, "shares the manager-PIN counter");
    assert.equal(await hashOf(), before);
    await assert.rejects(rpc("pos_set_manager_pin", ["12", PIN]), /PIN 4-8 digits/);
    // with the current PIN it works, and the new one replaces the old
    assert.equal(((await rpc("pos_set_manager_pin", ["9999", PIN])) as { ok: boolean }).ok, true);
    assert.notEqual(await hashOf(), before);
    assert.ok((await hashOf())!.startsWith("$2"), "stored as a bcrypt hash");
    assert.equal(await verify(PIN), false, "the old PIN stopped working");
    assert.equal(await verify("9999"), true);
    // locked users cannot use the change flow to test PINs either
    for (let i = 0; i < 6; i++) await verify(WRONG);
    assert.match(String(((await rpc("pos_set_manager_pin", ["1111", "9999"])) as { error?: string }).error), /Manager PIN is locked/);
    // a settings user cannot create the FIRST PIN, and a user without 'settings' cannot touch it at all
    await db.exec(`UPDATE public.pos_settings SET pin_hash = NULL`);
    await assert.rejects(rpc("pos_set_manager_pin", ["1111", null]), /Only the owner\/admin can set the first manager PIN/);
    await as(CASHIER);
    await assert.rejects(rpc("pos_set_manager_pin", ["1111", PIN]), /Ijazat nahi/);
    // the owner/admin keeps every workflow: first PIN, reset of a forgotten PIN, clearing - no current PIN needed
    await as(ADMIN);
    assert.equal(((await rpc("pos_set_manager_pin", [PIN, null])) as { ok: boolean }).ok, true);
    assert.equal(await verify(PIN), true);
    assert.equal(((await rpc("pos_set_manager_pin", ["5555", ""])) as { ok: boolean }).ok, true);
    assert.equal(await verify("5555"), true);
    assert.equal(((await rpc("pos_set_manager_pin", ["", null])) as { ok: boolean }).ok, true);
    assert.equal(await hashOf(), null);
    await rpc("pos_save_settings", [JSON.stringify({}), PIN]); // the old route stays open to the admin
    assert.equal(await verify(PIN), true);
    // audit trail: who changed it, nothing secret
    const rows = (await db.query<{ details: Record<string, unknown> }>("SELECT details FROM public.audit_log WHERE action = 'manager_pin_change' ORDER BY details->>'by_admin'")).rows;
    assert.ok(rows.length >= 4);
    assert.ok(rows.some((r) => r.details.by_admin === false && r.details.verified_current === true));
    assert.ok(rows.every((r) => Object.keys(r.details).sort().join() === "by_admin,cleared,verified_current"));
    const dump = JSON.stringify((await db.query("SELECT * FROM public.audit_log")).rows);
    for (const secret of ["9999", "5555", "1111", PIN, WRONG]) assert.ok(!dump.includes(`"${secret}"`) && !dump.includes(`:${secret}`), `${secret} leaked`);
    // the settings function itself is no longer reachable around the check
    const fn = async (f: string, role: string) => (await db.query<{ ok: boolean }>(`SELECT has_function_privilege('${role}', '${f}', 'EXECUTE') AS ok`)).rows[0]!.ok;
    for (const role of ["authenticated", "anon"]) assert.equal(await fn("public.pos_save_settings_unchecked(jsonb,text)", role), false);
  } finally { /* shared database */ }
});

test("16. an admin can clear manufacturing and firm locks; others cannot", async () => {
  const { db, as, rpc } = await setup();
  try {
    await db.exec(`UPDATE public.pos_settings SET mfg_pin_hash = extensions.crypt('${MFG_PIN}', extensions.gen_salt('bf'))`);
    await db.exec(`INSERT INTO public.pos_firms (id, owner_id, root_id, name, pin_hash) VALUES ('${FIRM_B}', '${ADMIN}', '${ADMIN}', 'Firm B', extensions.crypt('${FIRM_PIN}', extensions.gen_salt('bf')))`);
    await as(ADMIN);
    for (let i = 0; i < 6; i++) { await rpc("pos_verify_mfg_pin", [WRONG]); await rpc("pos_switch_firm_guarded", [FIRM_B, WRONG]); }
    assert.equal(await rpc("pos_verify_mfg_pin", [MFG_PIN]), false);
    await as(CASHIER);
    await assert.rejects(rpc("pos_secret_clear_lockout", ["mfg", null]), /Ijazat nahi/);
    await as(ADMIN);
    await rpc("pos_secret_clear_lockout", ["mfg", null]);
    await rpc("pos_secret_clear_lockout", ["firm", null]);
    assert.equal(await rpc("pos_verify_mfg_pin", [MFG_PIN]), true);
    assert.equal(((await rpc("pos_switch_firm_guarded", [FIRM_B, FIRM_PIN])) as { ok: boolean }).ok, true);
    await assert.rejects(rpc("pos_secret_clear_lockout", ["nope", null]), /Unknown scope/);
  } finally { /* shared database */ }
});

test("17. the offline desktop build never answers 'approved' and does not pretend to store a PIN", async () => {
  const off = await import("../offline/pos-access.local");
  const v = await off.verifyPosPin({ data: { pin: "1234" } });
  assert.equal(v.ok, false, "no PIN exists offline, so nothing is ever approved");
  assert.equal(v.offline, true);
  await assert.rejects(off.setManagerPin({}), /not available in the offline app/);
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => undefined };
  await assert.rejects(off.savePosSettings({ data: { config: {}, pin: "1234" } }), /not available in the offline app/);
  assert.deepEqual(await off.savePosSettings({ data: { config: {}, pin: null } }), { ok: true }, "ordinary settings still save offline");
  await assert.rejects(off.cancelWithPin({}), /Not available/);
  await assert.rejects(off.setPosMemberRole({}), /not available in the offline app/);
  assert.equal(off.OFFLINE_AUTHORIZATION, "device-owner");
  const ui = readFileSync(new URL("../components/pos-access.tsx", import.meta.url), "utf8");
  assert.match(ui, /"offline" in r/);
});

test("18. the app calls the guarded routes only; 0126 is additive and needs 0125", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  assert.match(read("./manufacturing.functions.ts"), /rpc\("pos_mfg_pin_check"/);
  assert.doesNotMatch(read("./manufacturing.functions.ts"), /rpc\("pos_verify_mfg_pin"/);
  const firm = read("../components/firm-switcher.tsx");
  assert.match(firm, /rpc\("pos_switch_firm_guarded"/);
  assert.doesNotMatch(firm, /rpc\("pos_switch_firm"/);
  assert.match(read("./pos-access.functions.ts"), /rpc\("pos_set_manager_pin"/);
  assert.match(read("../components/settings/sections.tsx"), /setManagerPin\(\{ data: \{ pin: v/);
  assert.doesNotMatch(read("../components/settings/sections.tsx"), /savePosSettings\(\{ data: \{ config: \(access\?\.config[^}]*pin: v/);
  const m = sql("0126_pos_secret_pin_guards.sql");
  assert.doesNotMatch(m, /\bDROP\s+(TABLE|FUNCTION|COLUMN)\b|\bDELETE\s+FROM\b|\bTRUNCATE\b/i);
  for (const t of m.match(/ALTER\s+TABLE\s+\S+/gi) ?? []) assert.match(t, /pos_secret_guard/);
  assert.match(m, /0125 must be applied before 0126/);
  assert.match(m, /pg_advisory_xact_lock/);
});

// ===================== H2 final decisions (migration 0127) =====================
let applied0127 = false;
async function with0127() {
  const t = await setup();
  const { db } = t;
  if (!applied0127) {
    const block = (file: string, name: string) => {
      const s = sql(file); const i = s.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
      return s.slice(i, s.indexOf("$function$;", s.indexOf("AS $function$", i)) + "$function$;".length);
    };
    await db.exec(`CREATE TABLE IF NOT EXISTS public.workspace_settings (workspace_id uuid PRIMARY KEY, business_name text)`);
    await db.exec(block("0074_fix_main_firm_pin_set.sql", "pos_set_firm_pin"));
    await db.exec(`GRANT EXECUTE ON FUNCTION public.pos_set_firm_pin(uuid, text) TO authenticated`);   // as live: client-callable before 0127
    await db.exec(block("0114_security_hardening_batch.sql", "pos_set_mfg_pin"));
    await db.exec(`GRANT EXECUTE ON FUNCTION public.pos_set_mfg_pin(text) TO authenticated`);
    {   // the live logger (0023): it still accepts 'pin_override' from any client until 0127
      const s23 = sql("0023_pos_settings_printing_policies.sql"); const i = s23.indexOf("CREATE OR REPLACE FUNCTION public.pos_log_event(");
      await db.exec(s23.slice(i, s23.indexOf("END $$;", i) + 7));
      await db.exec(`GRANT EXECUTE ON FUNCTION public.pos_log_event(text,text,uuid,jsonb) TO authenticated`);
    }
    await db.exec(sql("0127_pos_firm_pin_reauth_audit_integrity.sql"));
    applied0127 = true;
  }
  await db.exec(`TRUNCATE public.pos_owner_reauth, public.pos_owner_reauth_guard`);
  return t;
}
const fnOk = async (db: PGlite, f: string, role: string) => (await db.query<{ ok: boolean }>(`SELECT has_function_privilege('${role}', '${f}', 'EXECUTE') AS ok`)).rows[0]!.ok;
const firmHash = async (db: PGlite) => (await db.query<{ h: string | null }>(`SELECT pin_hash AS h FROM public.pos_firms WHERE id = '${FIRM_B}'`)).rows[0]!.h;
const addFirm = (db: PGlite) => db.exec(`INSERT INTO public.pos_firms (id, owner_id, root_id, name, pin_hash) VALUES ('${FIRM_B}', '${ADMIN}', '${ADMIN}', 'Firm B', extensions.crypt('${FIRM_PIN}', extensions.gen_salt('bf')))`);

test("19. [decision 1] Firm PIN change and removal need the CURRENT Firm PIN", async () => {
  const { db, as, rpc } = await with0127();
  await addFirm(db);
  const set = (n: string | null, c: string | null) => rpc("pos_set_firm_pin_guarded", [FIRM_B, n, c]) as Promise<{ ok: boolean; error?: string; pin_rejected?: boolean }>;
  const before = await firmHash(db);
  await as(ADMIN);
  // missing / wrong current PIN: refused, nothing changes
  const none = await set("9876", null);
  assert.deepEqual([none.ok, none.error], [false, "Current Firm PIN required"]);
  assert.equal((await secretRow(db, "firm", FIRM_B, ADMIN)), undefined, "asking without a PIN is not counted as a guess");
  const bad = await set("9876", WRONG);
  assert.deepEqual([bad.ok, bad.pin_rejected], [false, true]);
  assert.equal((await secretRow(db, "firm", FIRM_B, ADMIN))!.fails, 1, "a wrong current PIN is counted");
  assert.equal((await set(null, WRONG)).ok, false, "removal with a wrong PIN is refused too");
  assert.equal((await set(null, null)).ok, false, "removal with no PIN is refused");
  assert.equal(await firmHash(db), before);
  // it shares the firm counter with switching: five more wrong tries lock both
  for (let i = 0; i < 4; i++) await set("9876", WRONG);
  assert.match(String((await set("9876", FIRM_PIN)).error), /locked/i, "locked even for the right PIN");
  assert.equal(await firmHash(db), before);
  await db.exec(`UPDATE public.pos_secret_guard SET locked_until = NULL, fails = 0`);
  // correct current PIN: change works, old PIN stops working, new one switches
  assert.equal((await set("9876", FIRM_PIN)).ok, true);
  assert.notEqual(await firmHash(db), before);
  assert.equal(((await rpc("pos_switch_firm_guarded", [FIRM_B, FIRM_PIN])) as { ok: boolean }).ok, false);
  assert.equal(((await rpc("pos_switch_firm_guarded", [FIRM_B, "9876"])) as { ok: boolean }).ok, true);
  // removal with the current PIN
  assert.equal((await set(null, "9876")).ok, true);
  assert.equal(await firmHash(db), null);
  // a firm that has no PIN yet can get its first one without a current PIN
  assert.equal((await set("2222", null)).ok, true);
  assert.ok((await firmHash(db))!.startsWith("$2"));
  // not the owner -> refused before anything is counted
  await as(CASHIER);
  await assert.rejects(rpc("pos_set_firm_pin_guarded", [FIRM_B, "1111", "2222"]), /Firm not found/);
  // the unguarded helper is no longer reachable from the client
  for (const role of ["authenticated", "anon"]) assert.equal(await fnOk(db, "public.pos_set_firm_pin(uuid,text)", role), false);
  assert.equal(await fnOk(db, "public.pos_set_firm_pin_guarded(uuid,text,text)", "authenticated"), true);
  assert.equal(await fnOk(db, "public.pos_set_firm_pin_guarded(uuid,text,text)", "anon"), false);
  const dump = JSON.stringify((await db.query("SELECT * FROM public.audit_log")).rows);
  for (const secret of [FIRM_PIN, WRONG, "9876", "2222"]) assert.ok(!dump.includes(secret), `${secret} leaked`);
});

test("20. [decision 2] a forgotten Firm PIN is recovered only with a server-issued, single-use owner ticket", async () => {
  const { db, as, rpc } = await with0127();
  await addFirm(db);
  const reset = (n: string) => rpc("pos_reset_firm_pin", [FIRM_B, n]);
  const issue = (uid: string, firm = FIRM_B) => rpc("pos_reauth_issue", [uid, "firm_pin_reset", firm]);
  const before = await firmHash(db);
  await as(ADMIN);
  // no ticket -> refused; the client cannot make one
  await assert.rejects(reset("5555"), /Owner re-authentication required/);
  assert.equal(await firmHash(db), before);
  for (const role of ["authenticated", "anon"]) {
    assert.equal(await fnOk(db, "public.pos_reauth_issue(uuid,text,uuid)", role), false, "tickets cannot be issued by a client");
    assert.equal(await fnOk(db, "public.pos_reauth_throttle(uuid,text)", role), false);
    for (const priv of ["INSERT", "UPDATE", "SELECT"]) assert.equal((await db.query<{ ok: boolean }>(`SELECT has_table_privilege('${role}', 'public.pos_owner_reauth', '${priv}') AS ok`)).rows[0]!.ok, false, `${role} ${priv}`);
  }
  assert.equal(await fnOk(db, "public.pos_reauth_issue(uuid,text,uuid)", "service_role"), true);
  // a lock does not block recovery, and the lock-clear button for firms is gone
  for (let i = 0; i < 6; i++) await rpc("pos_switch_firm_guarded", [FIRM_B, WRONG]);
  assert.match(String(((await rpc("pos_switch_firm_guarded", [FIRM_B, FIRM_PIN])) as { error?: string }).error), /locked/i);
  await assert.rejects(rpc("pos_secret_clear_lockout", ["firm", null]), /Firm PIN recovery/);
  // ticket for someone else / another firm does not help
  await issue(ADMIN);
  await as(MANAGER);
  await assert.rejects(reset("5555"), /Owner re-authentication required|Firm not found/);
  await as(ADMIN);
  await assert.rejects(rpc("pos_reauth_issue", [CASHIER, "firm_pin_reset", FIRM_B]), /Firm not found/, "not even the server issues one for a non-owner");
  // expired ticket
  await db.exec(`UPDATE public.pos_owner_reauth SET expires_at = clock_timestamp() - interval '1 second'`);
  await assert.rejects(reset("5555"), /Owner re-authentication required/);
  // a good ticket: reset works once, clears the lock, is audited, and cannot be replayed
  await issue(ADMIN);
  await reset("5555");
  assert.notEqual(await firmHash(db), before);
  assert.equal(((await rpc("pos_switch_firm_guarded", [FIRM_B, "5555"])) as { ok: boolean }).ok, true, "new PIN works and the old lock is gone");
  await assert.rejects(reset("6666"), /Owner re-authentication required/, "single use");
  // new ticket replaces the previous open one
  await issue(ADMIN); await issue(ADMIN);
  assert.equal((await db.query("SELECT 1 FROM public.pos_owner_reauth WHERE used_at IS NULL")).rows.length, 1);
  // bad new PIN does not burn the ticket
  await assert.rejects(reset("12"), /4 to 8 digits/);
  await reset("7777");
  const actions = (await db.query<{ action: string }>("SELECT action FROM public.audit_log WHERE entity = 'firm'")).rows.map((r) => r.action);
  assert.ok(actions.includes("firm_pin_reset") && actions.includes("firm_pin_change"));
  const dump = JSON.stringify((await db.query("SELECT * FROM public.audit_log")).rows) + JSON.stringify((await db.query("SELECT * FROM public.pos_owner_reauth")).rows);
  for (const secret of ["5555", "6666", "7777", FIRM_PIN, WRONG]) assert.ok(!dump.includes(secret), `${secret} leaked`);
});

test("20b. the password/MFA attempt throttle behind recovery locks after 5 failures and resets on success", async () => {
  const { db, rpc } = await with0127();
  const th = (e: string) => rpc("pos_reauth_throttle", [ADMIN, e]) as Promise<number>;
  for (let i = 0; i < 4; i++) assert.equal(await th("fail"), 0);
  assert.equal(await th("fail"), 900, "fifth failure locks for 15 minutes");
  assert.ok((await th("check")) > 800);
  assert.ok((await th("fail")) > 800, "failures during a lock do not extend or reset it");
  await db.exec(`UPDATE public.pos_owner_reauth_guard SET locked_until = clock_timestamp() - interval '1 second'`);
  assert.equal(await th("check"), 0);
  await th("fail"); await th("ok");
  assert.equal((await db.query<{ fails: number }>("SELECT fails FROM public.pos_owner_reauth_guard")).rows[0]!.fails, 0);
});

test("21. [decision 3] the manufacturing PIN can be set, reset and cleared by an admin only", async () => {
  const { db, as, rpc } = await with0127();
  const mfg = async () => (await db.query<{ h: string | null }>(`SELECT mfg_pin_hash AS h FROM public.pos_settings WHERE workspace_id = '${WS}'`)).rows[0]!.h;
  await db.exec(`UPDATE public.pos_member_roles SET perms = ARRAY['view_pos','create_sale','settings','mfg_settings'] WHERE user_id = '${CASHIER2}'`);
  for (const who of [CASHIER2, MANAGER, CASHIER]) {
    await as(who);
    await assert.rejects(rpc("pos_set_mfg_pin", [MFG_PIN]), /Only admin can set the manufacturing PIN/, "set");
    await assert.rejects(rpc("pos_set_mfg_pin", [null]), /Only admin can set the manufacturing PIN/, "clear");
  }
  assert.equal(await mfg(), null);
  await as(ADMIN);
  await rpc("pos_set_mfg_pin", [MFG_PIN]);
  assert.ok((await mfg())!.startsWith("$2"));
  await as(CASHIER2);
  await assert.rejects(rpc("pos_set_mfg_pin", ["1357"]), /Only admin/, "reset");
  await assert.rejects(rpc("pos_set_mfg_pin", [null]), /Only admin/);
  assert.ok((await mfg())!.startsWith("$2"));
  await as(ADMIN);
  await rpc("pos_set_mfg_pin", ["1357"]);
  await rpc("pos_set_mfg_pin", [null]);
  assert.equal(await mfg(), null);
});

test("22. [decisions 4 and 5] manager PIN: create/reset/clear stay admin-only; a settings user may only change it with the current PIN", async () => {
  const { db, as, rpc, verify } = await with0127();
  const hash = async () => (await db.query<{ h: string | null }>(`SELECT pin_hash AS h FROM public.pos_settings WHERE workspace_id = '${WS}'`)).rows[0]!.h;
  await db.exec(`UPDATE public.pos_member_roles SET perms = ARRAY['view_pos','create_sale','settings'] WHERE user_id = '${CASHIER2}'`);
  await as(CASHIER2);
  // reset / clear without the current PIN: refused (and counted); via the old settings route: refused outright
  const original = await hash();
  for (const n of ["8888", ""]) {
    const r = (await rpc("pos_set_manager_pin", [n, null])) as { ok: boolean; pin_rejected?: boolean };
    assert.deepEqual([r.ok, r.pin_rejected], [false, true]);
    await assert.rejects(rpc("pos_save_settings", [JSON.stringify({}), n]), /Only the owner\/admin/);
  }
  assert.equal(await hash(), original);
  // clearing with the current PIN is a change the user is allowed to make
  assert.equal(((await rpc("pos_set_manager_pin", ["8888", PIN])) as { ok: boolean }).ok, true);
  assert.equal(await verify("8888"), true);
  // first-time creation by a non-admin is refused; the admin may do it
  await db.exec(`UPDATE public.pos_settings SET pin_hash = NULL`);
  await assert.rejects(rpc("pos_set_manager_pin", ["8888", null]), /Only the owner\/admin can set the first manager PIN/);
  await assert.rejects(rpc("pos_set_manager_pin", ["8888", "8888"]), /Only the owner\/admin can set the first manager PIN/);
  assert.equal(await hash(), null);
  await as(ADMIN);
  assert.equal(((await rpc("pos_set_manager_pin", ["4455", null])) as { ok: boolean }).ok, true, "admin: first PIN");
  assert.equal(((await rpc("pos_set_manager_pin", ["6677", null])) as { ok: boolean }).ok, true, "admin: reset");
  assert.equal(((await rpc("pos_set_manager_pin", ["", null])) as { ok: boolean }).ok, true, "admin: clear");
  assert.equal(await hash(), null);
});

test("23. [decision 6] clients cannot forge pin_override audit events; only a successful server-side approval writes one", async () => {
  const { db, as, rpc, check, save, bill } = await with0127();
  const overrides = async () => (await db.query<{ details: Record<string, unknown>; created_by: string; entity_id: string | null }>("SELECT details, created_by, entity_id FROM public.audit_log WHERE action = 'pin_override'")).rows;
  // direct RPC forgery is refused for everybody, including the admin
  for (const who of [CASHIER, MANAGER, ADMIN]) {
    await as(who);
    await assert.rejects(rpc("pos_log_event", ["pin_override", "pos", null, JSON.stringify({ forged: true })]), /Invalid event/);
    await assert.rejects(rpc("pos_log_event", ["PIN_OVERRIDE", "pos", null, "{}"]), /Invalid event/);
    await assert.rejects(rpc("pos_log_event", ["return_rate_override", "pos", null, "{}"]), /Invalid event/);
    await assert.rejects(rpc("pos_log_event", ["manager_pin_change", "pos", null, "{}"]), /Invalid event/);
  }
  assert.equal((await overrides()).length, 0);
  await as(CASHIER);
  await rpc("pos_log_event", ["reprint", "pos_sale", null, JSON.stringify({ pin: "1234", ok: 1 })]);   // ordinary events keep working, and a stray pin is stripped
  assert.equal((await db.query("SELECT 1 FROM public.audit_log WHERE action = 'reprint' AND details ? 'pin'")).rows.length, 0);
  // the internal writer is not reachable from a client
  for (const role of ["authenticated", "anon"]) assert.equal(await fnOk(db, "public.pos_audit_trusted(text,text,uuid,jsonb)", role), false);
  // a wrong PIN writes nothing
  assert.equal((await check(WRONG)).ok, false);
  assert.equal((await rpc("pos_cancel_sale_with_pin", [OIL, "x", WRONG]) as { ok: boolean }).ok, false);
  assert.equal((await save(bill(WRONG))).pin_rejected, true);
  assert.equal((await overrides()).length, 0, "refused PINs leave no approval trail");
  // success: unlock box
  assert.equal((await check(PIN)).ok, true);
  let rows = await overrides();
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0]!.details, { via: "unlock" });
  assert.equal(rows[0]!.created_by, CASHIER, "attributed to the real caller");
  // success: sale approval (below-catalog price with the PIN)
  assert.equal((await save(bill(PIN))).saved, true);
  rows = await overrides();
  assert.equal(rows.length, 2);
  assert.equal(rows[1]!.details.via, "sale_approval");
  // success: cancel with PIN
  const sid = (await db.query<{ id: string }>(`INSERT INTO public.pos_sales(workspace_id, doc_type) VALUES ('${WS}', 'sale') RETURNING id`)).rows[0]!.id;
  assert.equal(((await rpc("pos_cancel_sale_with_pin", [sid, "mistake", PIN])) as { ok: boolean }).ok, true);
  rows = await overrides();
  assert.equal(rows.length, 3);
  assert.deepEqual([rows[2]!.details.via, rows[2]!.entity_id], ["cancel_sale", sid]);
  const dump = JSON.stringify((await db.query("SELECT * FROM public.audit_log")).rows);
  for (const secret of [PIN, WRONG]) assert.ok(!dump.includes(`"${secret}"`) && !dump.includes(`:${secret}`), "no PIN in the audit trail");
});

test("24. the app never writes trusted audit rows itself; 0127 is additive and needs 0126", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  const acc = read("./pos-access.functions.ts");
  assert.doesNotMatch(acc, /from\("audit_log"\)\s*\.insert/);
  assert.doesNotMatch(acc, /pin_override/);
  assert.match(acc, /rpc\("pos_pin_check"/);
  // nothing in the app sends pin_override through the logger
  for (const f of ["./print-admin.functions.ts", "./pos-access.functions.ts"]) assert.doesNotMatch(read(f), /logEvent\([^)]*pin_override|pos_log_event[^)]*pin_override/);
  assert.match(read("./print-admin.functions.ts"), /z\.enum\(\["reprint", "print", "backup", "export", "print_error"\]\)/);
  const firm = read("../components/firm-switcher.tsx");
  assert.match(firm, /rpc\("pos_set_firm_pin_guarded"/);
  assert.match(firm, /rpc\("pos_reset_firm_pin"/);
  assert.doesNotMatch(firm, /rpc\("pos_set_firm_pin"/);
  assert.match(firm, /reauthForFirmPinRecovery/);
  const fn = read("./firm-pin-recovery.functions.ts");
  assert.match(fn, /signInWithPassword/);
  assert.match(fn, /persistSession: false/);
  assert.match(fn, /supabaseAdmin/);
  const m = sql("0127_pos_firm_pin_reauth_audit_integrity.sql");
  assert.doesNotMatch(m, /\bDROP\s+(TABLE|FUNCTION|COLUMN)\b|\bDELETE\s+FROM\b|\bTRUNCATE\b/i);
  for (const t of m.match(/ALTER\s+TABLE\s+\S+/gi) ?? []) assert.match(t, /pos_owner_reauth/);
  assert.match(m, /0126 must be applied before 0127/);
  assert.doesNotMatch(m.slice(m.indexOf("CREATE OR REPLACE FUNCTION public.pos_log_event"), m.indexOf("CREATE OR REPLACE FUNCTION public.pos_pin_check")), /pin_override/);
  assert.match(m, /GRANT EXECUTE ON FUNCTION public\.pos_reauth_issue\(uuid, text, uuid\) TO service_role/);
  assert.doesNotMatch(m, /GRANT EXECUTE ON FUNCTION public\.pos_reauth_issue\([^)]*\) TO authenticated/);
  const j = JSON.parse(read("../../drizzle/migrations/meta/_journal.json")) as { entries: { tag: string }[] };
  assert.ok(j.entries.some((e) => e.tag === "0127_pos_firm_pin_reauth_audit_integrity"));
});

test("25. operator-assisted recovery (Google-only owners): clears one firm's PIN and lock, voids tickets, audits, touches nothing else", async () => {
  const { db, as, rpc } = await with0127();
  await addFirm(db);
  const OTHER = "50000000-0000-0000-0000-0000000000b2";
  await db.exec(`INSERT INTO public.pos_firms (id, owner_id, root_id, name, pin_hash) VALUES ('${OTHER}', '${ADMIN}', '${ADMIN}', 'Firm C', extensions.crypt('1111', extensions.gen_salt('bf')))`);
  await as(ADMIN);
  for (let i = 0; i < 6; i++) await rpc("pos_switch_firm_guarded", [FIRM_B, WRONG]);
  await rpc("pos_reauth_issue", [ADMIN, "firm_pin_reset", FIRM_B]);
  const script = readFileSync(new URL("../../tools/sql/firm-pin-operator-recovery.sql", import.meta.url), "utf8")
    .replace(/:firm_id::uuid/g, `'${FIRM_B}'::uuid`).replace(/:operator::text/g, `'ops-1'::text`).replace(/:ticket_ref::text/g, `'SUP-42'::text`);
  await db.exec(script);
  assert.equal(await firmHash(db), null);
  assert.ok((await db.query<{ h: string }>(`SELECT pin_hash AS h FROM public.pos_firms WHERE id = '${OTHER}'`)).rows[0]!.h.startsWith("$2"), "other firms untouched");
  assert.equal((await db.query("SELECT 1 FROM public.pos_owner_reauth WHERE used_at IS NULL")).rows.length, 0, "open tickets voided");
  await assert.rejects(rpc("pos_reset_firm_pin", [FIRM_B, "5555"]), /Owner re-authentication required/);
  assert.equal(((await rpc("pos_switch_firm_guarded", [FIRM_B, null])) as { ok: boolean }).ok, true, "lock gone, firm opens until the owner sets a PIN");
  const a = (await db.query<{ details: Record<string, string> }>("SELECT details FROM public.audit_log WHERE action = 'firm_pin_operator_reset'")).rows;
  assert.deepEqual(a.map((r) => [r.details.operator, r.details.ticket_ref, r.details.method]), [["ops-1", "SUP-42", "operator_assisted"]]);
  assert.equal((await rpc("pos_set_firm_pin_guarded", [FIRM_B, "3333", null]) as { ok: boolean }).ok, true, "owner then sets a new PIN without a current one");
  // the app cannot run any of this: the script is not callable and tickets stay server-only
  assert.equal(await fnOk(db, "public.pos_reauth_issue(uuid,text,uuid)", "authenticated"), false);
});

test("26. the app never offers Google-only owners a ticket or a set-password shortcut", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  const fn = read("./firm-pin-recovery.functions.ts");
  assert.match(fn, /kind/);
  assert.doesNotMatch(fn, /updateUser|updateUserById|resetPasswordForEmail|reauthenticate\(\)|signInWithOAuth|setSession/);
  assert.match(read("./firm-pin-recovery.core.ts"), /oauth_only/);
  assert.match(read("../../tools/staging/FIRM-PIN-RECOVERY-RUNBOOK.md"), /Verify identity outside the app/);
});
