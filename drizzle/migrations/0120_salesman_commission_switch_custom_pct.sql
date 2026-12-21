ALTER TABLE public.pos_settings ADD COLUMN IF NOT EXISTS salesman_commission boolean;
COMMENT ON COLUMN public.pos_settings.salesman_commission IS 'Salesman commission switch: true = on, false = off, NULL = not chosen yet (on once any percentage is set).';
ALTER TABLE public.pos_sale_commission ADD COLUMN IF NOT EXISTS custom boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.pos_sale_commission.custom IS 'true when an admin/manager typed this percentage for the bill instead of the salesman''s usual one.';

CREATE OR REPLACE FUNCTION public.pos_salesman_commission_on(_ws uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(
    (SELECT s.salesman_commission FROM public.pos_settings s WHERE s.workspace_id = _ws),
    EXISTS (SELECT 1 FROM public.pos_salesman_commission c WHERE c.workspace_id = _ws AND c.pct > 0))
$$;

CREATE OR REPLACE FUNCTION public.pos_set_salesman_commission_on(_on boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('manage_users') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  IF _on IS NULL THEN RAISE EXCEPTION 'bad value'; END IF;
  INSERT INTO public.pos_settings(workspace_id, salesman_commission, updated_by) VALUES (ws, _on, auth.uid())
  ON CONFLICT (workspace_id) DO UPDATE SET salesman_commission = EXCLUDED.salesman_commission;
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, 'salesman_commission_switch', 'pos_settings', jsonb_build_object('on', _on), auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.pos_list_salesmen()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('view_pos') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  RETURN jsonb_build_object(
    'me', auth.uid(),
    'enabled', public.pos_salesman_commission_on(ws),
    'canCustom', public.pos_role(auth.uid()) IN ('admin', 'manager'),
    'canSwitch', public.pos_can('manage_users'),
    'members', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(trim(p.full_name), ''), 'User')) ORDER BY p.full_name)
      FROM public.profiles p
      WHERE p.workspace_id = ws AND p.is_active
        AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.workspace_id = ws)
    ), '[]'::jsonb));
END $$;

-- The custom percentage typed on a saved bill, for the people allowed to type one.
CREATE OR REPLACE FUNCTION public.pos_sale_custom_commission(_id uuid)
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF public.pos_role(auth.uid()) NOT IN ('admin', 'manager') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  RETURN (SELECT c.pct FROM public.pos_sale_commission c WHERE c.sale_id = _id AND c.workspace_id = ws AND c.custom);
END $$;

CREATE OR REPLACE FUNCTION public.pos_sales_set_salesman()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE sid uuid; raw text; src record; has_c boolean := false; craw text; cfrom text; cp numeric; boss boolean;
BEGIN
  -- The custom percentage travels in the bill payload but never stays there: every staff member can read the bill row.
  IF jsonb_typeof(NEW.payload) = 'object' THEN
    has_c := NEW.payload ? 'commissionPct';
    craw := trim(coalesce(NEW.payload->>'commissionPct', ''));
    cfrom := NEW.payload->>'commissionFrom';
    NEW.payload := NEW.payload - 'commissionPct' - 'commissionFrom';
  END IF;
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  boss := public.pos_role(auth.uid()) IN ('admin', 'manager') AND public.pos_salesman_commission_on(NEW.workspace_id);
  IF has_c AND boss AND craw ~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' AND craw::numeric <= 100 THEN cp := craw::numeric; END IF;

  IF TG_OP = 'UPDATE' THEN
    -- An estimate edited in place: only an admin/manager changes or clears its custom percentage.
    IF has_c AND boss THEN
      IF cp IS NOT NULL THEN
        INSERT INTO public.pos_sale_commission(sale_id, workspace_id, pct, custom) VALUES (NEW.id, NEW.workspace_id, cp, true)
        ON CONFLICT (sale_id) DO UPDATE SET pct = EXCLUDED.pct, custom = true;
      ELSE
        DELETE FROM public.pos_sale_commission WHERE sale_id = NEW.id AND custom;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.salesman_id IS NULL THEN
    IF NEW.doc_type = 'return' AND NEW.ref_sale_id IS NOT NULL THEN
      SELECT coalesce(s.salesman_id, s.created_by) AS sid, s.salesman_name INTO src
      FROM public.pos_sales s WHERE s.id = NEW.ref_sale_id AND s.workspace_id = NEW.workspace_id;
      IF FOUND AND src.sid IS NOT NULL THEN
        NEW.salesman_id := src.sid;
        NEW.salesman_name := coalesce(src.salesman_name, (SELECT nullif(trim(full_name), '') FROM public.profiles WHERE id = src.sid));
        RETURN NEW;
      END IF;
    END IF;
    raw := CASE WHEN jsonb_typeof(NEW.payload) = 'object' THEN NEW.payload->>'salesmanId' END;
    IF raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN sid := raw::uuid; END IF;
    IF sid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = sid AND p.workspace_id = NEW.workspace_id AND p.is_active) THEN sid := NULL; END IF;
    sid := coalesce(sid, NEW.created_by, auth.uid());
    NEW.salesman_id := sid;
    NEW.salesman_name := (SELECT nullif(trim(full_name), '') FROM public.profiles WHERE id = sid);
  END IF;

  -- A return always follows its bill.
  IF NEW.doc_type = 'return' AND NEW.ref_sale_id IS NOT NULL THEN RETURN NEW; END IF;
  -- Re-saving a bill (edit / estimate to invoice) keeps the custom percentage it had, for the same salesman,
  -- unless an admin/manager decided again on this save.
  IF cp IS NULL AND NOT (has_c AND boss) AND cfrom ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT c.pct INTO cp FROM public.pos_sale_commission c JOIN public.pos_sales s ON s.id = c.sale_id
    WHERE s.id = cfrom::uuid AND s.workspace_id = NEW.workspace_id AND c.custom
      AND coalesce(s.salesman_id, s.created_by) = NEW.salesman_id;
  END IF;
  IF cp IS NOT NULL THEN PERFORM set_config('pos.custom_commission', NEW.id::text || ':' || cp::text, true); END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS pos_sales_salesman_edit ON public.pos_sales;
CREATE TRIGGER pos_sales_salesman_edit BEFORE UPDATE OF payload ON public.pos_sales FOR EACH ROW EXECUTE FUNCTION public.pos_sales_set_salesman();

CREATE OR REPLACE FUNCTION public.pos_sales_keep_commission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE p numeric; own boolean := false; cfg text := coalesce(current_setting('pos.custom_commission', true), '');
BEGIN
  IF auth.uid() IS NULL OR NEW.salesman_id IS NULL THEN RETURN NULL; END IF;
  IF NEW.doc_type = 'return' AND NEW.ref_sale_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.pos_sales s WHERE s.id = NEW.ref_sale_id AND s.workspace_id = NEW.workspace_id) THEN
    -- A return follows its bill, including "no percentage saved".
    SELECT c.pct INTO p FROM public.pos_sale_commission c WHERE c.sale_id = NEW.ref_sale_id AND c.workspace_id = NEW.workspace_id;
  ELSIF cfg LIKE NEW.id::text || ':%' THEN
    p := split_part(cfg, ':', 2)::numeric; own := true;
  ELSIF (SELECT s.salesman_commission FROM public.pos_settings s WHERE s.workspace_id = NEW.workspace_id) IS FALSE THEN
    -- Switched off: this bill earns no commission, even if the switch is turned on again later.
    p := 0;
  ELSE
    SELECT nullif(c.pct, 0) INTO p FROM public.pos_salesman_commission c WHERE c.workspace_id = NEW.workspace_id AND c.user_id = NEW.salesman_id;
  END IF;
  IF p IS NOT NULL THEN
    INSERT INTO public.pos_sale_commission(sale_id, workspace_id, pct, custom) VALUES (NEW.id, NEW.workspace_id, p, own) ON CONFLICT (sale_id) DO NOTHING;
  END IF;
  RETURN NULL;
END $$;

REVOKE EXECUTE ON FUNCTION public.pos_salesman_commission_on(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_sales_set_salesman() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_sales_keep_commission() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_set_salesman_commission_on(boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pos_sale_custom_commission(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pos_list_salesmen() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_set_salesman_commission_on(boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_sale_custom_commission(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_list_salesmen() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_salesman_commission_on(uuid) TO service_role;