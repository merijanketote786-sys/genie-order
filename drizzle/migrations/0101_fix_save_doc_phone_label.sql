DO $mig$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('public.pos_save_doc_v3(jsonb)'::regprocedure) INTO d;
  IF position('pos_save_doc_v3.phone' in d) > 0 THEN
    IF position('<<save_doc>>' in d) = 0 THEN
      d := regexp_replace(d, '(#variable_conflict use_column\s*\n)DECLARE', '\1<<save_doc>>' || chr(10) || 'DECLARE');
    END IF;
    IF position('<<save_doc>>' in d) = 0 THEN
      RAISE EXCEPTION 'could not label pos_save_doc_v3 body';
    END IF;
    d := replace(d, 'pos_save_doc_v3.phone', 'save_doc.phone');
    EXECUTE d;
  END IF;
END $mig$;