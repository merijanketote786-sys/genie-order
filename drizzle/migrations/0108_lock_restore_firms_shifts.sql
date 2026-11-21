CREATE OR REPLACE FUNCTION public.pos_restore_backup_ws(_ws uuid, _actor uuid, _data jsonb, _mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := _ws;
  t text; res jsonb := '{}'::jsonb; n integer;
  trig_tables text[] := ARRAY['pos_stores','customers','suppliers','products','pos_store_stock','pos_recipes','pos_sales','pos_sale_items','purchases','purchase_items','pos_payments','expenses','stock_movements','acc_accounts','acc_journals','acc_journal_lines','acc_settings','att_labour','att_days','att_payments'];
  up boolean := _mode = 'replace';
BEGIN
  IF ws IS NULL OR _actor IS NULL THEN RAISE EXCEPTION 'permission denied'; END IF;
  IF _mode NOT IN ('merge','replace') THEN RAISE EXCEPTION 'invalid mode'; END IF;
  IF jsonb_typeof(_data) <> 'object' THEN RAISE EXCEPTION 'invalid backup'; END IF;

  FOREACH t IN ARRAY trig_tables LOOP
    IF jsonb_typeof(_data->t) = 'array' THEN
      _data := _data || jsonb_build_object(t, (
        SELECT coalesce(jsonb_agg((
          SELECT coalesce(jsonb_object_agg(e.k, e.v), '{}'::jsonb) FROM jsonb_each(r) e(k, v)
          WHERE e.k <> 'workspace_id' AND EXISTS (SELECT 1 FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.table_name = t AND c.column_name = e.k)
        )), '[]'::jsonb) FROM jsonb_array_elements(_data->t) r WHERE jsonb_typeof(r) = 'object'));
    END IF;
  END LOOP;

  FOREACH t IN ARRAY trig_tables LOOP EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', t); END LOOP;

  IF _mode = 'replace' THEN
    UPDATE acc_journals SET reversal_of = NULL, reversed_by = NULL WHERE workspace_id = ws;
    DELETE FROM acc_journal_lines WHERE workspace_id = ws;
    DELETE FROM acc_journals WHERE workspace_id = ws;
    DELETE FROM pos_payments WHERE workspace_id = ws;
    DELETE FROM pos_sale_items WHERE workspace_id = ws;
    UPDATE pos_sales SET ref_sale_id = NULL WHERE workspace_id = ws;
    DELETE FROM pos_sales WHERE workspace_id = ws;
    DELETE FROM purchase_items WHERE workspace_id = ws;
    UPDATE purchases SET ref_purchase_id = NULL WHERE workspace_id = ws;
    DELETE FROM purchases WHERE workspace_id = ws;
    DELETE FROM expenses WHERE workspace_id = ws;
    DELETE FROM stock_movements WHERE workspace_id = ws;
    DELETE FROM pos_store_stock WHERE workspace_id = ws;
    DELETE FROM pos_recipes WHERE workspace_id = ws;
    DELETE FROM att_payments WHERE workspace_id = ws;
    DELETE FROM att_days WHERE workspace_id = ws;
  END IF;

  res := res || jsonb_build_object('pos_stores', pos_restore_table('pos_stores', _data->'pos_stores', ws, '{}', up));
  res := res || jsonb_build_object('customers', pos_restore_table('customers', _data->'customers', ws, '{}', false));
  res := res || jsonb_build_object('suppliers', pos_restore_table('suppliers', _data->'suppliers', ws, '{}', false));
  res := res || jsonb_build_object('products', pos_restore_table('products', _data->'products', ws, '{}', up));
  res := res || jsonb_build_object('pos_store_stock', pos_restore_table('pos_store_stock', _data->'pos_store_stock', ws, '{}', false));
  res := res || jsonb_build_object('pos_recipes', pos_restore_table('pos_recipes', _data->'pos_recipes', ws, '{}', false));
  res := res || jsonb_build_object('pos_sales', pos_restore_table('pos_sales', _data->'pos_sales', ws, ARRAY['ref_sale_id','invoice_id'], false));
  PERFORM pos_restore_selfref('pos_sales', 'ref_sale_id', _data->'pos_sales', ws);
  res := res || jsonb_build_object('pos_sale_items', pos_restore_table('pos_sale_items', _data->'pos_sale_items', ws, '{}', false));
  res := res || jsonb_build_object('purchases', pos_restore_table('purchases', _data->'purchases', ws, ARRAY['ref_purchase_id'], false));
  PERFORM pos_restore_selfref('purchases', 'ref_purchase_id', _data->'purchases', ws);
  res := res || jsonb_build_object('purchase_items', pos_restore_table('purchase_items', _data->'purchase_items', ws, '{}', false));
  res := res || jsonb_build_object('pos_payments', pos_restore_table('pos_payments', _data->'pos_payments', ws, '{}', false));
  res := res || jsonb_build_object('expenses', pos_restore_table('expenses', _data->'expenses', ws, '{}', false));
  res := res || jsonb_build_object('stock_movements', pos_restore_table('stock_movements', _data->'stock_movements', ws, '{}', false));
  res := res || jsonb_build_object('acc_accounts', pos_restore_table('acc_accounts', _data->'acc_accounts', ws, ARRAY['parent_id'], false));
  PERFORM pos_restore_selfref('acc_accounts', 'parent_id', _data->'acc_accounts', ws);
  res := res || jsonb_build_object('acc_journals', pos_restore_table('acc_journals', _data->'acc_journals', ws, ARRAY['reversal_of','reversed_by'], false));
  PERFORM pos_restore_selfref('acc_journals', 'reversal_of', _data->'acc_journals', ws);
  PERFORM pos_restore_selfref('acc_journals', 'reversed_by', _data->'acc_journals', ws);
  res := res || jsonb_build_object('acc_journal_lines', pos_restore_table('acc_journal_lines', _data->'acc_journal_lines', ws, '{}', false));
  res := res || jsonb_build_object('acc_settings', pos_restore_table('acc_settings', _data->'acc_settings', ws, '{}', false));
  res := res || jsonb_build_object('att_labour', pos_restore_table('att_labour', _data->'att_labour', ws, '{}', up));
  res := res || jsonb_build_object('att_days', pos_restore_table('att_days', _data->'att_days', ws, '{}', false));
  res := res || jsonb_build_object('att_payments', pos_restore_table('att_payments', _data->'att_payments', ws, '{}', false));

  IF _mode = 'replace' AND jsonb_typeof(_data->'pos_settings_config') = 'object' THEN
    UPDATE pos_settings SET config = _data->'pos_settings_config', updated_at = now() WHERE workspace_id = ws;
  END IF;

  FOREACH t IN ARRAY trig_tables LOOP EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', t); END LOOP;

  INSERT INTO audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, 'restore', 'pos', jsonb_build_object('mode', _mode, 'rows', res), _actor);
  RETURN res;
END $function$;
REVOKE ALL ON FUNCTION public.pos_restore_backup_ws(uuid, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_restore_backup_ws(uuid, uuid, jsonb, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.pos_restore_backup(jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.acc_money(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE UPDATE ON public.pos_shifts FROM anon, authenticated;
CREATE OR REPLACE FUNCTION public.pos_list_firms_for(_uid uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
  WITH me AS (SELECT _uid AS uid),
  own AS (
    SELECT me.uid AS id,
      coalesce((SELECT name FROM public.pos_firms WHERE id = me.uid), nullif((SELECT business_name FROM public.workspace_settings WHERE workspace_id = me.uid), ''), 'Main firm') AS name,
      (SELECT min(r.created_at) FROM public.user_roles r WHERE r.user_id = me.uid AND r.workspace_id = me.uid) AS created_at,
      (SELECT pin_hash FROM public.pos_firms WHERE id = me.uid) AS pin_hash
    FROM me WHERE me.uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = me.uid AND r.workspace_id = me.uid AND r.role = 'admin')
    UNION ALL
    SELECT f.id, f.name, f.created_at, f.pin_hash FROM public.pos_firms f, me WHERE me.uid IS NOT NULL AND f.owner_id = me.uid AND f.id <> me.uid
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'has_pin', pin_hash IS NOT NULL) ORDER BY created_at), '[]'::jsonb) FROM own
$f$;
REVOKE ALL ON FUNCTION public.pos_list_firms_for(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_list_firms_for(uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.pos_list_firms() FROM PUBLIC, anon, authenticated;