ALTER TABLE public.products ADD COLUMN IF NOT EXISTS tags text;
ALTER TABLE public.pos_recipes ADD COLUMN IF NOT EXISTS outputs jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE OR REPLACE FUNCTION public.pos_set_product_tags(_id uuid, _tags text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF ws IS NULL OR NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product edit permission required'; END IF;
  UPDATE public.products SET tags = nullif(left(btrim(coalesce(_tags,'')), 500), '') WHERE id = _id AND workspace_id = ws AND scope = 'pos';
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
END $function$;
REVOKE ALL ON FUNCTION public.pos_set_product_tags(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_set_product_tags(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_save_recipe(_p jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); pid uuid := (_p->>'product_id')::uuid; oq numeric := coalesce((_p->>'output_qty')::numeric,0); rid uuid; m jsonb; outs jsonb; o uuid;
BEGIN
  IF ws IS NULL OR NOT public.pos_can('mfg_settings') THEN RAISE EXCEPTION 'No permission to edit manufacturing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM products WHERE id = pid AND workspace_id = ws) THEN RAISE EXCEPTION 'Product not found'; END IF;
  IF oq <= 0 THEN RAISE EXCEPTION 'Output quantity must be greater than 0'; END IF;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(_p->'materials','[]')) LOOP
    IF (m->>'product_id')::uuid = pid THEN RAISE EXCEPTION 'A product cannot use itself as raw material'; END IF;
    IF NOT EXISTS (SELECT 1 FROM products WHERE id = (m->>'product_id')::uuid AND workspace_id = ws) THEN RAISE EXCEPTION 'Raw material not found'; END IF;
    IF coalesce((m->>'qty')::numeric,0) <= 0 THEN RAISE EXCEPTION 'Raw material quantity must be greater than 0'; END IF;
  END LOOP;
  IF _p ? 'outputs' THEN
    outs := coalesce(_p->'outputs','[]'::jsonb);
    IF jsonb_typeof(outs) <> 'array' OR jsonb_array_length(outs) > 50 THEN RAISE EXCEPTION 'Invalid batch products'; END IF;
    FOR m IN SELECT * FROM jsonb_array_elements(outs) LOOP
      o := (m #>> '{}')::uuid;
      IF o = pid THEN RAISE EXCEPTION 'The main product is already made by this batch'; END IF;
      IF NOT EXISTS (SELECT 1 FROM products WHERE id = o AND workspace_id = ws) THEN RAISE EXCEPTION 'Batch product not found'; END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(_p->'materials','[]')) x WHERE (x->>'product_id')::uuid = o) THEN RAISE EXCEPTION 'A raw material cannot also be a product of the same batch'; END IF;
    END LOOP;
    outs := coalesce((SELECT jsonb_agg(DISTINCT v) FROM jsonb_array_elements(outs) v), '[]'::jsonb);
  ELSE
    outs := coalesce((SELECT outputs FROM pos_recipes WHERE workspace_id = ws AND product_id = pid), '[]'::jsonb);
  END IF;
  INSERT INTO pos_recipes(workspace_id, product_id, output_qty, materials, expenses, outputs, updated_by, updated_at)
  VALUES (ws, pid, oq, coalesce(_p->'materials','[]'), coalesce(_p->'expenses','[]'), outs, auth.uid(), now())
  ON CONFLICT (workspace_id, product_id) DO UPDATE SET output_qty = EXCLUDED.output_qty, materials = EXCLUDED.materials, expenses = EXCLUDED.expenses, outputs = EXCLUDED.outputs, updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING id INTO rid;
  INSERT INTO audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'update', 'recipe', pid, _p, auth.uid());
  RETURN rid;
END $function$;

CREATE OR REPLACE FUNCTION public.pos_manufacture_v2(_product uuid, _qty numeric, _loss numeric, _outputs jsonb, _note text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); r pos_recipes; f numeric; m jsonb; need numeric;
  mat_cost numeric := 0; exp_cost numeric := 0; ref uuid := gen_random_uuid(); pname text; mname text;
  loss numeric := coalesce(_loss, 0); yld numeric; split numeric := 0; main_qty numeric; unit numeric;
  outs jsonb := coalesce(_outputs, '[]'::jsonb); o jsonb; oid uuid; oq numeric; seen uuid[] := '{}'; nt text;
BEGIN
  IF ws IS NULL OR NOT public.pos_can('manufacture') THEN RAISE EXCEPTION 'No permission to change stock'; END IF;
  IF _qty IS NULL OR _qty <= 0 THEN RAISE EXCEPTION 'Enter a quantity to manufacture'; END IF;
  IF loss < 0 THEN RAISE EXCEPTION 'Loss cannot be negative'; END IF;
  IF loss >= _qty THEN RAISE EXCEPTION 'Loss must be less than the batch quantity'; END IF;
  IF jsonb_typeof(outs) <> 'array' THEN RAISE EXCEPTION 'Invalid batch products'; END IF;
  SELECT * INTO r FROM pos_recipes WHERE workspace_id = ws AND product_id = _product;
  IF NOT FOUND THEN RAISE EXCEPTION 'No manufacturing setup for this product — set it in Item Manufacturing'; END IF;
  IF jsonb_array_length(r.materials) = 0 THEN RAISE EXCEPTION 'Add raw materials in Item Manufacturing first'; END IF;
  SELECT name INTO pname FROM products WHERE id = _product;
  yld := _qty - loss;
  FOR o IN SELECT * FROM jsonb_array_elements(outs) LOOP
    oid := (o->>'product_id')::uuid; oq := coalesce((o->>'qty')::numeric, 0);
    IF oq < 0 THEN RAISE EXCEPTION 'Product quantity cannot be negative'; END IF;
    IF oq = 0 THEN CONTINUE; END IF;
    IF NOT (r.outputs @> to_jsonb(oid::text)) THEN RAISE EXCEPTION 'This product is not set as a batch product in Item Manufacturing'; END IF;
    IF oid = ANY(seen) THEN RAISE EXCEPTION 'A batch product is listed twice'; END IF;
    IF NOT EXISTS (SELECT 1 FROM products WHERE id = oid AND workspace_id = ws) THEN RAISE EXCEPTION 'A batch product no longer exists'; END IF;
    seen := seen || oid; split := split + oq;
  END LOOP;
  IF split > yld THEN RAISE EXCEPTION 'Batch products add up to more than the actual yield'; END IF;
  main_qty := yld - split;
  f := _qty / r.output_qty;
  FOR m IN SELECT * FROM jsonb_array_elements(r.materials) LOOP
    need := round((m->>'qty')::numeric * f, 4);
    SELECT p.name INTO mname FROM products p WHERE p.id = (m->>'product_id')::uuid AND p.workspace_id = ws;
    IF mname IS NULL THEN RAISE EXCEPTION 'A raw material no longer exists'; END IF;
    mat_cost := mat_cost + need * coalesce(nullif(m->>'cost','')::numeric, (SELECT purchase_price FROM products WHERE id = (m->>'product_id')::uuid), 0);
    PERFORM public.pos_move_stock(ws, (m->>'product_id')::uuid, -need, 'manufacture_out', ref, 'Used for ' || pname);
  END LOOP;
  SELECT coalesce(sum(coalesce((e->>'amount')::numeric,0)),0) * f INTO exp_cost FROM jsonb_array_elements(r.expenses) e;
  -- The whole batch cost is carried by what was actually obtained, so a loss raises the unit cost.
  unit := round((mat_cost + exp_cost) / yld, 2);
  nt := coalesce(nullif(_note,''),'Manufactured') || CASE WHEN loss > 0 THEN ' (batch ' || trim_scale(_qty) || ', loss ' || trim_scale(loss) || ')' ELSE '' END;
  IF main_qty > 0 THEN
    PERFORM public.pos_move_stock(ws, _product, main_qty, 'manufacture_in', ref, nt);
    UPDATE products SET purchase_price = unit WHERE id = _product AND workspace_id = ws;
  END IF;
  FOR o IN SELECT * FROM jsonb_array_elements(outs) LOOP
    oid := (o->>'product_id')::uuid; oq := coalesce((o->>'qty')::numeric, 0);
    IF oq > 0 THEN
      PERFORM public.pos_move_stock(ws, oid, oq, 'manufacture_in', ref, 'From ' || pname || ' batch' || CASE WHEN loss > 0 THEN ' (loss ' || trim_scale(loss) || ')' ELSE '' END);
      UPDATE products SET purchase_price = unit WHERE id = oid AND workspace_id = ws;
    END IF;
  END LOOP;
  INSERT INTO audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'manufacture', 'product', _product, jsonb_build_object('qty',yld,'batch',_qty,'loss',loss,'main_qty',main_qty,'outputs',outs,'material_cost',mat_cost,'expenses',exp_cost,'ref',ref), auth.uid());
  RETURN jsonb_build_object('qty',yld,'batch',_qty,'loss',loss,'mainQty',main_qty,'materialCost',round(mat_cost,2),'expenses',round(exp_cost,2),'unitCost',unit);
END $function$;
REVOKE ALL ON FUNCTION public.pos_manufacture_v2(uuid, numeric, numeric, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_manufacture_v2(uuid, numeric, numeric, jsonb, text) TO authenticated;