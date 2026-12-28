-- C2: the server used to accept the browser's rates, line totals, discounts and grand total as sent.
-- This migration adds an authoritative check that runs on EVERY way a sale/estimate/held bill is saved:
--   * pos_save_sale, pos_save_doc_v2 and pos_save_doc_v3 keep their names and signatures, but are now thin
--     wrappers. The original bodies are kept untouched under *_unchecked (renamed, not rewritten) and are
--     no longer callable by app users, so a direct RPC call cannot skip the check.
--   * Rules enforced (documents of type sale / quotation / held; returns keep their own rules):
--       - every line total and tax is recomputed from rate x qty - line discount (+ tax), 2-decimal half-up
--       - subtotal, tax total, discount total, delivery and grand total must add up; the only difference
--         allowed is the charges the bill itself lists (custom invoice charges / credit charge), never negative
--       - no negative amounts; line discount cannot exceed the line; bill discount cannot exceed the bill
--       - a rate must be a catalog rate (sale, wholesale at/above its minimum qty, staff pack rates), a price the
--         product had within the last 7 days (offline sync drift), the customer's last invoiced rate, or the
--         rate on the document being edited/converted. Anything else needs edit_price or a manager PIN
--       - discounts need apply_discount or a manager PIN; the configured cashier cap still applies
--       - minimum sale price is enforced on the net unit price after line and bill discounts
--       - products must belong to the caller's business
--   * The manager PIN travels with the bill as _p->>'manager_pin' (never stored) and is verified here.
-- Nothing is deleted. Existing grants on the public names are unchanged.

-- 1) Price history, so a bill saved offline a few days ago still syncs after a price change.
CREATE TABLE IF NOT EXISTS public.pos_price_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  product_id uuid NOT NULL,
  price numeric NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pos_price_history_product_idx ON public.pos_price_history (product_id, changed_at DESC);
ALTER TABLE public.pos_price_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_price_history FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.pos_price_history TO service_role;

CREATE OR REPLACE FUNCTION public.pos_log_price_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF OLD.sale_price IS DISTINCT FROM NEW.sale_price AND OLD.sale_price IS NOT NULL THEN INSERT INTO public.pos_price_history(workspace_id, product_id, price) VALUES (OLD.workspace_id, OLD.id, OLD.sale_price); END IF;
  IF OLD.custom_sale_price IS DISTINCT FROM NEW.custom_sale_price AND OLD.custom_sale_price IS NOT NULL THEN INSERT INTO public.pos_price_history(workspace_id, product_id, price) VALUES (OLD.workspace_id, OLD.id, OLD.custom_sale_price); END IF;
  IF OLD.wholesale_price IS DISTINCT FROM NEW.wholesale_price AND OLD.wholesale_price IS NOT NULL THEN INSERT INTO public.pos_price_history(workspace_id, product_id, price) VALUES (OLD.workspace_id, OLD.id, OLD.wholesale_price); END IF;
  IF OLD.p100_staff_price IS DISTINCT FROM NEW.p100_staff_price AND OLD.p100_staff_price IS NOT NULL THEN INSERT INTO public.pos_price_history(workspace_id, product_id, price) VALUES (OLD.workspace_id, OLD.id, OLD.p100_staff_price); END IF;
  IF OLD.p250_staff_price IS DISTINCT FROM NEW.p250_staff_price AND OLD.p250_staff_price IS NOT NULL THEN INSERT INTO public.pos_price_history(workspace_id, product_id, price) VALUES (OLD.workspace_id, OLD.id, OLD.p250_staff_price); END IF;
  IF OLD.p500_staff_price IS DISTINCT FROM NEW.p500_staff_price AND OLD.p500_staff_price IS NOT NULL THEN INSERT INTO public.pos_price_history(workspace_id, product_id, price) VALUES (OLD.workspace_id, OLD.id, OLD.p500_staff_price); END IF;
  IF OLD.custom_p100_price IS DISTINCT FROM NEW.custom_p100_price AND OLD.custom_p100_price IS NOT NULL THEN INSERT INTO public.pos_price_history(workspace_id, product_id, price) VALUES (OLD.workspace_id, OLD.id, OLD.custom_p100_price); END IF;
  IF OLD.custom_p250_price IS DISTINCT FROM NEW.custom_p250_price AND OLD.custom_p250_price IS NOT NULL THEN INSERT INTO public.pos_price_history(workspace_id, product_id, price) VALUES (OLD.workspace_id, OLD.id, OLD.custom_p250_price); END IF;
  IF OLD.custom_p500_price IS DISTINCT FROM NEW.custom_p500_price AND OLD.custom_p500_price IS NOT NULL THEN INSERT INTO public.pos_price_history(workspace_id, product_id, price) VALUES (OLD.workspace_id, OLD.id, OLD.custom_p500_price); END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.pos_log_price_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS pos_products_price_history ON public.products;
CREATE TRIGGER pos_products_price_history AFTER UPDATE ON public.products FOR EACH ROW
  WHEN (OLD.sale_price IS DISTINCT FROM NEW.sale_price OR OLD.custom_sale_price IS DISTINCT FROM NEW.custom_sale_price
     OR OLD.wholesale_price IS DISTINCT FROM NEW.wholesale_price
     OR OLD.p100_staff_price IS DISTINCT FROM NEW.p100_staff_price OR OLD.p250_staff_price IS DISTINCT FROM NEW.p250_staff_price OR OLD.p500_staff_price IS DISTINCT FROM NEW.p500_staff_price
     OR OLD.custom_p100_price IS DISTINCT FROM NEW.custom_p100_price OR OLD.custom_p250_price IS DISTINCT FROM NEW.custom_p250_price OR OLD.custom_p500_price IS DISTINCT FROM NEW.custom_p500_price)
  EXECUTE FUNCTION public.pos_log_price_change();

-- 2) pos_can: a manager PIN verified by the sale check lifts ONLY edit_price / apply_discount, for the current
--    transaction and only for the user who typed it. Everything else is exactly as before (0040).
CREATE OR REPLACE FUNCTION public.pos_can(_perm text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT auth.uid() IS NOT NULL AND public.is_active_team_member(auth.uid()) AND (
    _perm = ANY(public.pos_user_perms(auth.uid()))
    OR (_perm IN ('apply_discount','edit_price') AND coalesce(current_setting('pos.pin_override', true), '') = auth.uid()::text)
  )
$$;

-- 3) The authoritative check.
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
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF dtype NOT IN ('sale','quotation','held') THEN RETURN; END IF;
  -- A retry of a bill that is already saved is answered by the save itself (duplicate), not re-judged.
  IF cref IS NOT NULL AND EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref) THEN RETURN; END IF;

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

  -- Pass 2: products, rates and minimum prices.
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    qty := (it->>'qty')::numeric; rt_rate := (it->>'rate')::numeric; ld := coalesce(nullif(it->>'discount','')::numeric, 0);
    rt := coalesce(nullif(it->>'rate_type',''), 'sale');
    pid := nullif(it->>'product_id','')::uuid;
    p_sale := NULL; p_csale := NULL; p_wp := NULL; p_wmq := NULL; p_p100 := NULL; p_c100 := NULL; p_p250 := NULL; p_c250 := NULL; p_p500 := NULL; p_c500 := NULL; p_min := NULL;
    IF pid IS NOT NULL THEN
      SELECT p.sale_price, p.custom_sale_price, p.wholesale_price, p.wholesale_min_qty, p.p100_staff_price, p.custom_p100_price,
             p.p250_staff_price, p.custom_p250_price, p.p500_staff_price, p.custom_p500_price, p.min_sale_price
        INTO p_sale, p_csale, p_wp, p_wmq, p_p100, p_c100, p_p250, p_c250, p_p500, p_c500, p_min FROM public.products p WHERE p.id = pid AND p.workspace_id = ws AND p.scope = 'pos';
      IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.products WHERE id = pid) THEN RAISE EXCEPTION 'Product does not belong to this business'; END IF;
        pid := NULL; -- a product that no longer exists is a typed line, like before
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
        IF NOT allowed AND (cid IS NOT NULL OR length(phone) >= 10) THEN
          allowed := EXISTS (
            SELECT 1 FROM public.pos_sale_items i
            WHERE i.sale_id IN (SELECT s.id FROM public.pos_sales s
                                 WHERE s.workspace_id = ws AND s.doc_type = 'sale' AND s.status <> 'cancelled'
                                   AND ((cid IS NOT NULL AND s.customer_id = cid)
                                     OR (length(phone) >= 10 AND right(regexp_replace(coalesce(s.customer_phone,''), '\D', '', 'g'), 10) = phone))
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
    IF pin IS NULL THEN
      IF need_price THEN RAISE EXCEPTION 'Rate change needs the edit-price permission or a manager PIN'; END IF;
      RAISE EXCEPTION 'Discount permission required';
    END IF;
    IF NOT public.pos_verify_pin(pin) THEN RAISE EXCEPTION 'Incorrect manager PIN'; END IF;
    PERFORM set_config('pos.pin_override', uid::text, true);
  END IF;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_check_sale_payload(jsonb) FROM PUBLIC, anon, authenticated;

-- 4) Keep the original save functions untouched, but unreachable from app users, and put the check in front.
DO $mig$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pos_save_sale_unchecked' AND pronamespace = 'public'::regnamespace) THEN
    ALTER FUNCTION public.pos_save_sale(jsonb) RENAME TO pos_save_sale_unchecked;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pos_save_doc_v3_unchecked' AND pronamespace = 'public'::regnamespace) THEN
    ALTER FUNCTION public.pos_save_doc_v3(jsonb) RENAME TO pos_save_doc_v3_unchecked;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pos_save_doc_v2_unchecked' AND pronamespace = 'public'::regnamespace) THEN
    ALTER FUNCTION public.pos_save_doc_v2(jsonb) RENAME TO pos_save_doc_v2_unchecked;
  END IF;
END
$mig$;
REVOKE ALL ON FUNCTION public.pos_save_sale_unchecked(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pos_save_doc_v3_unchecked(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pos_save_doc_v2_unchecked(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_save_sale(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r jsonb;
BEGIN
  PERFORM public.pos_check_sale_payload(_p);
  r := public.pos_save_sale_unchecked(_p - 'manager_pin');
  PERFORM set_config('pos.pin_override', '', true);
  RETURN r;
END $function$;

-- Estimates edited in place do not go through pos_save_sale, so they get the same check here.
CREATE OR REPLACE FUNCTION public.pos_save_doc_v3(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r jsonb;
BEGIN
  IF coalesce(_p->>'doc_type','sale') = 'quotation' AND nullif(_p->>'convert_from_id','') IS NOT NULL THEN
    PERFORM public.pos_check_sale_payload(_p);
    r := public.pos_save_doc_v3_unchecked(_p - 'manager_pin');
    PERFORM set_config('pos.pin_override', '', true);
    RETURN r;
  END IF;
  RETURN public.pos_save_doc_v3_unchecked(_p); -- pos_save_sale (checked) runs inside
END $function$;

CREATE OR REPLACE FUNCTION public.pos_save_doc_v2(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r jsonb;
BEGIN
  IF coalesce(_p->>'doc_type','sale') = 'quotation' AND nullif(_p->>'convert_from_id','') IS NOT NULL THEN
    PERFORM public.pos_check_sale_payload(_p);
    r := public.pos_save_doc_v2_unchecked(_p - 'manager_pin');
    PERFORM set_config('pos.pin_override', '', true);
    RETURN r;
  END IF;
  RETURN public.pos_save_doc_v2_unchecked(_p);
END $function$;

REVOKE ALL ON FUNCTION public.pos_save_sale(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_sale(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.pos_save_doc_v3(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_doc_v3(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.pos_save_doc_v2(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_doc_v2(jsonb) TO authenticated;
