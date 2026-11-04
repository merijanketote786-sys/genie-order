-- An estimate whose converted invoice was later cancelled can be converted again:
-- the cancelled invoice keeps its history under an "(old N)" number and the estimate reopens.
DO $mig$
DECLARE d text; old_line text := $o$  IF source_doc.status NOT IN ('draft','completed') THEN RAISE EXCEPTION 'Estimate already converted or cancelled'; END IF;$o$;
new_block text := $n$  IF source_doc.status = 'converted' AND dtype = 'sale' THEN
    keep_num := regexp_replace(source_doc.doc_number, '^QT', 'INV');
    IF NOT EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = ws AND doc_type = 'sale' AND doc_number = keep_num AND status <> 'cancelled') THEN
      LOOP
        rev := rev + 1;
        old_num := keep_num || ' (old ' || rev || ')';
        EXIT WHEN NOT EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = ws AND doc_type = 'sale' AND doc_number = old_num);
      END LOOP;
      UPDATE public.pos_sales SET doc_number = old_num WHERE workspace_id = ws AND doc_type = 'sale' AND doc_number = keep_num AND status = 'cancelled';
      UPDATE public.pos_sales SET status = 'completed' WHERE id = source_id AND workspace_id = ws;
      source_doc.status := 'completed';
    END IF;
  END IF;
$n$;
BEGIN
  d := pg_get_functiondef('public.pos_save_doc_v3(jsonb)'::regprocedure);
  IF strpos(d, old_line) = 0 THEN RAISE EXCEPTION 'pos_save_doc_v3 guard not found'; END IF;
  d := replace(d, old_line, new_block || old_line);
  EXECUTE d;
END
$mig$;