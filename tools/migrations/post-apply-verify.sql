-- H5 POST-APPLY VERIFY (also usable BEFORE applying, with the predecessor's number). READ-ONLY: SELECT statements only.
--
--   psql "<connection string>" -v ON_ERROR_STOP=1 -v through=0133 -v expected_count=134 -v expected_when=1798010000000 \
--        [-v owner_email=<the platform owner's login address>] -f tools/migrations/post-apply-verify.sql
--
-- owner_email is OPTIONAL and only used by the 0133 backfill check (a confirmed account with that address must be in platform_owners).
-- After the operator has deliberately switched the demo account ON (demo/staging database only), the "demo account disabled" row is
-- expected to FAIL; that row is about the production state right after 0133.
--
-- `through` = the newest migration that must be in place. Checks that belong to a later migration are skipped, checks that an older
-- migration's definition has been REPLACED by a newer one are enforced. Every row must be ok = true and the last row must read
-- ALL CHECKS OK. Anything else: stop, do not apply further migrations, follow MIGRATION-RUNBOOK.md section 7.
-- It catches the silent failures: a ledger row without its SQL, a skipped migration, and an older file re-run over a newer wrapper.
\set ON_ERROR_STOP on
\if :{?owner_email}
\else
\set owner_email ''
\endif

WITH p AS (SELECT :'through'::int AS thr),
f(name, sig, must_contain, must_not_contain, from_mig, until_mig) AS (VALUES
  -- C2 (0122-0125): the save entry points run the server-side check
  ('pos_save_sale runs the sale check',            'public.pos_save_sale(jsonb)',            'pos_check_sale_payload', NULL, 122, 9999),
  ('pos_save_doc_v3 runs the sale check',          'public.pos_save_doc_v3(jsonb)',          'pos_check_sale_payload', NULL, 122, 9999),
  ('pos_save_doc_v2 runs the sale check',          'public.pos_save_doc_v2(jsonb)',          'pos_check_sale_payload', NULL, 122, 9999),
  ('pos_save_sale keeps the H2 PIN result (0125)', 'public.pos_save_sale(jsonb)',            'pin_rejected',           NULL, 125, 9999),
  -- 0127: the check became a wrapper around the C2 core
  ('sale check wrapper calls the C2 core',         'public.pos_check_sale_payload(jsonb)',   'pos_check_sale_payload_core', NULL, 127, 9999),
  ('sale check wrapper keeps the 0127 audit',      'public.pos_check_sale_payload(jsonb)',   'pos_audit_trusted',      NULL, 127, 9999),
  ('C2 core still holds the price rules',          'public.pos_check_sale_payload_core(jsonb)', 'edit-price permission', 'pos_lock_stock_rows', 127, 9999),
  -- H1 (0128-0130)
  ('sale check wrapper takes the ordered lock',    'public.pos_check_sale_payload(jsonb)',   'pos_lock_stock_rows',    NULL, 128, 9999),
  ('pos_lock_stock_rows exists and locks products','public.pos_lock_stock_rows(jsonb)',      'pos_lock_products',      NULL, 128, 9999),
  ('pos_move_stock enforces negative stock (0128)','public.pos_move_stock(uuid,uuid,numeric,text,uuid,text)', 'Insufficient stock', NULL, 128, 131),
  ('cancel wrapper locks products (0130)',         'public.pos_cancel_sale_core(uuid,text)', 'pos_lock_products',      NULL, 130, 9999),
  ('cancel inner is the original',                 'public.pos_cancel_sale_core_inner(uuid,text)', 'Cancel the returns of this invoice first', NULL, 130, 9999),
  ('manufacture v2 wrapper locks (0130)',          'public.pos_manufacture_v2(uuid,numeric,numeric,jsonb,text)', 'pos_lock_recipe_rows', NULL, 130, 9999),
  ('manufacture v2 core has the 0129 fix',         'public.pos_manufacture_v2_core(uuid,numeric,numeric,jsonb,text)', 'unit_cost', 'unit numeric', 130, 9999),
  ('manufacture v1 wrapper locks (0130)',          'public.pos_manufacture(uuid,numeric,text)', 'pos_lock_recipe_rows', NULL, 130, 9999),
  -- H3 (0131-0132)
  ('pos_move_stock refuses a non-firm product',    'public.pos_move_stock(uuid,uuid,numeric,text,uuid,text)', 'stock was not changed', NULL, 131, 9999),
  ('pos_move_stock wraps the H1 body',             'public.pos_move_stock(uuid,uuid,numeric,text,uuid,text)', 'pos_move_stock_h3_inner', NULL, 131, 9999),
  ('pos_move_stock inner keeps the H1 guard',      'public.pos_move_stock_h3_inner(uuid,uuid,numeric,text,uuid,text)', 'Insufficient stock', NULL, 131, 9999),
  ('sale check wrapper runs the mapping check',    'public.pos_check_sale_payload(jsonb)',   'pos_check_line_products', NULL, 131, 9999),
  ('mapping check validates product ids',          'public.pos_check_line_products(jsonb,text)', 'Product not found in this business', NULL, 131, 9999),
  ('mapping check requires explicit custom lines', 'public.pos_check_line_products(jsonb,text)', 'not marked as a custom line', NULL, 132, 9999),
  ('pos_save_purchase runs the mapping check',     'public.pos_save_purchase(jsonb)',        'pos_check_line_products', NULL, 131, 9999),
  ('purchase inner exists',                        'public.pos_save_purchase_h3_inner(jsonb)', 'purchase_items',       NULL, 131, 9999),
  ('unlinked return runs the mapping check',       'public.pos_save_unlinked_return(jsonb)', 'pos_check_line_products', NULL, 131, 9999),
  ('unlinked return inner is the H2 guarded one',  'public.pos_save_unlinked_return_h3_inner(jsonb)', 'pos_save_unlinked_return_unchecked', NULL, 131, 9999),
  -- H6/H7 (0133)
  ('is_platform_owner reads platform_owners',      'public.is_platform_owner()',             'platform_owners',        'jwt', 133, 9999),
  ('is_platform_owner still needs the admin role', 'public.is_platform_owner()',             'has_role',               '@',   133, 9999),
  ('owner helper reads platform_owners',           'public.is_platform_owner_user(uuid)',    'platform_owners',        '@',   133, 9999),
  ('bootstrap refuses a second owner',             'public.bootstrap_platform_owner(uuid)',  'already exists',         '@',   133, 9999),
  ('bootstrap needs a confirmed admin',            'public.bootstrap_platform_owner(uuid)',  'email_confirmed_at',     NULL,  133, 9999),
  ('bootstrap needs the admin role',               'public.bootstrap_platform_owner(uuid)',  'has_role',               NULL,  133, 9999),
  ('handle_new_user: own workspace, no e-mail rule','public.handle_new_user()',              'workspace-scoped',       '@',   133, 9999),
  ('grant_admin_for_owner_email is retired',       'public.grant_admin_for_owner_email()',   'retired',                'user_roles', 133, 9999),
  ('current_workspace hides a pending signup',     'public.current_workspace()',             'signup_requests',        NULL,  133, 9999),
  ('current_workspace: only a self-workspace signup can be pending', 'public.current_workspace()', 'p.workspace_id = p.id', NULL, 133, 9999),
  ('current_workspace: approval lifts it',         'public.current_workspace()',             'approved_at IS NULL',    NULL,  133, 9999),
  ('demo switch is the operator function',         'public.demo_account_set_enabled(boolean,text)', 'at least 12',     NULL,  133, 9999),
  -- 0134: the daily demo reset must not write a password back
  ('demo reset leaves the login alone (0134)',     'public.pos_reset_demo_workspace()',      'pos_firms', 'encrypted_password', 134, 9999)
),
g(sig, want, from_mig) AS (VALUES   -- who may call what: entry points yes, internals no
  ('public.pos_save_sale(jsonb)', true, 122), ('public.pos_save_doc_v3(jsonb)', true, 122), ('public.pos_save_doc_v2(jsonb)', true, 122),
  ('public.pos_cancel_sale(uuid,text)', true, 122), ('public.pos_cancel_sale_with_pin(uuid,text,text)', true, 125),
  ('public.pos_save_unlinked_return(jsonb)', true, 124), ('public.pos_save_purchase(jsonb)', true, 122),
  ('public.pos_manufacture_v2(uuid,numeric,numeric,jsonb,text)', true, 130), ('public.pos_manufacture(uuid,numeric,text)', true, 130),
  ('public.pos_save_sale_unchecked(jsonb)', false, 122), ('public.pos_save_doc_v3_unchecked(jsonb)', false, 122), ('public.pos_save_doc_v2_unchecked(jsonb)', false, 122),
  ('public.pos_save_unlinked_return_unchecked(jsonb)', false, 124),
  ('public.pos_check_sale_payload(jsonb)', false, 122), ('public.pos_check_sale_payload_core(jsonb)', false, 127),
  ('public.pos_move_stock(uuid,uuid,numeric,text,uuid,text)', false, 128), ('public.pos_lock_products(uuid,uuid[])', false, 128),
  ('public.pos_lock_stock_rows(jsonb)', false, 128), ('public.pos_lock_recipe_rows(uuid,jsonb)', false, 130),
  ('public.pos_cancel_sale_core(uuid,text)', false, 130), ('public.pos_cancel_sale_core_inner(uuid,text)', false, 130),
  ('public.pos_manufacture_v2_core(uuid,numeric,numeric,jsonb,text)', false, 130), ('public.pos_manufacture_core(uuid,numeric,text)', false, 130),
  ('public.pos_check_line_products(jsonb,text)', false, 131), ('public.pos_save_purchase_h3_inner(jsonb)', false, 131),
  ('public.pos_save_unlinked_return_h3_inner(jsonb)', false, 131), ('public.pos_move_stock_h3_inner(uuid,uuid,numeric,text,uuid,text)', false, 131),
  ('public.is_platform_owner()', true, 133), ('public.current_workspace()', true, 133),
  ('public.is_platform_owner_user(uuid)', false, 133), ('public.bootstrap_platform_owner(uuid)', false, 133),
  ('public.demo_account_set_enabled(boolean,text)', false, 133)
),
checks AS (
  SELECT 'definition: ' || name AS check_name,
         (to_regprocedure(sig) IS NOT NULL
          AND position(must_contain IN (SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure(sig))) > 0
          AND (must_not_contain IS NULL OR position(must_not_contain IN (SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure(sig))) = 0)) AS ok
  FROM f, p WHERE p.thr >= f.from_mig AND p.thr < f.until_mig
  UNION ALL
  SELECT 'callable by clients = ' || want || ': ' || sig,
         (to_regprocedure(sig) IS NOT NULL
          AND has_function_privilege('authenticated', to_regprocedure(sig), 'EXECUTE') = want
          AND NOT has_function_privilege('anon', to_regprocedure(sig), 'EXECUTE'))
  FROM g, p WHERE p.thr >= g.from_mig
  UNION ALL
  -- 0133: service_role keeps the operator functions
  SELECT 'service_role may run: ' || sig, to_regprocedure(sig) IS NOT NULL AND has_function_privilege('service_role', to_regprocedure(sig), 'EXECUTE')
  FROM (VALUES ('public.is_platform_owner_user(uuid)'), ('public.bootstrap_platform_owner(uuid)'), ('public.demo_account_set_enabled(boolean,text)')) s(sig), p WHERE p.thr >= 133
  UNION ALL
  -- 0133: PUBLIC must not hold execute on the operator functions either
  SELECT 'PUBLIC cannot run: ' || sig, to_regprocedure(sig) IS NOT NULL AND NOT has_function_privilege('public', to_regprocedure(sig), 'EXECUTE')
  FROM (VALUES ('public.is_platform_owner_user(uuid)'), ('public.bootstrap_platform_owner(uuid)'), ('public.demo_account_set_enabled(boolean,text)')) s(sig), p WHERE p.thr >= 133
  UNION ALL
  -- 0133: platform_owners exists, has RLS, and no client role (nor PUBLIC) holds any privilege on it
  SELECT '0133 platform_owners exists with RLS on', coalesce((SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.platform_owners')), false)
  FROM p WHERE p.thr >= 133
  UNION ALL
  SELECT '0133 platform_owners: no privilege for anon, authenticated or PUBLIC',
         to_regclass('public.platform_owners') IS NOT NULL
         AND NOT has_table_privilege('anon', to_regclass('public.platform_owners')::oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         AND NOT has_table_privilege('authenticated', to_regclass('public.platform_owners')::oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         AND NOT EXISTS (SELECT 1 FROM pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a WHERE c.oid = to_regclass('public.platform_owners') AND a.grantee = 0)
  FROM p WHERE p.thr >= 133
  UNION ALL
  SELECT '0133 platform_owners: no policy for clients (closed by RLS)', to_regclass('public.platform_owners') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'platform_owners')
  FROM p WHERE p.thr >= 133
  UNION ALL
  SELECT '0133 current_workspace is SECURITY DEFINER (as before; INVOKER would recurse through the profiles policies)', coalesce((SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure('public.current_workspace()')), false)
  FROM p WHERE p.thr >= 133
  UNION ALL
  -- 0133 backfill: only when the operator names the owner's address
  SELECT '0133 backfill: confirmed owner account is in platform_owners' || CASE WHEN :'owner_email' = '' THEN ' (skipped: no owner_email given)' ELSE '' END,
         :'owner_email' = '' OR (to_regclass('public.platform_owners') IS NOT NULL
           -- dynamic, so the statement still parses on a database that has no platform_owners table yet
           AND (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM auth.users u WHERE lower(u.email) = lower(%L) AND u.email_confirmed_at IS NOT NULL', :'owner_email'), false, true, '')))[1]::text::int >= 1
           AND (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM auth.users u WHERE lower(u.email) = lower(%L) AND u.email_confirmed_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.platform_owners o WHERE o.user_id = u.id)', :'owner_email'), false, true, '')))[1]::text::int = 0)
  FROM p WHERE p.thr >= 133
  UNION ALL
  -- 0133 demo account: unusable (banned) unless the operator switched it on; a missing demo user is fine
  SELECT '0133 demo account disabled (banned) or absent',
         NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = '11111111-1111-4111-8111-111111111111' AND (u.banned_until IS NULL OR u.banned_until <= now()))
  FROM p WHERE p.thr >= 133
  UNION ALL
  -- 0134: on Supabase crypt()/gen_salt() live in "extensions"; without it in the search_path the demo switch fails
  SELECT '0134 demo switch can reach pgcrypto', coalesce((SELECT array_to_string(proconfig, ',') LIKE '%extensions%' FROM pg_proc WHERE oid = to_regprocedure('public.demo_account_set_enabled(boolean,text)')), false)
  FROM p WHERE p.thr >= 134
  UNION ALL
  -- no second copy of an entry point under another argument list (a stale overload would be reachable by name)
  SELECT 'single definition: ' || n,
         (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = n) = 1
  FROM (VALUES ('pos_save_sale', 0), ('pos_save_doc_v3', 0), ('pos_check_sale_payload', 122), ('pos_move_stock', 0), ('pos_save_purchase', 0), ('pos_save_unlinked_return', 0)) v(n, from_mig), p
  WHERE p.thr >= v.from_mig   -- pos_check_sale_payload only exists from 0122 on
  UNION ALL
  -- the ledger agrees with the target: right number of rows, newest stamp is `through`, stamps unique and in order
  SELECT 'ledger: ' || :'expected_count' || ' rows recorded',
         to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AND (SELECT count(*) FROM drizzle.__drizzle_migrations) = :'expected_count'::bigint
  UNION ALL
  SELECT 'ledger: newest stamp = ' || :'expected_when',
         to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AND (SELECT max(created_at) FROM drizzle.__drizzle_migrations) = :'expected_when'::bigint
  UNION ALL
  SELECT 'ledger: stamps unique and in order',
         to_regclass('drizzle.__drizzle_migrations') IS NOT NULL
         AND (SELECT count(DISTINCT created_at) FROM drizzle.__drizzle_migrations) = (SELECT count(*) FROM drizzle.__drizzle_migrations)
         AND NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations a JOIN drizzle.__drizzle_migrations b ON a.id < b.id AND a.created_at >= b.created_at)
)
SELECT check_name, ok FROM (
SELECT 0 AS ord, check_name, coalesce(ok, false) AS ok FROM checks
UNION ALL
SELECT 1, CASE WHEN count(*) FILTER (WHERE NOT coalesce(ok, false)) = 0 THEN 'ALL CHECKS OK (' || count(*) || ' checks)' ELSE 'FAILED: ' || count(*) FILTER (WHERE NOT coalesce(ok, false)) || ' of ' || count(*) || ' checks - STOP' END,
       count(*) FILTER (WHERE NOT coalesce(ok, false)) = 0
FROM checks
) r ORDER BY ord, ok, check_name;
