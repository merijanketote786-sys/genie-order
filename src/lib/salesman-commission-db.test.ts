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
    CREATE TABLE public.pos_settings (workspace_id uuid PRIMARY KEY, config jsonb NOT NULL DEFAULT '{}', updated_by uuid);
    CREATE FUNCTION public.pos_role(_uid uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.role', true), ''), 'cashier') $$;
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '${WS}'::uuid $$;
    CREATE FUNCTION public.pos_can(_perm text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT position(_perm in coalesce(current_setting('test.perms', true), '')) > 0 $$;
    INSERT INTO public.profiles VALUES ('${ALI}', 'Ali', true, '${WS}'), ('${CASHIER}', 'Cashier', true, '${WS}'), ('${GONE}', 'Gone', false, '${WS}');
    INSERT INTO public.user_roles VALUES ('${ALI}', '${WS}', 'staff'), ('${CASHIER}', '${WS}', 'staff'), ('${GONE}', '${WS}', 'staff');
  `);
  for (const file of ["0117_salesman_commission.sql", "0118_salesman_commission_private_pct.sql", "0120_salesman_commission_switch_custom_pct.sql"]) await db.exec(readFileSync(new URL(`../../drizzle/migrations/${file}`, import.meta.url), "utf8"));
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

test("paying commission saves the payment and its expense once, and a cancelled expense no longer counts as paid", async () => {
  const { db, as } = await setup();
  try {
    await db.exec(`
      CREATE TABLE public.expenses (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, category text NOT NULL, amount numeric NOT NULL, expense_date date NOT NULL, method text NOT NULL, description text, status text NOT NULL DEFAULT 'completed', created_by uuid, client_ref uuid, store_id uuid);
    `);
    await db.exec(readFileSync(new URL("../../drizzle/migrations/0119_salesman_commission_payouts.sql", import.meta.url), "utf8"));
    const body = JSON.stringify({ salesman_id: ALI, amount: 500, period_from: "2026-12-01", period_to: "2026-12-31", pay_date: "2026-12-31", method: "Cash", client_ref: "00000000-0000-0000-0000-0000000000c1" });
    await as(CASHIER, "view_pos manage_expenses");
    await assert.rejects(db.query("SELECT public.pos_pay_commission($1::jsonb)", [body]), /Ijazat/);
    await as(CASHIER, "view_profit");
    await assert.rejects(db.query("SELECT public.pos_pay_commission($1::jsonb)", [body]), /Ijazat/);
    await as(CASHIER, "view_profit manage_expenses");
    await assert.rejects(db.query("SELECT public.pos_pay_commission($1::jsonb)", [JSON.stringify({ ...JSON.parse(body), amount: 0 })]), /bad payout/);
    await db.query("SELECT public.pos_pay_commission($1::jsonb)", [body]);
    await db.query("SELECT public.pos_pay_commission($1::jsonb)", [body]);
    const exp = (await db.query<{ id: string; category: string; amount: string; description: string }>("SELECT id, category, amount, description FROM public.expenses")).rows;
    assert.equal(exp.length, 1);
    assert.equal(exp[0]!.category, "Salesman commission");
    assert.equal(Number(exp[0]!.amount), 500);
    assert.match(exp[0]!.description, /Ali/);
    const list = async (from: string, to: string) => (await db.query<{ r: { salesman_id: string; amount: number }[] }>("SELECT public.pos_commission_payouts_list($1::date, $2::date) AS r", [from, to])).rows[0]!.r;
    assert.deepEqual((await list("2026-12-01", "2026-12-31")).map((p) => [p.salesman_id, p.amount]), [[ALI, 500]]);
    assert.equal((await list("2026-11-01", "2026-11-30")).length, 0);
    await db.exec(`UPDATE public.expenses SET status = 'cancelled'`);
    assert.equal((await list("2026-12-01", "2026-12-31")).length, 0);
    await as(CASHIER, "view_pos");
    await assert.rejects(list("2026-12-01", "2026-12-31"), /Ijazat/);
  } finally { await db.close(); }
});

test("the admin switch turns the Salesman box on or off, and a switched-off business earns no commission on new bills", async () => {
  const { db, as, sale } = await setup();
  try {
    const list = async () => (await db.query<{ r: { enabled: boolean; canCustom: boolean; canSwitch: boolean; members: unknown[] } }>("SELECT public.pos_list_salesmen() AS r")).rows[0]!.r;
    await as(CASHIER, "view_pos create_sale");
    await assert.rejects(db.query("SELECT public.pos_set_salesman_commission_on(true)"), /Ijazat/);
    assert.equal((await list()).canSwitch, false);
    await as(ALI, "manage_users view_pos");
    await db.query("SELECT public.pos_set_salesman_commission_on(true)");
    // On with no percentage set for anyone: the box still shows, with every active staff member.
    const on = await list();
    assert.equal(on.enabled, true);
    assert.equal(on.canSwitch, true);
    assert.equal(on.members.length, 2);
    await db.query(`SELECT public.pos_set_salesman_commission('${ALI}', 10)`);
    await db.query("SELECT public.pos_set_salesman_commission_on(false)");
    await as(CASHIER, "view_pos create_sale");
    assert.equal((await list()).enabled, false);
    const off = await sale(", payload", `'sale', '${CASHIER}', '{"salesmanId":"${ALI}"}'`);
    assert.equal(Number(off.commission_pct), 0);
  } finally { await db.close(); }
});

test("only an admin or manager can type a custom commission % on a bill; it stays private and survives a re-save", async () => {
  const { db, as, sale } = await setup();
  const role = (r: string) => db.exec(`SET test.role = '${r}'`);
  const payload = async (id: string) => JSON.stringify((await db.query<{ payload: unknown }>(`SELECT payload FROM public.pos_sales WHERE id = '${id}'`)).rows[0]!.payload);
  const custom = async (id: string) => (await db.query<{ custom: boolean }>(`SELECT custom FROM public.pos_sale_commission WHERE sale_id = '${id}'`)).rows[0]?.custom;
  const saved = async (id: string) => Number((await db.query<{ pct: string }>(`SELECT pct FROM public.pos_sale_commission WHERE sale_id = '${id}'`)).rows[0]!.pct);
  try {
    await as(ALI, "manage_users view_pos");
    await db.query("SELECT public.pos_set_salesman_commission_on(true)");
    await db.query(`SELECT public.pos_set_salesman_commission('${ALI}', 10)`);
    // A cashier's typed percentage is ignored and removed from the bill.
    await as(CASHIER, "view_pos create_sale"); await role("cashier");
    const tried = await sale(", payload", `'sale', '${CASHIER}', '{"salesmanId":"${ALI}","commissionPct":"90"}'`);
    assert.equal(Number(tried.commission_pct), 10);
    assert.ok(!(await payload(tried.id)).includes("commissionPct"));
    await assert.rejects(db.query(`SELECT public.pos_sale_custom_commission('${tried.id}')`), /Ijazat/);
    // A manager sets 25% for a salesman with a percentage, and 7.5% for one without.
    await role("manager");
    const set = await sale(", payload", `'sale', '${CASHIER}', '{"salesmanId":"${ALI}","commissionPct":"25"}'`);
    assert.equal(Number(set.commission_pct), 25);
    assert.equal(await custom(set.id), true);
    assert.ok(!(await payload(set.id)).includes("commissionPct"));
    const none = await sale(", payload", `'sale', '${CASHIER}', '{"commissionPct":"7.5"}'`);
    assert.equal(none.salesman_id, CASHIER);
    assert.equal(Number(none.commission_pct), 7.5);
    // Empty, out of range or junk means the usual percentage.
    for (const bad of ["", "101", "abc"]) assert.equal(Number((await sale(", payload", `'sale', '${CASHIER}', '{"salesmanId":"${ALI}","commissionPct":"${bad}"}'`)).commission_pct), 10);
    assert.equal(Number((await db.query<{ p: string }>(`SELECT public.pos_sale_custom_commission('${set.id}') AS p`)).rows[0]!.p), 25);
    // A cashier re-saving that bill keeps the custom percentage, but cannot borrow it for another salesman.
    await role("cashier");
    const again = await sale(", payload", `'sale', '${CASHIER}', '{"salesmanId":"${ALI}","commissionFrom":"${set.id}"}'`);
    assert.equal(Number(again.commission_pct), 25);
    assert.ok(!(await payload(again.id)).includes("commissionFrom"));
    const other = await sale(", payload", `'sale', '${CASHIER}', '{"commissionFrom":"${set.id}"}'`);
    assert.equal(other.commission_pct, null);
    // A manager re-saving with the box emptied goes back to the usual percentage; the return follows its bill.
    await role("manager");
    assert.equal(Number((await sale(", payload", `'sale', '${CASHIER}', '{"salesmanId":"${ALI}","commissionPct":"","commissionFrom":"${set.id}"}'`)).commission_pct), 10);
    assert.equal(Number((await sale(", ref_sale_id", `'return', '${CASHIER}', '${set.id}'`)).commission_pct), 25);
    // An estimate edited in place: the manager's percentage is kept privately, a cashier's is dropped.
    await db.query(`UPDATE public.pos_sales SET payload = '{"commissionPct":"40"}' WHERE id = '${tried.id}'`);
    assert.equal(await saved(tried.id), 40);
    await role("cashier");
    await db.query(`UPDATE public.pos_sales SET payload = '{"commissionPct":"99"}' WHERE id = '${tried.id}'`);
    assert.equal(await saved(tried.id), 40);
    assert.ok(!(await payload(tried.id)).includes("commissionPct"));
  } finally { await db.close(); }
});
