import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { demoConfig, isDemoUser, DEMO_USER_ID } from "./demo-guard";

// H6/H7: owner bootstrap, signup roles, pending signups, demo account. Offline PGlite; nothing connects to a real database.
const mig = readFileSync(new URL("../../drizzle/migrations/0133_owner_signup_demo_hardening.sql", import.meta.url), "utf8");
const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

const OWNER_EMAIL = "hhtraders008@gmail.com";
const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const C = "00000000-0000-0000-0000-00000000000c";

async function fresh(opts: { ownerAlready?: boolean } = {}) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    CREATE EXTENSION pgcrypto;
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz, encrypted_password text, banned_until timestamptz, raw_user_meta_data jsonb);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    CREATE TYPE public.app_role AS ENUM ('admin','staff');
    CREATE TABLE public.profiles (id uuid PRIMARY KEY, full_name text, is_active boolean NOT NULL DEFAULT true, workspace_id uuid, role text);
    CREATE TABLE public.user_roles (user_id uuid NOT NULL, role public.app_role NOT NULL, workspace_id uuid NOT NULL, UNIQUE(user_id, role, workspace_id));
    CREATE TABLE public.signup_requests (user_id uuid PRIMARY KEY, login_email text, approved_at timestamptz);
    CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id
        WHERE ur.user_id = _user_id AND ur.role = _role AND ur.workspace_id = p.workspace_id) $$;
    CREATE FUNCTION public.pos_check_line_products(_p jsonb, _kind text) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT p.workspace_id FROM public.profiles p WHERE p.id = auth.uid() $$;
    CREATE FUNCTION public.handle_new_user() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
    CREATE FUNCTION public.grant_admin_for_owner_email() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
  `);
  if (opts.ownerAlready) {
    await db.exec(`INSERT INTO auth.users VALUES ('${A}', '${OWNER_EMAIL}', now(), 'x', NULL, '{}'),
      ('${B}', 'demo@hbpos.demo', now(), 'known-public-pw', NULL, '{}')`);
  } else {
    await db.exec(`INSERT INTO auth.users VALUES ('11111111-1111-4111-8111-111111111111', 'demo@hbpos.demo', now(), 'known-public-pw', NULL, '{}')`);
  }
  await db.exec(mig);
  // test triggers use the migrated function
  await db.exec(`CREATE TRIGGER t_new AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();`);
  return db;
}
const as = async (db: PGlite, uid: string | null) => { await db.query("SELECT set_config('test.uid', $1, false)", [uid ?? ""]); };
const one = async <T,>(db: PGlite, q: string) => ((await db.query(q)).rows[0] as T);

test("H6-1. public signup (any e-mail, including the old owner address) gets its own workspace and is never platform owner", async () => {
  const db = await fresh();
  await db.exec(`INSERT INTO auth.users VALUES ('${B}', '${OWNER_EMAIL}', now(), 'x', NULL, '{}'), ('${C}', 'someone@example.com', now(), 'x', NULL, '{}')`);
  for (const u of [B, C]) {
    const p = await one<{ workspace_id: string; role: string }>(db, `SELECT workspace_id, role FROM public.profiles WHERE id='${u}'`);
    assert.equal(p.workspace_id, u);
    await as(db, u);
    assert.equal((await one<{ o: boolean }>(db, "SELECT public.is_platform_owner() AS o")).o, false);
  }
  await db.close();
});

test("H6-2. the retired owner-email trigger grants nothing", async () => {
  const db = await fresh();
  await db.exec(`INSERT INTO auth.users VALUES ('${B}', '${OWNER_EMAIL}', now(), 'x', NULL, '{}')`);
  await db.exec(`CREATE TRIGGER t_conf AFTER UPDATE ON auth.users FOR EACH ROW EXECUTE FUNCTION public.grant_admin_for_owner_email()`);
  await db.exec(`UPDATE auth.users SET email_confirmed_at = now() WHERE id='${B}'`);
  assert.equal((await one<{ n: string }>(db, "SELECT count(*)::text n FROM public.platform_owners")).n, "0");
  await db.close();
});

test("H6-3. owner bootstrap needs the trusted path: clients cannot read, write or call it; service_role can, once, for a confirmed admin", async () => {
  const db = await fresh();
  const priv = async (sql: string) => (await one<{ v: boolean }>(db, sql)).v;
  for (const r of ["anon", "authenticated"]) {
    assert.equal(await priv(`SELECT has_function_privilege('${r}', 'public.bootstrap_platform_owner(uuid)', 'EXECUTE') v`), false);
    assert.equal(await priv(`SELECT has_function_privilege('${r}', 'public.is_platform_owner_user(uuid)', 'EXECUTE') v`), false);
    assert.equal(await priv(`SELECT has_function_privilege('${r}', 'public.demo_account_set_enabled(boolean,text)', 'EXECUTE') v`), false);
    for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) assert.equal(await priv(`SELECT has_table_privilege('${r}', 'public.platform_owners', '${p}') v`), false);
  }
  assert.equal(await priv(`SELECT has_function_privilege('service_role', 'public.bootstrap_platform_owner(uuid)', 'EXECUTE') v`), true);
  assert.equal((await one<{ r: boolean }>(db, "SELECT relrowsecurity r FROM pg_class WHERE relname='platform_owners'")).r, true);
  // unconfirmed / non-admin refused
  await db.exec(`INSERT INTO auth.users VALUES ('${B}', 'x@example.com', NULL, 'x', NULL, '{}'), ('${C}', 'y@example.com', now(), 'x', NULL, '{}')`);
  await assert.rejects(db.exec(`SELECT public.bootstrap_platform_owner('${B}')`), /not confirmed/);
  await db.exec(`DELETE FROM public.user_roles WHERE user_id='${C}'`);
  await assert.rejects(db.exec(`SELECT public.bootstrap_platform_owner('${C}')`), /workspace admin/);
  await db.exec(`INSERT INTO public.user_roles VALUES ('${C}', 'admin', '${C}')`);
  await db.exec(`SELECT public.bootstrap_platform_owner('${C}')`);
  await as(db, C);
  assert.equal(await priv("SELECT public.is_platform_owner() v"), true);
  await db.exec(`INSERT INTO auth.users VALUES ('${A}', 'z@example.com', now(), 'x', NULL, '{}')`);
  await db.exec(`INSERT INTO public.user_roles VALUES ('${A}', 'admin', '${A}') ON CONFLICT DO NOTHING`);
  await assert.rejects(db.exec(`SELECT public.bootstrap_platform_owner('${A}')`), /already exists/);
  await db.close();
});

test("H6-4. the existing owner keeps access (one-time backfill); a lookalike address registered later does not", async () => {
  const db = await fresh({ ownerAlready: true });
  await db.exec(`INSERT INTO public.profiles VALUES ('${A}', '', true, '${A}', 'admin'); INSERT INTO public.user_roles VALUES ('${A}', 'admin', '${A}')`);
  await as(db, A);
  assert.equal((await one<{ o: boolean }>(db, "SELECT public.is_platform_owner() o")).o, true);
  assert.equal((await one<{ o: boolean }>(db, `SELECT public.is_platform_owner_user('${A}') o`)).o, true);
  // listed but no longer admin: not owner
  await db.exec(`DELETE FROM public.user_roles WHERE user_id='${A}'`);
  assert.equal((await one<{ o: boolean }>(db, "SELECT public.is_platform_owner() o")).o, false);
  await db.close();
});

test("H6-5. self-promotion and role assignment: a non-owner admin is not platform owner and cannot add owners (table is closed to clients)", async () => {
  const db = await fresh();
  await db.exec(`INSERT INTO public.profiles VALUES ('${C}', '', true, '${C}', 'admin'); INSERT INTO public.user_roles VALUES ('${C}', 'admin', '${C}')`);
  await as(db, C);
  await db.exec("SET ROLE authenticated");
  await assert.rejects(db.exec(`INSERT INTO public.platform_owners (user_id) VALUES ('${C}')`), /permission denied/);
  await assert.rejects(db.exec(`SELECT public.bootstrap_platform_owner('${C}')`), /permission denied/);
  await db.exec("RESET ROLE");
  assert.equal((await one<{ o: boolean }>(db, "SELECT public.is_platform_owner() o")).o, false);
  await db.close();
});

test("H6-6. a pending phone signup has no workspace in the database; approved, adopted or ordinary users do", async () => {
  const db = await fresh();
  await db.exec(`INSERT INTO public.profiles VALUES ('${B}', '', true, '${B}', 'admin'), ('${C}', '', true, '${C}', 'admin'), ('${A}', '', true, '${C}', 'staff')`);
  await db.exec(`INSERT INTO public.signup_requests VALUES ('${B}', 'p92@phone', NULL), ('${A}', 'p93@phone', NULL)`);
  await as(db, B);
  assert.equal((await one<{ w: string | null }>(db, "SELECT public.current_workspace() w")).w, null);
  await as(db, A); // moved into another workspace by the owner: no longer pending
  assert.equal((await one<{ w: string }>(db, "SELECT public.current_workspace() w")).w, C);
  await as(db, C);
  assert.equal((await one<{ w: string }>(db, "SELECT public.current_workspace() w")).w, C);
  await db.exec(`UPDATE public.signup_requests SET approved_at = now() WHERE user_id='${B}'`);
  await as(db, B);
  assert.equal((await one<{ w: string }>(db, "SELECT public.current_workspace() w")).w, B);
  await db.close();
});

test("H7-1. the public demo login cannot authenticate any more: password replaced, account banned; only service_role can re-enable it", async () => {
  const db = await fresh();
  const d = await one<{ pw: string; banned: string | null; ok: boolean }>(db, `SELECT encrypted_password pw, banned_until::text banned, (encrypted_password = crypt('hbpos-demo-2026', encrypted_password)) ok FROM auth.users WHERE id='${DEMO_USER_ID}'`);
  assert.notEqual(d.pw, "known-public-pw");
  assert.equal(d.ok, false);
  assert.match(String(d.banned), /^2999-01-01/);
  await assert.rejects(db.exec(`SELECT public.demo_account_set_enabled(true, 'short')`), /at least 12/);
  await db.exec(`SELECT public.demo_account_set_enabled(true, 'a-long-operator-chosen-pw')`);
  const e = await one<{ banned: string | null; ok: boolean }>(db, `SELECT banned_until::text banned, (encrypted_password = crypt('a-long-operator-chosen-pw', encrypted_password)) ok FROM auth.users WHERE id='${DEMO_USER_ID}'`);
  assert.equal(e.banned, null); assert.equal(e.ok, true);
  await db.exec(`SELECT public.demo_account_set_enabled(false)`);
  assert.match(String((await one<{ b: string }>(db, `SELECT banned_until::text b FROM auth.users WHERE id='${DEMO_USER_ID}'`)).b), /^2999-01-01/);
  await db.close();
});

test("H7-1b. with pgcrypto in the extensions schema (Supabase): 0134 makes the switch work and the daily reset keeps its hands off the login", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  const m = src("drizzle/migrations/0134_demo_login_stays_off.sql");
  const known = `(encrypted_password = extensions.crypt('known-public-pw', encrypted_password))`;
  const state = () => one<{ banned: string | null; known: boolean }>(db, `SELECT banned_until::text banned, ${known} known FROM auth.users`);
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto SCHEMA extensions; CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, encrypted_password text, banned_until timestamptz, updated_at timestamptz);
    INSERT INTO auth.users VALUES ('${DEMO_USER_ID}', 'demo@hbpos.demo', extensions.crypt('known-public-pw', extensions.gen_salt('bf')), '2999-01-01');
    CREATE FUNCTION public.pos_reset_demo_workspace() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
    BEGIN
      UPDATE auth.users
      SET encrypted_password = crypt('known-public-pw', gen_salt('bf')),
          email = 'demo@hbpos.demo',
          updated_at = now()
      WHERE id = '${DEMO_USER_ID}';
    END; $$;`);
  await assert.rejects(db.exec(m), /0133 must be applied before 0134/);
  await db.exec("ROLLBACK");
  const from = mig.indexOf("CREATE OR REPLACE FUNCTION public.demo_account_set_enabled");
  await db.exec(mig.slice(from));
  await assert.rejects(db.exec("SELECT public.demo_account_set_enabled(false)"), /gen_salt/);   // the 0133 fault this migration repairs
  await db.exec(m);
  assert.deepEqual(await state(), { banned: "2999-01-01 00:00:00+00", known: false });
  await db.exec("SELECT public.demo_account_set_enabled(true, 'a-long-operator-chosen-pw'); SELECT public.pos_reset_demo_workspace()");
  assert.deepEqual(await state(), { banned: null, known: false });
  assert.equal((await one<{ ok: boolean }>(db, "SELECT (encrypted_password = extensions.crypt('a-long-operator-chosen-pw', encrypted_password)) ok FROM auth.users")).ok, true);
  await db.exec("SELECT public.demo_account_set_enabled(false)");
  assert.match(String((await state()).banned), /^2999-01-01/);
  await db.exec(m);   // safe to run again
  await db.close();
});

test("H7-2. demo credentials are not in the app source; the demo button needs an explicit build flag; the demo user cannot manage accounts", () => {
  const auth = src("src/routes/auth.tsx");
  assert.ok(!/hbpos-demo-2026/.test(auth) && !/demo@hbpos\.demo/.test(auth));
  assert.ok(!/hbpos-demo-2026/.test(src("src/lib/admin.functions.ts")));
  assert.equal(demoConfig({}), null);
  assert.equal(demoConfig({ VITE_DEMO_ENABLED: "true", VITE_DEMO_EMAIL: "d@x.test" }), null);
  assert.equal(demoConfig({ VITE_DEMO_ENABLED: "false", VITE_DEMO_EMAIL: "d@x.test", VITE_DEMO_PASSWORD: "p" }), null);
  assert.deepEqual(demoConfig({ VITE_DEMO_ENABLED: "true", VITE_DEMO_EMAIL: "d@x.test", VITE_DEMO_PASSWORD: "p" }), { email: "d@x.test", password: "p" });
  assert.equal(isDemoUser(DEMO_USER_ID), true);
  assert.equal(isDemoUser(A), false);
  const admin = src("src/lib/admin.functions.ts");
  assert.match(admin, /async function isAdminUser[\s\S]{0,300}isDemoUser\(userId\)\) return false/);
  assert.ok(!/OWNER_EMAIL/.test(admin) && !/@gmail\.com/.test(admin));
  assert.ok(!/@gmail\.com/.test(src("src/lib/owner-workspace.server.ts")));
});

test("H7-3. the demo workspace is its own tenant: demo data is keyed to the demo workspace id and the demo user is not a platform owner", async () => {
  const db = await fresh();
  const demo = DEMO_USER_ID;
  await db.exec(`INSERT INTO public.profiles VALUES ('${demo}', '', true, '${demo}', 'admin'), ('${C}', '', true, '${C}', 'admin')`);
  await db.exec(`INSERT INTO public.user_roles VALUES ('${demo}', 'admin', '${demo}'), ('${C}', 'admin', '${C}')`);
  await as(db, demo);
  assert.equal((await one<{ o: boolean }>(db, "SELECT public.is_platform_owner() o")).o, false);
  assert.equal((await one<{ w: string }>(db, "SELECT public.current_workspace() w")).w, demo);
  await as(db, C);
  assert.notEqual((await one<{ w: string }>(db, "SELECT public.current_workspace() w")).w, demo);
  await db.close();
});

test("H6-7. migration 0133 structure: journal, prerequisites, no destructive statement, Needs 0132", () => {
  const j = JSON.parse(src("drizzle/migrations/meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  const last = j.entries[133]!, prev = j.entries[132]!;
  assert.equal(last.tag, "0133_owner_signup_demo_hardening"); assert.equal(last.idx, 133); assert.ok(last.when > prev.when);
  assert.match(mig, /Needs 0132/); assert.match(mig, /0132 must be applied before 0133/);
  assert.ok(!/\bDROP\s+(TABLE|SCHEMA)\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i.test(mig));
  const man = JSON.parse(src("tools/migrations/migration-manifest.json")) as { migrations?: Record<string, unknown> | unknown[] };
  assert.ok(JSON.stringify(man).includes("0133_owner_signup_demo_hardening"));
});

test("H6-8. role assignment is enforced by the database (real 0015 guard): staff cannot self-promote, an admin cannot reach another workspace, an admin can manage its own", async () => {
  const db = await fresh();
  const g = readFileSync(new URL("../../drizzle/migrations/0015_harden_user_roles_and_workspace_settings_delete.sql", import.meta.url), "utf8");
  await db.exec(g.slice(g.indexOf("CREATE OR REPLACE FUNCTION public.user_roles_guard"), g.indexOf("-- 2)")));
  await db.exec(`INSERT INTO public.profiles VALUES ('${A}', '', true, '${C}', 'staff'), ('${B}', '', true, '${B}', 'admin'), ('${C}', '', true, '${C}', 'admin')`);
  await db.exec(`INSERT INTO public.user_roles VALUES ('${A}', 'staff', '${C}'), ('${B}', 'admin', '${B}'), ('${C}', 'admin', '${C}') ON CONFLICT DO NOTHING`);
  await db.exec(`DELETE FROM public.user_roles WHERE user_id='${A}' AND role='admin'`);
  await as(db, A); // staff in workspace C tries to make themselves admin (direct table access)
  await assert.rejects(db.exec(`INSERT INTO public.user_roles VALUES ('${A}', 'admin', '${C}')`), /only workspace admins/);
  await assert.rejects(db.exec(`UPDATE public.user_roles SET role='admin' WHERE user_id='${A}'`), /only workspace admins/);
  await as(db, B); // admin of workspace B tries to grant a role to a member of workspace C
  await assert.rejects(db.exec(`UPDATE public.user_roles SET role='admin' WHERE user_id='${A}'`), /outside your workspace/);
  await as(db, C); // the real admin of C still works
  await db.exec(`UPDATE public.user_roles SET role='admin' WHERE user_id='${A}'`);
  assert.equal((await one<{ r: string }>(db, `SELECT role::text r FROM public.user_roles WHERE user_id='${A}'`)).r, "admin");
  await db.close();
});

test("H6-9. current_workspace() stays SECURITY DEFINER: with the live profiles policies an admin gets a workspace, no recursion (staging rehearsal found INVOKER overflows the stack)", async () => {
  const db = await fresh();
  assert.equal((await one<{ d: boolean }>(db, "SELECT prosecdef d FROM pg_proc WHERE proname = 'current_workspace'")).d, true);
  await db.exec(`
    GRANT USAGE ON SCHEMA public, auth TO authenticated;
    GRANT SELECT ON public.profiles, public.user_roles, public.signup_requests TO authenticated;
    GRANT EXECUTE ON FUNCTION public.current_workspace(), public.has_role(uuid, public.app_role), auth.uid() TO authenticated;
    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Users can view own profile" ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id);
    CREATE POLICY "Workspace admins can view profiles" ON public.profiles FOR SELECT TO authenticated
      USING ((SELECT public.has_role(auth.uid(), 'admin'::public.app_role)) AND workspace_id = (SELECT public.current_workspace()));
    INSERT INTO public.profiles VALUES ('${C}', '', true, '${C}', 'admin'), ('${B}', '', true, '${C}', 'staff');
    INSERT INTO public.user_roles VALUES ('${C}', 'admin', '${C}') ON CONFLICT DO NOTHING;`);
  await as(db, C);
  await db.exec("SET ROLE authenticated");
  assert.equal((await one<{ w: string }>(db, "SELECT public.current_workspace() w")).w, C);
  assert.equal((await one<{ n: string }>(db, "SELECT count(*)::text n FROM public.profiles")).n, "2");   // the admin sees their own workspace's members
  await db.exec("RESET ROLE");
  await db.close();
});
