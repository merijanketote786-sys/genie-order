import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const WS = "00000000-0000-0000-0000-0000000000aa";
const ADMIN = "00000000-0000-0000-0000-000000000001";
const OLD_STAFF = "00000000-0000-0000-0000-000000000002"; // existing member, never given a POS role
const OLD_CASHIER = "00000000-0000-0000-0000-000000000003"; // existing member with an explicit lower role
const OLD_MANAGER = "00000000-0000-0000-0000-000000000004"; // existing member with an explicit manager role
const NEW_STAFF = "00000000-0000-0000-0000-000000000005"; // added after the migration, no POS role row
const BLOCKED = "00000000-0000-0000-0000-000000000006";
const OTHER_WS = "00000000-0000-0000-0000-0000000000bb";
const OTHER_USER = "00000000-0000-0000-0000-000000000007";

const sql = (f: string) => readFileSync(new URL(`../../drizzle/migrations/${f}`, import.meta.url), "utf8");

/** Smallest schema the role functions need. pos_role starts as the old (0020) version, exactly as in production. */
async function setup() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    CREATE TABLE public.profiles (id uuid PRIMARY KEY, full_name text, is_active boolean NOT NULL DEFAULT true, workspace_id uuid NOT NULL);
    CREATE TABLE public.user_roles (user_id uuid NOT NULL, workspace_id uuid NOT NULL, role text NOT NULL);
    CREATE TABLE public.audit_log (workspace_id uuid, action text, entity text, entity_id uuid, details jsonb, created_by uuid);
    CREATE TABLE public.pos_settings (workspace_id uuid PRIMARY KEY, pin_hash text);
    CREATE TABLE public.pos_stores (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, name text, is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE public.pos_member_roles (
      workspace_id uuid NOT NULL, user_id uuid NOT NULL,
      role text NOT NULL CHECK (role IN ('manager','cashier','salesman','staff')),
      updated_at timestamptz NOT NULL DEFAULT now(), perms text[], store_ids uuid[], default_store_id uuid,
      PRIMARY KEY (workspace_id, user_id));
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT p.workspace_id FROM public.profiles p WHERE p.id = auth.uid() $$;
    CREATE FUNCTION public.has_role(_user_id uuid, _role text) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id
        WHERE ur.user_id = _user_id AND ur.role = _role AND ur.workspace_id = p.workspace_id AND p.is_active) $$;
    CREATE FUNCTION public.is_active_team_member(_user_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user_id AND p.is_active
        AND p.workspace_id = (SELECT p2.workspace_id FROM public.profiles p2 WHERE p2.id = auth.uid())) $$;
    -- 0020 pos_role, unchanged: the fallback is "manager"
    CREATE FUNCTION public.pos_role(_uid uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT CASE WHEN public.has_role(_uid, 'admin') THEN 'admin'
        ELSE coalesce((SELECT role FROM public.pos_member_roles WHERE user_id = _uid AND workspace_id = public.current_workspace()), 'manager') END $$;
    INSERT INTO public.profiles VALUES
      ('${ADMIN}', 'Admin', true, '${WS}'), ('${OLD_STAFF}', 'Old staff', true, '${WS}'), ('${OLD_CASHIER}', 'Cashier', true, '${WS}'),
      ('${OLD_MANAGER}', 'Manager', true, '${WS}'), ('${BLOCKED}', 'Blocked', false, '${WS}'), ('${OTHER_USER}', 'Other', true, '${OTHER_WS}');
    INSERT INTO public.user_roles VALUES
      ('${ADMIN}', '${WS}', 'admin'), ('${OLD_STAFF}', '${WS}', 'staff'), ('${OLD_CASHIER}', '${WS}', 'staff'),
      ('${OLD_MANAGER}', '${WS}', 'staff'), ('${BLOCKED}', '${WS}', 'staff'), ('${OTHER_USER}', '${OTHER_WS}', 'admin');
    INSERT INTO public.pos_member_roles (workspace_id, user_id, role) VALUES ('${WS}', '${OLD_CASHIER}', 'cashier'), ('${WS}', '${OLD_MANAGER}', 'manager');
  `);
  await db.exec(sql("0115_quick_pos_staff_permission.sql")); // pos_perms (latest)
  await db.exec(sql("0040_pos_member_custom_perms.sql")); // pos_user_perms / pos_can / pos_set_member_perms
  const as = (uid: string) => db.exec(`SET test.uid = '${uid}'`);
  const q = async <T,>(text: string) => (await db.query<T>(text)).rows;
  const roleOf = async (uid: string) => (await q<{ r: string }>(`SELECT public.pos_role('${uid}') AS r`))[0]!.r;
  const can = async (uid: string, perm: string) => { await as(uid); return (await q<{ c: boolean }>(`SELECT public.pos_can('${perm}') AS c`))[0]!.c; };
  const rows = () => q<{ user_id: string; role: string; perms: string[] | null }>("SELECT user_id, role, perms FROM public.pos_member_roles ORDER BY user_id");
  return { db, as, q, roleOf, can, rows };
}

const SENSITIVE = ["cancel_invoice", "edit_price", "edit_stock", "edit_products", "view_profit", "view_reports", "view_accounting", "create_journal", "view_ledger", "view_pnl", "view_balance_sheet", "manage_users", "settings"];

test("before the migration a user without a POS role is a manager (the bug)", async () => {
  const { db, as, roleOf, can } = await setup();
  try {
    await as(OLD_STAFF);
    assert.equal(await roleOf(OLD_STAFF), "manager");
    assert.equal(await can(OLD_STAFF, "cancel_invoice"), true);
  } finally { await db.close(); }
});

test("backfill keeps every existing member's current access and changes no existing row", async () => {
  const { db, as, roleOf, can, rows } = await setup();
  try {
    const before = await rows();
    await db.exec(sql("0121_pos_default_role_staff.sql"));
    await as(ADMIN);
    // Explicit rows now exist for the member who had none, and they are still a manager: nothing is downgraded.
    const after = await rows();
    for (const b of before) assert.deepEqual(after.find((a) => a.user_id === b.user_id), b, "an existing row was changed");
    assert.equal(after.find((a) => a.user_id === OLD_STAFF)?.role, "manager");
    assert.equal(await roleOf(OLD_STAFF), "manager");
    assert.equal(await roleOf(OLD_CASHIER), "cashier");
    assert.equal(await roleOf(OLD_MANAGER), "manager");
    assert.equal(await roleOf(ADMIN), "admin");
    assert.equal(await can(OLD_STAFF, "cancel_invoice"), true);
    assert.equal(await can(OLD_CASHIER, "cancel_invoice"), false);
    // Admins get no row (their role comes from user_roles), and other businesses' admins are untouched.
    assert.ok(!after.some((a) => a.user_id === ADMIN || a.user_id === OTHER_USER));
  } finally { await db.close(); }
});

test("the migration is safe to run twice", async () => {
  const { db, rows } = await setup();
  try {
    await db.exec(sql("0121_pos_default_role_staff.sql"));
    const once = await rows();
    await db.exec(sql("0121_pos_default_role_staff.sql"));
    assert.deepEqual(await rows(), once);
  } finally { await db.close(); }
});

test("a member added after the migration without a role is staff and cannot do anything sensitive", async () => {
  const { db, as, roleOf, can } = await setup();
  try {
    await db.exec(sql("0121_pos_default_role_staff.sql"));
    await db.exec(`INSERT INTO public.profiles VALUES ('${NEW_STAFF}', 'New', true, '${WS}'); INSERT INTO public.user_roles VALUES ('${NEW_STAFF}', '${WS}', 'staff');`);
    await as(NEW_STAFF);
    assert.equal(await roleOf(NEW_STAFF), "staff");
    for (const perm of SENSITIVE) assert.equal(await can(NEW_STAFF, perm), false, `staff must not have ${perm}`);
    for (const perm of ["view_pos", "create_sale", "quick_pos"]) assert.equal(await can(NEW_STAFF, perm), true, `staff should keep ${perm}`);
    // The profit/cost and accounting groups specifically.
    const perms = (await db.query<{ p: string[] }>("SELECT public.pos_user_perms(auth.uid()) AS p")).rows[0]!.p;
    assert.deepEqual([...perms].sort(), ["create_sale", "quick_pos", "view_pos"]);
  } finally { await db.close(); }
});

test("removing a member's role row falls back to staff, never manager", async () => {
  const { db, as, roleOf, can } = await setup();
  try {
    await db.exec(sql("0121_pos_default_role_staff.sql"));
    await db.exec(`DELETE FROM public.pos_member_roles WHERE user_id = '${OLD_MANAGER}'`); // what adopt/detach/delete do
    await as(OLD_MANAGER);
    assert.equal(await roleOf(OLD_MANAGER), "staff");
    assert.equal(await can(OLD_MANAGER, "cancel_invoice"), false);
    assert.equal(await can(OLD_MANAGER, "edit_stock"), false);
  } finally { await db.close(); }
});

test("a demoted admin (admin role removed, no POS row) is staff", async () => {
  const { db, as, roleOf, can } = await setup();
  try {
    await db.exec(sql("0121_pos_default_role_staff.sql"));
    await db.exec(`DELETE FROM public.user_roles WHERE user_id = '${ADMIN}' AND role = 'admin'; INSERT INTO public.user_roles VALUES ('${ADMIN}', '${WS}', 'staff')`);
    await as(ADMIN);
    assert.equal(await roleOf(ADMIN), "staff");
    assert.equal(await can(ADMIN, "settings"), false);
  } finally { await db.close(); }
});

test("saving permissions or store access for a brand-new member creates a staff row, not a manager row", async () => {
  const { db, as, rows } = await setup();
  try {
    await db.exec(sql("0121_pos_default_role_staff.sql"));
    await db.exec(`INSERT INTO public.profiles VALUES ('${NEW_STAFF}', 'New', true, '${WS}'); INSERT INTO public.user_roles VALUES ('${NEW_STAFF}', '${WS}', 'staff');`);
    const store = (await db.query<{ id: string }>(`INSERT INTO public.pos_stores (workspace_id, name) VALUES ('${WS}', 'Main') RETURNING id`)).rows[0]!.id;
    await as(ADMIN);
    await db.query(`SELECT public.pos_set_member_stores('${NEW_STAFF}', ARRAY['${store}']::uuid[], NULL)`);
    assert.equal((await rows()).find((r) => r.user_id === NEW_STAFF)?.role, "staff");
    await db.exec(`DELETE FROM public.pos_member_roles WHERE user_id = '${NEW_STAFF}'`);
    await db.query(`SELECT public.pos_set_member_perms('${NEW_STAFF}', ARRAY['view_pos','create_sale']::text[])`);
    assert.equal((await rows()).find((r) => r.user_id === NEW_STAFF)?.role, "staff");
    // an existing manager keeps their role when their stores are changed
    await db.query(`SELECT public.pos_set_member_stores('${OLD_MANAGER}', ARRAY['${store}']::uuid[], NULL)`);
    assert.equal((await rows()).find((r) => r.user_id === OLD_MANAGER)?.role, "manager");
  } finally { await db.close(); }
});

test("an admin can still grant a higher role on purpose", async () => {
  const { db, as, roleOf, can } = await setup();
  try {
    await db.exec(sql("0121_pos_default_role_staff.sql"));
    await as(ADMIN);
    await db.exec(`UPDATE public.pos_member_roles SET role = 'cashier' WHERE user_id = '${OLD_STAFF}'`);
    assert.equal(await roleOf(OLD_STAFF), "cashier");
    assert.equal(await can(OLD_STAFF, "cancel_invoice"), false);
    assert.equal(await can(OLD_STAFF, "return_sale"), true);
  } finally { await db.close(); }
});

// Static guards for the server code, which needs a live Supabase to run.
test("server code never falls back to manager and always sets an explicit POS role", () => {
  const admin = readFileSync(new URL("./admin.functions.ts", import.meta.url), "utf8");
  const access = readFileSync(new URL("./pos-access.functions.ts", import.meta.url), "utf8");
  assert.ok(!/\?\? "manager"/.test(access), "pos-access.functions.ts must not default to manager");
  const fn = (name: string) => {
    const start = admin.indexOf(`export const ${name} =`);
    assert.ok(start >= 0, `${name} not found`);
    const next = admin.indexOf("\nexport const ", start + 10);
    return admin.slice(start, next < 0 ? undefined : next);
  };
  assert.match(fn("createAppUser"), /ensurePosStaffRole\(userId, ws\)/);
  assert.match(fn("createAppUser"), /delete\(\)\.eq\("user_id", userId\)\.eq\("role", "admin"\)/, "a staff account must not keep the trigger's admin role");
  assert.match(fn("adoptAppUser"), /ensurePosStaffRole\(data\.userId, ws\)/);
  assert.match(fn("updateUserAccess"), /ensurePosStaffRole\(data\.userId, targetWs\)/);
  // detach makes the user admin of their own business: no role row may be left behind
  assert.match(fn("detachAppUser"), /pos_member_roles"\)\.delete\(\)/);
  assert.ok(!/pos_member_roles"\)\.insert[^;]*manager/.test(admin));
  // no migration newer than 0120 may reintroduce a manager default
  for (const f of readdirSync(new URL("../../drizzle/migrations/", import.meta.url)).filter((n) => /^01(2[1-9]|[3-9]\d)_.*\.sql$/.test(n))) {
    assert.ok(!/coalesce\([^;]*'manager'\)/.test(sql(f)), `${f} reintroduces a manager fallback`);
  }
});
