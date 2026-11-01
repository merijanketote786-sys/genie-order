ALTER TABLE public.pos_member_roles ADD COLUMN IF NOT EXISTS store_ids uuid[];
ALTER TABLE public.pos_member_roles ADD COLUMN IF NOT EXISTS default_store_id uuid REFERENCES public.pos_stores(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.pos_member_roles.store_ids IS 'Stores this user may work in; NULL = all stores (including new ones). Admins always have all.';
COMMENT ON COLUMN public.pos_member_roles.default_store_id IS 'Store selected for this user when the POS opens.';

CREATE OR REPLACE FUNCTION public.pos_store_allowed(_store uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.has_role(auth.uid(), 'admin') OR coalesce((
    SELECT m.store_ids IS NULL OR _store = ANY(m.store_ids)
    FROM public.pos_member_roles m WHERE m.user_id = auth.uid() AND m.workspace_id = public.current_workspace()), true)
$$;

CREATE OR REPLACE FUNCTION public.pos_user_default_store(_ws uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE m record; sid uuid;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    SELECT store_ids, default_store_id INTO m FROM public.pos_member_roles WHERE user_id = auth.uid() AND workspace_id = _ws;
    IF FOUND THEN
      IF m.default_store_id IS NOT NULL AND (m.store_ids IS NULL OR m.default_store_id = ANY(m.store_ids)) THEN
        SELECT id INTO sid FROM public.pos_stores WHERE id = m.default_store_id AND workspace_id = _ws AND is_active;
        IF sid IS NOT NULL THEN RETURN sid; END IF;
      END IF;
      IF m.store_ids IS NOT NULL THEN
        SELECT id INTO sid FROM public.pos_stores WHERE workspace_id = _ws AND is_active AND id = ANY(m.store_ids)
          ORDER BY is_default DESC, name LIMIT 1;
        IF sid IS NOT NULL THEN RETURN sid; END IF;
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.pos_request_store(_ws uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE h text; sid uuid;
BEGIN
  BEGIN h := current_setting('request.headers', true)::json->>'x-pos-store'; EXCEPTION WHEN others THEN h := NULL; END;
  IF h ~ '^[0-9a-fA-F-]{36}$' THEN
    SELECT id INTO sid FROM pos_stores WHERE id = h::uuid AND workspace_id = _ws AND is_active;
  END IF;
  IF sid IS NOT NULL AND public.pos_store_allowed(sid) THEN RETURN sid; END IF;
  RETURN coalesce(public.pos_user_default_store(_ws), public.pos_default_store(_ws));
END $function$;

CREATE OR REPLACE FUNCTION public.pos_list_stores()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); m record; adm boolean := public.has_role(auth.uid(), 'admin');
BEGIN
  IF ws IS NULL OR NOT public.pos_can('view_pos') THEN RAISE EXCEPTION 'No access'; END IF;
  PERFORM public.pos_default_store(ws);
  SELECT store_ids, default_store_id INTO m FROM pos_member_roles WHERE user_id = auth.uid() AND workspace_id = ws;
  RETURN jsonb_build_object(
    'stores', (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'kind',kind,'isDefault',is_default,'isActive',is_active) ORDER BY is_default DESC, name), '[]')
               FROM pos_stores WHERE workspace_id = ws AND public.pos_store_allowed(id)),
    'restricted', (NOT adm AND m.store_ids IS NOT NULL) IS TRUE,
    'myDefault', CASE WHEN adm OR m.default_store_id IS NULL THEN NULL ELSE public.pos_user_default_store(ws) END,
    'commonProducts', coalesce((SELECT config->'inventory'->>'commonProducts' FROM pos_settings WHERE workspace_id = ws), 'true') <> 'false');
END $function$;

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
  INSERT INTO public.pos_member_roles(workspace_id, user_id, role, store_ids, default_store_id) VALUES (ws, _user, 'manager', clean, _default)
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET store_ids = EXCLUDED.store_ids, default_store_id = EXCLUDED.default_store_id, updated_at = now();
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'set_stores', 'pos_member', _user, jsonb_build_object('stores', clean, 'default', _default), auth.uid());
END $function$;

REVOKE ALL ON FUNCTION public.pos_store_allowed(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pos_user_default_store(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pos_set_member_stores(uuid, uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_store_allowed(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_user_default_store(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_set_member_stores(uuid, uuid[], uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pos_create_transfer_order(_p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE uid uuid := auth.uid(); ws uuid := public.current_workspace(); r uuid;
  tst record; fst record; it jsonb; pid uuid; q numeric; p record; lines jsonb := '[]'::jsonb; seen uuid[] := '{}'; n bigint; ref text; oid uuid;
BEGIN
  IF uid IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  r := public.firm_root(ws);
  SELECT id, name INTO tst FROM public.pos_stores WHERE id = (_p->>'to_store')::uuid AND workspace_id = ws AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receiving store not found'; END IF;
  IF NOT public.pos_store_allowed(tst.id) THEN RAISE EXCEPTION 'Is store ki access aap ke paas nahi'; END IF;
  SELECT id, name, workspace_id INTO fst FROM public.pos_stores
   WHERE id = (_p->>'from_store')::uuid AND is_active AND workspace_id IN (SELECT g.id FROM public.pos_firm_group(ws) g);
  IF NOT FOUND THEN RAISE EXCEPTION 'Sending store not found'; END IF;
  IF fst.id = tst.id THEN RAISE EXCEPTION 'From aur To store alag hon'; END IF;
  IF jsonb_typeof(_p->'items') <> 'array' OR jsonb_array_length(_p->'items') = 0 THEN RAISE EXCEPTION 'Items add karein'; END IF;
  IF jsonb_array_length(_p->'items') > 500 THEN RAISE EXCEPTION 'Zyada se zyada 500 items'; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(_p->'items') LOOP
    pid := (it->>'product_id')::uuid; q := (it->>'qty')::numeric;
    IF q IS NULL OR q <= 0 OR q > 10000000 THEN RAISE EXCEPTION 'qty ghalat'; END IF;
    IF pid = ANY(seen) THEN RAISE EXCEPTION 'Aik item do dafa add hai'; END IF;
    SELECT id, name, normalized_name, unit INTO p FROM public.products WHERE id = pid AND workspace_id = ws AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'product not found'; END IF;
    seen := seen || pid;
    lines := lines || jsonb_build_array(jsonb_build_object('line', jsonb_array_length(lines) + 1, 'product_id', p.id, 'name', p.name,
      'normalized_name', p.normalized_name, 'unit', p.unit, 'qty', q, 'sent_qty', 0));
  END LOOP;
  PERFORM pg_advisory_xact_lock(hashtext('pos_sto:' || r::text));
  SELECT coalesce(max(nullif(regexp_replace(ref_no, '[^0-9]', '', 'g'), '')::bigint), 0) + 1 INTO n
    FROM public.pos_transfer_orders WHERE root_id = r;
  ref := 'STO-' || lpad(n::text, 5, '0');
  INSERT INTO public.pos_transfer_orders(root_id, ref_no, workspace_id, to_store_id, from_workspace, from_store_id, items, note, requested_by)
  VALUES (r, ref, ws, tst.id, fst.workspace_id, fst.id, lines, nullif(left(trim(coalesce(_p->>'note', '')), 200), ''), uid)
  RETURNING id INTO oid;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'transfer_order_create', 'stock', oid, jsonb_build_object('ref', ref, 'from', fst.name, 'to', tst.name, 'items', jsonb_array_length(lines)), uid);
  RETURN jsonb_build_object('id', oid, 'refNo', ref);
END $function$;

CREATE OR REPLACE FUNCTION public.pos_fulfil_transfer_order(_ref text, _items jsonb, _note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE uid uuid := auth.uid(); ws uuid := public.current_workspace(); o record; fs text; ts text; ln jsonb; lines jsonb := '[]'::jsonb;
  q numeric; spid uuid; dpid uuid; have numeric; nm text; mref uuid := gen_random_uuid(); n int := 0; cross_firm boolean;
BEGIN
  IF uid IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  IF coalesce(trim(_ref), '') = '' THEN RAISE EXCEPTION 'Transfer order ka reference number darj karein'; END IF;
  SELECT * INTO o FROM public.pos_transfer_orders WHERE root_id = public.firm_root(ws) AND ref_no = public.pos_norm_sto_ref(_ref) AND from_workspace = ws FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer order nahi mila. Reference number check karein.'; END IF;
  IF o.status <> 'open' THEN RAISE EXCEPTION 'Ye transfer order pehle hi band ho chuka hai (%)', o.status; END IF;
  SELECT name INTO fs FROM public.pos_stores WHERE id = o.from_store_id AND is_active;
  SELECT name INTO ts FROM public.pos_stores WHERE id = o.to_store_id AND is_active;
  IF fs IS NULL OR ts IS NULL THEN RAISE EXCEPTION 'Store not found'; END IF;
  IF NOT public.pos_store_allowed(o.from_store_id) THEN RAISE EXCEPTION 'Is store ki access aap ke paas nahi'; END IF;
  IF jsonb_typeof(_items) <> 'array' THEN RAISE EXCEPTION 'Items ghalat'; END IF;
  cross_firm := o.workspace_id <> o.from_workspace;
  FOR ln IN SELECT * FROM jsonb_array_elements(o.items) LOOP
    SELECT (x->>'qty')::numeric INTO q FROM jsonb_array_elements(_items) x WHERE (x->>'line')::int = (ln->>'line')::int LIMIT 1;
    q := coalesce(q, 0);
    nm := ln->>'name';
    IF q < 0 THEN RAISE EXCEPTION 'qty ghalat: %', nm; END IF;
    IF q > (ln->>'qty')::numeric THEN RAISE EXCEPTION 'Order se zyada nahi bhej sakte: %', nm; END IF;
    IF q > 0 THEN
      dpid := (ln->>'product_id')::uuid;
      IF NOT cross_firm THEN spid := dpid;
      ELSE
        spid := NULL;
        SELECT id INTO spid FROM public.products WHERE workspace_id = ws AND normalized_name = ln->>'normalized_name' AND is_active ORDER BY (scope = 'pos') DESC, created_at LIMIT 1;
        IF spid IS NULL THEN RAISE EXCEPTION 'Item is firm mein nahi mila: %', nm; END IF;
      END IF;
      have := NULL;
      SELECT qty INTO have FROM public.pos_store_stock WHERE store_id = o.from_store_id AND product_id = spid FOR UPDATE;
      IF coalesce(have, 0) < q THEN RAISE EXCEPTION 'Stock kam hai: %', nm; END IF;
      UPDATE public.pos_store_stock SET qty = qty - q WHERE store_id = o.from_store_id AND product_id = spid;
      INSERT INTO public.pos_store_stock(workspace_id, store_id, product_id, qty) VALUES (o.workspace_id, o.to_store_id, dpid, q)
      ON CONFLICT (store_id, product_id) DO UPDATE SET qty = pos_store_stock.qty + EXCLUDED.qty;
      IF cross_firm THEN
        UPDATE public.products SET stock = stock - q, updated_at = now() WHERE id = spid;
        UPDATE public.products SET stock = stock + q, updated_at = now() WHERE id = dpid AND workspace_id = o.workspace_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Item receiving firm mein nahi mila: %', nm; END IF;
      END IF;
      INSERT INTO public.stock_movements(workspace_id, product_id, kind, qty, ref_id, note, created_by, store_id) VALUES
        (ws, spid, 'transfer_out', -q, mref, left(o.ref_no || ' → ' || ts || CASE WHEN cross_firm THEN ' (' || public.pos_firm_name(o.workspace_id) || ')' ELSE '' END, 300), uid, o.from_store_id),
        (o.workspace_id, dpid, 'transfer_in', q, mref, left(o.ref_no || ' ← ' || fs || CASE WHEN cross_firm THEN ' (' || public.pos_firm_name(ws) || ')' ELSE '' END, 300), uid, o.to_store_id);
      n := n + 1;
    END IF;
    lines := lines || jsonb_build_array(jsonb_set(ln, '{sent_qty}', to_jsonb(q)));
  END LOOP;
  IF n = 0 THEN RAISE EXCEPTION 'Kam az kam aik item ki qty darj karein'; END IF;
  UPDATE public.pos_transfer_orders SET status = 'completed', items = lines, closed_by = uid, closed_at = now(),
    close_note = nullif(left(trim(coalesce(_note, '')), 200), ''), movement_ref = mref WHERE id = o.id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES
    (ws, 'transfer_order_send', 'stock', o.id, jsonb_build_object('ref', o.ref_no, 'from', fs, 'to', ts, 'items', n), uid);
  IF cross_firm THEN
    INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES
      (o.workspace_id, 'transfer_order_receive', 'stock', o.id, jsonb_build_object('ref', o.ref_no, 'from', fs, 'to', ts, 'items', n), uid);
  END IF;
  RETURN jsonb_build_object('refNo', o.ref_no, 'count', n);
END $function$;