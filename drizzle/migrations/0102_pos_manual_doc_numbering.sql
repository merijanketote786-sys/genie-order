CREATE TABLE IF NOT EXISTS public.pos_doc_counters (
  workspace_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sale','quotation','return','purchase','purchase_return','purchase_order')),
  next_no bigint NOT NULL CHECK (next_no BETWEEN 1 AND 9999999999),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (workspace_id, kind)
);
GRANT ALL ON public.pos_doc_counters TO service_role;
ALTER TABLE public.pos_doc_counters ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.pos_doc_counters IS 'Manual next serial number per POS document type; only read/written through pos_doc_number / pos_set_doc_counter.';

CREATE OR REPLACE FUNCTION public.pos_doc_prefix(_cfg jsonb, _kind text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE _kind
    WHEN 'sale' THEN public.pos_cfg_prefix(_cfg,'salePrefix','INV-')
    WHEN 'quotation' THEN public.pos_cfg_prefix(_cfg,'quotePrefix','QT-')
    WHEN 'return' THEN public.pos_cfg_prefix(_cfg,'returnPrefix','SR-')
    WHEN 'purchase' THEN public.pos_cfg_prefix(_cfg,'purchasePrefix','PUR-')
    WHEN 'purchase_return' THEN public.pos_cfg_prefix(_cfg,'purchaseReturnPrefix','PR-')
    ELSE public.pos_cfg_prefix(_cfg,'purchaseOrderPrefix','PO-') END
$$;

CREATE OR REPLACE FUNCTION public.pos_doc_number(_ws uuid, _kind text, _cfg jsonb, _auto text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n bigint; num text; dig int; pre text; taken boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pos_doc_counters WHERE workspace_id = _ws AND kind = _kind) THEN RETURN _auto; END IF;
  dig := least(greatest(coalesce(nullif(regexp_replace(coalesce(_cfg->'numbering'->>'digits',''),'[^0-9]','','g'),'')::int, 5), 1), 10);
  pre := public.pos_doc_prefix(coalesce(_cfg,'{}'::jsonb), _kind);
  LOOP
    UPDATE public.pos_doc_counters SET next_no = next_no + 1 WHERE workspace_id = _ws AND kind = _kind RETURNING next_no - 1 INTO n;
    num := pre || lpad(n::text, dig, '0');
    IF _kind IN ('sale','quotation','return') THEN
      taken := EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = _ws AND doc_type = _kind AND (doc_number = num OR doc_number LIKE num || ' (old %'));
    ELSE
      taken := EXISTS (SELECT 1 FROM public.purchases WHERE workspace_id = _ws
        AND doc_type = CASE _kind WHEN 'purchase' THEN 'purchase' WHEN 'purchase_return' THEN 'return' ELSE 'order' END
        AND (doc_number = num OR doc_number LIKE num || ' (old %'));
    END IF;
    EXIT WHEN NOT taken;
  END LOOP;
  RETURN num;
END $$;
REVOKE ALL ON FUNCTION public.pos_doc_number(uuid,text,jsonb,text), public.pos_doc_prefix(jsonb,text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_set_doc_counter(_kind text, _next bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF ws IS NULL OR NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Only Admin can change document numbering'; END IF;
  IF _kind NOT IN ('sale','quotation','return','purchase','purchase_return','purchase_order') THEN RAISE EXCEPTION 'Invalid document type'; END IF;
  IF _next IS NULL THEN
    DELETE FROM public.pos_doc_counters WHERE workspace_id = ws AND kind = _kind;
  ELSE
    IF _next < 1 OR _next > 9999999999 THEN RAISE EXCEPTION 'Next number must be between 1 and 9999999999'; END IF;
    INSERT INTO public.pos_doc_counters(workspace_id, kind, next_no, updated_by) VALUES (ws, _kind, _next, auth.uid())
    ON CONFLICT (workspace_id, kind) DO UPDATE SET next_no = excluded.next_no, updated_at = now(), updated_by = auth.uid();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pos_doc_counters_list()
RETURNS TABLE(kind text, next_no bigint, last_number text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT k.kind, c.next_no,
    CASE WHEN k.kind IN ('sale','quotation','return') THEN
      (SELECT s.doc_number FROM public.pos_sales s WHERE s.workspace_id = public.current_workspace() AND s.doc_type = k.kind AND s.doc_number NOT LIKE '% (old %' ORDER BY s.created_at DESC LIMIT 1)
    ELSE (SELECT p.doc_number FROM public.purchases p WHERE p.workspace_id = public.current_workspace()
      AND p.doc_type = CASE k.kind WHEN 'purchase' THEN 'purchase' WHEN 'purchase_return' THEN 'return' ELSE 'order' END
      AND p.doc_number NOT LIKE '% (old %' ORDER BY p.created_at DESC LIMIT 1) END
  FROM unnest(ARRAY['sale','quotation','return','purchase','purchase_return','purchase_order']) AS k(kind)
  LEFT JOIN public.pos_doc_counters c ON c.workspace_id = public.current_workspace() AND c.kind = k.kind
  WHERE public.is_active_team_member(auth.uid())
$$;
REVOKE ALL ON FUNCTION public.pos_set_doc_counter(text,bigint), public.pos_doc_counters_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_set_doc_counter(text,bigint), public.pos_doc_counters_list() TO authenticated;

DO $mig$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'pos_save_sale' AND p.pronamespace = 'public'::regnamespace;
  IF position($q$regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-'))$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_save_sale'; END IF;
  d := replace(d, $q$regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-'))$q$, $q$public.pos_doc_number(ws,'sale',cfg,regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-')))$q$);
  IF position($q$public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_save_sale'; END IF;
  d := replace(d, $q$public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0')$q$, $q$public.pos_doc_number(ws,'return',cfg,public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0'))$q$);
  IF position($q$public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_save_sale'; END IF;
  d := replace(d, $q$public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0')$q$, $q$public.pos_doc_number(ws,'quotation',cfg,public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0'))$q$);
  EXECUTE d;
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'pos_reserve_doc_number' AND p.pronamespace = 'public'::regnamespace;
  IF position($q$regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-'))$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_reserve_doc_number'; END IF;
  d := replace(d, $q$regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-'))$q$, $q$public.pos_doc_number(_ws,'sale',cfg,regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-')))$q$);
  IF position($q$public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_reserve_doc_number'; END IF;
  d := replace(d, $q$public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0')$q$, $q$public.pos_doc_number(_ws,'quotation',cfg,public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0'))$q$);
  EXECUTE d;
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'pos_save_unlinked_return' AND p.pronamespace = 'public'::regnamespace;
  IF position($q$public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_save_unlinked_return'; END IF;
  d := replace(d, $q$public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0')$q$, $q$public.pos_doc_number(ws,'return',cfg,public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0'))$q$);
  EXECUTE d;
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'pos_convert_purchase_order' AND p.pronamespace = 'public'::regnamespace;
  IF position($q$public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || lpad(nextval('public.purchase_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_convert_purchase_order'; END IF;
  d := replace(d, $q$public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || lpad(nextval('public.purchase_seq')::text,5,'0')$q$, $q$public.pos_doc_number(ws,'purchase',cfg,public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || lpad(nextval('public.purchase_seq')::text,5,'0'))$q$);
  EXECUTE d;
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'pos_save_purchase_order' AND p.pronamespace = 'public'::regnamespace;
  IF position($q$public.pos_cfg_prefix(cfg,'purchaseOrderPrefix','PO-') || lpad(nextval('public.purchase_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_save_purchase_order'; END IF;
  d := replace(d, $q$public.pos_cfg_prefix(cfg,'purchaseOrderPrefix','PO-') || lpad(nextval('public.purchase_seq')::text,5,'0')$q$, $q$public.pos_doc_number(ws,'purchase_order',cfg,public.pos_cfg_prefix(cfg,'purchaseOrderPrefix','PO-') || lpad(nextval('public.purchase_seq')::text,5,'0'))$q$);
  EXECUTE d;
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'pos_save_purchase' AND p.pronamespace = 'public'::regnamespace;
  IF position($q$CASE dtype WHEN 'purchase' THEN public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') ELSE public.pos_cfg_prefix(cfg,'purchaseReturnPrefix','PR-') END
         || lpad(nextval('public.purchase_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_save_purchase'; END IF;
  d := replace(d, $q$CASE dtype WHEN 'purchase' THEN public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') ELSE public.pos_cfg_prefix(cfg,'purchaseReturnPrefix','PR-') END
         || lpad(nextval('public.purchase_seq')::text,5,'0')$q$, $q$public.pos_doc_number(ws, CASE dtype WHEN 'purchase' THEN 'purchase' ELSE 'purchase_return' END, cfg, CASE dtype WHEN 'purchase' THEN public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') ELSE public.pos_cfg_prefix(cfg,'purchaseReturnPrefix','PR-') END
         || lpad(nextval('public.purchase_seq')::text,5,'0'))$q$);
  EXECUTE d;
END $mig$;