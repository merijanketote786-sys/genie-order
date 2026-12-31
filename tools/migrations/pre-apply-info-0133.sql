-- H6/H7 PRE-APPLY INFORMATION for 0133. READ-ONLY (SELECT only). Information only: nothing here stops a run.
--
-- These rows read tables that have row-level security (signup_requests, profiles) and auth.users, so run this in the Supabase SQL editor
-- (role postgres) or any session that can see every row. A restricted audit role would silently see 0 rows and print a misleading "0".
-- Optional with psql:  -v owner_email=<the platform owner's login address>   (never write the address into a file or a report)
\if :{?owner_email}
\else
\set owner_email ''
\endif

-- What it prints:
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

