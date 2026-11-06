DO $mig$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('public.pos_save_doc_v3(jsonb)'::regprocedure) INTO d;
  IF position('#variable_conflict' in d) = 0 THEN
    d := replace(d, 'AS $function$' || chr(10) || 'DECLARE', 'AS $function$' || chr(10) || '#variable_conflict use_column' || chr(10) || 'DECLARE');
    d := replace(d, 'VALUES (phone, nullif(trim(coalesce(_p->>''customer_name'','''')),''''), ws, uid)', 'VALUES (pos_save_doc_v3.phone, nullif(trim(coalesce(_p->>''customer_name'','''')),''''), ws, uid)');
    d := replace(d, 'customer_phone = phone,', 'customer_phone = pos_save_doc_v3.phone,');
    d := replace(d, 'IF customer IS NULL AND phone IS NOT NULL AND length(phone) >= 10 THEN', 'IF customer IS NULL AND pos_save_doc_v3.phone IS NOT NULL AND length(pos_save_doc_v3.phone) >= 10 THEN');
    d := replace(d, 'customer := public.pos_find_customer(ws,phone);', 'customer := public.pos_find_customer(ws,pos_save_doc_v3.phone);');
    EXECUTE d;
  END IF;
END $mig$;