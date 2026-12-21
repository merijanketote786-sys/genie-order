import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const WS = "00000000-0000-0000-0000-0000000000aa";
const ALI = "00000000-0000-0000-0000-000000000001";
const CASHIER = "00000000-0000-0000-0000-000000000002";
const GONE = "00000000-0000-0000-0000-000000000003";

/** Smallest schema the salesman-commission migration touches, with the signed-in user and permissions set per test. */
async function setup() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    CREATE TABLE public.profiles (id uuid PRIMARY KEY, full_name text, is_active boolean NOT NULL DEFAULT true, workspace_id uuid NOT NULL);
    CREATE TABLE public.user_roles (user_id uuid NOT NULL, workspace_id uuid NOT NULL, role text NOT NULL);
    CREATE TABLE public.audit_log (workspace_id uuid, action text, entity text, entity_id uuid, details jsonb, created_by uuid);
    CREATE TABLE public.pos_sales (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, doc_type text NOT NULL, ref_sale_id uuid, payload jsonb, created_by uuid, created_at timestamptz NOT NULL DEFAULT now());
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '${WS}'::uuid $$;
    CREATE FUNCTION public.pos_can(_perm text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT position(_perm in coalesce(current_setting('test.perms', true), '')) > 0 $$;
    INSERT INTO public.profiles VALUES ('${ALI}', 'Ali', true, '${WS}'), ('${CASHIER}', 'Cashier', true, '${WS}'), ('${GONE}', 'Gone', false, '${WS}');
    INSERT INTO public.user_roles VALUES ('${ALI}', '${WS}', 'staff'), ('${CASHIER}', '${WS}', 'staff'), ('${GONE}', '${WS}', 'staff');
  `);
  for (const file of ["0117_salesman_commission.sql", "0118_salesman_commission_private_pct.sql"]) await db.exec(readFileSync(new URL(`../../drizzle/migrations/${file}`, import.meta.url), "utf8"));
  const as = (uid: string, perms: string) => db.exec(`SET test.uid = '${uid}'; SET test.perms = '${perms}'`);
  const sale = async (extra: string, values: string) => {
    const row = (await db.query<{ id: string; salesman_id: string | null; salesman_name: string | null; open_pct: string | null }>(
      `INSERT INTO public.pos_sales (workspace_id, doc_type, created_by${extra}) VALUES ('${WS}', ${values}) RETURNING id, salesman_id, salesman_name, commission_pct AS open_pct`)).rows[0]!;
    const kept = (await db.query<{ pct: string }>(`SELECT pct FROM public.pos_sale_commission WHERE sale_id = '${row.id}'`)).rows[0];
    return { ...row, commission_pct: kept ? kept.pct : null };
  };
  return { db, as, sale };
}

test("only someone who manages users can set a commission percentage, and it must be 0 to 100", async () => {
  const { db, as } = await setup();
  try {
    await as(CASHIER, "view_pos create_sale");
    await assert.rejects(db.query(`SELECT public.pos_set_salesman_commission('${ALI}', 10)`), /Ijazat/);
    await assert.rejects(db.query("SELECT public.pos_commission_rates()"), /Ijazat/);
    await as(ALI, "manage_users view_pos");
    await assert.rejects(db.query(`SELECT public.pos_set_salesman_commission('${ALI}', 101)`), /bad percent/);
    await db.query(`SELECT public.pos_set_salesman_commission('${ALI}', 10)`);
    await db.query(`SELECT public.pos_set_salesman_commission('${ALI}', 12.5)`);
    const rates = (await db.query<{ r: { id: string; pct: number }[] }>("SELECT public.pos_commission_rates() AS r")).rows[0]!.r;
    assert.equal(rates.find((x) => x.id === ALI)?.pct, 12.5);
    assert.equal(rates.find((x) => x.id === CASHIER)?.pct, 0);
  } finally { await db.close(); }
});

test("the billing staff list shows active staff names without percentages and turns on once a percentage is set", async () => {
  const { db, as } = await setup();
  try {
    await as(CASHIER, "view_pos");
    const before = (await db.query<{ r: { enabled: boolean; members: { id: string; name: string }[] } }>("SELECT public.pos_list_salesmen() AS r")).rows[0]!.r;
    assert.equal(before.enabled, false);
    assert.deepEqual(before.members.map((m) => m.name), ["Ali", "Cashier"]);
    assert.ok(!JSON.stringify(before).includes("pct"));
    await as(ALI, "manage_users");
    await db.query(`SELECT public.pos_set_salesman_commission('${ALI}', 10)`);
    await as(CASHIER, "view_pos");
    assert.equal((await db.query<{ r: { enabled: boolean } }>("SELECT public.pos_list_salesmen() AS r")).rows[0]!.r.enabled, true);
  } finally { await db.close(); }
});

test("a bill goes to the chosen salesman with the percentage of that moment; otherwise to whoever saved it", async () => {
  const { db, as, sale } = await setup();
  try {
    await as(ALI, "manage_users");
    await db.query(`SELECT public.pos_set_salesman_commission('${ALI}', 10)`);
    await as(CASHIER, "view_pos create_sale");
    const picked = await sale(", payload", `'sale', '${CASHIER}', '{"salesmanId":"${ALI}"}'`);
    assert.equal(picked.salesman_id, ALI);
    assert.equal(picked.salesman_name, "Ali");
    assert.equal(Number(picked.commission_pct), 10);
    const own = await sale("", `'sale', '${CASHIER}'`);
    assert.equal(own.salesman_id, CASHIER);
    assert.equal(own.commission_pct, null);
    // Someone who has left, or a made-up value, cannot be tagged: the bill falls back to the person saving it.
    assert.equal((await sale(", payload", `'sale', '${CASHIER}', '{"salesmanId":"${GONE}"}'`)).salesman_id, CASHIER);
    assert.equal((await sale(", payload", `'sale', '${CASHIER}', '{"salesmanId":"x"}'`)).salesman_id, CASHIER);
    assert.equal((await sale(", payload", `'sale', '${CASHIER}', '"text"'`)).salesman_id, CASHIER);
    // A later change of percentage does not rewrite a saved bill, and its return follows the bill.
    await as(ALI, "manage_users");
    await db.query(`SELECT public.pos_set_salesman_commission('${ALI}', 25)`);
    await as(CASHIER, "view_pos create_sale");
    const ret = await sale(", ref_sale_id", `'return', '${CASHIER}', '${picked.id}'`);
    assert.equal(ret.salesman_id, ALI);
    assert.equal(Number(ret.commission_pct), 10);
    assert.equal(Number((await db.query<{ pct: string }>(`SELECT pct FROM public.pos_sale_commission WHERE sale_id = '${picked.id}'`)).rows[0]!.pct), 10);
    // The percentage never sits on the bill row that every staff member can read.
    assert.equal(picked.open_pct, null);
    assert.equal(ret.open_pct, null);
    await assert.rejects(db.query("SELECT public.pos_sale_commissions('2000-01-01', '2100-01-01')"), /Ijazat/);
    await as(ALI, "view_profit");
    const seen = (await db.query<{ r: Record<string, number> }>("SELECT public.pos_sale_commissions('2000-01-01', '2100-01-01') AS r")).rows[0]!.r;
    assert.equal(seen[picked.id], 10);
    assert.equal(seen[ret.id], 10);
    assert.equal(seen[own.id], undefined);
  } finally { await db.close(); }
});
