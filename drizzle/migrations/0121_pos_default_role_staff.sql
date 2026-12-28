-- C1: a user with no explicit POS role used to be treated as "manager" (pos_role fallback in 0020).
-- This migration (1) records today's effective role of every existing member explicitly, so nobody
-- loses access, then (2) makes the fallback the lowest role ("staff"), so anyone added later
-- without an explicit role gets least privilege. Nothing is deleted or downgraded.

-- 1) Backfill (insert-only). Existing non-admin members without a row were effectively managers;
--    keep exactly that, but as a visible row an admin can review and change in Settings > Users.
--    Admins are skipped: pos_role/pos_user_perms always resolve them to "admin".
INSERT INTO public.pos_member_roles (workspace_id, user_id, role, perms)
SELECT p.workspace_id, p.id, 'manager', NULL
FROM public.profiles p
WHERE p.workspace_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.pos_member_roles m WHERE m.workspace_id = p.workspace_id AND m.user_id = p.id)
  AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.workspace_id = p.workspace_id AND r.role = 'admin')
ON CONFLICT (workspace_id, user_id) DO NOTHING;

-- 2) Least-privilege fallback.
CREATE OR REPLACE FUNCTION public.pos_role(_uid uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN public.has_role(_uid, 'admin') THEN 'admin'
    ELSE coalesce((SELECT role FROM public.pos_member_roles WHERE user_id = _uid AND workspace_id = public.current_workspace()), 'staff') END
$$;

-- 3) Rows created as a side effect of saving permissions / store access start as "staff", not "manager".
--    (Existing users already have a row from step 1, so only genuinely new rows are affected.)
CREATE OR REPLACE FUNCTION public.pos_set_member_perms(_user uuid, _perms text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); clean text[];
BEGIN
  IF NOT public.pos_can('manage_users') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND workspace_id = ws) THEN RAISE EXCEPTION 'user not in workspace'; END IF;
  SELECT coalesce(array_agg(DISTINCT p), '{}') INTO clean FROM unnest(_perms) p WHERE p = ANY(public.pos_perms('admin'));
  INSERT INTO public.pos_member_roles(workspace_id, user_id, role, perms) VALUES (ws, _user, 'staff', clean)
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET perms = EXCLUDED.perms, updated_at = now();
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'set_perms', 'pos_member', _user, jsonb_build_object('perms', clean), auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.pos_set_member_stores(_user uuid, _stores uuid[], _default uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); clean uuid[];
BEGIN
  IF NOT public.pos_can('manage_users') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND workspace_id = ws) THEN RAISE EXCEPTION 'user not in workspace'; END IF;
  IF public.has_role(_user, 'admin') THEN RAISE EXCEPTION 'Admin ke paas hamesha sab stores hain'; END IF;
  IF _stores IS NOT NULL THEN
    SELECT coalesce(array_agg(DISTINCT s.id), '{}') INTO clean FROM public.pos_stores s WHERE s.workspace_id = ws AND s.id = ANY(_stores);
    IF cardinality(clean) = 0 THEN RAISE EXCEPTION 'Kam az kam aik store on rakhein'; END IF;
  END IF;
  IF _default IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.pos_stores WHERE id = _default AND workspace_id = ws AND is_active) THEN RAISE EXCEPTION 'Default store nahi mila'; END IF;
    IF clean IS NOT NULL AND NOT (_default = ANY(clean)) THEN RAISE EXCEPTION 'Default store ki access on honi chahiye'; END IF;
  END IF;
  INSERT INTO public.pos_member_roles(workspace_id, user_id, role, store_ids, default_store_id) VALUES (ws, _user, 'staff', clean, _default)
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET store_ids = EXCLUDED.store_ids, default_store_id = EXCLUDED.default_store_id, updated_at = now();
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'set_stores', 'pos_member', _user, jsonb_build_object('stores', clean, 'default', _default), auth.uid());
END $function$;

-- CREATE OR REPLACE keeps each function's existing grants, so none are touched here.
