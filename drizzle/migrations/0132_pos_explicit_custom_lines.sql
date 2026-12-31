-- H3 final gap: a line without a product is a custom line ONLY when it says so (additive; applies after 0131).
--
-- 0131 refused a line that was sent without a product id when its name is in the product list. A typo of a real item name
-- ("Olve Oil") is not in the list, so it still saved as a "typed" line and skipped stock. The database must not infer that a line is
-- a custom (non-inventory) line from a name that happens not to match. Rule from now on, for sales, returns, unlinked returns and purchases:
--   * a line with a product id  = a catalog line: the id must be a product of this firm (unchanged). It cannot also be marked custom.
--   * a line without a product id = a custom line only when it carries  "custom": true  (JSON boolean true). Anything else is refused.
--   * a custom line whose name is an item of the product list is still refused (a catalog item can not be sold as custom).
--   * two exceptions that come from data already saved, never from the new request: a return line that copies a no-product line of the
--     invoice it returns against, and a line of an invoice being edited that copies a no-product line of the invoice being replaced (a saved sale or return; an estimate or held bill never counts, so a typo can not be carried into an invoice by converting it).
-- Estimates and held bills do not move stock and are judged when they become a sale. 0131's other parts (wrappers, pos_move_stock guard) are unchanged.
-- Needs 0131. Not applied automatically.

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_check_line_products(jsonb,text)') IS NULL THEN RAISE EXCEPTION '0131 must be applied before 0132'; END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.pos_check_line_products(_p jsonb, _kind text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  it jsonb; raw text; pid uuid; nm text; norm text; is_custom boolean;
  cref uuid; refsale uuid; src uuid;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF jsonb_typeof(_p->'items') IS DISTINCT FROM 'array' THEN RETURN; END IF; -- the save function reports a bad item list itself
  IF _kind IN ('sale', 'return') THEN
    cref := CASE WHEN (_p->>'client_ref') ~* uuid_re THEN (_p->>'client_ref')::uuid END;
    -- a retry of a bill that is already saved is answered by the save itself (duplicate), not re-judged
    IF cref IS NOT NULL AND EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref) THEN RETURN; END IF;
  END IF;
  IF _kind = 'return' AND (_p->>'ref_sale_id') ~* uuid_re THEN refsale := (_p->>'ref_sale_id')::uuid; END IF;
  IF _kind IN ('sale', 'return') AND (_p->>'convert_from_id') ~* uuid_re THEN src := (_p->>'convert_from_id')::uuid; END IF;

  FOR it IN SELECT * FROM jsonb_array_elements(_p->'items') LOOP
    nm := btrim(coalesce(it->>'name', ''));
    raw := nullif(btrim(coalesce(it->>'product_id', '')), '');
    is_custom := (it->'custom') = 'true'::jsonb;   -- exactly the JSON boolean true; "true", 1 and everything else do not count
    IF raw IS NOT NULL THEN
      IF is_custom THEN RAISE EXCEPTION 'A line cannot be both a catalog product and a custom line: %', nm; END IF;
      IF raw !~* uuid_re THEN RAISE EXCEPTION 'Invalid product reference for %', nm; END IF;
      pid := raw::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = pid AND p.workspace_id = ws AND (p.scope = 'pos' OR _kind = 'purchase')) THEN
        RAISE EXCEPTION 'Product not found in this business: %', nm;
      END IF;
      CONTINUE;
    END IF;

    -- no product id from here on
    norm := lower(regexp_replace(nm, '\s+', ' ', 'g'));
    IF norm = '' THEN RAISE EXCEPTION 'A line without a product needs a name'; END IF;
    IF EXISTS (SELECT 1 FROM public.products p WHERE p.workspace_id = ws AND p.normalized_name = norm AND (p.scope = 'pos' OR _kind = 'purchase')) THEN
      -- an item of the product list: it must be sent as that product; only an old saved no-product line may be copied as it was
      IF NOT (( refsale IS NOT NULL AND EXISTS (SELECT 1 FROM public.pos_sale_items i JOIN public.pos_sales s ON s.id = i.sale_id
                                                 WHERE s.id = refsale AND s.workspace_id = ws AND i.product_id IS NULL AND lower(btrim(i.name)) = lower(btrim(nm))) )
           OR ( src IS NOT NULL AND EXISTS (SELECT 1 FROM public.pos_sale_items i JOIN public.pos_sales s ON s.id = i.sale_id
                                             WHERE s.id = src AND s.workspace_id = ws AND s.doc_type IN ('sale','return') AND i.product_id IS NULL AND lower(btrim(i.name)) = lower(btrim(nm))) )) THEN
        RAISE EXCEPTION 'Item "%" is in your product list but was sent without its product reference, so its stock would not be updated. Select the item again from the product list.', nm;
      END IF;
      CONTINUE;
    END IF;

    -- not in the product list: a custom line only if it says so (or copies an already-saved custom line); a typo is never assumed to be custom
    IF is_custom THEN CONTINUE; END IF;
    IF ( refsale IS NOT NULL AND EXISTS (SELECT 1 FROM public.pos_sale_items i JOIN public.pos_sales s ON s.id = i.sale_id
                                          WHERE s.id = refsale AND s.workspace_id = ws AND i.product_id IS NULL AND lower(btrim(i.name)) = lower(btrim(nm))) )
       OR ( src IS NOT NULL AND EXISTS (SELECT 1 FROM public.pos_sale_items i JOIN public.pos_sales s ON s.id = i.sale_id
                                         WHERE s.id = src AND s.workspace_id = ws AND s.doc_type IN ('sale','return') AND i.product_id IS NULL AND lower(btrim(i.name)) = lower(btrim(nm))) ) THEN
      CONTINUE;
    END IF;
    RAISE EXCEPTION 'Item "%" is not a product in your list and is not marked as a custom line, so it was not saved. Check the spelling and pick it from the product list, or add it as a custom line.', nm;
  END LOOP;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_check_line_products(jsonb, text) FROM PUBLIC, anon, authenticated;
