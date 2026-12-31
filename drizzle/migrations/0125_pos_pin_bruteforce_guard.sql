-- H2: server-side brute-force protection for the manager PIN (pos_settings.pin_hash). Additive.
--
-- Policy (per business AND per signed-in user):
--   * 5 wrong PINs in a row are free; every further wrong PIN locks THAT USER for 1, 2, 4, 8, 16, 32 minutes, then 60 minutes.
--   * While locked, even the correct PIN is refused (so a lock cannot be used to test guesses) and the lock is not extended.
--   * A correct PIN resets that user's counter. An idle user's counter also resets after 12 hours without failures.
--   * Business-wide backstop: 40 wrong PINs from all users inside 15 minutes pause PIN checks for the business for 5 minutes.
--     One user alone cannot reach it (he is locked after a handful), so one bad actor cannot lock the business out.
--   * A manager with 'manage_users' can clear locks (pos_pin_clear_lockout).
-- Failure counters must survive the sale/return that failed. A raised exception rolls back everything, so a wrong PIN is
-- RETURNED as {error, pin_rejected:true} by the save functions (and as false by pos_verify_pin), never raised.
-- Concurrency: attempts of one user are serialised by an advisory lock + a row lock; the business counter is one atomic upsert.
-- Needs 0122, 0123 and 0124. Not applied automatically.

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_save_sale_unchecked(jsonb)') IS NULL OR to_regprocedure('public.pos_check_return_payload(jsonb)') IS NULL
     OR to_regprocedure('public.pos_save_unlinked_return_unchecked(jsonb)') IS NULL THEN
    RAISE EXCEPTION '0122, 0123 and 0124 must be applied before 0125';
  END IF;
  IF to_regprocedure('public.pos_verify_pin(text)') IS NULL OR to_regclass('public.audit_log') IS NULL OR to_regprocedure('public.pos_cancel_sale_core(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'pos_verify_pin / audit_log / pos_cancel_sale_core are missing - check the database before applying 0125';
  END IF;
END
$pre$;

-- 1) Counters. No PIN and no hash is ever stored here. user_id = all zeros is the business-wide row.
CREATE TABLE IF NOT EXISTS public.pos_pin_guard (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  fails integer NOT NULL DEFAULT 0,
  last_fail_at timestamptz,
  window_start timestamptz,
  locked_until timestamptz,
  lock_logged boolean NOT NULL DEFAULT false,
  lockouts integer NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, user_id)
);
ALTER TABLE public.pos_pin_guard ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_pin_guard FROM PUBLIC, anon, authenticated;

-- 2) Message for a refused attempt ('wrong' or 'locked:<seconds>'). Says nothing about how close a guess was.
CREATE OR REPLACE FUNCTION public.pos_pin_message(_status text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN _status LIKE 'locked:%'
    THEN 'Manager PIN is locked for ' || greatest(1, ceil(split_part(_status, ':', 2)::numeric / 60))::int || ' minute(s) after too many wrong attempts'
    ELSE 'Incorrect manager PIN' END
$$;
REVOKE ALL ON FUNCTION public.pos_pin_message(text) FROM PUBLIC, anon, authenticated;

-- 3) The one place a manager PIN is checked. Returns 'ok' | 'wrong' | 'locked:<seconds>' | 'nopin' | 'denied'. Never raises on a wrong PIN.
CREATE OR REPLACE FUNCTION public.pos_pin_attempt(_pin text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  nil constant uuid := '00000000-0000-0000-0000-000000000000';
  t timestamptz := clock_timestamp();
  g public.pos_pin_guard%rowtype;
  h text; nf integer; secs integer; lock_to timestamptz; agg_fails integer; agg_lock timestamptz;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RETURN 'denied'; END IF;
  -- One attempt at a time per user: the advisory lock queues parallel requests, the row lock protects the counter.
  PERFORM pg_advisory_xact_lock(hashtextextended('pos_pin:' || ws::text || ':' || uid::text, 0));
  INSERT INTO public.pos_pin_guard(workspace_id, user_id) VALUES (ws, uid) ON CONFLICT DO NOTHING;
  SELECT * INTO g FROM public.pos_pin_guard WHERE workspace_id = ws AND user_id = uid FOR UPDATE;

  IF g.fails > 0 AND g.last_fail_at IS NOT NULL AND g.last_fail_at < t - interval '12 hours' THEN
    UPDATE public.pos_pin_guard SET fails = 0, locked_until = NULL, lock_logged = false WHERE workspace_id = ws AND user_id = uid;
    g.fails := 0; g.locked_until := NULL;
  END IF;

  IF g.locked_until IS NOT NULL AND g.locked_until > t THEN
    IF NOT g.lock_logged THEN
      UPDATE public.pos_pin_guard SET lock_logged = true WHERE workspace_id = ws AND user_id = uid;
      INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
      VALUES (ws, 'pin_blocked', 'pos_pin', jsonb_build_object('locked_until', g.locked_until), uid);
    END IF;
    RETURN 'locked:' || ceil(extract(epoch FROM g.locked_until - t))::int;
  END IF;
  SELECT locked_until INTO agg_lock FROM public.pos_pin_guard WHERE workspace_id = ws AND user_id = nil;
  IF agg_lock IS NOT NULL AND agg_lock > t THEN RETURN 'locked:' || ceil(extract(epoch FROM agg_lock - t))::int; END IF;

  SELECT pin_hash INTO h FROM public.pos_settings WHERE workspace_id = ws;
  IF h IS NULL THEN RETURN 'nopin'; END IF;  -- nothing to guess, nothing to count

  IF coalesce(_pin, '') <> '' AND extensions.crypt(_pin, h) = h THEN
    IF g.fails > 0 OR g.locked_until IS NOT NULL THEN
      UPDATE public.pos_pin_guard SET fails = 0, locked_until = NULL, lock_logged = false WHERE workspace_id = ws AND user_id = uid;
    END IF;
    RETURN 'ok';
  END IF;

  -- Wrong PIN.
  nf := g.fails + 1;
  secs := CASE WHEN nf >= 6 THEN least(3600, 60 * (1 << least(nf - 6, 6))) ELSE 0 END;
  lock_to := CASE WHEN secs > 0 THEN t + make_interval(secs => secs) ELSE NULL END;
  UPDATE public.pos_pin_guard SET fails = nf, last_fail_at = t, locked_until = lock_to, lock_logged = false,
         lockouts = lockouts + CASE WHEN secs > 0 THEN 1 ELSE 0 END
   WHERE workspace_id = ws AND user_id = uid;
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, 'pin_failed', 'pos_pin', jsonb_build_object('attempt', nf, 'locked_seconds', secs), uid);

  -- Business-wide backstop (atomic upsert).
  INSERT INTO public.pos_pin_guard(workspace_id, user_id, fails, window_start, last_fail_at) VALUES (ws, nil, 1, t, t)
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET
    fails = CASE WHEN public.pos_pin_guard.window_start IS NULL OR public.pos_pin_guard.window_start < t - interval '15 minutes' THEN 1 ELSE public.pos_pin_guard.fails + 1 END,
    window_start = CASE WHEN public.pos_pin_guard.window_start IS NULL OR public.pos_pin_guard.window_start < t - interval '15 minutes' THEN t ELSE public.pos_pin_guard.window_start END,
    last_fail_at = t
  RETURNING fails INTO agg_fails;
  IF agg_fails >= 40 THEN
    UPDATE public.pos_pin_guard SET locked_until = t + interval '5 minutes', fails = 0, window_start = NULL WHERE workspace_id = ws AND user_id = nil;
    INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
    VALUES (ws, 'pin_business_cooldown', 'pos_pin', jsonb_build_object('minutes', 5), uid);
  END IF;
  RETURN 'wrong';
END
$function$;
REVOKE ALL ON FUNCTION public.pos_pin_attempt(text) FROM PUBLIC, anon, authenticated;

-- 4) Existing entry point keeps its name and boolean result, now guarded. VOLATILE because it records failures.
CREATE OR REPLACE FUNCTION public.pos_verify_pin(_pin text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
BEGIN
  RETURN public.pos_pin_attempt(_pin) = 'ok';
END
$function$;

-- Same check for screens that want to say "locked" instead of "incorrect".
CREATE OR REPLACE FUNCTION public.pos_pin_check(_pin text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE st text := public.pos_pin_attempt(_pin);
BEGIN
  RETURN CASE WHEN st = 'ok' THEN jsonb_build_object('ok', true)
              WHEN st LIKE 'locked:%' THEN jsonb_build_object('ok', false, 'locked', true, 'retry_after', split_part(st, ':', 2)::int)
              ELSE jsonb_build_object('ok', false) END;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_pin_check(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_pin_check(text) TO authenticated;

-- The sale check: PIN failures are reported, not raised (body otherwise identical to 0123).
CREATE OR REPLACE FUNCTION public.pos_check_sale_payload(_p jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  dtype text := coalesce(_p->>'doc_type','sale');
  ui jsonb := CASE WHEN jsonb_typeof(_p->'ui') = 'object' THEN _p->'ui' ELSE '{}'::jsonb END;
  it jsonb; fld jsonb; pid uuid;
  p_sale numeric; p_csale numeric; p_wp numeric; p_wmq numeric; p_p100 numeric; p_c100 numeric; p_p250 numeric; p_c250 numeric; p_p500 numeric; p_c500 numeric; p_min numeric;
  qty numeric; rt_rate numeric; ld numeric; tp numeric; ta numeric; lt numeric; gross numeric; rt text; v numeric; pct numeric;
  s_sub numeric := 0; s_tax numeric := 0; s_ld numeric := 0;
  gt numeric; sub numeric; disc numeric; tax_t numeric; deliv numeric;
  bill_disc numeric; core numeric; declared numeric := 0; f numeric := 1; total_disc numeric;
  has_price boolean; has_disc boolean; need_price boolean := false; need_disc boolean := false;
  pin text := nullif(btrim(coalesce(_p->>'manager_pin','')), '');
  src uuid := nullif(_p->>'convert_from_id','')::uuid;
  cid uuid := nullif(_p->>'customer_id','')::uuid;
  phone text := right(regexp_replace(coalesce(_p->>'customer_phone',''), '\D', '', 'g'), 10);
  cref uuid := nullif(_p->>'client_ref','')::uuid;
  minon boolean; creditchk boolean; allowed boolean; base numeric; maxd numeric; cfg jsonb; role text; paid numeric := 0; credit_min numeric;
  tol constant numeric := 0.011;
  pst text; p_unit text; sq numeric; f_stock numeric; rate_cust uuid;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF dtype NOT IN ('sale','quotation','held','return') THEN RETURN; END IF;
  -- A retry of a bill that is already saved is answered by the save itself (duplicate), not re-judged.
  IF cref IS NOT NULL AND EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref) THEN RETURN; END IF;

  -- Returns are checked against the invoice they refer to (rates, quantities, stock, refund total and customer).
  IF dtype = 'return' THEN PERFORM public.pos_check_return_payload(_p); RETURN; END IF;

  gt := coalesce(nullif(_p->>'grand_total','')::numeric, 0);
  sub := coalesce(nullif(_p->>'subtotal','')::numeric, 0);
  disc := coalesce(nullif(_p->>'discount_total','')::numeric, 0);
  tax_t := coalesce(nullif(_p->>'tax_total','')::numeric, 0);
  deliv := coalesce(nullif(_p->>'delivery','')::numeric, 0);
  IF least(gt, sub, disc, tax_t, deliv) < 0 THEN RAISE EXCEPTION 'Invalid amount: negative values are not allowed'; END IF;
  IF jsonb_typeof(coalesce(_p->'items','[]'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'Invalid amount: items must be a list'; END IF;

  has_price := public.pos_can('edit_price');
  has_disc := public.pos_can('apply_discount');
  minon := NOT EXISTS (SELECT 1 FROM public.workspace_subscriptions w WHERE w.workspace_id = public.firm_root(ws)
                       AND (w.features_off ? 'billing' OR w.features_off ? 'detail:billing:minimum-sale-price'));
  creditchk := NOT EXISTS (SELECT 1 FROM public.workspace_subscriptions w WHERE w.workspace_id = public.firm_root(ws)
                       AND (w.features_off ? 'billing' OR w.features_off ? 'detail:billing:credit-charge-on-remaining-amount'));

  -- Pass 1: line arithmetic (same rounding as the browser: half-up to 2 decimals).
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    qty := nullif(it->>'qty','')::numeric; rt_rate := nullif(it->>'rate','')::numeric; lt := nullif(it->>'line_total','')::numeric;
    ld := coalesce(nullif(it->>'discount','')::numeric, 0); tp := coalesce(nullif(it->>'tax_percent','')::numeric, 0); ta := coalesce(nullif(it->>'tax_amount','')::numeric, 0);
    IF qty IS NULL OR rt_rate IS NULL OR lt IS NULL THEN RAISE EXCEPTION 'Invalid line: quantity, rate and line total are required (%)', it->>'name'; END IF;
    IF least(qty, rt_rate, lt, ld, ta, tp) < 0 OR tp > 100 THEN RAISE EXCEPTION 'Invalid line: negative or impossible value (%)', it->>'name'; END IF;
    IF ld > rt_rate * qty + 0.005 THEN RAISE EXCEPTION 'Invalid line: discount is more than the line amount (%)', it->>'name'; END IF;
    gross := round(greatest(0, rt_rate * qty - ld), 2);
    IF NOT ((abs(ta - round(gross * tp / 100, 2)) <= tol AND abs(lt - round(gross + ta, 2)) <= tol)
         OR (abs(ta - round(gross * tp / (100 + tp), 2)) <= tol AND abs(lt - gross) <= tol)) THEN
      RAISE EXCEPTION 'Line total does not match rate x quantity for %', it->>'name';
    END IF;
    s_sub := s_sub + (lt - ta); s_tax := s_tax + ta; s_ld := s_ld + ld;
  END LOOP;

  IF abs(sub - s_sub) > 0.02 THEN RAISE EXCEPTION 'Bill total does not match its items (subtotal)'; END IF;
  IF abs(tax_t - s_tax) > 0.02 THEN RAISE EXCEPTION 'Bill total does not match its items (tax)'; END IF;
  bill_disc := greatest(0, disc - s_ld);
  IF disc + 0.02 < s_ld THEN RAISE EXCEPTION 'Bill total does not match its items (discount)'; END IF;
  IF bill_disc > s_sub + s_tax + 0.02 THEN RAISE EXCEPTION 'Discount exceeds the bill total'; END IF;
  total_disc := s_ld + bill_disc;
  IF s_sub + s_tax > 0 THEN f := 1 - least(bill_disc, s_sub + s_tax) / (s_sub + s_tax); END IF;

  -- Percentage / fixed bill discount, as entered on the bill.
  IF ui->>'discType' = 'pct' AND coalesce(ui->>'billDiscount','') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$' THEN
    pct := (ui->>'billDiscount')::numeric;
    IF pct > 100 THEN RAISE EXCEPTION 'Discount exceeds 100 percent'; END IF;
    IF bill_disc > round((s_sub + s_tax) * pct / 100, 2) + 0.02 THEN RAISE EXCEPTION 'Discount exceeds the percentage entered'; END IF;
  ELSIF ui->>'discType' = 'amt' AND coalesce(ui->>'billDiscount','') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$' THEN
    IF bill_disc > (ui->>'billDiscount')::numeric + 0.02 THEN RAISE EXCEPTION 'Discount exceeds the amount entered'; END IF;
  END IF;

  -- Charges the bill lists itself (custom invoice charges, credit charge): the only thing allowed on top of the items.
  FOR fld IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ui->'customFields') = 'array' THEN ui->'customFields' ELSE '[]'::jsonb END) LOOP
    IF coalesce(fld->>'show','true') <> 'false' AND coalesce(fld->>'addToTotal','false') = 'true'
       AND replace(coalesce(fld->>'value',''), ',', '') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$' THEN
      v := replace(fld->>'value', ',', '')::numeric;
      IF v > 0 THEN declared := declared + v; END IF;
    END IF;
  END LOOP;
  core := s_sub + s_tax - bill_disc + deliv;
  IF abs(gt - (core + declared)) > 0.02 THEN RAISE EXCEPTION 'Bill total does not match its items (grand total)'; END IF;

  -- Credit charge cannot be understated when the bill switched it on.
  IF dtype = 'sale' AND creditchk AND jsonb_typeof(ui->'creditTax') = 'object' AND (ui->'creditTax'->>'enabled') = 'true' THEN
    pct := coalesce(nullif(ui->'creditTax'->>'percent','')::numeric, 0);
    IF pct < 0 OR pct > 100 THEN RAISE EXCEPTION 'Invalid amount: credit charge percent'; END IF;
    SELECT coalesce(sum(greatest(coalesce(nullif(x->>'amount','')::numeric, 0), 0)), 0) INTO paid
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_p->'payments') = 'array' THEN _p->'payments' ELSE '[]'::jsonb END) x WHERE x->>'method' <> 'Credit';
    credit_min := round(greatest(0, core - paid) * pct / 100, 2);
    IF declared + 0.02 < credit_min THEN RAISE EXCEPTION 'Bill total does not match its items (credit charge)'; END IF;
  END IF;

  -- Whose "last rate" may be used: only the saved customer this bill will really be posted to, in this business.
  -- An id must belong to this business; a phone number only counts through the same lookup the save uses to link the bill.
  rate_cust := NULL;
  IF cid IS NOT NULL THEN
    SELECT c.id INTO rate_cust FROM public.customers c WHERE c.id = cid AND c.workspace_id = ws;
    IF rate_cust IS NULL THEN RAISE EXCEPTION 'Customer does not belong to this business'; END IF;
  ELSIF length(regexp_replace(coalesce(_p->>'customer_phone',''), '\D', '', 'g')) >= 10 THEN
    rate_cust := public.pos_find_customer(ws, regexp_replace(_p->>'customer_phone', '\D', '', 'g'));
  END IF;

  -- Pass 2: products, rates, stock quantities and minimum prices.
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    qty := (it->>'qty')::numeric; rt_rate := (it->>'rate')::numeric; ld := coalesce(nullif(it->>'discount','')::numeric, 0);
    rt := coalesce(nullif(it->>'rate_type',''), 'sale');
    pid := nullif(it->>'product_id','')::uuid;
    p_sale := NULL; p_csale := NULL; p_wp := NULL; p_wmq := NULL; p_p100 := NULL; p_c100 := NULL; p_p250 := NULL; p_c250 := NULL; p_p500 := NULL; p_c500 := NULL; p_min := NULL; p_unit := NULL;
    IF pid IS NOT NULL THEN
      SELECT p.sale_price, p.custom_sale_price, p.wholesale_price, p.wholesale_min_qty, p.p100_staff_price, p.custom_p100_price,
             p.p250_staff_price, p.custom_p250_price, p.p500_staff_price, p.custom_p500_price, p.min_sale_price, p.unit
        INTO p_sale, p_csale, p_wp, p_wmq, p_p100, p_c100, p_p250, p_c250, p_p500, p_c500, p_min, p_unit FROM public.products p WHERE p.id = pid AND p.workspace_id = ws AND p.scope = 'pos';
      IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.products WHERE id = pid) THEN RAISE EXCEPTION 'Product does not belong to this business'; END IF;
        pid := NULL; -- a product that no longer exists is a typed line, like before
      END IF;
    END IF;

    -- Stock quantity: what leaves the shelf can never be less than qty x pack size. A staff pack rate (100g/250g/500g)
    -- of a kg/litre product removes qty x grams/1000; everything else removes qty. More than that is a free quantity
    -- (Quick POS "Free qty"), so only a shortfall, a negative or a missing value is refused.
    sq := nullif(it->>'stock_qty','')::numeric;
    IF sq IS NOT NULL AND (sq < 0 OR sq > 1000000000) THEN RAISE EXCEPTION 'Invalid line: impossible stock quantity (%)', it->>'name'; END IF;
    IF pid IS NOT NULL THEN
      f_stock := 1;
      IF rt IN ('p100','p250','p500') AND lower(btrim(coalesce(p_unit,''))) ~ 'kg|kilo|ltr|litre|liter|^l$' THEN f_stock := substring(rt from 2)::numeric / 1000; END IF;
      IF sq IS NULL OR sq + 0.0011 < qty * f_stock THEN
        RAISE EXCEPTION 'Invalid line: stock quantity does not match the quantity sold (%)', it->>'name';
      END IF;
    END IF;

    IF NOT has_price THEN
      IF pid IS NULL THEN
        need_price := true;
      ELSE
        base := CASE rt WHEN 'p100' THEN coalesce(p_c100, p_p100)
                        WHEN 'p250' THEN coalesce(p_c250, p_p250)
                        WHEN 'p500' THEN coalesce(p_c500, p_p500)
                        ELSE coalesce(p_csale, p_sale) END;
        allowed := base IS NOT NULL AND abs(round(rt_rate, 2) - round(base, 2)) <= 0.005;
        IF NOT allowed AND rt NOT IN ('p100','p250','p500') AND coalesce(p_wp, 0) > 0 AND coalesce(p_wmq, 0) > 0 AND qty >= p_wmq THEN
          allowed := abs(round(rt_rate, 2) - round(p_wp, 2)) <= 0.005;
        END IF;
        IF NOT allowed THEN
          allowed := EXISTS (SELECT 1 FROM public.pos_price_history h WHERE h.workspace_id = ws AND h.product_id = pid
                               AND h.changed_at > now() - interval '7 days' AND abs(round(rt_rate, 2) - round(h.price, 2)) <= 0.005);
        END IF;
        IF NOT allowed AND src IS NOT NULL THEN
          allowed := EXISTS (SELECT 1 FROM public.pos_sale_items i JOIN public.pos_sales s ON s.id = i.sale_id
                              WHERE s.id = src AND s.workspace_id = ws AND lower(btrim(i.name)) = lower(btrim(it->>'name'))
                                AND abs(round(i.rate, 2) - round(rt_rate, 2)) <= 0.005);
        END IF;
        IF NOT allowed AND rate_cust IS NOT NULL THEN
          allowed := EXISTS (
            SELECT 1 FROM public.pos_sale_items i
            WHERE i.sale_id IN (SELECT s.id FROM public.pos_sales s
                                 WHERE s.workspace_id = ws AND s.doc_type = 'sale' AND s.status <> 'cancelled'
                                   AND s.customer_id = rate_cust
                                 ORDER BY s.created_at DESC LIMIT 60)
              AND lower(btrim(i.name)) = lower(btrim(it->>'name')) AND abs(round(i.rate, 2) - round(rt_rate, 2)) <= 0.005);
        END IF;
        IF NOT allowed THEN need_price := true; END IF;
      END IF;
    END IF;

    -- Minimum sale price applies to everyone, after line discount and the bill discount's share.
    IF minon AND pid IS NOT NULL AND rt = 'sale' AND coalesce(p_min, 0) > 0 AND qty > 0 THEN
      IF round(greatest(0, rt_rate * qty - ld) / qty * f, 2) < round(p_min, 2) - 0.01 THEN
        RAISE EXCEPTION 'Price of % is below its minimum sale price (%)', it->>'name', round(p_min, 2);
      END IF;
    END IF;
  END LOOP;

  -- Discount permission and the configured cashier cap (same rule the save function applies).
  IF dtype = 'sale' AND total_disc > 0.005 THEN
    IF NOT has_disc THEN need_disc := true; END IF;
    SELECT config INTO cfg FROM public.pos_settings WHERE workspace_id = ws;
    maxd := nullif(coalesce(cfg, '{}'::jsonb)->'sales'->>'maxCashierDiscountPct', '')::numeric;
    role := public.pos_role(uid);
    IF maxd IS NOT NULL AND role NOT IN ('admin','manager') AND disc > round((sub * maxd / 100) + 0.005, 2) THEN
      RAISE EXCEPTION 'Discount exceeds the allowed maximum of %', maxd::text || '%';
    END IF;
  END IF;

  -- Custom rates / discounts without the permission need a correct manager PIN sent with this bill.
  IF need_price OR need_disc THEN
    -- Already verified earlier in this same request (the outer save function checks first): nothing more to ask.
    IF coalesce(current_setting('pos.pin_override', true), '') = uid::text THEN RETURN; END IF;
    IF pin IS NULL THEN
      IF need_price THEN RAISE EXCEPTION 'Rate change needs the edit-price permission or a manager PIN'; END IF;
      RAISE EXCEPTION 'Discount permission required';
    END IF;
    -- A wrong or locked PIN is reported through pos.pin_rejected instead of raising: an exception would roll back
    -- the failure counter that pos_pin_attempt just wrote. The save functions turn it into an error result.
    pst := public.pos_pin_attempt(pin);
    IF pst = 'ok' THEN
      PERFORM set_config('pos.pin_override', uid::text, true);
    ELSE
      PERFORM set_config('pos.pin_rejected', public.pos_pin_message(pst), true);
    END IF;
  END IF;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_check_sale_payload(jsonb) FROM PUBLIC, anon, authenticated;

-- Bill-free returns (0124 body, PIN failure returned instead of raised).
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
  pay jsonb; r jsonb; pst text;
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
    pst := public.pos_pin_attempt(pin);
    IF pst <> 'ok' THEN
      -- returned, not raised: raising would roll back the failure counter
      RETURN jsonb_build_object('error', public.pos_pin_message(pst), 'pin_rejected', true);
    END IF;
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

-- 6) Save entry points. They check FIRST (so a refused PIN is returned before anything is written, which also keeps the
--    "edit an invoice" path from cancelling the old bill) and then run the original function.
CREATE OR REPLACE FUNCTION public.pos_save_sale(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r jsonb; rej text;
BEGIN
  PERFORM set_config('pos.pin_rejected', '', true);
  PERFORM public.pos_check_sale_payload(_p);
  rej := nullif(current_setting('pos.pin_rejected', true), '');
  IF rej IS NOT NULL THEN
    PERFORM set_config('pos.pin_rejected', '', true);
    RETURN jsonb_build_object('error', rej, 'pin_rejected', true);
  END IF;
  r := public.pos_save_sale_unchecked(_p - 'manager_pin');
  PERFORM set_config('pos.pin_override', '', true);
  RETURN r;
END $function$;

CREATE OR REPLACE FUNCTION public.pos_save_doc_v3(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r jsonb; rej text;
BEGIN
  PERFORM set_config('pos.pin_rejected', '', true);
  PERFORM public.pos_check_sale_payload(_p);
  rej := nullif(current_setting('pos.pin_rejected', true), '');
  IF rej IS NOT NULL THEN
    PERFORM set_config('pos.pin_rejected', '', true);
    RETURN jsonb_build_object('error', rej, 'pin_rejected', true);
  END IF;
  IF coalesce(_p->>'doc_type','sale') = 'quotation' AND nullif(_p->>'convert_from_id','') IS NOT NULL THEN
    r := public.pos_save_doc_v3_unchecked(_p - 'manager_pin');
  ELSE
    r := public.pos_save_doc_v3_unchecked(_p); -- pos_save_sale (checked) runs inside and sees the PIN already accepted
  END IF;
  PERFORM set_config('pos.pin_override', '', true);
  RETURN r;
END $function$;

CREATE OR REPLACE FUNCTION public.pos_save_doc_v2(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r jsonb; rej text;
BEGIN
  PERFORM set_config('pos.pin_rejected', '', true);
  PERFORM public.pos_check_sale_payload(_p);
  rej := nullif(current_setting('pos.pin_rejected', true), '');
  IF rej IS NOT NULL THEN
    PERFORM set_config('pos.pin_rejected', '', true);
    RETURN jsonb_build_object('error', rej, 'pin_rejected', true);
  END IF;
  IF coalesce(_p->>'doc_type','sale') = 'quotation' AND nullif(_p->>'convert_from_id','') IS NOT NULL THEN
    r := public.pos_save_doc_v2_unchecked(_p - 'manager_pin');
  ELSE
    r := public.pos_save_doc_v2_unchecked(_p);
  END IF;
  PERFORM set_config('pos.pin_override', '', true);
  RETURN r;
END $function$;

REVOKE ALL ON FUNCTION public.pos_save_sale(jsonb), public.pos_save_doc_v3(jsonb), public.pos_save_doc_v2(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_sale(jsonb), public.pos_save_doc_v3(jsonb), public.pos_save_doc_v2(jsonb) TO authenticated;

-- 7) Cancel with a manager PIN. The old function raised on a wrong PIN (which would roll the counter back), so it is
--    closed to clients and replaced by one that returns the refusal.
REVOKE EXECUTE ON FUNCTION public.pos_cancel_sale_pin(uuid, text, text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.pos_cancel_sale_with_pin(_id uuid, _reason text, _pin text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE st text := public.pos_pin_attempt(_pin);
BEGIN
  IF st <> 'ok' THEN RETURN jsonb_build_object('ok', false, 'error', public.pos_pin_message(st), 'pin_rejected', true); END IF;
  PERFORM public.pos_cancel_sale_core(_id, coalesce(_reason, '') || ' (PIN override)');
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.pos_cancel_sale_with_pin(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_cancel_sale_with_pin(uuid, text, text) TO authenticated;

-- 8) Clear a lock (one user, or everything for the business when _user is null). Needs manage_users.
CREATE OR REPLACE FUNCTION public.pos_pin_clear_lockout(_user uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('manage_users') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  UPDATE public.pos_pin_guard SET fails = 0, locked_until = NULL, lock_logged = false, window_start = NULL
   WHERE workspace_id = ws AND (_user IS NULL OR user_id = _user);
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'pin_lock_cleared', 'pos_pin', _user, jsonb_build_object('scope', CASE WHEN _user IS NULL THEN 'business' ELSE 'user' END), auth.uid());
END $function$;
REVOKE ALL ON FUNCTION public.pos_pin_clear_lockout(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_pin_clear_lockout(uuid) TO authenticated;
