CREATE TABLE public.pos_transfer_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  root_id uuid NOT NULL,
  ref_no text NOT NULL,
  workspace_id uuid NOT NULL,
  to_store_id uuid NOT NULL REFERENCES public.pos_stores(id),
  from_workspace uuid NOT NULL,
  from_store_id uuid NOT NULL REFERENCES public.pos_stores(id),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','completed','cancelled','rejected')),
  items jsonb NOT NULL,
  note text,
  requested_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid,
  closed_at timestamptz,
  close_note text,
  movement_ref uuid,
  UNIQUE (root_id, ref_no)
);
COMMENT ON TABLE public.pos_transfer_orders IS 'Stock transfer orders. workspace_id = receiving firm (raised the order), from_workspace = sending firm. Accessed only through pos_*_transfer_order functions.';
CREATE INDEX pos_transfer_orders_ws_idx ON public.pos_transfer_orders(workspace_id, created_at DESC);
CREATE INDEX pos_transfer_orders_from_idx ON public.pos_transfer_orders(from_workspace, status, created_at DESC);

GRANT ALL ON public.pos_transfer_orders TO service_role;
REVOKE ALL ON public.pos_transfer_orders FROM anon, authenticated;
ALTER TABLE public.pos_transfer_orders ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER zz_sub_guard BEFORE INSERT OR UPDATE OR DELETE ON public.pos_transfer_orders FOR EACH ROW EXECUTE FUNCTION public.sub_guard();

CREATE OR REPLACE FUNCTION public.pos_firm_group(_ws uuid)
RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT public.firm_root(_ws)
  UNION
  SELECT f.id FROM public.pos_firms f WHERE f.root_id = public.firm_root(_ws)
$$;
REVOKE ALL ON FUNCTION public.pos_firm_group(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_firm_name(_ws uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT coalesce((SELECT name FROM public.pos_firms WHERE id = _ws), nullif((SELECT business_name FROM public.workspace_settings WHERE workspace_id = _ws), ''), 'Main firm')
$$;
REVOKE ALL ON FUNCTION public.pos_firm_name(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_norm_sto_ref(_ref text)
RETURNS text
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE v text := upper(regexp_replace(coalesce(_ref, ''), '\s', '', 'g'));
BEGIN
  IF v ~ '^(STO-?)?[0-9]{1,12}$' THEN
    RETURN 'STO-' || lpad((regexp_replace(v, '[^0-9]', '', 'g')::bigint)::text, 5, '0');
  END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.pos_transfer_order_targets()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'firmId', g.id, 'firmName', public.pos_firm_name(g.id), 'current', g.id = ws,
      'stores', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'kind', s.kind) ORDER BY s.is_default DESC, s.name), '[]'::jsonb)
                 FROM public.pos_stores s WHERE s.workspace_id = g.id AND s.is_active))
      ORDER BY (g.id = ws) DESC, public.pos_firm_name(g.id))
    FROM public.pos_firm_group(ws) g), '[]'::jsonb);
END $$;
GRANT EXECUTE ON FUNCTION public.pos_transfer_order_targets() TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_create_transfer_order(_p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE uid uuid := auth.uid(); ws uuid := public.current_workspace(); r uuid;
  tst record; fst record; it jsonb; pid uuid; q numeric; p record; lines jsonb := '[]'::jsonb; seen uuid[] := '{}'; n bigint; ref text; oid uuid;
BEGIN
  IF uid IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  r := public.firm_root(ws);
  SELECT id, name INTO tst FROM public.pos_stores WHERE id = (_p->>'to_store')::uuid AND workspace_id = ws AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receiving store not found'; END IF;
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
END $$;
GRANT EXECUTE ON FUNCTION public.pos_create_transfer_order(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_list_transfer_orders()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  RETURN jsonb_build_object(
    'requests', (SELECT coalesce(jsonb_agg(x.j ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT o.created_at, jsonb_build_object('id', o.id, 'refNo', o.ref_no, 'status', o.status, 'createdAt', o.created_at, 'closedAt', o.closed_at,
        'fromFirm', public.pos_firm_name(o.from_workspace), 'fromStore', fs.name, 'toStore', ts.name, 'otherFirm', o.from_workspace <> ws,
        'note', o.note, 'closeNote', o.close_note, 'items', o.items) AS j
      FROM public.pos_transfer_orders o JOIN public.pos_stores fs ON fs.id = o.from_store_id JOIN public.pos_stores ts ON ts.id = o.to_store_id
      WHERE o.workspace_id = ws ORDER BY o.created_at DESC LIMIT 100) x),
    'incoming', (SELECT coalesce(jsonb_agg(x.j ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT o.created_at, jsonb_build_object('id', o.id, 'refNo', CASE WHEN o.status = 'open' THEN NULL ELSE o.ref_no END, 'status', o.status,
        'createdAt', o.created_at, 'closedAt', o.closed_at, 'toFirm', public.pos_firm_name(o.workspace_id), 'toStore', ts.name, 'fromStore', fs.name,
        'otherFirm', o.workspace_id <> ws, 'itemCount', jsonb_array_length(o.items)) AS j
      FROM public.pos_transfer_orders o JOIN public.pos_stores fs ON fs.id = o.from_store_id JOIN public.pos_stores ts ON ts.id = o.to_store_id
      WHERE o.from_workspace = ws ORDER BY (o.status = 'open') DESC, o.created_at DESC LIMIT 100) x));
END $$;
GRANT EXECUTE ON FUNCTION public.pos_list_transfer_orders() TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_open_transfer_order(_ref text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE ws uuid := public.current_workspace(); o record; fs text; ts text; lines jsonb := '[]'::jsonb; ln jsonb; spid uuid; have numeric;
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  SELECT * INTO o FROM public.pos_transfer_orders WHERE root_id = public.firm_root(ws) AND ref_no = public.pos_norm_sto_ref(_ref) AND from_workspace = ws;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer order nahi mila. Reference number check karein.'; END IF;
  SELECT name INTO fs FROM public.pos_stores WHERE id = o.from_store_id;
  SELECT name INTO ts FROM public.pos_stores WHERE id = o.to_store_id;
  FOR ln IN SELECT * FROM jsonb_array_elements(o.items) LOOP
    IF o.workspace_id = ws THEN spid := (ln->>'product_id')::uuid;
    ELSE SELECT id INTO spid FROM public.products WHERE workspace_id = ws AND normalized_name = ln->>'normalized_name' AND is_active ORDER BY (scope = 'pos') DESC, created_at LIMIT 1;
    END IF;
    have := NULL;
    IF spid IS NOT NULL THEN SELECT qty INTO have FROM public.pos_store_stock WHERE store_id = o.from_store_id AND product_id = spid; END IF;
    lines := lines || jsonb_build_array(ln || jsonb_build_object('found', spid IS NOT NULL, 'available', coalesce(have, 0)));
  END LOOP;
  RETURN jsonb_build_object('id', o.id, 'refNo', o.ref_no, 'status', o.status, 'createdAt', o.created_at, 'closedAt', o.closed_at,
    'fromStore', fs, 'toStore', ts, 'toFirm', public.pos_firm_name(o.workspace_id), 'otherFirm', o.workspace_id <> ws,
    'note', o.note, 'closeNote', o.close_note, 'items', lines);
END $$;
GRANT EXECUTE ON FUNCTION public.pos_open_transfer_order(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_fulfil_transfer_order(_ref text, _items jsonb, _note text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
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
END $$;
GRANT EXECUTE ON FUNCTION public.pos_fulfil_transfer_order(text, jsonb, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_close_transfer_order(_id uuid, _ref text, _reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE uid uuid := auth.uid(); ws uuid := public.current_workspace(); o record; st text;
BEGIN
  IF uid IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  SELECT * INTO o FROM public.pos_transfer_orders WHERE id = _id AND root_id = public.firm_root(ws) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer order nahi mila'; END IF;
  IF coalesce(trim(_ref), '') <> '' AND o.from_workspace = ws AND o.ref_no = public.pos_norm_sto_ref(_ref) THEN st := 'rejected';
  ELSIF o.workspace_id = ws THEN st := 'cancelled';
  ELSE RAISE EXCEPTION 'Transfer order nahi mila'; END IF;
  IF o.status <> 'open' THEN RAISE EXCEPTION 'Sirf open transfer order band ho sakta hai'; END IF;
  UPDATE public.pos_transfer_orders SET status = st, closed_by = uid, closed_at = now(), close_note = nullif(left(trim(coalesce(_reason, '')), 200), '') WHERE id = o.id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'transfer_order_' || st, 'stock', o.id, jsonb_build_object('ref', o.ref_no, 'reason', _reason), uid);
END $$;
GRANT EXECUTE ON FUNCTION public.pos_close_transfer_order(uuid, text, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.pos_transfer_stock(uuid, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_transfer_firm_stock(uuid, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION public.pos_transfer_stock(uuid, uuid, jsonb, text) IS 'DEPRECATED: stock transfers now require a transfer order (pos_fulfil_transfer_order).';
COMMENT ON FUNCTION public.pos_transfer_firm_stock(uuid, uuid, jsonb, text) IS 'DEPRECATED: stock transfers now require a transfer order (pos_fulfil_transfer_order).';