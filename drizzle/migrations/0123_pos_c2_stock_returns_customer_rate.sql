-- C2 follow-up (additive; applies after 0122, nothing is dropped or rewritten):
--   * stock_qty is checked against qty x pack size (a shortfall would let goods leave without stock moving)
--   * return documents are checked against the invoice they refer to (rates, quantities, stock, refund total, customer, payments)
--   * "customer's last rate" only follows a saved customer of this business, never a phone number typed on the bill
-- Not applied automatically. Read-only pre-flight: scripts/sql/pos-c2-preflight.sql

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_save_sale_unchecked(jsonb)') IS NULL OR to_regprocedure('public.pos_check_sale_payload(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Migration 0122 must be applied before 0123';
  END IF;
  IF to_regclass('public.customers') IS NULL OR to_regprocedure('public.pos_find_customer(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'customers / pos_find_customer are missing - check the database before applying 0123';
  END IF;
END
$pre$;

-- Return documents. Mirrors how saveSalesReturn builds them from the original invoice (business.functions.ts returnable()).
CREATE OR REPLACE FUNCTION public.pos_check_return_payload(_p jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  refs record; si record;
  its jsonb := coalesce(_p->'items', '[]'::jsonb);
  lns jsonb := CASE WHEN jsonb_typeof(_p->'ui'->'lines') = 'array' THEN _p->'ui'->'lines' ELSE NULL END;
  n int; i int; it jsonb; ln jsonb; iid uuid; pay jsonb;
  lsum numeric; factor numeric; unit_refund numeric; rq numeric; rr numeric; lt numeric; sq numeric; want_sq numeric;
  done numeric; here numeric; total numeric := 0; paid numeric := 0; credit numeric := 0;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  SELECT * INTO refs FROM public.pos_sales WHERE id = nullif(_p->>'ref_sale_id','')::uuid AND workspace_id = ws;
  IF NOT FOUND OR refs.doc_type <> 'sale' OR refs.status = 'cancelled' THEN RAISE EXCEPTION 'Original invoice not found or cancelled'; END IF;
  IF jsonb_typeof(its) <> 'array' OR jsonb_array_length(its) = 0 THEN RAISE EXCEPTION 'Invalid return: no items'; END IF;
  IF lns IS NULL OR jsonb_array_length(lns) <> jsonb_array_length(its) THEN
    RAISE EXCEPTION 'Invalid return: every item must refer to a line of the original invoice';
  END IF;
  IF coalesce(nullif(_p->>'customer_id',''), '') <> coalesce(refs.customer_id::text, '') THEN
    RAISE EXCEPTION 'Invalid return: the customer must be the customer of the original invoice';
  END IF;
  IF coalesce(nullif(_p->>'discount_total','')::numeric, 0) <> 0 OR coalesce(nullif(_p->>'tax_total','')::numeric, 0) <> 0 OR coalesce(nullif(_p->>'delivery','')::numeric, 0) <> 0 THEN
    RAISE EXCEPTION 'Invalid return: a return carries no discount, tax or delivery of its own';
  END IF;

  SELECT coalesce(sum(line_total), 0) INTO lsum FROM public.pos_sale_items WHERE sale_id = refs.id;
  factor := CASE WHEN lsum > 0 THEN greatest(0, (refs.grand_total - coalesce(refs.delivery, 0)) / lsum) ELSE 1 END;
  n := jsonb_array_length(its);
  FOR i IN 0 .. n - 1 LOOP
    it := its -> i; ln := lns -> i;
    iid := nullif(ln->>'itemId','')::uuid;
    SELECT * INTO si FROM public.pos_sale_items WHERE id = iid AND sale_id = refs.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid return: item is not on the original invoice'; END IF;
    rq := nullif(it->>'qty','')::numeric; rr := nullif(it->>'rate','')::numeric; lt := nullif(it->>'line_total','')::numeric; sq := nullif(it->>'stock_qty','')::numeric;
    IF rq IS NULL OR rr IS NULL OR lt IS NULL OR sq IS NULL OR rq <= 0 OR rr < 0 OR lt < 0 OR sq < 0 THEN RAISE EXCEPTION 'Invalid return: quantity, rate, stock and total are required (%)', it->>'name'; END IF;
    IF abs(rq - coalesce(nullif(ln->>'qty','')::numeric, -1)) > 0.0001 THEN RAISE EXCEPTION 'Invalid return: quantity does not match its invoice line (%)', it->>'name'; END IF;
    IF (it->>'name') IS DISTINCT FROM si.name OR nullif(it->>'product_id','')::uuid IS DISTINCT FROM si.product_id THEN
      RAISE EXCEPTION 'Invalid return: item does not match the original invoice (%)', it->>'name';
    END IF;
    SELECT coalesce(sum((l->>'qty')::numeric), 0) INTO done
      FROM public.pos_sales r, jsonb_array_elements(CASE WHEN jsonb_typeof(r.payload->'lines') = 'array' THEN r.payload->'lines' ELSE '[]'::jsonb END) l
     WHERE r.ref_sale_id = refs.id AND r.workspace_id = ws AND r.doc_type = 'return' AND r.status <> 'cancelled' AND l->>'itemId' = iid::text;
    SELECT coalesce(sum((l->>'qty')::numeric), 0) INTO here FROM jsonb_array_elements(lns) l WHERE l->>'itemId' = iid::text;
    IF done + here > si.qty + 0.0001 THEN RAISE EXCEPTION 'Return quantity exceeds sold quantity for %', it->>'name'; END IF;
    unit_refund := CASE WHEN si.qty > 0 THEN round(si.line_total / si.qty * factor, 2) ELSE 0 END;
    IF abs(rr - unit_refund) > 0.0101 THEN RAISE EXCEPTION 'Return rate does not match the original invoice for %', it->>'name'; END IF;
    IF abs(lt - round(rr * rq, 2)) > 0.011 THEN RAISE EXCEPTION 'Line total does not match rate x quantity for %', it->>'name'; END IF;
    want_sq := CASE WHEN si.qty > 0 THEN si.stock_qty / si.qty * rq ELSE 0 END;
    IF abs(sq - want_sq) > 0.0015 THEN RAISE EXCEPTION 'Return stock quantity does not match the original invoice for %', it->>'name'; END IF;
    total := total + lt;
  END LOOP;

  IF abs(coalesce(nullif(_p->>'grand_total','')::numeric, 0) - total) > 0.02 OR abs(coalesce(nullif(_p->>'subtotal','')::numeric, 0) - total) > 0.02 THEN
    RAISE EXCEPTION 'Bill total does not match its items';
  END IF;
  FOR pay IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_p->'payments') = 'array' THEN _p->'payments' ELSE '[]'::jsonb END) LOOP
    IF coalesce(nullif(pay->>'amount','')::numeric, 0) < 0 THEN RAISE EXCEPTION 'Invalid amount: negative values are not allowed'; END IF;
    IF pay->>'method' = 'Credit' THEN credit := credit + coalesce(nullif(pay->>'amount','')::numeric, 0);
    ELSE paid := paid + coalesce(nullif(pay->>'amount','')::numeric, 0); END IF;
  END LOOP;
  IF abs(paid + credit - total) > 0.02 THEN RAISE EXCEPTION 'Refund amount does not match the returned items'; END IF;
  IF credit > 0.005 AND (paid > 0.005 OR refs.customer_id IS NULL) THEN RAISE EXCEPTION 'Account credit needs a saved customer and cannot be mixed with a cash refund'; END IF;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_check_return_payload(jsonb) FROM PUBLIC, anon, authenticated;

-- The main check (0122 body) with: return dispatch, stock quantity rule, and customer-bound last-rate lookup.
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
  p_unit text; sq numeric; f_stock numeric; rate_cust uuid;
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
