-- H1: negative-stock enforcement in the database (additive; applies after 0127).
--
-- The setting lives in pos_settings.config -> inventory -> allowNegativeStock (absent / true = allowed, exactly false = forbidden).
-- Since 0043 the database ignored it (only the screens warned), so a direct RPC call, Quick POS, or an offline bill replayed
-- after the stock was gone could still drive stock below zero.
--
-- Single choke point: pos_move_stock is where every sale and manufacturing consumption takes stock out. When the setting is
-- false and tracking is on, a 'sale' or 'manufacture_out' movement that would leave the STORE's stock (pos_store_stock of the
-- store the request is for) below zero is refused. The check runs on the row this very statement just locked, so it is made at
-- the final moment of the same transaction: two bills competing for the last unit serialize on that row and the second one fails.
--   - setting true / absent  : nothing changes (same function body as 0032).
--   - tracking off           : sales do not move stock at all, so nothing to check.
--   - returns, cancellations, purchases, adjustments, transfers : never refused (they are not 'sale' / 'manufacture_out' movements).
--   - editing an invoice     : the old invoice is cancelled (stock restored) first inside the same transaction, so the edit is
--                              judged against the restored stock.
--   - pack / unit conversion and free quantity: the check uses the bill line's stock_qty (what the sale really deducts, already
--                              validated by 0122/0123), summed per product by the sequence of movements.
-- Also: the invoice rows and product rows a bill touches are locked in one fixed order (invoices by id, then products by id) before
-- anything else (see pos_lock_stock_rows; 0130 gives cancellations and manufacturing the same order).
-- Needs 0127 (it re-defines the pos_check_sale_payload wrapper from 0127). Not applied automatically.

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_check_sale_payload_core(jsonb)') IS NULL OR to_regprocedure('public.pos_audit_trusted(text,text,uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION '0127 must be applied before 0128';
  END IF;
  IF to_regprocedure('public.pos_move_stock(uuid,uuid,numeric,text,uuid,text)') IS NULL OR to_regclass('public.pos_store_stock') IS NULL THEN
    RAISE EXCEPTION 'pos_move_stock / pos_store_stock are missing - check the database before applying 0128';
  END IF;
END
$pre$;

-- 1) The movement function: identical to 0032, plus the guard.
CREATE OR REPLACE FUNCTION public.pos_move_stock(_ws uuid, _product uuid, _qty numeric, _kind text, _ref uuid, _note text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE sid uuid; newq numeric; enforce boolean := false; pname text;
BEGIN
  IF _product IS NULL OR _qty = 0 THEN RETURN; END IF;
  IF _qty < 0 AND _kind IN ('sale', 'manufacture_out') THEN
    SELECT coalesce(config->'inventory'->>'allowNegativeStock', 'true') = 'false'
           AND coalesce(config->'inventory'->>'trackStock', 'true') <> 'false'
      INTO enforce FROM public.pos_settings WHERE workspace_id = _ws;
    enforce := coalesce(enforce, false);
  END IF;
  UPDATE public.products SET stock = coalesce(stock,0) + _qty WHERE id = _product AND workspace_id = _ws;
  IF FOUND THEN
    IF _kind = 'cancel' AND _ref IS NOT NULL THEN
      SELECT store_id INTO sid FROM stock_movements WHERE ref_id = _ref AND product_id = _product AND kind <> 'cancel' AND store_id IS NOT NULL ORDER BY created_at LIMIT 1;
    END IF;
    sid := coalesce(sid, public.pos_request_store(_ws));
    INSERT INTO pos_store_stock(workspace_id, store_id, product_id, qty) VALUES (_ws, sid, _product, _qty)
    ON CONFLICT (store_id, product_id) DO UPDATE SET qty = pos_store_stock.qty + EXCLUDED.qty
    RETURNING qty INTO newq;
    -- 0.0001 absorbs decimal noise from fractional / pack quantities (0.1 + 0.2); a real shortfall is always bigger.
    IF enforce AND newq < -0.0001 THEN
      SELECT name INTO pname FROM public.products WHERE id = _product;
      RAISE EXCEPTION 'Insufficient stock: % (available %)', coalesce(pname, 'item'), trim_scale(greatest(round(newq - _qty, 4), 0));
    END IF;
    INSERT INTO public.stock_movements(workspace_id, product_id, kind, qty, ref_id, note, created_by, store_id)
    VALUES (_ws, _product, _kind, _qty, _ref, _note, auth.uid(), sid);
  END IF;
END $function$;

-- 2) One lock order for everything that moves stock: sales rows first (in id order), then product rows (in id order).
--    Every stock-moving transaction that takes its locks through these two helpers waits in line instead of deadlocking.
CREATE OR REPLACE FUNCTION public.pos_lock_products(_ws uuid, _ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF _ws IS NULL OR _ids IS NULL OR cardinality(_ids) = 0 THEN RETURN; END IF;
  PERFORM 1 FROM public.products WHERE workspace_id = _ws AND id = ANY(_ids) ORDER BY id FOR UPDATE;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_lock_products(uuid, uuid[]) FROM PUBLIC, anon, authenticated;

-- What a bill is about to touch: the invoice it replaces (edit) or returns against, that invoice's products, and its own products.
-- Done for every bill (setting on or off): they are the rows the save locks anyway, only now in a fixed order.
CREATE OR REPLACE FUNCTION public.pos_lock_stock_rows(_p jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); dtype text := coalesce(_p->>'doc_type', 'sale'); ids uuid[] := '{}'; sales uuid[] := '{}';
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF ws IS NULL THEN RETURN; END IF;
  IF (_p->>'convert_from_id') ~* uuid_re THEN sales := sales || (_p->>'convert_from_id')::uuid; END IF;
  IF dtype = 'return' AND (_p->>'ref_sale_id') ~* uuid_re THEN sales := sales || (_p->>'ref_sale_id')::uuid; END IF;
  IF cardinality(sales) > 0 THEN
    PERFORM 1 FROM public.pos_sales WHERE workspace_id = ws AND id = ANY(sales) ORDER BY id FOR UPDATE;
    -- products of the invoice that is replaced: its stock is given back first, so those rows are part of this bill
    IF (_p->>'convert_from_id') ~* uuid_re THEN
      ids := ids || coalesce((SELECT array_agg(DISTINCT i.product_id) FROM public.pos_sale_items i JOIN public.pos_sales s ON s.id = i.sale_id
                               WHERE s.id = (_p->>'convert_from_id')::uuid AND s.workspace_id = ws AND s.doc_type IN ('sale', 'return') AND i.product_id IS NOT NULL), '{}');
    END IF;
  END IF;
  IF dtype IN ('sale', 'return') THEN
    ids := ids || coalesce((SELECT array_agg(DISTINCT (e->>'product_id')::uuid)
                              FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_p->'items') = 'array' THEN _p->'items' ELSE '[]'::jsonb END) e
                             WHERE (e->>'product_id') ~* uuid_re), '{}');
  END IF;
  PERFORM public.pos_lock_products(ws, ids);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_lock_stock_rows(jsonb) FROM PUBLIC, anon, authenticated;

-- 3) The check wrapper from 0127, now also taking the ordered lock (audit part unchanged).
CREATE OR REPLACE FUNCTION public.pos_check_sale_payload(_p jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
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
