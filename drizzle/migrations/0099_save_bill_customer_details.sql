-- Bill / estimate save: copy the customer details typed on the bill (name, city, address,
-- courier service, goods adda) onto the customer record. Only non-empty values overwrite.
CREATE OR REPLACE FUNCTION public.pos_apply_bill_customer(_ws uuid, _cust uuid, _p jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_name text := left(nullif(trim(coalesce(_p->>'customer_name','')),''), 120);
  v_city text := left(nullif(trim(coalesce(nullif(_p->>'customer_city',''), _p->'ui'->>'customerCityArea', '')),''), 120);
  v_addr text := left(nullif(trim(coalesce(nullif(_p->>'customer_address',''), _p->'ui'->>'customerAddress', '')),''), 500);
  v_courier text := left(nullif(trim(coalesce(nullif(_p->>'courier_service_name',''), _p->'ui'->>'courierServiceName', '')),''), 120);
  v_adda text := left(nullif(trim(coalesce(nullif(_p->>'goods_adda_name',''), _p->'ui'->>'goodsAddaName', '')),''), 120);
BEGIN
  IF _cust IS NULL OR _ws IS NULL THEN RETURN; END IF;
  IF v_name = 'Walk-in' THEN v_name := NULL; END IF;
  IF v_name IS NULL AND v_city IS NULL AND v_addr IS NULL AND v_courier IS NULL AND v_adda IS NULL THEN RETURN; END IF;
  UPDATE public.customers SET
    name = coalesce(v_name, name),
    city = coalesce(v_city, city),
    address = coalesce(v_addr, address),
    courier_service_name = coalesce(v_courier, courier_service_name),
    goods_adda_name = coalesce(v_adda, goods_adda_name)
  WHERE id = _cust AND workspace_id = _ws
    AND (name IS DISTINCT FROM coalesce(v_name, name)
      OR city IS DISTINCT FROM coalesce(v_city, city)
      OR address IS DISTINCT FROM coalesce(v_addr, address)
      OR courier_service_name IS DISTINCT FROM coalesce(v_courier, courier_service_name)
      OR goods_adda_name IS DISTINCT FROM coalesce(v_adda, goods_adda_name));
END;
$function$;
REVOKE ALL ON FUNCTION public.pos_apply_bill_customer(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- Hook the helper into the existing save functions (patch the live bodies in place).
DO $mig$
DECLARE
  d text;
  a1 text := E'  IF cust IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers x WHERE x.id = cust AND x.workspace_id = ws) THEN\n    RAISE EXCEPTION ''Customer not found'';\n  END IF;\n';
  a2 text := E'  IF customer IS NULL AND phone IS NOT NULL AND length(phone) >= 10 THEN customer := public.pos_find_customer(ws,phone); END IF;\n';
BEGIN
  d := pg_get_functiondef('public.pos_save_sale(jsonb)'::regprocedure);
  IF position('pos_apply_bill_customer' in d) = 0 THEN
    IF position(a1 in d) = 0 THEN RAISE EXCEPTION 'pos_save_sale anchor not found'; END IF;
    d := replace(d, a1, a1 || E'  IF cust IS NOT NULL AND dtype IN (''sale'',''quotation'') THEN\n    PERFORM public.pos_apply_bill_customer(ws, cust, _p);\n  END IF;\n');
    EXECUTE d;
  END IF;

  d := pg_get_functiondef('public.pos_save_doc_v3(jsonb)'::regprocedure);
  IF position('pos_apply_bill_customer' in d) = 0 THEN
    IF position(a2 in d) = 0 THEN RAISE EXCEPTION 'pos_save_doc_v3 anchor not found'; END IF;
    d := replace(d, a2, E'  IF customer IS NULL AND phone IS NOT NULL AND length(phone) >= 10 THEN\n    customer := public.pos_find_customer(ws,phone);\n    IF customer IS NULL THEN\n      INSERT INTO public.customers(phone, name, workspace_id, created_by)\n      VALUES (phone, nullif(trim(coalesce(_p->>''customer_name'','''')),''''), ws, uid)\n      ON CONFLICT (workspace_id, phone) DO UPDATE SET updated_at = now()\n      RETURNING id INTO customer;\n    END IF;\n  END IF;\n  IF customer IS NOT NULL THEN PERFORM public.pos_apply_bill_customer(ws, customer, _p); END IF;\n');
    EXECUTE d;
  END IF;
END
$mig$;