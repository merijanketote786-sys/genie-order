DO $mig$
DECLARE d text; pat text := $q$num := public.pos_doc_number(ws,'purchase',cfg,public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || lpad(nextval('public.purchase_seq')::text,5,'0'));$q$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname='pos_convert_purchase_order' AND p.pronamespace='public'::regnamespace;
  IF position(pat in d)=0 THEN RAISE EXCEPTION 'pattern missing'; END IF;
  d := replace(d, pat, $q$num := public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || regexp_replace(ord.doc_number, '^' || regexp_replace(public.pos_cfg_prefix(cfg,'purchaseOrderPrefix','PO-'), '([^A-Za-z0-9])', '\\\1', 'g'), '');
  IF num = public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || ord.doc_number OR EXISTS (SELECT 1 FROM public.purchases WHERE workspace_id = ws AND doc_number = num) THEN
    num := public.pos_doc_number(ws,'purchase',cfg,public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || lpad(nextval('public.purchase_seq')::text,5,'0'));
  END IF;$q$);
  EXECUTE d;
END $mig$;

DO $fix$
DECLARE r record; newnum text;
BEGIN
  FOR r IN SELECT c.id, c.workspace_id, c.doc_number AS oldnum, o.doc_number AS ordnum
           FROM public.purchases c JOIN public.purchases o ON o.id = c.ref_order_id
           WHERE c.doc_type='purchase' AND o.doc_number ~ '^PO-' AND c.doc_number ~ '^PUR-' LOOP
    newnum := 'PUR-' || substring(r.ordnum from 4);
    CONTINUE WHEN newnum = r.oldnum OR EXISTS (SELECT 1 FROM public.purchases WHERE workspace_id=r.workspace_id AND doc_number=newnum);
    UPDATE public.purchases SET doc_number = newnum WHERE id = r.id;
    UPDATE public.stock_movements SET note = newnum WHERE ref_id = r.id AND note = r.oldnum;
    ALTER TABLE public.acc_journals DISABLE TRIGGER USER;
    UPDATE public.acc_journals SET reference = newnum WHERE workspace_id = r.workspace_id AND reference = r.oldnum;
    ALTER TABLE public.acc_journals ENABLE TRIGGER USER;
  END LOOP;
END $fix$;