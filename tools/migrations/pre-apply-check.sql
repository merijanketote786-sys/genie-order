-- H5 PRE-APPLY CHECK. READ-ONLY (SELECT statements only; writes nothing). Run on the database you are ABOUT to migrate.
--
--   psql "<connection string>" -v ON_ERROR_STOP=1 \
--        -v target=0133 -v expected_count=133 -v expected_when=1798000000000 -v confirm_db=<database name you intend to change> \
--        [-v owner_email=<the platform owner's login address>] -f tools/migrations/pre-apply-check.sql
--
-- The three numbers come from:  npx tsx tools/migrations/audit-migrations.ts --target 0133   (they describe the PREDECESSOR of the target).
-- Every statement must print "ok". Any problem raises an error (invalid input syntax for type integer: "STOP: ...") and psql stops:
-- do not apply anything until the reason is understood (MIGRATION-RUNBOOK.md, section 7).
\set ON_ERROR_STOP on
\if :{?owner_email}
\else
\set owner_email ''
\endif

SELECT current_database() AS database, current_user AS db_user, now() AS checked_at;

-- 1. The operator typed the name of the database they mean to change, and it is the one connected (stops a wrong connection string).
SELECT CASE WHEN current_database() = :'confirm_db' THEN 'ok: connected to ' || current_database()
       ELSE (SELECT ('STOP: connected to ' || current_database() || ' but you said ' || :'confirm_db' || substr(relname, 1, 0))::int::text FROM pg_class LIMIT 1) END AS check_1_target_database;

-- 2. The database keeps Drizzle's ledger.
SELECT CASE WHEN to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN 'ok: ledger drizzle.__drizzle_migrations exists'
       ELSE (SELECT ('STOP: no drizzle ledger - this database is not tracked, reconcile it first (runbook section 6)' || substr(relname, 1, 0))::int::text FROM pg_class LIMIT 1) END AS check_2_ledger;

-- 3. Exactly the predecessor is the newest applied migration: nothing missing (count), nothing extra or newer (max), no repeated stamp,
--    and the ledger order agrees with the stamp order. Drizzle itself only looks at the newest stamp, so a gap or an older leftover is invisible to it.
SELECT CASE WHEN (SELECT count(*) FROM drizzle.__drizzle_migrations) = :'expected_count'::bigint THEN 'ok: ' || :'expected_count' || ' migrations recorded'
       ELSE (SELECT ('STOP: ledger has ' || (SELECT count(*) FROM drizzle.__drizzle_migrations) || ' rows, expected ' || :'expected_count' || substr(relname, 1, 0))::int::text FROM pg_class LIMIT 1) END AS check_3_count;

SELECT CASE WHEN (SELECT max(created_at) FROM drizzle.__drizzle_migrations) = :'expected_when'::bigint THEN 'ok: newest applied stamp is the predecessor of ' || :'target'
       ELSE (SELECT ('STOP: newest applied stamp is ' || coalesce((SELECT max(created_at)::text FROM drizzle.__drizzle_migrations), 'none') || ', expected ' || :'expected_when' || ' (the target may already be applied, or the database is behind/ahead)' || substr(relname, 1, 0))::int::text FROM pg_class LIMIT 1) END AS check_4_newest;

SELECT CASE WHEN (SELECT count(DISTINCT created_at) FROM drizzle.__drizzle_migrations) = (SELECT count(*) FROM drizzle.__drizzle_migrations)
             AND NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations a JOIN drizzle.__drizzle_migrations b ON a.id < b.id AND a.created_at >= b.created_at)
       THEN 'ok: ledger stamps are unique and in order'
       ELSE (SELECT ('STOP: ledger has repeated or out-of-order stamps' || substr(relname, 1, 0))::int::text FROM pg_class LIMIT 1) END AS check_5_ledger_order;

-- 4. Information only (not a stop): other tools that keep their own history. A non-empty list means a second workflow has touched this database.
SELECT 'info: supabase_migrations.schema_migrations ' || CASE WHEN to_regclass('supabase_migrations.schema_migrations') IS NULL THEN 'not present' ELSE 'present' END AS info_supabase_cli_history;

-- 4b. Information for 0133 (H6/H7). Nothing here stops the run; read it before applying.
--     * how many confirmed accounts the one-time owner backfill would find (needs -v owner_email=...; 1 = the owner keeps access, 0 = a trusted
--       bootstrap_platform_owner() is needed afterwards, see MIGRATION-RUNBOOK.md section 9)
--     * how many phone signups are still waiting for approval: after 0133 the database refuses their sessions (before, only the browser did)
--     * whether the demo account exists and is currently usable: after 0133 it is disabled
SELECT 'info: owner backfill would find ' || CASE WHEN :'owner_email' = '' THEN '(owner_email not given - not checked)'
       ELSE (SELECT count(*)::text FROM auth.users u WHERE lower(u.email) = lower(:'owner_email') AND u.email_confirmed_at IS NOT NULL) || ' confirmed account(s)' END AS info_owner_backfill;
SELECT 'info: ' || count(*) || ' phone signup(s) are waiting for approval and will be locked out by the database after 0133' AS info_pending_signups
FROM public.signup_requests s JOIN public.profiles p ON p.id = s.user_id AND p.workspace_id = p.id WHERE s.approved_at IS NULL;
SELECT 'info: demo account ' || CASE WHEN NOT EXISTS (SELECT 1 FROM auth.users WHERE id = '11111111-1111-4111-8111-111111111111') THEN 'not present'
       WHEN EXISTS (SELECT 1 FROM auth.users WHERE id = '11111111-1111-4111-8111-111111111111' AND (banned_until IS NULL OR banned_until <= now())) THEN 'is ENABLED (0133 will disable it)'
       ELSE 'already disabled' END AS info_demo_account;

-- 5. Next: run post-apply-verify.sql with  -v through=<predecessor number>  to prove the FUNCTIONS really are in the predecessor's state
--    (the ledger can say "applied" while the SQL never completed, e.g. after a manual run). Only then apply the target.
