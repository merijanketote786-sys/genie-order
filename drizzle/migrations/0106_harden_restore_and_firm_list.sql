CREATE OR REPLACE FUNCTION public.pos_restore_table(_t text, _rows jsonb, _ws uuid, _strip text[], _upsert boolean DEFAULT false)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE n integer := 0; cols text;
BEGIN
  IF _t <> ALL (ARRAY['pos_stores','customers','suppliers','products','pos_store_stock','pos_recipes','pos_sales','pos_sale_items','purchases','purchase_items','pos_payments','expenses','stock_movements','acc_accounts','acc_journals','acc_journal_lines','acc_settings','att_labour','att_days','att_payments']) THEN
    RAISE EXCEPTION 'invalid table';
  END IF;
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' OR jsonb_array_length(_rows) = 0 THEN RETURN 0; END IF;
  CREATE TEMP TABLE IF NOT EXISTS _rst(r jsonb) ON COMMIT DROP;
  TRUNCATE _rst;
  INSERT INTO _rst
  SELECT (CASE WHEN r ? 'created_by' AND (r->>'created_by') IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id::text = r->>'created_by')
          THEN r - 'created_by' ELSE r END) - _strip || jsonb_build_object('workspace_id', _ws)
  FROM jsonb_array_elements(_rows) r;
  IF _upsert THEN
    SELECT string_agg(format('%I = EXCLUDED.%I', column_name, column_name), ', ') INTO cols
    FROM information_schema.columns WHERE table_schema='public' AND table_name=_t
      AND column_name <> ALL (ARRAY['id','workspace_id'] || _strip);
    EXECUTE format('INSERT INTO public.%I AS tgt SELECT (jsonb_populate_record(NULL::public.%I, r)).* FROM _rst ON CONFLICT (id) DO UPDATE SET %s WHERE tgt.workspace_id = %L::uuid', _t, _t, cols, _ws);
  ELSE
    EXECUTE format('INSERT INTO public.%I SELECT (jsonb_populate_record(NULL::public.%I, r)).* FROM _rst ON CONFLICT DO NOTHING', _t, _t);
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.pos_restore_selfref(_t text, _col text, _rows jsonb, _ws uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF (_t, _col) NOT IN (('pos_sales','ref_sale_id'),('purchases','ref_purchase_id'),('acc_accounts','parent_id'),('acc_journals','reversal_of'),('acc_journals','reversed_by')) THEN
    RAISE EXCEPTION 'invalid table';
  END IF;
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' THEN RETURN; END IF;
  EXECUTE format('UPDATE public.%I t SET %I = (r->>%L)::uuid FROM jsonb_array_elements($1) r
    WHERE t.id = (r->>''id'')::uuid AND t.workspace_id = $2 AND r->>%L IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.%I x WHERE x.id = (r->>%L)::uuid AND x.workspace_id = $2)', _t, _col, _col, _col, _t, _col)
  USING _rows, _ws;
END $function$;

REVOKE EXECUTE ON FUNCTION public.pos_restore_table(text, jsonb, uuid, text[], boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_restore_selfref(text, text, jsonb, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_list_firms()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT auth.uid() AS uid),
  own AS (
    SELECT me.uid AS id,
      coalesce((SELECT name FROM public.pos_firms WHERE id = me.uid), nullif((SELECT business_name FROM public.workspace_settings WHERE workspace_id = me.uid), ''), 'Main firm') AS name,
      (SELECT min(r.created_at) FROM public.user_roles r WHERE r.user_id = me.uid AND r.workspace_id = me.uid) AS created_at,
      (SELECT pin_hash FROM public.pos_firms WHERE id = me.uid) AS pin_hash
    FROM me WHERE me.uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = me.uid AND r.workspace_id = me.uid AND r.role = 'admin')
    UNION ALL
    SELECT f.id, f.name, f.created_at, f.pin_hash FROM public.pos_firms f, me WHERE me.uid IS NOT NULL AND f.owner_id = me.uid AND f.id <> me.uid
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'current', id = public.current_workspace(), 'has_pin', pin_hash IS NOT NULL) ORDER BY created_at), '[]'::jsonb) FROM own
$function$;
REVOKE EXECUTE ON FUNCTION public.pos_list_firms() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_list_firms() TO authenticated;