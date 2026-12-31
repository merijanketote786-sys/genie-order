-- H3: product mapping and stock-deduction bypass (additive; applies after 0130).
--
-- Root cause. The application sent bill lines by NAME and the server turned each name into a product id with an exact-text lookup,
-- falling back to NULL when nothing matched (a renamed item, different spacing or case, an old held bill or a queued offline bill).
-- The database then treated a missing / unknown / not-found product id as a "typed line": 0122-0125 (pos_check_sale_payload) set
-- pid := NULL, 0043 (pos_save_sale) set prod := NULL, 0114 (pos_save_purchase) set prod := NULL, and pos_move_stock does nothing for a NULL
-- product. So a real, stock-tracked item could be sold, bought or returned with no stock movement at all, and (for users who may
-- edit prices) with no price check either. The same silent skip happened for a product id that does not exist or is not in the firm.
--
-- Fix (database side, so a direct RPC call, Quick POS, Standard POS and an offline replay are all judged the same way):
--   1. pos_check_line_products: for sales, returns, unlinked returns and purchases
--        - a product id that is sent must be a valid id of a product in THIS firm (other firm / unknown / malformed = refused);
--        - a line sent WITHOUT a product id must not be an item that exists in the firm's product list (matched by the same
--          normalized name the unique index uses) - that is exactly the silent-bypass shape, so it is refused. A line whose name is not
--          in the product list stays a typed (custom) line, as before. A return line that copies a typed line of the invoice it returns
--          against is allowed.
--   2. The sale check wrapper (0128) now runs that check first; the unlinked-return and purchase save functions are wrapped by it.
--   3. pos_move_stock refuses (instead of silently skipping) a sale / return / purchase / manufacturing movement for a product id that
--      is not a product of the firm. Cancellations keep their old behaviour (stock goes back wherever it came from).
-- Unchanged: C1 roles, C2 price / total / stock_qty validation, H1 negative-stock rule and lock order, H2 PIN guards and audit,
-- RLS and SECURITY DEFINER settings. No table changes. Not applied automatically.
-- Needs 0130 (it re-defines pos_check_sale_payload from 0128 and wraps pos_move_stock from 0128).

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_check_sale_payload_core(jsonb)') IS NULL OR to_regprocedure('public.pos_lock_stock_rows(jsonb)') IS NULL
     OR to_regprocedure('public.pos_audit_trusted(text,text,uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION '0128 must be applied before 0131';
  END IF;
  IF to_regprocedure('public.pos_lock_recipe_rows(uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION '0130 must be applied before 0131';
  END IF;
  IF to_regprocedure('public.pos_move_stock(uuid,uuid,numeric,text,uuid,text)') IS NULL
     OR to_regprocedure('public.pos_save_purchase(jsonb)') IS NULL OR to_regprocedure('public.pos_save_unlinked_return(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'stock / purchase / return functions are missing - check the database before applying 0131';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'normalized_name') THEN
    RAISE EXCEPTION 'products.normalized_name is missing - check the database before applying 0131';
  END IF;
END
$pre$;

-- 1) The mapping check. _kind: 'sale' | 'return' | 'unlinked_return' | 'purchase'.
CREATE OR REPLACE FUNCTION public.pos_check_line_products(_p jsonb, _kind text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  it jsonb; raw text; pid uuid; nm text; norm text;
  cref uuid; refsale uuid;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF jsonb_typeof(_p->'items') IS DISTINCT FROM 'array' THEN RETURN; END IF; -- the save function reports a bad item list itself
  IF _kind IN ('sale', 'return') THEN
    cref := CASE WHEN (_p->>'client_ref') ~* uuid_re THEN (_p->>'client_ref')::uuid END;
    -- a retry of a bill that is already saved is answered by the save itself (duplicate), not re-judged
    IF cref IS NOT NULL AND EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref) THEN RETURN; END IF;
  END IF;
  IF _kind = 'return' AND (_p->>'ref_sale_id') ~* uuid_re THEN refsale := (_p->>'ref_sale_id')::uuid; END IF;

  FOR it IN SELECT * FROM jsonb_array_elements(_p->'items') LOOP
    nm := btrim(coalesce(it->>'name', ''));
    raw := nullif(btrim(coalesce(it->>'product_id', '')), '');
    IF raw IS NOT NULL THEN
      IF raw !~* uuid_re THEN RAISE EXCEPTION 'Invalid product reference for %', nm; END IF;
      pid := raw::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = pid AND p.workspace_id = ws AND (p.scope = 'pos' OR _kind = 'purchase')) THEN
        RAISE EXCEPTION 'Product not found in this business: %', nm;
      END IF;
    ELSE
      norm := lower(regexp_replace(nm, '\s+', ' ', 'g'));
      IF norm <> '' AND EXISTS (SELECT 1 FROM public.products p WHERE p.workspace_id = ws AND p.normalized_name = norm AND (p.scope = 'pos' OR _kind = 'purchase')) THEN
        IF refsale IS NOT NULL AND EXISTS (SELECT 1 FROM public.pos_sale_items i JOIN public.pos_sales s ON s.id = i.sale_id
                                            WHERE s.id = refsale AND s.workspace_id = ws AND i.product_id IS NULL
                                              AND lower(btrim(i.name)) = lower(btrim(nm))) THEN
          CONTINUE; -- returning a line of the original bill that was itself saved without a product
        END IF;
        RAISE EXCEPTION 'Item "%" is in your product list but was sent without its product reference, so its stock would not be updated. Select the item again from the product list.', nm;
      END IF;
    END IF;
  END LOOP;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_check_line_products(jsonb, text) FROM PUBLIC, anon, authenticated;

-- 2a) The sale check wrapper from 0128, unchanged except that the mapping check runs first (sale and return documents only:
--     estimates and held bills do not move stock and are checked again when they become a sale).
CREATE OR REPLACE FUNCTION public.pos_check_sale_payload(_p jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF coalesce(_p->>'doc_type', 'sale') IN ('sale', 'return') THEN
    PERFORM public.pos_check_line_products(_p, CASE WHEN coalesce(_p->>'doc_type', 'sale') = 'return' THEN 'return' ELSE 'sale' END);
  END IF;
  PERFORM public.pos_check_sale_payload_core(_p);
  PERFORM public.pos_lock_stock_rows(_p);
  IF nullif(btrim(coalesce(_p->>'manager_pin','')), '') IS NOT NULL
     AND current_setting('pos.pin_override', true) = auth.uid()::text
     AND coalesce(current_setting('pos.pin_audited', true), '') <> auth.uid()::text THEN
    PERFORM set_config('pos.pin_audited', auth.uid()::text, true);
    PERFORM public.pos_audit_trusted('pin_override', 'pos_sale', NULL, jsonb_build_object('via', 'sale_approval', 'doc_type', coalesce(_p->>'doc_type', 'sale')));
  END IF;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_check_sale_payload(jsonb) FROM PUBLIC, anon, authenticated;

-- 2b) Unlinked sales return and purchase / purchase return: keep the existing function as the inner one, check first.
DO $mig$
BEGIN
  IF to_regprocedure('public.pos_save_unlinked_return_h3_inner(jsonb)') IS NULL THEN
    ALTER FUNCTION public.pos_save_unlinked_return(jsonb) RENAME TO pos_save_unlinked_return_h3_inner;
  END IF;
  IF to_regprocedure('public.pos_save_purchase_h3_inner(jsonb)') IS NULL THEN
    ALTER FUNCTION public.pos_save_purchase(jsonb) RENAME TO pos_save_purchase_h3_inner;
  END IF;
END
$mig$;
REVOKE ALL ON FUNCTION public.pos_save_unlinked_return_h3_inner(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pos_save_purchase_h3_inner(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_save_unlinked_return(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.pos_check_line_products(_p, 'unlinked_return');
  RETURN public.pos_save_unlinked_return_h3_inner(_p);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_save_unlinked_return(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_unlinked_return(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_save_purchase(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.pos_check_line_products(_p, 'purchase');
  RETURN public.pos_save_purchase_h3_inner(_p);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_save_purchase(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_purchase(jsonb) TO authenticated;

-- 3) pos_move_stock: the 0128 function stays as the inner one; the outer refuses a stock-moving kind for a product that is not the firm's.
DO $mig$
BEGIN
  IF to_regprocedure('public.pos_move_stock_h3_inner(uuid,uuid,numeric,text,uuid,text)') IS NULL THEN
    ALTER FUNCTION public.pos_move_stock(uuid, uuid, numeric, text, uuid, text) RENAME TO pos_move_stock_h3_inner;
  END IF;
END
$mig$;
REVOKE ALL ON FUNCTION public.pos_move_stock_h3_inner(uuid, uuid, numeric, text, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_move_stock(_ws uuid, _product uuid, _qty numeric, _kind text, _ref uuid, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF _product IS NOT NULL AND _qty <> 0
     AND _kind IN ('sale', 'sale_return', 'purchase', 'purchase_return', 'manufacture_in', 'manufacture_out')
     AND NOT EXISTS (SELECT 1 FROM public.products WHERE id = _product AND workspace_id = _ws) THEN
    RAISE EXCEPTION 'Product not found in this business - stock was not changed';
  END IF;
  PERFORM public.pos_move_stock_h3_inner(_ws, _product, _qty, _kind, _ref, _note);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_move_stock(uuid, uuid, numeric, text, uuid, text) FROM PUBLIC, anon, authenticated;
