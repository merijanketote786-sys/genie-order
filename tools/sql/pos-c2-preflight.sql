-- READ-ONLY pre-flight for migrations 0122 and 0123 (POS server-side sale validation).
-- Run it in the Supabase SQL editor of the database you are about to migrate. It only reads catalogs; it changes nothing.
-- Every row should say ok = true. A false row means the live database differs from what the migration history says,
-- and the migration should be reviewed before it is applied.

WITH defs AS (
  SELECT p.proname, pg_get_functiondef(p.oid) AS d, p.prosecdef AS secdef
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('pos_can','pos_user_perms','pos_role','pos_save_sale','pos_save_doc_v3','pos_save_doc_v2','pos_find_customer','pos_verify_pin',
                      'firm_root','current_workspace','is_active_team_member','pos_move_stock','pos_cancel_sale_core')
), checks(label, ok) AS (
  SELECT 'function exists: ' || n, EXISTS (SELECT 1 FROM defs WHERE proname = n)
  FROM unnest(ARRAY['pos_can','pos_user_perms','pos_role','pos_save_sale','pos_save_doc_v3','pos_save_doc_v2','pos_find_customer','pos_verify_pin','firm_root','current_workspace','is_active_team_member','pos_move_stock','pos_cancel_sale_core']) n
  UNION ALL SELECT 'pos_can is the 0040 shape (pos_user_perms, no PIN override yet)',
    EXISTS (SELECT 1 FROM defs WHERE proname = 'pos_can' AND d LIKE '%_perm = ANY(public.pos_user_perms(auth.uid()))%' AND d LIKE '%is_active_team_member(auth.uid())%' AND d NOT LIKE '%pin_override%')
    OR EXISTS (SELECT 1 FROM defs WHERE proname = 'pos_can' AND d LIKE '%pin_override%')  -- already carries 0122
  UNION ALL SELECT 'pos_can is SECURITY DEFINER', EXISTS (SELECT 1 FROM defs WHERE proname = 'pos_can' AND secdef)
  UNION ALL SELECT 'pos_user_perms still reads pos_member_roles.perms for the current workspace',
    EXISTS (SELECT 1 FROM defs WHERE proname = 'pos_user_perms' AND d LIKE '%pos_member_roles%' AND d LIKE '%current_workspace()%')
  UNION ALL SELECT 'pos_save_sale: discount permission rule present (or already wrapped by 0122)',
    EXISTS (SELECT 1 FROM defs WHERE proname = 'pos_save_sale' AND (d LIKE '%pos_can(''apply_discount'')%' OR d LIKE '%pos_check_sale_payload%'))
  UNION ALL SELECT 'pos_save_sale: return quantity rule present (or already wrapped by 0122)',
    EXISTS (SELECT 1 FROM defs WHERE proname = 'pos_save_sale' AND (d LIKE '%Return quantity exceeds sold quantity%' OR d LIKE '%pos_check_sale_payload%'))
  UNION ALL SELECT 'pos_save_sale: customer lookup uses pos_find_customer', 
    EXISTS (SELECT 1 FROM defs WHERE proname = 'pos_save_sale' AND (d LIKE '%pos_find_customer%' OR d LIKE '%pos_check_sale_payload%'))
  UNION ALL SELECT '0122 not applied yet (pos_save_sale_unchecked absent) - or 0122 fully applied',
    (to_regprocedure('public.pos_save_sale_unchecked(jsonb)') IS NULL) = (to_regprocedure('public.pos_check_sale_payload(jsonb)') IS NULL)
  UNION ALL SELECT 'products has the price columns the check reads',
    (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'products' AND column_name IN
      ('sale_price','custom_sale_price','wholesale_price','wholesale_min_qty','min_sale_price','p100_staff_price','p250_staff_price','p500_staff_price','custom_p100_price','custom_p250_price','custom_p500_price','unit','scope','workspace_id')) = 14
  UNION ALL SELECT 'pos_sales has ref_sale_id, payload, delivery, grand_total, customer_id, client_ref',
    (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'pos_sales' AND column_name IN ('ref_sale_id','payload','delivery','grand_total','customer_id','client_ref')) = 6
  UNION ALL SELECT 'pos_sale_items has id, product_id, qty, stock_qty, line_total, name',
    (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'pos_sale_items' AND column_name IN ('id','product_id','qty','stock_qty','line_total','name')) = 6
  UNION ALL SELECT 'customers has workspace_id and phone',
    (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'customers' AND column_name IN ('workspace_id','phone')) = 2
  UNION ALL SELECT 'workspace_subscriptions.features_off exists',
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'workspace_subscriptions' AND column_name = 'features_off')
)
SELECT label, ok FROM checks ORDER BY ok, label;

-- For review: other functions whose body mentions the permissions the PIN override lifts (they will honour the override inside a PIN-checked save).
SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
  AND (pg_get_functiondef(p.oid) LIKE '%pos_can(''edit_price'')%' OR pg_get_functiondef(p.oid) LIKE '%pos_can(''apply_discount'')%')
ORDER BY 1;
