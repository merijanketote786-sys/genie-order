-- Bill-free (unlinked) sales returns: the refund rate is judged on the server.
--   * up to the product's current sale price (coalesce(custom_sale_price, sale_price)): allowed as before
--   * above it, or for a line with no catalog product: a valid manager PIN must come with the request
--   * a product of another business is refused; totals/payments that disagree with the lines are refused
--   * every PIN-approved return leaves an audit_log row (requested rate, approved rate, cashier, approval)
-- Additive: the existing function is renamed (not rewritten) and a checking wrapper takes its name.
-- Not applied automatically. Needs 0031 (and its 0102 numbering patch) already in place.

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_save_unlinked_return(jsonb)') IS NULL AND to_regprocedure('public.pos_save_unlinked_return_unchecked(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'pos_save_unlinked_return is missing - check the database before applying 0124';
  END IF;
  IF to_regprocedure('public.pos_verify_pin(text)') IS NULL OR to_regclass('public.audit_log') IS NULL THEN
    RAISE EXCEPTION 'pos_verify_pin / audit_log are missing - check the database before applying 0124';
  END IF;
END
$pre$;

DO $mig$
BEGIN
  IF to_regprocedure('public.pos_save_unlinked_return_unchecked(jsonb)') IS NULL THEN
    ALTER FUNCTION public.pos_save_unlinked_return(jsonb) RENAME TO pos_save_unlinked_return_unchecked;
  END IF;
END
$mig$;
REVOKE ALL ON FUNCTION public.pos_save_unlinked_return_unchecked(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_save_unlinked_return(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  cref uuid := nullif(_p->>'client_ref','')::uuid;
  pin text := nullif(btrim(coalesce(_p->>'manager_pin','')), '');
  it jsonb; pid uuid; qty numeric; rate numeric; price numeric; known boolean;
  total numeric := 0; paid numeric := 0; need_pin boolean := false; why text := ''; lines jsonb := '[]'::jsonb;
  pay jsonb; r jsonb;
BEGIN
  -- Same gate as the original, before anything is revealed about PINs or prices.
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) OR NOT public.pos_can('return_sale') THEN RAISE EXCEPTION 'Return permission required'; END IF;
  -- A retry of a return that is already saved is answered by the save itself (duplicate).
  IF cref IS NOT NULL AND EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref) THEN
    RETURN public.pos_save_unlinked_return_unchecked(_p - 'manager_pin');
  END IF;
  IF jsonb_typeof(_p->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(_p->'items') NOT BETWEEN 1 AND 300 THEN RAISE EXCEPTION 'Add 1 to 300 return items'; END IF;

  FOR it IN SELECT * FROM jsonb_array_elements(_p->'items') LOOP
    qty := nullif(it->>'qty','')::numeric; rate := nullif(it->>'rate','')::numeric;
    IF qty IS NULL OR rate IS NULL OR qty <= 0 OR rate < 0 THEN RAISE EXCEPTION 'Invalid return item'; END IF;
    pid := nullif(it->>'product_id','')::uuid;
    price := NULL; known := false;
    IF pid IS NOT NULL THEN
      SELECT coalesce(p.custom_sale_price, p.sale_price), true INTO price, known
        FROM public.products p WHERE p.id = pid AND p.workspace_id = ws AND p.scope = 'pos';
      IF NOT coalesce(known, false) THEN
        IF EXISTS (SELECT 1 FROM public.products WHERE id = pid) THEN RAISE EXCEPTION 'Product does not belong to this business'; END IF;
        known := false;
      END IF;
    END IF;
    IF NOT known THEN
      need_pin := true; why := 'Return of an item without a catalog product needs a manager PIN';
    ELSIF rate > coalesce(price, 0) + 0.005 THEN
      need_pin := true; IF why = '' THEN why := 'Refund above the current sale price needs a manager PIN'; END IF;
    END IF;
    total := total + round(qty * rate, 2);
    lines := lines || jsonb_build_object('product_id', pid, 'name', it->>'name', 'qty', qty, 'requested_rate', rate,
                                         'current_sale_price', price, 'approved_rate', rate, 'above_price', known AND rate > coalesce(price, 0) + 0.005);
  END LOOP;
  total := round(total, 2);

  -- Figures the client may add must agree with the lines (the amounts that are saved are always the server's own).
  IF coalesce(nullif(_p->>'total',''), nullif(_p->>'grand_total',''), '') <> '' AND abs(coalesce(nullif(_p->>'total',''), _p->>'grand_total')::numeric - total) > 0.02 THEN
    RAISE EXCEPTION 'Bill total does not match its items';
  END IF;
  IF jsonb_typeof(_p->'payments') = 'array' THEN
    FOR pay IN SELECT * FROM jsonb_array_elements(_p->'payments') LOOP
      IF coalesce(nullif(pay->>'amount','')::numeric, 0) < 0 THEN RAISE EXCEPTION 'Invalid amount: negative values are not allowed'; END IF;
      paid := paid + coalesce(nullif(pay->>'amount','')::numeric, 0);
    END LOOP;
    IF jsonb_array_length(_p->'payments') > 0 AND abs(paid - total) > 0.02 THEN RAISE EXCEPTION 'Refund amount does not match the returned items'; END IF;
  END IF;

  IF need_pin THEN
    IF pin IS NULL THEN RAISE EXCEPTION '%', why; END IF;
    IF NOT public.pos_verify_pin(pin) THEN RAISE EXCEPTION 'Incorrect manager PIN'; END IF;
  END IF;

  r := public.pos_save_unlinked_return_unchecked(_p - 'manager_pin');

  IF need_pin AND NOT coalesce((r->>'duplicate')::boolean, false) THEN
    -- The PIN is the business's shared manager PIN, so it proves "a manager approved" but not which one.
    INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
    VALUES (ws, 'return_rate_override', 'pos_return', nullif(r->>'id','')::uuid,
            jsonb_build_object('number', r->>'number', 'total', total, 'cashier_user_id', uid, 'approved_by', 'manager PIN (shared business PIN)',
                               'reason', why, 'lines', lines), uid);
  END IF;
  RETURN r;
END
$function$;

REVOKE ALL ON FUNCTION public.pos_save_unlinked_return(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_unlinked_return(jsonb) TO authenticated;
