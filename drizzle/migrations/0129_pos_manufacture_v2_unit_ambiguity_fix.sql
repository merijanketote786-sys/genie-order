-- Manufacturing batch: fix an ambiguous name in pos_manufacture_v2 (standalone; unrelated to H1).
-- The function (0116) declares a variable called "unit" and then runs
--     UPDATE products SET purchase_price = unit ...
-- but public.products has a column called "unit" too, so PostgreSQL stops with
--     column reference "unit" is ambiguous
-- as soon as a batch has any quantity for the main product or a batch product. The only change here is the variable name
-- (unit -> unit_cost); every rule, check, message, stock movement and the returned JSON are exactly as in 0116.
-- Needs 0116. Not applied automatically. Safe to re-run BEFORE 0130; it refuses to run after 0130 (0130 turns pos_manufacture_v2 into a
-- lock-taking wrapper, and this file would silently replace that wrapper with the unlocked body).

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_manufacture_v2(uuid,numeric,numeric,jsonb,text)') IS NULL THEN
    RAISE EXCEPTION '0116 must be applied before 0129';
  END IF;
  IF to_regprocedure('public.pos_manufacture_v2_core(uuid,numeric,numeric,jsonb,text)') IS NOT NULL THEN
    RAISE EXCEPTION '0130 is already applied: do not re-run 0129 (it would remove the lock-order wrapper from pos_manufacture_v2)';
  END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.pos_manufacture_v2(_product uuid, _qty numeric, _loss numeric, _outputs jsonb, _note text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); r pos_recipes; f numeric; m jsonb; need numeric;
  mat_cost numeric := 0; exp_cost numeric := 0; ref uuid := gen_random_uuid(); pname text; mname text;
  loss numeric := coalesce(_loss, 0); yld numeric; split numeric := 0; main_qty numeric; unit_cost numeric;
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
  unit_cost := round((mat_cost + exp_cost) / yld, 2);
  nt := coalesce(nullif(_note,''),'Manufactured') || CASE WHEN loss > 0 THEN ' (batch ' || trim_scale(_qty) || ', loss ' || trim_scale(loss) || ')' ELSE '' END;
  IF main_qty > 0 THEN
    PERFORM public.pos_move_stock(ws, _product, main_qty, 'manufacture_in', ref, nt);
    UPDATE products SET purchase_price = unit_cost WHERE id = _product AND workspace_id = ws;
  END IF;
  FOR o IN SELECT * FROM jsonb_array_elements(outs) LOOP
    oid := (o->>'product_id')::uuid; oq := coalesce((o->>'qty')::numeric, 0);
    IF oq > 0 THEN
      PERFORM public.pos_move_stock(ws, oid, oq, 'manufacture_in', ref, 'From ' || pname || ' batch' || CASE WHEN loss > 0 THEN ' (loss ' || trim_scale(loss) || ')' ELSE '' END);
      UPDATE products SET purchase_price = unit_cost WHERE id = oid AND workspace_id = ws;
    END IF;
  END LOOP;
  INSERT INTO audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'manufacture', 'product', _product, jsonb_build_object('qty',yld,'batch',_qty,'loss',loss,'main_qty',main_qty,'outputs',outs,'material_cost',mat_cost,'expenses',exp_cost,'ref',ref), auth.uid());
  RETURN jsonb_build_object('qty',yld,'batch',_qty,'loss',loss,'mainQty',main_qty,'materialCost',round(mat_cost,2),'expenses',round(exp_cost,2),'unitCost',unit_cost);
END $function$;

REVOKE ALL ON FUNCTION public.pos_manufacture_v2(uuid, numeric, numeric, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_manufacture_v2(uuid, numeric, numeric, jsonb, text) TO authenticated;
