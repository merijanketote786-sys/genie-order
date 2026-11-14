ALTER TABLE public.pos_transfer_orders ADD COLUMN IF NOT EXISTS edited_at timestamptz;

CREATE OR REPLACE FUNCTION public.pos_transfer_stock(_stores uuid[], _products uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); res jsonb := '{}'::jsonb; s record; m jsonb;
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  IF coalesce(array_length(_stores,1),0) > 10 OR coalesce(array_length(_products,1),0) > 500 THEN RAISE EXCEPTION 'Too many'; END IF;
  FOR s IN SELECT st.id, st.workspace_id FROM public.pos_stores st
    WHERE st.id = ANY(_stores) AND st.workspace_id IN (SELECT g.id FROM public.pos_firm_group(ws) g) LOOP
    IF s.workspace_id = ws THEN
      SELECT coalesce(jsonb_object_agg(p.id, coalesce(ss.qty,0)), '{}'::jsonb) INTO m
        FROM public.products p LEFT JOIN public.pos_store_stock ss ON ss.product_id = p.id AND ss.store_id = s.id
        WHERE p.id = ANY(_products) AND p.workspace_id = ws;
    ELSE
      SELECT coalesce(jsonb_object_agg(p.id, coalesce((
          SELECT ss.qty FROM public.products op JOIN public.pos_store_stock ss ON ss.product_id = op.id AND ss.store_id = s.id
          WHERE op.workspace_id = s.workspace_id AND op.normalized_name = p.normalized_name AND op.is_active
          ORDER BY (op.scope = 'pos') DESC, op.created_at LIMIT 1), 0)), '{}'::jsonb) INTO m
        FROM public.products p WHERE p.id = ANY(_products) AND p.workspace_id = ws;
    END IF;
    res := res || jsonb_build_object(s.id::text, m);
  END LOOP;
  RETURN res;
END $$;
REVOKE ALL ON FUNCTION public.pos_transfer_stock(uuid[], uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pos_transfer_stock(uuid[], uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_update_transfer_order(_id uuid, _p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE uid uuid := auth.uid(); ws uuid := public.current_workspace(); o record;
  it jsonb; pid uuid; q numeric; p record; lines jsonb := '[]'::jsonb; seen uuid[] := '{}';
BEGIN
  IF uid IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  SELECT * INTO o FROM public.pos_transfer_orders WHERE id = _id AND workspace_id = ws FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer order nahi mila'; END IF;
  IF o.status <> 'open' THEN RAISE EXCEPTION 'Sirf waiting order edit ho sakta hai'; END IF;
  IF NOT public.pos_store_allowed(o.to_store_id) THEN RAISE EXCEPTION 'Is store ki access aap ke paas nahi'; END IF;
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
  UPDATE public.pos_transfer_orders SET items = lines, note = nullif(left(trim(coalesce(_p->>'note', '')), 200), ''), edited_at = now() WHERE id = _id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'transfer_order_edit', 'stock', _id, jsonb_build_object('ref', o.ref_no, 'items', jsonb_array_length(lines)), uid);
  RETURN jsonb_build_object('id', _id, 'refNo', o.ref_no);
END $$;
REVOKE ALL ON FUNCTION public.pos_update_transfer_order(uuid, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pos_update_transfer_order(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_list_transfer_orders()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  RETURN jsonb_build_object(
    'requests', (SELECT coalesce(jsonb_agg(x.j ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT o.created_at, jsonb_build_object('id', o.id, 'refNo', o.ref_no, 'status', o.status, 'createdAt', o.created_at, 'closedAt', o.closed_at,
        'fromFirm', public.pos_firm_name(o.from_workspace), 'fromStore', fs.name, 'toStore', ts.name, 'otherFirm', o.from_workspace <> ws,
        'fromStoreId', o.from_store_id, 'toStoreId', o.to_store_id, 'editedAt', o.edited_at,
        'note', o.note, 'closeNote', o.close_note, 'items', o.items) AS j
      FROM public.pos_transfer_orders o JOIN public.pos_stores fs ON fs.id = o.from_store_id JOIN public.pos_stores ts ON ts.id = o.to_store_id
      WHERE o.workspace_id = ws ORDER BY o.created_at DESC LIMIT 100) x),
    'incoming', (SELECT coalesce(jsonb_agg(x.j ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT o.created_at, jsonb_build_object('id', o.id, 'refNo', CASE WHEN o.status = 'open' THEN NULL ELSE o.ref_no END, 'status', o.status,
        'createdAt', o.created_at, 'closedAt', o.closed_at, 'toFirm', public.pos_firm_name(o.workspace_id), 'toStore', ts.name, 'fromStore', fs.name,
        'otherFirm', o.workspace_id <> ws, 'itemCount', jsonb_array_length(o.items), 'editedAt', o.edited_at) AS j
      FROM public.pos_transfer_orders o JOIN public.pos_stores fs ON fs.id = o.from_store_id JOIN public.pos_stores ts ON ts.id = o.to_store_id
      WHERE o.from_workspace = ws ORDER BY (o.status = 'open') DESC, o.created_at DESC LIMIT 100) x));
END $function$;