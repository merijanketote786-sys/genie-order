CREATE OR REPLACE FUNCTION public.sub_set_features(_ws uuid, _type text, _off jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $function$
DECLARE clean_off jsonb;
BEGIN
  IF NOT public.is_platform_owner() THEN RAISE EXCEPTION 'permission denied'; END IF;
  IF _off IS NULL OR jsonb_typeof(_off) <> 'array' THEN RAISE EXCEPTION 'Invalid feature list'; END IF;
  IF jsonb_array_length(_off) > 500 THEN RAISE EXCEPTION 'Invalid feature list'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_off) AS v(value) WHERE jsonb_typeof(value) <> 'string' OR length(value #>> '{}') > 160 OR NOT ((value #>> '{}') = ANY(ARRAY['returns','purchases','credit','expenses','daybook','shifts','reports','labels','courier','stock_transfer','manufacturing','fixed_assets','attendance','accounting']) OR (value #>> '{}') ~ '^detail:(billing|documents|products|parties|settings|access|app|returns|purchases|credit|expenses|daybook|shifts|reports|labels|courier|stock_transfer|manufacturing|fixed_assets|attendance|accounting):[a-z0-9]+(-[a-z0-9]+)*$')) THEN RAISE EXCEPTION 'Invalid feature key'; END IF;
  SELECT coalesce(jsonb_agg(key ORDER BY key), '[]'::jsonb) INTO clean_off FROM (SELECT DISTINCT value AS key FROM jsonb_array_elements_text(_off)) AS keys;
  INSERT INTO public.workspace_subscriptions (workspace_id, expires_at, features_off, business_type, updated_at)
  VALUES (_ws, now(), clean_off, nullif(left(btrim(coalesce(_type, '')), 40), ''), now())
  ON CONFLICT (workspace_id) DO UPDATE SET features_off = EXCLUDED.features_off, business_type = EXCLUDED.business_type, updated_at = now();
END
$function$;
REVOKE EXECUTE ON FUNCTION public.sub_set_features(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sub_set_features(uuid, text, jsonb) TO authenticated, service_role;