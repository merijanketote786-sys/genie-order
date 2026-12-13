ALTER TABLE public.workspace_subscriptions
  ADD COLUMN IF NOT EXISTS features_off jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS business_type text;

CREATE OR REPLACE FUNCTION public.my_subscription()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('active', public.is_platform_owner() OR public.ws_active(public.current_workspace()),
    'expires_at', (SELECT expires_at FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())),
    'pos', public.is_platform_owner() OR coalesce((SELECT pos_enabled FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())), true),
    'workspace', public.is_platform_owner() OR coalesce((SELECT ws_enabled FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())), true),
    'owner', public.is_platform_owner(),
    'features_off', coalesce((SELECT features_off FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())), '[]'::jsonb),
    'business_type', (SELECT business_type FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())))
$function$;

CREATE OR REPLACE FUNCTION public.sub_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_platform_owner() THEN RAISE EXCEPTION 'permission denied'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'workspace_id', w.ws, 'email', w.email, 'name', w.name, 'created_at', w.created_at,
      'business', (SELECT business_name FROM public.workspace_settings ws WHERE ws.workspace_id = w.ws),
      'expires_at', s.expires_at,
      'pos_enabled', coalesce(s.pos_enabled, true), 'ws_enabled', coalesce(s.ws_enabled, true),
      'features_off', coalesce(s.features_off, '[]'::jsonb), 'business_type', s.business_type) ORDER BY w.created_at DESC)
    FROM (SELECT p.workspace_id ws, min(u.email) FILTER (WHERE p.id = p.workspace_id) email,
                 min(p.full_name) FILTER (WHERE p.id = p.workspace_id) name, min(p.created_at) created_at
          FROM public.profiles p LEFT JOIN auth.users u ON u.id = p.id GROUP BY p.workspace_id) w
    LEFT JOIN public.workspace_subscriptions s ON s.workspace_id = w.ws), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.sub_set_features(_ws uuid, _type text, _off jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_platform_owner() THEN RAISE EXCEPTION 'permission denied'; END IF;
  IF _off IS NULL OR jsonb_typeof(_off) <> 'array' OR jsonb_array_length(_off) > 50 THEN RAISE EXCEPTION 'Invalid feature list'; END IF;
  INSERT INTO public.workspace_subscriptions (workspace_id, expires_at, features_off, business_type, updated_at)
  VALUES (_ws, now(), _off, nullif(left(btrim(coalesce(_type, '')), 40), ''), now())
  ON CONFLICT (workspace_id) DO UPDATE SET features_off = EXCLUDED.features_off, business_type = EXCLUDED.business_type, updated_at = now();
END $function$;

REVOKE EXECUTE ON FUNCTION public.sub_set_features(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sub_set_features(uuid, text, jsonb) TO authenticated, service_role;