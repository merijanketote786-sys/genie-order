CREATE OR REPLACE FUNCTION public.pos_save_doc_v3(_p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  source_id uuid := nullif(_p->>'convert_from_id','')::uuid;
  source_doc public.pos_sales%rowtype;
  cref uuid := nullif(_p->>'client_ref','')::uuid;
  dtype text := coalesce(_p->>'doc_type','sale');
  duplicate_doc record;
  item jsonb;
  product uuid;
  cost numeric;
  estimate_cost numeric := 0;
  total numeric := round(coalesce((_p->>'grand_total')::numeric,0),2);
  customer uuid := nullif(_p->>'customer_id','')::uuid;
  phone text := nullif(regexp_replace(coalesce(_p->>'customer_phone',''),'\D','','g'),'');
  keep_num text;
  old_num text;
  rev int := 0;
  saved jsonb;
  new_id uuid;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF cref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(ws::text || cref::text));
    SELECT id, doc_number, payment_status INTO duplicate_doc FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref;
    IF FOUND THEN RETURN jsonb_build_object('id',duplicate_doc.id,'number',duplicate_doc.doc_number,'payment_status',duplicate_doc.payment_status,'duplicate',true); END IF;
  END IF;
  IF source_id IS NULL THEN RETURN public.pos_save_sale(_p); END IF;
  SELECT * INTO source_doc FROM public.pos_sales WHERE id = source_id AND workspace_id = ws FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source document not found'; END IF;

  -- Edited invoice / return: keep its number. The old record is cancelled (stock back to its
  -- original store, payments and journal reversed), its number gets an "(old N)" tag, and the
  -- updated bill is saved under the original number with fresh stock, payment and journal entries.
  IF source_doc.doc_type IN ('sale','return') AND dtype = source_doc.doc_type AND source_doc.status <> 'cancelled' THEN
    keep_num := coalesce(nullif(trim(coalesce(_p->>'doc_number','')),''), source_doc.doc_number);
    PERFORM public.pos_cancel_sale_core(source_id, 'Edited — replaced by updated bill');
    IF keep_num = source_doc.doc_number THEN
      LOOP
        rev := rev + 1;
        old_num := source_doc.doc_number || ' (old ' || rev || ')';
        EXIT WHEN NOT EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = ws AND doc_type = source_doc.doc_type AND doc_number = old_num);
      END LOOP;
      UPDATE public.pos_sales SET doc_number = old_num WHERE id = source_id AND workspace_id = ws;
    END IF;
    _p := jsonb_set(_p - 'convert_from_id', '{doc_number}', to_jsonb(keep_num));
    saved := public.pos_save_sale(_p);
    new_id := nullif(saved->>'id','')::uuid;
    IF new_id IS NOT NULL THEN
      UPDATE public.pos_shipments SET sale_id = new_id WHERE sale_id = source_id AND workspace_id = ws;
      UPDATE public.pos_confirmflow_pushes SET sale_id = new_id WHERE sale_id = source_id AND workspace_id = ws;
      INSERT INTO public.audit_log(workspace_id,action,entity,entity_id,details,created_by)
      VALUES(ws,'edit','pos_sale',new_id,jsonb_build_object('number',keep_num,'replaced_id',source_id,'old_record',coalesce(old_num,source_doc.doc_number),'total',total),uid);
    END IF;
    RETURN saved;
  END IF;

  IF source_doc.doc_type <> 'quotation' THEN RETURN public.pos_save_sale(_p); END IF;
  IF NOT public.pos_can('view_pos') OR NOT (public.pos_can('create_sale') OR public.pos_can('edit_sale')) THEN RAISE EXCEPTION 'POS sales permission required'; END IF;
  IF source_doc.status NOT IN ('draft','completed') THEN RAISE EXCEPTION 'Estimate already converted or cancelled'; END IF;
  IF dtype NOT IN ('quotation','sale') THEN RAISE EXCEPTION 'Estimate can only be saved or converted to invoice'; END IF;
  _p := jsonb_set(_p,'{doc_number}',to_jsonb(CASE WHEN dtype = 'sale' THEN regexp_replace(source_doc.doc_number, '^QT', 'INV') ELSE source_doc.doc_number END));
  IF dtype = 'sale' THEN RETURN public.pos_save_sale(_p); END IF;
  IF total < 0 THEN RAISE EXCEPTION 'Invalid total'; END IF;
  IF customer IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers WHERE id = customer AND workspace_id = ws) THEN RAISE EXCEPTION 'Customer not found'; END IF;
  IF customer IS NULL AND phone IS NOT NULL AND length(phone) >= 10 THEN customer := public.pos_find_customer(ws,phone); END IF;
  UPDATE public.pos_sales SET
    customer_id = customer, customer_name = coalesce(nullif(_p->>'customer_name',''),'Walk-in'), customer_phone = phone,
    subtotal = round(coalesce((_p->>'subtotal')::numeric,0),2), discount_total = round(coalesce((_p->>'discount_total')::numeric,0),2),
    tax_total = round(coalesce((_p->>'tax_total')::numeric,0),2), delivery = round(coalesce((_p->>'delivery')::numeric,0),2),
    grand_total = total, paid_total = 0, balance = total, notes = _p->>'notes', payload = _p->'ui', client_ref = cref, updated_at = now()
  WHERE id = source_id AND workspace_id = ws;
  DELETE FROM public.pos_sale_items WHERE sale_id = source_id AND workspace_id = ws;
  FOR item IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    product := nullif(item->>'product_id','')::uuid;
    cost := 0;
    IF product IS NOT NULL THEN
      SELECT round(coalesce(purchase_price,0)*coalesce((item->>'stock_qty')::numeric,0),2) INTO cost FROM public.products WHERE id = product AND workspace_id = ws AND scope = 'pos';
      IF NOT FOUND THEN product := NULL; cost := 0; END IF;
    END IF;
    estimate_cost := estimate_cost + coalesce(cost,0);
    INSERT INTO public.pos_sale_items(sale_id,workspace_id,product_id,name,sku,unit,rate_type,qty,stock_qty,rate,cost,discount,tax_percent,tax_amount,line_total,note)
    VALUES(source_id,ws,product,item->>'name',item->>'sku',item->>'unit',item->>'rate_type',(item->>'qty')::numeric,coalesce((item->>'stock_qty')::numeric,0),round((item->>'rate')::numeric,2),coalesce(cost,0),round(coalesce((item->>'discount')::numeric,0),2),coalesce((item->>'tax_percent')::numeric,0),round(coalesce((item->>'tax_amount')::numeric,0),2),round((item->>'line_total')::numeric,2),item->>'note');
  END LOOP;
  UPDATE public.pos_sales SET cost_total = estimate_cost WHERE id = source_id AND workspace_id = ws;
  INSERT INTO public.audit_log(workspace_id,action,entity,entity_id,details,created_by)
  VALUES(ws,'edit','pos_quotation',source_id,jsonb_build_object('number',source_doc.doc_number,'total',total),uid);
  RETURN jsonb_build_object('id',source_id,'number',source_doc.doc_number,'payment_status',source_doc.payment_status,'change',0);
END;
$function$;
REVOKE ALL ON FUNCTION public.pos_save_doc_v3(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_doc_v3(jsonb) TO authenticated;
COMMENT ON FUNCTION public.pos_save_doc_v3(jsonb) IS 'POS save: estimate edits retain their number; invoice conversion replaces QT with INV only; invoice/return edits keep their number (old record cancelled and tagged "(old N)", shipments relinked); v2 remains for existing callers.';