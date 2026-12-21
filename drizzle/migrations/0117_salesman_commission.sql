CREATE TABLE public.pos_salesman_commission (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (pct >= 0 AND pct <= 100),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (workspace_id, user_id)
);
GRANT ALL ON public.pos_salesman_commission TO service_role;
ALTER TABLE public.pos_salesman_commission ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.pos_salesman_commission IS 'Profit commission % per staff member. No client policies on purpose: read via pos_commission_rates, written via pos_set_salesman_commission.';

ALTER TABLE public.pos_sales
  ADD COLUMN salesman_id uuid,
  ADD COLUMN salesman_name text,
  ADD COLUMN commission_pct numeric(5,2);
COMMENT ON COLUMN public.pos_sales.commission_pct IS 'Salesman commission % saved with the bill; NULL = no percentage was set then (reports use the current one).';

CREATE OR REPLACE FUNCTION public.pos_set_salesman_commission(_user uuid, _pct numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('manage_users') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  IF _pct IS NULL OR _pct < 0 OR _pct > 100 THEN RAISE EXCEPTION 'bad percent'; END IF;
  IF ws IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND workspace_id = ws) THEN RAISE EXCEPTION 'user not in workspace'; END IF;
  INSERT INTO public.pos_salesman_commission(workspace_id, user_id, pct, updated_by) VALUES (ws, _user, round(_pct, 2), auth.uid())
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET pct = EXCLUDED.pct, updated_at = now(), updated_by = EXCLUDED.updated_by;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'set_commission', 'pos_member', _user, jsonb_build_object('pct', round(_pct, 2)), auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.pos_commission_rates()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT (public.pos_can('manage_users') OR public.pos_can('view_profit')) THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(trim(p.full_name), ''), 'User'), 'pct', coalesce(c.pct, 0), 'active', p.is_active) ORDER BY p.full_name)
    FROM public.profiles p
    LEFT JOIN public.pos_salesman_commission c ON c.workspace_id = ws AND c.user_id = p.id
    WHERE p.workspace_id = ws
  ), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.pos_list_salesmen()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('view_pos') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  RETURN jsonb_build_object(
    'me', auth.uid(),
    'enabled', EXISTS (SELECT 1 FROM public.pos_salesman_commission c WHERE c.workspace_id = ws AND c.pct > 0),
    'members', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(trim(p.full_name), ''), 'User')) ORDER BY p.full_name)
      FROM public.profiles p
      WHERE p.workspace_id = ws AND p.is_active
        AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.workspace_id = ws)
    ), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.pos_sales_set_salesman()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE sid uuid; raw text; src record;
BEGIN
  -- Restores and other server-side loads keep whatever the row already carries.
  IF auth.uid() IS NULL OR NEW.salesman_id IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.doc_type = 'return' AND NEW.ref_sale_id IS NOT NULL THEN
    SELECT coalesce(s.salesman_id, s.created_by) AS sid, s.salesman_name, s.commission_pct INTO src
    FROM public.pos_sales s WHERE s.id = NEW.ref_sale_id AND s.workspace_id = NEW.workspace_id;
    IF FOUND AND src.sid IS NOT NULL THEN
      NEW.salesman_id := src.sid;
      NEW.salesman_name := coalesce(src.salesman_name, (SELECT nullif(trim(full_name), '') FROM public.profiles WHERE id = src.sid));
      NEW.commission_pct := src.commission_pct;
      RETURN NEW;
    END IF;
  END IF;
  raw := CASE WHEN jsonb_typeof(NEW.payload) = 'object' THEN NEW.payload->>'salesmanId' END;
  IF raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN sid := raw::uuid; END IF;
  IF sid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = sid AND p.workspace_id = NEW.workspace_id AND p.is_active) THEN sid := NULL; END IF;
  sid := coalesce(sid, NEW.created_by, auth.uid());
  NEW.salesman_id := sid;
  NEW.salesman_name := (SELECT nullif(trim(full_name), '') FROM public.profiles WHERE id = sid);
  NEW.commission_pct := (SELECT nullif(c.pct, 0) FROM public.pos_salesman_commission c WHERE c.workspace_id = NEW.workspace_id AND c.user_id = sid);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS pos_sales_salesman ON public.pos_sales;
CREATE TRIGGER pos_sales_salesman BEFORE INSERT ON public.pos_sales FOR EACH ROW EXECUTE FUNCTION public.pos_sales_set_salesman();

REVOKE EXECUTE ON FUNCTION public.pos_set_salesman_commission(uuid, numeric) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pos_commission_rates() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pos_list_salesmen() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pos_sales_set_salesman() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_set_salesman_commission(uuid, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_commission_rates() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_list_salesmen() TO authenticated, service_role;