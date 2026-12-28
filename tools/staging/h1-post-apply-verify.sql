-- H1 post-apply verification (0122-0130). READ-ONLY: SELECT statements only, writes nothing.
-- SUPERSEDED by tools/migrations/post-apply-verify.sql (H5), which covers 0122-0132 and the ledger. This file is only valid while 0131 is NOT applied:
-- 0131 makes pos_move_stock a wrapper, so its first row ("Insufficient stock" in pos_move_stock) correctly fails once 0131 is in place.
-- Run on STAGING after applying the migrations in order. Every row must say ok = true.
-- It catches the "silent" failures a partial apply or a manual re-run of an older file can leave behind
-- (e.g. 0127 or 0129 re-run after 0128/0130 would replace a lock-taking wrapper with the older body).

WITH f(name, sig, must_contain, must_not_contain) AS (VALUES
  ('pos_move_stock guard (0128)',            'public.pos_move_stock(uuid,uuid,numeric,text,uuid,text)', 'Insufficient stock', NULL),
  ('sale check wrapper locks + audits',      'public.pos_check_sale_payload(jsonb)',                    'pos_lock_stock_rows',  NULL),
  ('sale check wrapper keeps 0127 audit',    'public.pos_check_sale_payload(jsonb)',                    'pos_audit_trusted',    NULL),
  ('sale check wrapper calls the C2 core',   'public.pos_check_sale_payload(jsonb)',                    'pos_check_sale_payload_core', NULL),
  ('pos_save_sale still runs the check',     'public.pos_save_sale(jsonb)',                             'pos_check_sale_payload', NULL),
  ('pos_save_doc_v3 still runs the check',   'public.pos_save_doc_v3(jsonb)',                           'pos_check_sale_payload', NULL),
  ('cancel wrapper locks products (0130)',   'public.pos_cancel_sale_core(uuid,text)',                  'pos_lock_products', NULL),
  ('cancel inner is the original',           'public.pos_cancel_sale_core_inner(uuid,text)',            'Cancel the returns of this invoice first', NULL),
  ('manufacture v2 wrapper locks (0130)',    'public.pos_manufacture_v2(uuid,numeric,numeric,jsonb,text)', 'pos_lock_recipe_rows', NULL),
  ('manufacture v2 core has the 0129 fix',   'public.pos_manufacture_v2_core(uuid,numeric,numeric,jsonb,text)', 'unit_cost', 'unit numeric'),
  ('manufacture v1 wrapper locks (0130)',    'public.pos_manufacture(uuid,numeric,text)',               'pos_lock_recipe_rows', NULL)
)
SELECT name AS check_name,
       (to_regprocedure(sig) IS NOT NULL
        AND position(must_contain IN (SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure(sig))) > 0
        AND (must_not_contain IS NULL OR position(must_not_contain IN (SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure(sig))) = 0)) AS ok
FROM f
UNION ALL
-- who may call what: internals must not be callable by clients; entry points must be
SELECT 'client-callable: ' || sig,
       (to_regprocedure(sig) IS NOT NULL
        AND has_function_privilege('authenticated', to_regprocedure(sig), 'EXECUTE') = want
        AND NOT has_function_privilege('anon', to_regprocedure(sig), 'EXECUTE')) AS ok
FROM (VALUES
  ('public.pos_save_sale(jsonb)', true), ('public.pos_save_doc_v3(jsonb)', true), ('public.pos_cancel_sale(uuid,text)', true),
  ('public.pos_cancel_sale_with_pin(uuid,text,text)', true), ('public.pos_manufacture_v2(uuid,numeric,numeric,jsonb,text)', true),
  ('public.pos_manufacture(uuid,numeric,text)', true),
  ('public.pos_move_stock(uuid,uuid,numeric,text,uuid,text)', false), ('public.pos_lock_products(uuid,uuid[])', false),
  ('public.pos_lock_stock_rows(jsonb)', false), ('public.pos_lock_recipe_rows(uuid,jsonb)', false),
  ('public.pos_check_sale_payload(jsonb)', false), ('public.pos_check_sale_payload_core(jsonb)', false),
  ('public.pos_cancel_sale_core(uuid,text)', false), ('public.pos_cancel_sale_core_inner(uuid,text)', false),
  ('public.pos_manufacture_v2_core(uuid,numeric,numeric,jsonb,text)', false), ('public.pos_manufacture_core(uuid,numeric,text)', false),
  ('public.pos_save_sale_unchecked(jsonb)', false), ('public.pos_save_doc_v3_unchecked(jsonb)', false)
) g(sig, want)
UNION ALL
-- every function in the chain keeps SECURITY DEFINER and a fixed search_path = public
SELECT 'definer + search_path: ' || p.oid::regprocedure::text,
       (p.prosecdef AND coalesce(p.proconfig, '{}') && ARRAY['search_path=public', 'search_path="public"', 'search_path=public, pg_temp']) AS ok
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('pos_move_stock','pos_lock_products','pos_lock_stock_rows','pos_lock_recipe_rows','pos_check_sale_payload','pos_cancel_sale_core',
                    'pos_cancel_sale_core_inner','pos_manufacture_v2','pos_manufacture_v2_core','pos_manufacture','pos_manufacture_core')
ORDER BY 1;

-- Final line: any row above with ok = false (or NULL) means the chain is NOT in the intended state - do not run the concurrency test.
