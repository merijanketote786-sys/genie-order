#!/usr/bin/env node
/**
 * PIN guard concurrency test for a STAGING PostgreSQL/Supabase database (migrations 0122-0126 applied).
 * Uses many REAL connections at once. It is NOT part of `npm test` and refuses to run unless you confirm staging.
 *
 *   STAGING_DATABASE_URL=postgres://...   (a staging database; the role must be able to SET ROLE authenticated and write the guard tables)
 *   PIN_TEST_CONFIRM_STAGING=yes          (you confirm this is not production)
 *   PIN_TEST_PRODUCTION_HOST=<host>       (optional: refuses to run if the URL contains this host)
 *   PIN_TEST_WORKSPACE=<uuid>             business under test
 *   PIN_TEST_USERS=<uuid>,<uuid>,...      >= 3 active members of that business (7+ also exercises the business cool-down)
 *   PIN_TEST_ADMIN=<uuid>                 an admin member of that business (for the clear-lockout test)
 *   PIN_TEST_CORRECT_PIN=<digits>         the staging manager PIN (never printed, never logged)
 *
 * It only touches pos_pin_guard / audit_log rows of that business (guard rows are reset before and after).
 */
import postgres from "postgres";

const need = (k) => { const v = process.env[k]; if (!v) { console.error(`Missing ${k}`); process.exit(2); } return v; };
const url = need("STAGING_DATABASE_URL");
if (process.env.PIN_TEST_CONFIRM_STAGING !== "yes") { console.error("Set PIN_TEST_CONFIRM_STAGING=yes to confirm this is NOT production."); process.exit(2); }
const prodHost = process.env.PIN_TEST_PRODUCTION_HOST;
if (prodHost && url.includes(prodHost)) { console.error("The URL contains the production host. Refusing."); process.exit(2); }
const WS = need("PIN_TEST_WORKSPACE");
const USERS = need("PIN_TEST_USERS").split(",").map((s) => s.trim()).filter(Boolean);
const ADMIN = need("PIN_TEST_ADMIN");
const GOOD = need("PIN_TEST_CORRECT_PIN");
const WRONG = String(Math.floor(1000 + Math.random() * 8999)) === GOOD ? "0000" : String(Math.floor(1000 + Math.random() * 8999));
if (USERS.length < 3) { console.error("PIN_TEST_USERS needs at least 3 users"); process.exit(2); }
console.log(`Target host: ${new URL(url).host}  workspace: ${WS}  users: ${USERS.length}`);

const sql = postgres(url, { max: 60, idle_timeout: 5, onnotice: () => {} });
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); };

/** One call as one signed-in user, in its own connection and transaction, exactly like a PostgREST request. */
async function asUser(uid, fn) {
  return sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: "authenticated" })}, true)`;
    await tx`select set_config('request.jwt.claim.sub', ${uid}, true)`;
    await tx`set local role authenticated`;
    return fn(tx);
  });
}
const verify = (uid, pin) => asUser(uid, async (tx) => (await tx`select public.pos_verify_pin(${pin}) as ok`)[0].ok);
const status = (uid, pin) => asUser(uid, async (tx) => (await tx`select public.pos_pin_check(${pin}) as r`)[0].r);
const guardRow = async (uid) => (await sql`select fails, locked_until, lockouts from public.pos_pin_guard where workspace_id = ${WS} and user_id = ${uid}`)[0];
const nilRow = async () => guardRow("00000000-0000-0000-0000-000000000000");
const reset = () => sql`delete from public.pos_pin_guard where workspace_id = ${WS}`;
const unlock = (uid) => sql`update public.pos_pin_guard set locked_until = clock_timestamp() - interval '1 second' where workspace_id = ${WS} and user_id = ${uid}`;
const failedLogs = async (uid) => Number((await sql`select count(*) n from public.audit_log where workspace_id = ${WS} and action = 'pin_failed' and created_by = ${uid} and details->>'attempt' is not null`)[0].n);

try {
  await reset();

  // S1 - 40 simultaneous wrong PINs from ONE user: only the first 6 may ever be evaluated.
  const u = USERS[0];
  const baseLogs = await failedLogs(u);
  await Promise.all(Array.from({ length: 40 }, () => verify(u, WRONG)));
  const g = await guardRow(u);
  check("S1 one user, 40 parallel wrong PINs: counter stops at 6", g?.fails === 6, `fails=${g?.fails}`);
  check("S1 user is locked", g?.locked_until && new Date(g.locked_until) > new Date());
  check("S1 exactly 6 failures were logged", (await failedLogs(u)) - baseLogs === 6);

  // S2 - correct PIN is refused during the lock; and the check reports it.
  const c = await status(u, GOOD);
  check("S2 correct PIN refused while locked", c.ok === false && c.locked === true, `retry_after=${c.retry_after}`);

  // S3 - lock expiry then success resets the counter.
  await unlock(u);
  check("S3 correct PIN works after the lock expires", (await verify(u, GOOD)) === true);
  const g3 = await guardRow(u);
  check("S3 success resets the counter", g3?.fails === 0 && g3?.locked_until === null);

  // S4 - several users of the same business at once, interleaved with other users' correct PINs.
  await reset();
  const batch = USERS.slice(0, 3);
  await Promise.all(batch.flatMap((x) => Array.from({ length: 15 }, () => verify(x, WRONG))));
  const rows = await Promise.all(batch.map(guardRow));
  check("S4 three users in parallel: each stopped at 6", rows.every((r) => r?.fails === 6), rows.map((r) => r?.fails).join(","));
  const n4 = await nilRow();
  check("S4 business counter = 18 (no cool-down yet)", n4?.fails === 18 && !n4?.locked_until, `fails=${n4?.fails}`);
  const other = USERS[3];
  if (other) check("S4 a user who did not guess is not locked", (await verify(other, GOOD)) === true);

  // S5 - business-wide backstop (needs enough users: 7 x 6 = 42 >= 40).
  await reset();
  if (USERS.length >= 7) {
    await Promise.all(USERS.flatMap((x) => Array.from({ length: 10 }, () => verify(x, WRONG))));
    const n5 = await nilRow();
    const cool = n5?.locked_until && new Date(n5.locked_until) > new Date();
    check("S5 many users together trigger the business cool-down", !!cool, `locked_until=${n5?.locked_until}`);
    const victim = await status(ADMIN, GOOD);
    check("S5 during the cool-down even an innocent user is paused", victim.ok === false && victim.locked === true);
    await asUser(ADMIN, (tx) => tx`select public.pos_pin_clear_lockout(null)`);
    check("S5 the admin clears the lock for the whole business", (await verify(ADMIN, GOOD)) === true);
  } else console.log("SKIP  S5 (needs 7+ users in PIN_TEST_USERS)");

  // S6 - a plain admin clear on one user.
  await reset();
  await Promise.all(Array.from({ length: 8 }, () => verify(USERS[1], WRONG)));
  check("S6 user locked", (await guardRow(USERS[1]))?.fails === 6);
  await asUser(ADMIN, (tx) => tx`select public.pos_pin_clear_lockout(${USERS[1]})`);
  check("S6 clear lockout for one user", (await verify(USERS[1], GOOD)) === true);

  // S7 - manufacturing PIN (only if the staging business has one): 30 parallel wrong PINs, counter stops at 6.
  const hasMfg = (await sql`select mfg_pin_hash is not null as h from public.pos_settings where workspace_id = ${WS}`)[0]?.h;
  if (hasMfg) {
    await sql`delete from public.pos_secret_guard where scope = 'mfg' and subject_id = ${WS}`;
    await Promise.all(Array.from({ length: 30 }, () => asUser(ADMIN, async (tx) => (await tx`select public.pos_verify_mfg_pin(${WRONG}) as ok`)[0].ok)));
    const m = (await sql`select fails, locked_until from public.pos_secret_guard where scope = 'mfg' and subject_id = ${WS} and user_id = ${ADMIN}`)[0];
    check("S7 manufacturing PIN: 30 parallel wrong PINs, counter stops at 6", m?.fails === 6 && !!m?.locked_until, `fails=${m?.fails}`);
    await sql`delete from public.pos_secret_guard where scope = 'mfg' and subject_id = ${WS}`;
  } else console.log("SKIP  S7 (the staging business has no manufacturing PIN)");

  // S8 - firm-switch PIN (optional): a firm with a PIN that PIN_TEST_FIRM_OWNER owns.
  const FIRM = process.env.PIN_TEST_FIRM_ID, OWNER = process.env.PIN_TEST_FIRM_OWNER;
  if (FIRM && OWNER) {
    await sql`delete from public.pos_secret_guard where scope = 'firm' and subject_id = ${FIRM}`;
    const before = (await sql`select workspace_id from public.profiles where id = ${OWNER}`)[0].workspace_id;
    await Promise.all(Array.from({ length: 30 }, () => asUser(OWNER, async (tx) => (await tx`select public.pos_switch_firm_guarded(${FIRM}, ${WRONG}) as r`)[0].r)));
    const f = (await sql`select fails, locked_until from public.pos_secret_guard where scope = 'firm' and subject_id = ${FIRM} and user_id = ${OWNER}`)[0];
    const after = (await sql`select workspace_id from public.profiles where id = ${OWNER}`)[0].workspace_id;
    check("S8 firm PIN: 30 parallel wrong PINs, counter stops at 6", f?.fails === 6 && !!f?.locked_until, `fails=${f?.fails}`);
    check("S8 the user was not moved to the firm", before === after);
    await sql`delete from public.pos_secret_guard where scope = 'firm' and subject_id = ${FIRM}`;
  } else console.log("SKIP  S8 (set PIN_TEST_FIRM_ID and PIN_TEST_FIRM_OWNER to test the firm PIN)");

  // Cleanup
  await reset();
} finally {
  await sql.end({ timeout: 5 });
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
