import { test, after } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import {
  buildManifest, compareManifest, declaredPrerequisites, functionHistory, hasRerunGuard, loadChain, overwriteHazards, predecessorOf, sha256,
  unsafeToRerun, validateChain, type Chain, type JournalEntry, type Manifest,
} from "../../tools/migrations/migration-chain";

// H5: the migration chain and the read-only SQL checks. Offline: nothing here connects to any real database.
const dirOf = (p: string) => new URL(`../../${p}`, import.meta.url);
const real = loadChain(new URL("../../drizzle/migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const errors = (c: Chain) => validateChain(c).filter((f) => f.level === "error");
const codes = (c: Chain) => errors(c).map((f) => f.code);

function fixture(entries: { tag: string; when: number; sql?: string }[], extraFiles: Record<string, string> = {}): Chain {
  const journal: JournalEntry[] = entries.map((e, i) => ({ idx: i, version: "7", when: e.when, tag: e.tag, breakpoints: true }));
  const files = new Map<string, string>(entries.map((e) => [e.tag, e.sql ?? "SELECT 1;"]));
  for (const [k, v] of Object.entries(extraFiles)) files.set(k, v);
  return { journal, files, fileNames: [...files.keys()].sort() };
}
const base = () => [{ tag: "0000_a", when: 100 }, { tag: "0001_b", when: 200 }, { tag: "0002_c", when: 300 }];

// ------------------------------------------------------------------ the real chain
test("H5-1. the real chain is consistent: contiguous, ordered, every file journaled, no transaction-unsafe statement, dependencies point backwards", () => {
  assert.deepEqual(errors(real), []);
  assert.equal(real.journal.length, real.fileNames.length);
  assert.equal(real.journal[real.journal.length - 1]!.tag, "0135_google_drive_auto_backup");
  for (const [i, e] of real.journal.entries()) assert.equal(Number(e.tag.slice(0, 4)), i);
});

test("H5-2. 0122-0132: dependency order and the replacement history of the security functions are exactly as documented", () => {
  const h = functionHistory(real);
  const after122 = (fn: string) => (h.get(fn)?.defs ?? []).map((t) => t.slice(0, 4)).filter((n) => n >= "0122");
  assert.deepEqual(after122("pos_check_sale_payload"), ["0122", "0123", "0125", "0127", "0128", "0131"]);
  assert.deepEqual(after122("pos_move_stock"), ["0128", "0131"]);
  assert.deepEqual(after122("pos_cancel_sale_core"), ["0130"]);
  assert.deepEqual(after122("pos_manufacture_v2"), ["0129", "0130"]);
  assert.deepEqual(after122("pos_manufacture"), ["0130"]);
  assert.deepEqual(after122("pos_save_purchase"), ["0131"]);
  assert.deepEqual(after122("pos_save_unlinked_return"), ["0124", "0125", "0131"]);
  assert.deepEqual(after122("pos_check_line_products"), ["0131", "0132"]);
  const need = (n: string) => declaredPrerequisites(real.files.get(real.journal.find((e) => e.tag.startsWith(n))!.tag)!);
  assert.ok(need("0127").includes(126) || need("0127").length > 0);
  assert.ok(need("0128").includes(127));
  assert.ok(need("0129").includes(116));
  assert.ok(need("0130").includes(128) && need("0130").includes(129));
  assert.ok(need("0131").includes(128) && need("0131").includes(130));
  assert.ok(need("0132").includes(131));
});

test("H5-3. dangerous re-runs are found: an older file that would overwrite a newer security definition; only 0129 refuses itself", () => {
  const hz = overwriteHazards(real);
  const has = (older: string, fn: string) => hz.some((x) => x.olderMigration.startsWith(older) && x.fn === fn);
  assert.ok(has("0123", "pos_check_sale_payload"));      // would put the pre-PIN-guard body back over the wrapper chain
  assert.ok(has("0125", "pos_check_sale_payload"));
  assert.ok(has("0128", "pos_check_sale_payload"));      // would drop the 0131 mapping check
  assert.ok(has("0128", "pos_move_stock"));              // would drop the 0131 wrapper (product must belong to the firm)
  assert.ok(has("0131", "pos_check_line_products"));     // would drop the 0132 explicit-custom rule
  assert.ok(has("0122", "pos_save_doc_v3"));             // would drop the 0125 PIN guard
  assert.ok(has("0125", "pos_save_unlinked_return"));    // would drop the 0131 mapping check
  assert.equal(hz.some((x) => x.olderMigration.startsWith("0129") && x.fn === "pos_manufacture_v2"), false);   // guarded
  assert.equal(hasRerunGuard(real.files.get("0129_pos_manufacture_v2_unit_ambiguity_fix")!), true);
  assert.equal(hasRerunGuard(real.files.get("0130_pos_stock_lock_order")!), false);
  assert.ok(unsafeToRerun(real).has("0130_pos_stock_lock_order") === false);   // 0130 only wraps by rename (guarded by to_regprocedure) and re-defines functions nothing newer replaces
});

test("H5-4. the manifest matches the files now; an edited, new or removed migration is reported", () => {
  const m = JSON.parse(readFileSync(dirOf("tools/migrations/migration-manifest.json"), "utf8")) as Manifest;
  assert.deepEqual(compareManifest(real, m), []);
  const edited: Chain = { ...real, files: new Map(real.files).set("0130_pos_stock_lock_order", real.files.get("0130_pos_stock_lock_order") + "\n-- sneaky edit") };
  assert.deepEqual(compareManifest(edited, m).map((f) => f.code), ["manifest-edited"]);
  assert.deepEqual(compareManifest(fixture([...base(), { tag: "0003_d", when: 400 }]), buildManifest(fixture(base()))).map((f) => f.code), ["manifest-new"]);
  assert.deepEqual(compareManifest(fixture(base().slice(0, 2)), buildManifest(fixture(base()))).map((f) => f.code), ["manifest-removed"]);
  assert.equal(sha256("a\r\nb"), sha256("a\nb"));   // a Windows checkout hashes like git's copy
});

test("H5-5. out-of-order, missing, duplicate and unjournaled migrations are detected", () => {
  assert.deepEqual(codes(fixture(base())), []);
  assert.ok(codes(fixture([{ tag: "0000_a", when: 100 }, { tag: "0001_b", when: 300 }, { tag: "0002_c", when: 200 }])).includes("journal-when-order"));   // would be skipped silently by drizzle
  assert.ok(codes(fixture([{ tag: "0000_a", when: 100 }, { tag: "0001_b", when: 100 }])).includes("journal-when-order"));
  assert.ok(codes(fixture([{ tag: "0000_a", when: 100 }, { tag: "0002_c", when: 200 }])).includes("journal-order"));                                    // a gap in numbering
  const missing = fixture(base()); missing.files.delete("0001_b"); missing.fileNames = [...missing.files.keys()].sort();
  assert.ok(codes(missing).includes("journal-file"));
  assert.ok(codes(fixture(base(), { "0003_unlisted": "SELECT 1;" })).includes("file-not-journaled"));
  assert.ok(codes(fixture(base(), { "0001_other": "SELECT 1;" })).includes("file-duplicate-number"));
  assert.ok(codes(fixture([{ tag: "0000_a", when: 100 }, { tag: "0000_a", when: 200 }])).includes("journal-duplicate"));
});

test("H5-6. statements the batch transaction cannot hold, and impossible dependencies, are detected", () => {
  for (const sql of ["CREATE INDEX CONCURRENTLY i ON t(a);", "ALTER TYPE t ADD VALUE 'x';", "BEGIN;\nSELECT 1;\nCOMMIT;", "VACUUM t;", "\\connect other"]) {
    assert.ok(codes(fixture([{ tag: "0000_a", when: 1, sql }])).includes("tx-unsafe"), sql);
  }
  assert.deepEqual(codes(fixture([{ tag: "0000_a", when: 1, sql: "CREATE FUNCTION f() RETURNS void AS $$ BEGIN\n  NULL;\nEND; $$ LANGUAGE plpgsql;" }])), []);   // BEGIN / END; inside a function body are fine
  assert.ok(codes(fixture([{ tag: "0000_a", when: 1 }, { tag: "0001_b", when: 2, sql: "-- Needs 0007.\nSELECT 1;" }])).includes("dependency-missing"));
  assert.ok(codes(fixture([{ tag: "0000_a", when: 1 }, { tag: "0001_b", when: 2, sql: "-- Needs 0001.\nSELECT 1;" }])).includes("dependency-order"));
});

test("H5-7. the predecessor values for the pre-apply check come from the journal", () => {
  assert.deepEqual(predecessorOf(real, "0132"), { tag: "0131_pos_product_mapping_guard", when: 1797990000000, count: 132 });
  assert.deepEqual(predecessorOf(real, "0131"), { tag: "0130_pos_stock_lock_order", when: 1797980000000, count: 131 });
  assert.equal(predecessorOf(real, "9999"), null);
});

test("H5-8. the audit tool and the migration workflow files exist and never touch a database (no connection code, no write to migrations)", () => {
  for (const f of ["tools/migrations/migration-chain.ts", "tools/migrations/audit-migrations.ts"]) {
    const t = readFileSync(dirOf(f), "utf8");
    assert.doesNotMatch(t, /from "pg"|postgres|createClient|fetch\(|child_process|process\.env/);
  }
  assert.doesNotMatch(readFileSync(dirOf("tools/migrations/audit-migrations.ts"), "utf8"), /writeFileSync\((?!manifestPath)/);
  for (const f of ["tools/migrations/pre-apply-check.sql", "tools/migrations/post-apply-verify.sql"]) {
    const t = readFileSync(dirOf(f), "utf8").split("\n").filter((l) => !l.trim().startsWith("--")).map((l) => l.replace(/\s--.*$/, "")).filter((l) => !l.startsWith("\\")).join("\n");
    assert.doesNotMatch(t, /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|VACUUM|CALL|DO)\b\s/i, f);
  }
  const wf = readFileSync(dirOf(".github/workflows/migration-check.yml"), "utf8");
  assert.match(wf, /audit-migrations\.ts --check/);
  assert.doesNotMatch(wf, /secrets\.|DATABASE_URL|SUPABASE|LOVABLE_DB|psql|drizzle-kit (migrate|push)/);
});

// ------------------------------------------------------------------ the SQL scripts, run on a throw-away in-memory database
let shared: PGlite | null = null;
after(async () => { await shared?.close(); });
const vars = (sql: string, v: Record<string, string>) =>
  sql.split("\n").filter((l) => !l.startsWith("\\")).join("\n").replace(/:'(\w+)'/g, (_, k: string) => { if (!(k in v)) throw new Error(`missing psql variable ${k}`); return `'${v[k]!.replace(/'/g, "''")}'`; });
const PRE = readFileSync(dirOf("tools/migrations/pre-apply-check.sql"), "utf8");
const POST = readFileSync(dirOf("tools/migrations/post-apply-verify.sql"), "utf8");
const INFO = readFileSync(dirOf("tools/migrations/pre-apply-info-0133.sql"), "utf8");

/** Builds the function state the checks expect at `through` straight from the check table in post-apply-verify.sql, so the two cannot drift apart. */
async function world(through: number, opts: { skip?: string[]; ledger?: number[] } = {}) {
  if (!shared) shared = new PGlite();
  const db = shared;
  await db.exec(`DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;
    DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE service_role; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE SCHEMA IF NOT EXISTS auth; DROP TABLE IF EXISTS auth.users;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz, banned_until timestamptz);
    CREATE TABLE public.profiles (id uuid PRIMARY KEY, workspace_id uuid);
    CREATE TABLE public.signup_requests (user_id uuid PRIMARY KEY, approved_at timestamptz);`);
  const rows = [...POST.matchAll(/\('([^']+)',\s*'(public\.[^']+)',\s*'([^']*)',\s*(NULL|'[^']*'),\s*(\d+),\s*(\d+)\)/g)].map((m) => ({ sig: m[2]!, must: m[3]!, from: +m[5]!, until: +m[6]! }));
  const grants = [...POST.matchAll(/\('(public\.[^']+)',\s*(true|false),\s*(\d+)\)/g)].map((m) => ({ sig: m[1]!, want: m[2] === "true", from: +m[3]! }));
  const bodies = new Map<string, string[]>();
  for (const r of rows) if (through >= r.from && through < r.until) bodies.set(r.sig, [...(bodies.get(r.sig) ?? []), r.must]);
  for (const g of grants) if (through >= g.from && !bodies.has(g.sig)) bodies.set(g.sig, []);
  for (const [sig, must] of bodies) {
    if (opts.skip?.includes(sig)) continue;
    const m = /^public\.([a-z_0-9]+)\((.*)\)$/.exec(sig)!;
    const args = m[2] ? m[2].split(",").map((t, i) => `a${i} ${t}`).join(", ") : "";
    await db.exec(`CREATE FUNCTION public.${m[1]}(${args}) RETURNS void LANGUAGE plpgsql ${m[1] === "current_workspace" ? "SECURITY DEFINER" : ""} AS $b$ BEGIN /* ${must.join(" ")} */ NULL; END $b$;
      REVOKE ALL ON FUNCTION public.${m[1]}(${args}) FROM PUBLIC;`);
    if (grants.find((g) => g.sig === sig)?.want) await db.exec(`GRANT EXECUTE ON FUNCTION public.${m[1]}(${args}) TO authenticated;`);
  }
  if (through >= 133) {
    await db.exec(`CREATE TABLE public.platform_owners (user_id uuid PRIMARY KEY); ALTER TABLE public.platform_owners ENABLE ROW LEVEL SECURITY;
      REVOKE ALL ON public.platform_owners FROM PUBLIC, anon, authenticated;
      GRANT EXECUTE ON FUNCTION public.is_platform_owner_user(uuid), public.bootstrap_platform_owner(uuid), public.demo_account_set_enabled(boolean, text) TO service_role;
      INSERT INTO auth.users VALUES ('11111111-1111-4111-8111-111111111111', 'demo@hbpos.demo', now(), 'infinity');`);
  }
  await db.exec(`CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint);`);
  for (const w of opts.ledger ?? []) await db.query("INSERT INTO drizzle.__drizzle_migrations(hash, created_at) VALUES ('h', $1)", [w]);
  return db;
}
const run = async (db: PGlite, sql: string, v: Record<string, string>) => {
  const out: Record<string, unknown>[][] = [];
  for (const stmt of vars(sql, v).split(/;\s*\n/).map((s) => s.trim()).filter((s) => s && !s.split("\n").every((l) => l.startsWith("--")))) out.push((await db.query(stmt)).rows as Record<string, unknown>[]);
  return out;
};
const ledger = (n: number, last: number) => Array.from({ length: n }, (_, i) => last - (n - 1 - i) * 10);
const verify = async (db: PGlite, through: string, count: number, when: number) => (await run(db, POST, { through, expected_count: String(count), expected_when: String(when), owner_email: "" }))[0]!;

test("H5-9. post-apply-verify: a correct 0132 database passes every check", async () => {
  const db = await world(132, { ledger: ledger(133, 1798000000000) });
  const rows = await verify(db, "0132", 133, 1798000000000);
  const bad = rows.filter((r) => r["ok"] !== true);
  assert.deepEqual(bad, []);
  assert.match(String(rows[rows.length - 1]!["check_name"]), /^ALL CHECKS OK/);
  assert.ok(rows.length > 55);
});

test("H5-10. post-apply-verify: the same checks accept the intermediate states too (through 0130 does not demand 0131 / 0132)", async () => {
  const db = await world(130, { ledger: ledger(131, 1797980000000) });
  const rows = await verify(db, "0130", 131, 1797980000000);
  assert.deepEqual(rows.filter((r) => r["ok"] !== true), []);
});

test("H5-11. post-apply-verify: an older definition re-run over a newer wrapper is caught, with the check that names it", async () => {
  // 0128 re-run after 0131: pos_check_sale_payload loses the mapping check; pos_move_stock loses its wrapper
  const db = await world(132, { ledger: ledger(133, 1798000000000) });
  await db.exec(`CREATE OR REPLACE FUNCTION public.pos_check_sale_payload(a0 jsonb) RETURNS void LANGUAGE plpgsql AS $b$ BEGIN /* pos_check_sale_payload_core pos_lock_stock_rows pos_audit_trusted */ NULL; END $b$;
    CREATE OR REPLACE FUNCTION public.pos_move_stock(a0 uuid, a1 uuid, a2 numeric, a3 text, a4 uuid, a5 text) RETURNS void LANGUAGE plpgsql AS $b$ BEGIN /* Insufficient stock */ NULL; END $b$;`);
  const rows = await verify(db, "0132", 133, 1798000000000);
  const failed = rows.filter((r) => r["ok"] !== true).map((r) => String(r["check_name"]));
  assert.ok(failed.some((n) => /sale check wrapper runs the mapping check/.test(n)));
  assert.ok(failed.some((n) => /pos_move_stock refuses a non-firm product/.test(n)));
  assert.match(failed.join("|"), /FAILED: \d+ of \d+ checks - STOP/);
  // 0131 re-run after 0132: the explicit-custom rule is gone
  const db2 = await world(132, { ledger: ledger(133, 1798000000000) });
  await db2.exec(`CREATE OR REPLACE FUNCTION public.pos_check_line_products(a0 jsonb, a1 text) RETURNS void LANGUAGE plpgsql AS $b$ BEGIN /* Product not found in this business */ NULL; END $b$;`);
  assert.ok((await verify(db2, "0132", 133, 1798000000000)).some((r) => r["ok"] !== true && /explicit custom/.test(String(r["check_name"]))));
});

test("H5-12. post-apply-verify: a missing migration, a client-callable internal, and a ledger gap are caught", async () => {
  const missing = await world(132, { skip: ["public.pos_save_purchase_h3_inner(jsonb)"], ledger: ledger(133, 1798000000000) });
  assert.ok((await verify(missing, "0132", 133, 1798000000000)).some((r) => r["ok"] !== true));
  const open = await world(132, { ledger: ledger(133, 1798000000000) });
  await open.exec("GRANT EXECUTE ON FUNCTION public.pos_check_line_products(jsonb, text) TO authenticated");
  assert.ok((await verify(open, "0132", 133, 1798000000000)).some((r) => r["ok"] !== true && /pos_check_line_products/.test(String(r["check_name"]))));
  const gap = await world(132, { ledger: ledger(132, 1798000000000) });   // one row fewer than expected: a migration is recorded as missing
  assert.ok((await verify(gap, "0132", 133, 1798000000000)).some((r) => r["ok"] !== true && /ledger/.test(String(r["check_name"]))));
});

const pre = (db: PGlite, over: Record<string, string> = {}) => run(db, PRE, { target: "0132", expected_count: "132", expected_when: "1797990000000", confirm_db: "template1", owner_email: "", ...over });

test("H5-13. pre-apply-check: the correct predecessor state passes; the wrong database name, a missing / extra / repeated / out-of-order ledger row each stop it", async () => {
  const db = await world(131, { ledger: ledger(132, 1797990000000) });
  const name = String((await db.query("SELECT current_database() AS d")).rows[0]!["d" as never]);
  assert.ok((await pre(db, { confirm_db: name })).length >= 5);
  await assert.rejects(pre(db, { confirm_db: "not-this-database" }), /STOP: connected to/);
  await db.exec("DELETE FROM drizzle.__drizzle_migrations WHERE id = 5");                       // a migration missing in the middle (newest stamp still right)
  await assert.rejects(pre(db, { confirm_db: name }), /STOP: ledger has 131 rows, expected 132/);
  const ahead = await world(131, { ledger: [...ledger(132, 1797990000000), 1798000000000] });   // the target (or a newer one) is already applied
  await assert.rejects(pre(ahead, { confirm_db: name }), /STOP: ledger has 133 rows/);
  const behind = await world(131, { ledger: ledger(132, 1797980000000) });                       // database is one migration behind
  await assert.rejects(pre(behind, { confirm_db: name }), /STOP: newest applied stamp is 1797980000000, expected 1797990000000/);
  const dup = await world(131, { ledger: [...ledger(131, 1797990000000), 1797990000000] });
  await assert.rejects(pre(dup, { confirm_db: name }), /repeated or out-of-order/);
  const swapped = await world(131, { ledger: ledger(132, 1797990000000) });
  await swapped.exec("UPDATE drizzle.__drizzle_migrations SET created_at = (SELECT created_at FROM drizzle.__drizzle_migrations WHERE id = 60) + 1 WHERE id = 3");   // an old row stamped newer than later ones
  await assert.rejects(pre(swapped, { confirm_db: name }), /repeated or out-of-order/);
});

test("H5-14. pre-apply-check: a database with no drizzle ledger is refused, not guessed at", async () => {
  const db = await world(131, { ledger: ledger(132, 1797990000000) });
  const name = String((await db.query("SELECT current_database() AS d")).rows[0]!["d" as never]);
  await db.exec("DROP SCHEMA drizzle CASCADE");
  await assert.rejects(pre(db, { confirm_db: name }), /STOP: no drizzle ledger/);
});

// ------------------------------------------------------------------ 0133 (H6/H7) checks
const W133 = 1798010000000;
const verify133 = async (db: PGlite, owner_email = "") => (await run(db, POST, { through: "0133", expected_count: "134", expected_when: String(W133), owner_email }))[0]!;
const failed133 = async (db: PGlite, owner_email = "") => (await verify133(db, owner_email)).filter((r) => r["ok"] !== true).map((r) => String(r["check_name"]));

test("H6-T1. post-apply-verify through 0133: a correct database passes, and 0122-0132 checks are still enforced", async () => {
  const db = await world(133, { ledger: ledger(134, W133) });
  const rows = await verify133(db);
  assert.deepEqual(rows.filter((r) => r["ok"] !== true), []);
  assert.ok(rows.length > 70);
  assert.ok(rows.some((r) => /0133 platform_owners exists with RLS/.test(String(r["check_name"]))));
  assert.ok(rows.some((r) => /pos_check_line_products/.test(String(r["check_name"]))));   // an older check is still there
  // through 0132 on the same checks does not demand 0133
  const old = await world(132, { ledger: ledger(133, 1798000000000) });
  assert.deepEqual((await verify(old, "0132", 133, 1798000000000)).filter((r) => r["ok"] !== true), []);
});

test("H6-T2. post-apply-verify: each 0133 weakness is caught by name", async () => {
  const mk = () => world(133, { ledger: ledger(134, W133) });
  let db = await mk(); await db.exec("GRANT SELECT ON public.platform_owners TO authenticated");
  assert.ok((await failed133(db)).some((n) => /platform_owners: no privilege/.test(n)));
  db = await mk(); await db.exec("ALTER TABLE public.platform_owners DISABLE ROW LEVEL SECURITY");
  assert.ok((await failed133(db)).some((n) => /platform_owners exists with RLS/.test(n)));
  db = await mk(); await db.exec("GRANT ALL ON public.platform_owners TO PUBLIC");
  assert.ok((await failed133(db)).some((n) => /platform_owners: no privilege/.test(n)));
  db = await mk(); await db.exec("CREATE POLICY p ON public.platform_owners FOR SELECT USING (true)");
  assert.ok((await failed133(db)).some((n) => /no policy for clients/.test(n)));
  db = await mk(); await db.exec("GRANT EXECUTE ON FUNCTION public.bootstrap_platform_owner(uuid) TO authenticated");
  assert.ok((await failed133(db)).some((n) => /bootstrap_platform_owner/.test(n)));
  db = await mk(); await db.exec("GRANT EXECUTE ON FUNCTION public.demo_account_set_enabled(boolean, text) TO PUBLIC");
  assert.ok((await failed133(db)).some((n) => /demo_account_set_enabled/.test(n)));
  db = await mk(); await db.exec("CREATE OR REPLACE FUNCTION public.is_platform_owner() RETURNS void LANGUAGE plpgsql AS $b$ BEGIN /* has_role lower(auth.jwt() ->> 'email') */ NULL; END $b$");
  assert.ok((await failed133(db)).some((n) => /is_platform_owner reads platform_owners/.test(n)));
  db = await mk(); await db.exec("CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS void LANGUAGE plpgsql AS $b$ BEGIN /* workspace-scoped x@y.test */ NULL; END $b$");
  assert.ok((await failed133(db)).some((n) => /handle_new_user/.test(n)));
  db = await mk(); await db.exec("CREATE OR REPLACE FUNCTION public.grant_admin_for_owner_email() RETURNS void LANGUAGE plpgsql AS $b$ BEGIN /* retired user_roles */ NULL; END $b$");
  assert.ok((await failed133(db)).some((n) => /grant_admin_for_owner_email/.test(n)));
  db = await mk(); await db.exec("CREATE OR REPLACE FUNCTION public.current_workspace() RETURNS void LANGUAGE plpgsql AS $b$ BEGIN NULL; END $b$");
  assert.ok((await failed133(db)).some((n) => /current_workspace/.test(n)));
  db = await mk(); await db.exec("UPDATE auth.users SET banned_until = NULL");
  assert.ok((await failed133(db)).some((n) => /demo account disabled/.test(n)));
});

test("H6-T3. post-apply-verify: the backfill check needs the owner in platform_owners, and is skipped (and says so) without owner_email", async () => {
  const db = await world(133, { ledger: ledger(134, W133) });
  assert.ok((await verify133(db)).some((r) => /skipped: no owner_email given/.test(String(r["check_name"]))));
  await db.exec("INSERT INTO auth.users VALUES (gen_random_uuid(), 'owner@example.test', now(), NULL)");
  assert.ok((await failed133(db, "owner@example.test")).some((n) => /backfill/.test(n)));          // confirmed account exists but is not listed
  await db.exec("INSERT INTO public.platform_owners SELECT id FROM auth.users WHERE email = 'owner@example.test'");
  assert.deepEqual(await failed133(db, "owner@example.test"), []);
  assert.ok((await failed133(db, "nobody@example.test")).some((n) => /backfill/.test(n)));        // no such confirmed account: bootstrap is needed
});

test("H6-T4. pre-apply-info-0133: reports owner / pending / demo as information only (and pre-apply-check no longer reads RLS tables)", async () => {
  assert.doesNotMatch(PRE.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n"), /signup_requests|auth\.users|profiles/);
  const db = await world(132, { ledger: ledger(133, 1798000000000) });
  const name = String((await db.query("SELECT current_database() AS d")).rows[0]!["d" as never]);
  await db.exec("INSERT INTO auth.users VALUES ('11111111-1111-4111-8111-111111111111', 'demo@hbpos.demo', now(), NULL)");
  assert.ok((await run(db, PRE, { target: "0133", expected_count: "133", expected_when: "1798000000000", confirm_db: name })).length >= 5);
  const rows = await run(db, INFO, { owner_email: "owner@example.test" });
  const text = JSON.stringify(rows);
  assert.match(text, /owner backfill would find 0 confirmed account/);
  assert.match(text, /0 phone signup/);
  assert.match(text, /demo account is ENABLED/);
});

test("H6-T5. the fresh-install schema is exactly what the generator builds from the authoritative sequence, and its final state is hardened", async () => {
  const { buildFreshInstall } = await import("../../tools/migrations/build-fresh-install");
  const root = new URL("../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  assert.equal(buildFreshInstall(root, "0120"), buildFreshInstall(root, "0120"));
  const committed = readFileSync(dirOf("self-hosting/complete_schema.sql"), "utf8");
  assert.equal(committed.replace(/\r/g, ""), buildFreshInstall(root).replace(/\r/g, ""), "run: npx tsx tools/migrations/build-fresh-install.ts --write");
  const order = [...committed.matchAll(/-- >>> FILE: drizzle\/migrations\/(\d{4})_/g)].map((m) => +m[1]!);
  assert.deepEqual(order, Array.from({ length: 136 }, (_, i) => i));                               // 0000..0135, in order, each exactly once
  const at = (n: string) => committed.indexOf(`drizzle/migrations/${n}`);
  assert.ok(at("0133_owner_signup_demo_hardening") > at("0079_seed_demo_workspace"));              // the demo seed is neutralised in the same run
  assert.ok(at("0133_owner_signup_demo_hardening") > at("0033_own_workspace_admin_for_new_users"));
  assert.match(committed, /up to 0135_google_drive_auto_backup/);
  assert.ok(committed.trimEnd().endsWith("END $hbpos_run$;"));
});

// ------------------------------------------------------------------ ledger baseline tool + generator guard
test("H7-L1. seed-ledger-baseline: 0000..0120 -> 121 rows from the journal; Drizzle would then run exactly 0121..0135; a second run is refused", async () => {
  const { buildLedgerSeed } = await import("../../tools/migrations/seed-ledger-baseline");
  const root = new URL("../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const sql = buildLedgerSeed(root, "0120");
  const db = new PGlite();
  await db.exec(sql);
  const rows = (await db.query<{ created_at: string; hash: string }>("SELECT created_at::text, hash FROM drizzle.__drizzle_migrations ORDER BY id")).rows;
  const entries = real.journal.slice(0, 121);
  assert.equal(rows.length, 121);
  assert.deepEqual(rows.map((r) => Number(r.created_at)), entries.map((e) => e.when));
  assert.ok(rows.every((r) => /^[0-9a-f]{64}$/.test(r.hash)));
  // what Drizzle's migrator would do next: it compares only the newest created_at with each journal "when"
  const newest = Number(rows[rows.length - 1]!.created_at);
  assert.deepEqual(real.journal.filter((e) => e.when > newest).map((e) => e.tag.slice(0, 4)), ["0121","0122","0123","0124","0125","0126","0127","0128","0129","0130","0131","0132","0133","0134","0135"]);
  await assert.rejects(db.exec(sql), /STOP: the ledger already has rows/);
  await db.exec("ROLLBACK");   // (psql would end the session here; the failed transaction writes nothing)
  assert.equal((await db.query<{ n: string }>("SELECT count(*)::text n FROM drizzle.__drizzle_migrations")).rows[0]!.n, "121");
  assert.throws(() => buildLedgerSeed(root, "9999"), /unknown migration/);
  await db.close();
});

test("H7-L2. the ledger seed script writes only to the drizzle ledger, in one transaction", async () => {
  const { buildLedgerSeed } = await import("../../tools/migrations/seed-ledger-baseline");
  const root = new URL("../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const body = buildLedgerSeed(root, "0120").split("\n").filter((l) => !l.startsWith("--") && !l.trim().startsWith("--")).join("\n");
  assert.match(body, /^BEGIN;/m); assert.match(body, /^COMMIT;/m);
  assert.doesNotMatch(body.replace(/drizzle\.__drizzle_migrations/g, "").replace(/CREATE (SCHEMA|TABLE) IF NOT EXISTS drizzle/g, ""), /\b(UPDATE|DELETE|DROP|TRUNCATE|ALTER|GRANT)\b|public\./i);
  const src = readFileSync(dirOf("tools/migrations/seed-ledger-baseline.ts"), "utf8");
  assert.doesNotMatch(src, /from "pg"|createClient|fetch\(|child_process|process\.env/);   // the tool itself never connects anywhere
});

test("H7-L3. generator guard: an older snapshot can never overwrite the committed file", async () => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  void execFileSync;
  const root = new URL("../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const before = readFileSync(dirOf("self-hosting/complete_schema.sql"), "utf8");
  for (const args of [["--through", "0120", "--write"], ["--through", "0120", "--out", "self-hosting/complete_schema.sql"]]) {
    const r = spawnSync("npx", ["tsx", "tools/migrations/build-fresh-install.ts", ...args], { cwd: root, shell: true, encoding: "utf8" });
    assert.equal(r.status, 2, args.join(" "));
    assert.match(String(r.stderr), /REFUSED/);
  }
  assert.equal(readFileSync(dirOf("self-hosting/complete_schema.sql"), "utf8"), before);
});
