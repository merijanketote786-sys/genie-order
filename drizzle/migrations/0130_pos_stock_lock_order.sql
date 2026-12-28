-- H1 hardening: one lock order for cancellations and manufacturing too (additive; applies after 0128 and 0129).
--
-- Rule used everywhere a bill moves stock (0128): invoice rows first (by id), then product rows (by id).
-- Cancelling an invoice and manufacturing used to lock product rows in whatever order the items / recipe lists them, so
--   - two batches whose recipes list the same materials in opposite order, or
--   - a batch and a sale (or a cancel and an edit of the same invoice) over the same products
-- could each hold one row and wait for the other (PostgreSQL then aborts one of them with "deadlock detected").
-- These wrappers only take the locks first; every rule, check, message and stock movement stays in the original function,
-- which is kept under a new name and is no longer callable by clients.
--   pos_cancel_sale_core   -> pos_cancel_sale_core_inner      (used by cancel, cancel with PIN, invoice edit)
--   pos_manufacture_v2     -> pos_manufacture_v2_core
--   pos_manufacture        -> pos_manufacture_core            (older entry point, still callable)
-- Not covered (they lock in their own order, as before): purchases and purchase cancellation, bulk product update,
-- stock transfer orders. See the H1 review for the remaining risk.
-- Needs 0128 and 0129. Not applied automatically.

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_lock_products(uuid,uuid[])') IS NULL OR to_regprocedure('public.pos_lock_stock_rows(jsonb)') IS NULL THEN
    RAISE EXCEPTION '0128 must be applied before 0130';
  END IF;
  IF to_regprocedure('public.pos_manufacture_v2(uuid,numeric,numeric,jsonb,text)') IS NULL
     OR (to_regprocedure('public.pos_manufacture_v2_core(uuid,numeric,numeric,jsonb,text)') IS NULL AND NOT EXISTS (
          SELECT 1 FROM pg_proc WHERE proname = 'pos_manufacture_v2' AND prosrc LIKE '%unit_cost%')) THEN
    RAISE EXCEPTION '0129 must be applied before 0130';
  END IF;
  IF to_regprocedure('public.pos_cancel_sale_core(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'pos_cancel_sale_core is missing - check the database before applying 0130';
  END IF;
END
$pre$;

-- 1) Cancellation (also the first half of an invoice edit)
DO $mig$
BEGIN
  IF to_regprocedure('public.pos_cancel_sale_core_inner(uuid,text)') IS NULL THEN
    ALTER FUNCTION public.pos_cancel_sale_core(uuid, text) RENAME TO pos_cancel_sale_core_inner;
  END IF;
END
$mig$;
REVOKE ALL ON FUNCTION public.pos_cancel_sale_core_inner(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_cancel_sale_core(_id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL OR NOT public.is_active_team_member(auth.uid()) THEN RAISE EXCEPTION 'Access denied'; END IF;
  -- the invoice row, then its products in id order (an edit has taken both already: re-locking is a no-op)
  PERFORM 1 FROM public.pos_sales WHERE id = _id AND workspace_id = ws FOR UPDATE;
  PERFORM public.pos_lock_products(ws, coalesce((SELECT array_agg(DISTINCT i.product_id) FROM public.pos_sale_items i
                                                   WHERE i.sale_id = _id AND i.workspace_id = ws AND i.product_id IS NOT NULL), '{}'));
  PERFORM public.pos_cancel_sale_core_inner(_id, _reason);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_cancel_sale_core(uuid, text) FROM PUBLIC, anon, authenticated;

-- 2) Manufacturing: lock the batch product, its materials and the batch products in id order, then run the original.
CREATE OR REPLACE FUNCTION public.pos_lock_recipe_rows(_product uuid, _outputs jsonb DEFAULT '[]'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); ids uuid[] := ARRAY[_product];
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF ws IS NULL OR _product IS NULL THEN RETURN; END IF;
  ids := ids || coalesce((SELECT array_agg(DISTINCT (m->>'product_id')::uuid)
                            FROM public.pos_recipes r, jsonb_array_elements(CASE WHEN jsonb_typeof(r.materials) = 'array' THEN r.materials ELSE '[]'::jsonb END) m
                           WHERE r.workspace_id = ws AND r.product_id = _product AND (m->>'product_id') ~* uuid_re), '{}');
  IF jsonb_typeof(_outputs) = 'array' THEN
    ids := ids || coalesce((SELECT array_agg(DISTINCT (o->>'product_id')::uuid) FROM jsonb_array_elements(_outputs) o WHERE (o->>'product_id') ~* uuid_re), '{}');
  END IF;
  PERFORM public.pos_lock_products(ws, ids);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_lock_recipe_rows(uuid, jsonb) FROM PUBLIC, anon, authenticated;

DO $mig$
BEGIN
  IF to_regprocedure('public.pos_manufacture_v2_core(uuid,numeric,numeric,jsonb,text)') IS NULL THEN
    ALTER FUNCTION public.pos_manufacture_v2(uuid, numeric, numeric, jsonb, text) RENAME TO pos_manufacture_v2_core;
  END IF;
  IF to_regprocedure('public.pos_manufacture_core(uuid,numeric,text)') IS NULL AND to_regprocedure('public.pos_manufacture(uuid,numeric,text)') IS NOT NULL THEN
    ALTER FUNCTION public.pos_manufacture(uuid, numeric, text) RENAME TO pos_manufacture_core;
  END IF;
END
$mig$;
REVOKE ALL ON FUNCTION public.pos_manufacture_v2_core(uuid, numeric, numeric, jsonb, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_manufacture_v2(_product uuid, _qty numeric, _loss numeric, _outputs jsonb, _note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  -- same gate as the original, checked first so a caller without permission cannot make anyone wait on locks
  IF public.current_workspace() IS NULL OR NOT public.pos_can('manufacture') THEN RAISE EXCEPTION 'No permission to change stock'; END IF;
  PERFORM public.pos_lock_recipe_rows(_product, _outputs);
  RETURN public.pos_manufacture_v2_core(_product, _qty, _loss, _outputs, _note);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_manufacture_v2(uuid, numeric, numeric, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_manufacture_v2(uuid, numeric, numeric, jsonb, text) TO authenticated;

DO $mig$
BEGIN
  IF to_regprocedure('public.pos_manufacture_core(uuid,numeric,text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.pos_manufacture_core(uuid, numeric, text) FROM PUBLIC, anon, authenticated;
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION public.pos_manufacture(_product uuid, _qty numeric, _note text)
      RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
      AS $body$
      BEGIN
        IF public.current_workspace() IS NULL OR NOT public.pos_can('manufacture') THEN RAISE EXCEPTION 'No permission to change stock'; END IF;
        PERFORM public.pos_lock_recipe_rows(_product, '[]'::jsonb);
        RETURN public.pos_manufacture_core(_product, _qty, _note);
      END
      $body$ $f$;
    REVOKE ALL ON FUNCTION public.pos_manufacture(uuid, numeric, text) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.pos_manufacture(uuid, numeric, text) TO authenticated;
  END IF;
END
$mig$;
