CREATE OR REPLACE FUNCTION public.pos_reserve_doc_number(_ws uuid, _kind text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE cfg jsonb; num text;
BEGIN
  IF _kind NOT IN ('sale','quotation') THEN RAISE EXCEPTION 'Invalid document type'; END IF;
  SELECT config INTO cfg FROM public.pos_settings WHERE workspace_id = _ws;
  cfg := coalesce(cfg,'{}'::jsonb);
  LOOP
    num := CASE _kind
      WHEN 'sale' THEN regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-'))
      ELSE public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0') END;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = _ws AND doc_type = _kind AND doc_number = num);
  END LOOP;
  RETURN num;
END $$;
COMMENT ON FUNCTION public.pos_reserve_doc_number(uuid, text) IS 'Takes the next real invoice/estimate number for an unsaved bill pushed to ConfirmFlow; the bill later saves with this number. Server-only.';
REVOKE ALL ON FUNCTION public.pos_reserve_doc_number(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_reserve_doc_number(uuid, text) TO service_role;