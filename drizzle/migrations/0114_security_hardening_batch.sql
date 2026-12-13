
-- 1. Blocked accounts no longer count as admins.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = _user_id
      AND ur.role = _role
      AND ur.workspace_id = p.workspace_id
      AND p.is_active
  )
$function$;

-- 2. firm_root only resolves firms of the caller's own business group.
CREATE OR REPLACE FUNCTION public.firm_root(_ws uuid)
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN r.root
    WHEN r.root = coalesce((SELECT f.root_id FROM public.pos_firms f WHERE f.id = me.ws), me.ws) THEN r.root
    WHEN EXISTS (SELECT 1 FROM public.pos_firms f WHERE f.id = _ws AND f.owner_id = auth.uid()) THEN r.root
    WHEN public.is_platform_owner() THEN r.root
    ELSE _ws END
  FROM (SELECT coalesce((SELECT root_id FROM public.pos_firms WHERE id = _ws), _ws) AS root) r,
       (SELECT (SELECT p.workspace_id FROM public.profiles p WHERE p.id = auth.uid()) AS ws) me
$function$;

-- 3. Read rules require an active team member.
ALTER POLICY "Workspace members read pos settings" ON public.pos_settings
  USING ((SELECT public.is_active_team_member(auth.uid())) AND workspace_id = (SELECT public.current_workspace()));
ALTER POLICY "Workspace members read pos roles" ON public.pos_member_roles
  USING ((SELECT public.is_active_team_member(auth.uid())) AND workspace_id = (SELECT public.current_workspace()));
ALTER POLICY "ws members read recipes" ON public.pos_recipes
  USING ((SELECT public.is_active_team_member(auth.uid())) AND workspace_id = (SELECT public.current_workspace()));
ALTER POLICY "ws members read stores" ON public.pos_stores
  USING ((SELECT public.is_active_team_member(auth.uid())) AND workspace_id = (SELECT public.current_workspace()));
ALTER POLICY "ws members read store stock" ON public.pos_store_stock
  USING ((SELECT public.is_active_team_member(auth.uid())) AND workspace_id = (SELECT public.current_workspace()));
ALTER POLICY shifts_read ON public.pos_shifts
  USING (workspace_id = public.current_workspace() AND (SELECT public.is_active_team_member(auth.uid())) AND (user_id = auth.uid() OR public.pos_is_admin()));
ALTER POLICY moves_read ON public.pos_shift_moves
  USING (workspace_id = public.current_workspace() AND (SELECT public.is_active_team_member(auth.uid())) AND (created_by = auth.uid() OR public.pos_is_admin()));
ALTER POLICY moves_add ON public.pos_shift_moves
  WITH CHECK (workspace_id = public.current_workspace() AND created_by = auth.uid() AND public.pos_can('view_pos')
    AND EXISTS (SELECT 1 FROM public.pos_shifts s WHERE s.id = pos_shift_moves.shift_id AND s.user_id = auth.uid() AND s.status = 'open'));
ALTER POLICY "ws read suppliers" ON public.suppliers
  USING ((SELECT public.is_active_team_member(auth.uid())) AND workspace_id = (SELECT public.current_workspace()));
ALTER POLICY "ws insert suppliers" ON public.suppliers
  WITH CHECK ((SELECT public.is_active_team_member(auth.uid())) AND workspace_id = (SELECT public.current_workspace()));
ALTER POLICY "ws update suppliers" ON public.suppliers
  USING ((SELECT public.is_active_team_member(auth.uid())) AND workspace_id = (SELECT public.current_workspace()))
  WITH CHECK ((SELECT public.is_active_team_member(auth.uid())) AND workspace_id = (SELECT public.current_workspace()));

-- 4. Saving any POS document needs the POS sales permission.
CREATE OR REPLACE FUNCTION public.pos_guard_sale_write()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (public.pos_can('view_pos') AND (public.pos_can('create_sale') OR public.pos_can('edit_sale'))) THEN
    RAISE EXCEPTION 'POS sales permission required';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.pos_guard_sale_write() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS pos_sales_perm_guard ON public.pos_sales;
CREATE TRIGGER pos_sales_perm_guard BEFORE INSERT ON public.pos_sales FOR EACH ROW EXECUTE FUNCTION public.pos_guard_sale_write();

-- 5. Cancelling estimates / held bills: own document, or edit / cancel permission.
CREATE OR REPLACE FUNCTION public.pos_cancel_sale(_id uuid, _reason text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE d record;
BEGIN
  SELECT doc_type, created_by INTO d FROM public.pos_sales WHERE id = _id AND workspace_id = public.current_workspace();
  IF FOUND THEN
    IF d.doc_type IN ('sale','return') THEN
      IF NOT public.pos_can('cancel_invoice') THEN RAISE EXCEPTION 'Cancel ki ijazat nahi — manager PIN chahiye'; END IF;
    ELSIF NOT public.pos_can('view_pos')
       OR NOT (public.pos_can('cancel_invoice') OR public.pos_can('edit_sale') OR (d.created_by = auth.uid() AND public.pos_can('create_sale'))) THEN
      RAISE EXCEPTION 'You can only cancel your own estimates and held bills';
    END IF;
  END IF;
  PERFORM public.pos_cancel_sale_core(_id, _reason);
END $function$;


-- 6. Transfer orders respect the members store access.
CREATE OR REPLACE FUNCTION public.pos_close_transfer_order(_id uuid, _ref text, _reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE uid uuid := auth.uid(); ws uuid := public.current_workspace(); o record; st text;
BEGIN
  IF uid IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  SELECT * INTO o FROM public.pos_transfer_orders WHERE id = _id AND root_id = public.firm_root(ws) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer order nahi mila'; END IF;
  IF coalesce(trim(_ref), '') <> '' AND o.from_workspace = ws AND o.ref_no = public.pos_norm_sto_ref(_ref) THEN st := 'rejected';
  ELSIF o.workspace_id = ws THEN st := 'cancelled';
  ELSE RAISE EXCEPTION 'Transfer order nahi mila'; END IF;
  IF NOT public.pos_store_allowed(CASE WHEN st = 'rejected' THEN o.from_store_id ELSE o.to_store_id END) THEN RAISE EXCEPTION 'Is store ki ijazat nahi'; END IF;
  IF o.status <> 'open' THEN RAISE EXCEPTION 'Sirf open transfer order band ho sakta hai'; END IF;
  UPDATE public.pos_transfer_orders SET status = st, closed_by = uid, closed_at = now(), close_note = nullif(left(trim(coalesce(_reason, '')), 200), '') WHERE id = o.id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'transfer_order_' || st, 'stock', o.id, jsonb_build_object('ref', o.ref_no, 'reason', _reason), uid);
END $function$;

CREATE OR REPLACE FUNCTION public.pos_open_transfer_order(_ref text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); o record; fs text; ts text; lines jsonb := '[]'::jsonb; ln jsonb; spid uuid; have numeric;
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  SELECT * INTO o FROM public.pos_transfer_orders WHERE root_id = public.firm_root(ws) AND ref_no = public.pos_norm_sto_ref(_ref) AND from_workspace = ws;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer order nahi mila. Reference number check karein.'; END IF;
  IF NOT public.pos_store_allowed(o.from_store_id) THEN RAISE EXCEPTION 'Is store ki ijazat nahi'; END IF;
  SELECT name INTO fs FROM public.pos_stores WHERE id = o.from_store_id;
  SELECT name INTO ts FROM public.pos_stores WHERE id = o.to_store_id;
  FOR ln IN SELECT * FROM jsonb_array_elements(o.items) LOOP
    IF o.workspace_id = ws THEN spid := (ln->>'product_id')::uuid;
    ELSE SELECT id INTO spid FROM public.products WHERE workspace_id = ws AND normalized_name = ln->>'normalized_name' AND is_active ORDER BY (scope = 'pos') DESC, created_at LIMIT 1;
    END IF;
    have := NULL;
    IF spid IS NOT NULL THEN SELECT qty INTO have FROM public.pos_store_stock WHERE store_id = o.from_store_id AND product_id = spid; END IF;
    lines := lines || jsonb_build_array(ln || jsonb_build_object('found', spid IS NOT NULL, 'available', coalesce(have, 0)));
  END LOOP;
  RETURN jsonb_build_object('id', o.id, 'refNo', o.ref_no, 'status', o.status, 'createdAt', o.created_at, 'closedAt', o.closed_at,
    'fromStore', fs, 'toStore', ts, 'toFirm', public.pos_firm_name(o.workspace_id), 'otherFirm', o.workspace_id <> ws,
    'note', o.note, 'closeNote', o.close_note, 'items', lines);
END $function$;

CREATE OR REPLACE FUNCTION public.pos_transfer_stock(_stores uuid[], _products uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); res jsonb := '{}'::jsonb; s record; m jsonb;
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  IF coalesce(array_length(_stores,1),0) > 10 OR coalesce(array_length(_products,1),0) > 500 THEN RAISE EXCEPTION 'Too many'; END IF;
  FOR s IN SELECT st.id, st.workspace_id FROM public.pos_stores st
    WHERE st.id = ANY(_stores) AND st.workspace_id IN (SELECT g.id FROM public.pos_firm_group(ws) g) AND public.pos_store_allowed(st.id) LOOP
    IF s.workspace_id = ws THEN
      SELECT coalesce(jsonb_object_agg(p.id, coalesce(ss.qty,0)), '{}'::jsonb) INTO m
        FROM public.products p LEFT JOIN public.pos_store_stock ss ON ss.product_id = p.id AND ss.store_id = s.id
        WHERE p.id = ANY(_products) AND p.workspace_id = ws;
    ELSE
      SELECT coalesce(jsonb_object_agg(p.id, coalesce((
          SELECT ss.qty FROM public.products op JOIN public.pos_store_stock ss ON ss.product_id = op.id AND ss.store_id = s.id
          WHERE op.workspace_id = s.workspace_id AND op.normalized_name = p.normalized_name AND op.is_active
          ORDER BY (op.scope = 'pos') DESC, op.created_at LIMIT 1), 0)), '{}'::jsonb) INTO m
        FROM public.products p WHERE p.id = ANY(_products) AND p.workspace_id = ws;
    END IF;
    res := res || jsonb_build_object(s.id::text, m);
  END LOOP;
  RETURN res;
END $function$;

-- 7. Customer payments need a permission; paying out needs the return permission.
CREATE OR REPLACE FUNCTION public.pos_party_payment(_kind text, _party uuid, _amount numeric, _method text, _note text, _ref uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid(); pid uuid; amt numeric := round(_amount,2);
BEGIN
  IF uid IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF amt IS NULL OR amt <= 0 THEN RAISE EXCEPTION 'Invalid amount'; END IF;
  IF _ref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(ws::text || _ref::text));
    SELECT id INTO pid FROM public.pos_payments WHERE workspace_id = ws AND client_ref = _ref;
    IF FOUND THEN RETURN pid; END IF;
  END IF;
  IF _kind IN ('supplier_payment','supplier_receipt') THEN
    IF NOT public.pos_can('manage_purchases') THEN RAISE EXCEPTION 'Purchase permission required'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id = _party AND workspace_id = ws) THEN RAISE EXCEPTION 'Supplier not found'; END IF;
    INSERT INTO public.pos_payments(workspace_id, direction, method, amount, supplier_id, kind, note, created_by, client_ref)
    VALUES (ws, CASE WHEN _kind = 'supplier_payment' THEN 'out' ELSE 'in' END, _method, amt, _party,
            CASE WHEN _kind = 'supplier_payment' THEN 'supplier_payment' ELSE 'purchase_refund' END, _note, uid, _ref) RETURNING id INTO pid;
  ELSIF _kind IN ('receipt','customer_payment_out') THEN
    IF NOT public.pos_can('view_pos') OR NOT (public.pos_can('manage_customers') OR public.pos_can('view_balances')) THEN RAISE EXCEPTION 'Party payment permission required'; END IF;
    IF _kind = 'customer_payment_out' AND NOT (public.pos_can('manage_customers') AND public.pos_can('return_sale')) THEN RAISE EXCEPTION 'You do not have permission to pay money out to a customer'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = _party AND workspace_id = ws) THEN RAISE EXCEPTION 'Customer not found'; END IF;
    INSERT INTO public.pos_payments(workspace_id, direction, method, amount, customer_id, kind, note, created_by, client_ref)
    VALUES (ws, CASE WHEN _kind = 'receipt' THEN 'in' ELSE 'out' END, _method, amt, _party,
            CASE WHEN _kind = 'receipt' THEN 'receipt' ELSE 'refund' END, _note, uid, _ref) RETURNING id INTO pid;
  ELSE RAISE EXCEPTION 'Invalid payment type'; END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'create', _kind, pid, jsonb_build_object('amount',amt,'method',_method), uid);
  RETURN pid;
END $function$;

-- 8. A purchase can only refer to a purchase of the same business.
CREATE OR REPLACE FUNCTION public.pos_save_purchase(_p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  cfg jsonb;
  dtype text := coalesce(_p->>'doc_type','purchase');
  sup uuid := nullif(_p->>'supplier_id','')::uuid;
  cref uuid := nullif(_p->>'client_ref','')::uuid;
  num text; pid uuid; it jsonb; ex record;
  gt numeric := round(coalesce((_p->>'grand_total')::numeric,0),2);
  paid numeric := round(least(greatest(coalesce((_p->>'paid')::numeric,0),0), gt),2);
  prod uuid; sign int;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF NOT public.pos_can('manage_purchases') THEN RAISE EXCEPTION 'Purchase permission required'; END IF;
  IF dtype NOT IN ('purchase','return') THEN RAISE EXCEPTION 'Invalid document type'; END IF;
  SELECT config INTO cfg FROM public.pos_settings WHERE workspace_id = ws;
  cfg := coalesce(cfg,'{}'::jsonb);
  IF cref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(ws::text || cref::text));
    SELECT id, doc_number INTO ex FROM public.purchases WHERE workspace_id = ws AND client_ref = cref;
    IF FOUND THEN RETURN jsonb_build_object('id', ex.id, 'number', ex.doc_number, 'duplicate', true); END IF;
  END IF;
  IF sup IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = sup AND s.workspace_id = ws) THEN
    RAISE EXCEPTION 'Supplier not found';
  END IF;
  IF nullif(_p->>'ref_purchase_id','') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.purchases r WHERE r.id = (_p->>'ref_purchase_id')::uuid AND r.workspace_id = ws) THEN
    RAISE EXCEPTION 'Original purchase not found';
  END IF;
  num := public.pos_doc_number(ws, CASE dtype WHEN 'purchase' THEN 'purchase' ELSE 'purchase_return' END, cfg, CASE dtype WHEN 'purchase' THEN public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') ELSE public.pos_cfg_prefix(cfg,'purchaseReturnPrefix','PR-') END
         || lpad(nextval('public.purchase_seq')::text,5,'0'));

  INSERT INTO public.purchases(workspace_id, doc_type, doc_number, payment_status, supplier_id, supplier_name, subtotal, discount_total, tax_total, grand_total, paid_total, balance, notes, ref_purchase_id, created_by, client_ref, supplier_bill_no, freight)
  VALUES (ws, dtype, num, CASE WHEN paid >= gt THEN 'paid' WHEN paid > 0 THEN 'partial' ELSE 'credit' END, sup,
    coalesce((SELECT name FROM public.suppliers WHERE id = sup), nullif(_p->>'supplier_name',''), 'Cash purchase'),
    round(coalesce((_p->>'subtotal')::numeric,0),2), round(coalesce((_p->>'discount_total')::numeric,0),2), round(coalesce((_p->>'tax_total')::numeric,0),2),
    gt, paid, gt - paid, _p->>'notes', nullif(_p->>'ref_purchase_id','')::uuid, uid, cref,
    nullif(left(coalesce(_p->>'supplier_bill_no',''),60),''), round(greatest(coalesce((_p->>'freight')::numeric,0),0),2))
  RETURNING id INTO pid;

  sign := CASE dtype WHEN 'purchase' THEN 1 ELSE -1 END;
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    prod := nullif(it->>'product_id','')::uuid;
    IF prod IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.products x WHERE x.id = prod AND x.workspace_id = ws) THEN prod := NULL; END IF;
    INSERT INTO public.purchase_items(purchase_id, workspace_id, product_id, name, unit, qty, rate, discount, tax_percent, tax_amount, line_total, batch, expiry)
    VALUES (pid, ws, prod, it->>'name', it->>'unit', (it->>'qty')::numeric, round((it->>'rate')::numeric,2), round(coalesce((it->>'discount')::numeric,0),2),
      coalesce((it->>'tax_percent')::numeric,0), round(coalesce((it->>'tax_amount')::numeric,0),2), round((it->>'line_total')::numeric,2),
      nullif(it->>'batch',''), nullif(it->>'expiry','')::date);
    IF coalesce(cfg->'inventory'->>'trackStock','true') <> 'false' THEN
      PERFORM public.pos_move_stock(ws, prod, sign * (it->>'qty')::numeric, CASE dtype WHEN 'purchase' THEN 'purchase' ELSE 'purchase_return' END, pid, num);
    END IF;
    IF dtype = 'purchase' AND prod IS NOT NULL AND (it->>'rate')::numeric > 0 THEN
      UPDATE public.products SET purchase_price = round((it->>'rate')::numeric,2) WHERE id = prod;
    END IF;
  END LOOP;

  IF paid > 0 THEN
    INSERT INTO public.pos_payments(workspace_id, direction, method, amount, supplier_id, purchase_id, kind, created_by)
    VALUES (ws, CASE dtype WHEN 'purchase' THEN 'out' ELSE 'in' END, coalesce(_p->>'method','Cash'), paid, sup, pid,
      CASE dtype WHEN 'purchase' THEN 'purchase' ELSE 'purchase_refund' END, uid);
  END IF;

  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'create', 'purchase_' || dtype, pid, jsonb_build_object('number',num,'total',gt), uid);
  RETURN jsonb_build_object('id', pid, 'number', num);
END $function$;

-- 9. Replacing a saved invoice / return needs the edit permission.
CREATE OR REPLACE FUNCTION public.pos_save_doc_v3(_p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
<<save_doc>>
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  source_id uuid := nullif(_p->>'convert_from_id','')::uuid;
  source_doc public.pos_sales%rowtype;
  cref uuid := nullif(_p->>'client_ref','')::uuid;
  dtype text := coalesce(_p->>'doc_type','sale');
  duplicate_doc record;
  item jsonb;
  product uuid;
  cost numeric;
  estimate_cost numeric := 0;
  total numeric := round(coalesce((_p->>'grand_total')::numeric,0),2);
  customer uuid := nullif(_p->>'customer_id','')::uuid;
  phone text := nullif(regexp_replace(coalesce(_p->>'customer_phone',''),'\D','','g'),'');
  keep_num text;
  old_num text;
  rev int := 0;
  saved jsonb;
  new_id uuid;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF cref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(ws::text || cref::text));
    SELECT id, doc_number, payment_status INTO duplicate_doc FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref;
    IF FOUND THEN RETURN jsonb_build_object('id',duplicate_doc.id,'number',duplicate_doc.doc_number,'payment_status',duplicate_doc.payment_status,'duplicate',true); END IF;
  END IF;
  IF source_id IS NULL THEN RETURN public.pos_save_sale(_p); END IF;
  SELECT * INTO source_doc FROM public.pos_sales WHERE id = source_id AND workspace_id = ws FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source document not found'; END IF;

  -- Edited invoice / return: keep its number. The old record is cancelled (stock back to its
  -- original store, payments and journal reversed), its number gets an "(old N)" tag, and the
  -- updated bill is saved under the original number with fresh stock, payment and journal entries.
  IF source_doc.doc_type IN ('sale','return') AND dtype = source_doc.doc_type AND source_doc.status <> 'cancelled' THEN
    IF NOT public.pos_can('edit_sale') THEN RAISE EXCEPTION 'You do not have permission to edit saved invoices'; END IF;
    keep_num := coalesce(nullif(trim(coalesce(_p->>'doc_number','')),''), source_doc.doc_number);
    PERFORM public.pos_cancel_sale_core(source_id, 'Edited — replaced by updated bill');
    IF keep_num = source_doc.doc_number THEN
      LOOP
        rev := rev + 1;
        old_num := source_doc.doc_number || ' (old ' || rev || ')';
        EXIT WHEN NOT EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = ws AND doc_type = source_doc.doc_type AND doc_number = old_num);
      END LOOP;
      UPDATE public.pos_sales SET doc_number = old_num WHERE id = source_id AND workspace_id = ws;
    END IF;
    _p := jsonb_set(_p - 'convert_from_id', '{doc_number}', to_jsonb(keep_num));
    saved := public.pos_save_sale(_p);
    new_id := nullif(saved->>'id','')::uuid;
    IF new_id IS NOT NULL THEN
      UPDATE public.pos_shipments SET sale_id = new_id WHERE sale_id = source_id AND workspace_id = ws;
      UPDATE public.pos_confirmflow_pushes SET sale_id = new_id WHERE sale_id = source_id AND workspace_id = ws;
      INSERT INTO public.audit_log(workspace_id,action,entity,entity_id,details,created_by)
      VALUES(ws,'edit','pos_sale',new_id,jsonb_build_object('number',keep_num,'replaced_id',source_id,'old_record',coalesce(old_num,source_doc.doc_number),'total',total),uid);
    END IF;
    RETURN saved;
  END IF;

  IF source_doc.doc_type <> 'quotation' THEN RETURN public.pos_save_sale(_p); END IF;
  IF NOT public.pos_can('view_pos') OR NOT (public.pos_can('create_sale') OR public.pos_can('edit_sale')) THEN RAISE EXCEPTION 'POS sales permission required'; END IF;
  IF source_doc.status = 'converted' AND dtype = 'sale' THEN
    keep_num := regexp_replace(source_doc.doc_number, '^QT', 'INV');
    IF NOT EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = ws AND doc_type = 'sale' AND doc_number = keep_num AND status <> 'cancelled') THEN
      LOOP
        rev := rev + 1;
        old_num := keep_num || ' (old ' || rev || ')';
        EXIT WHEN NOT EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = ws AND doc_type = 'sale' AND doc_number = old_num);
      END LOOP;
      UPDATE public.pos_sales SET doc_number = old_num WHERE workspace_id = ws AND doc_type = 'sale' AND doc_number = keep_num AND status = 'cancelled';
      UPDATE public.pos_sales SET status = 'completed' WHERE id = source_id AND workspace_id = ws;
      source_doc.status := 'completed';
    END IF;
  END IF;
  IF source_doc.status NOT IN ('draft','completed') THEN RAISE EXCEPTION 'Estimate already converted or cancelled'; END IF;
  IF dtype NOT IN ('quotation','sale') THEN RAISE EXCEPTION 'Estimate can only be saved or converted to invoice'; END IF;
  _p := jsonb_set(_p,'{doc_number}',to_jsonb(CASE WHEN dtype = 'sale' THEN regexp_replace(source_doc.doc_number, '^QT', 'INV') ELSE source_doc.doc_number END));
  IF dtype = 'sale' THEN RETURN public.pos_save_sale(_p); END IF;
  IF total < 0 THEN RAISE EXCEPTION 'Invalid total'; END IF;
  IF customer IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers WHERE id = customer AND workspace_id = ws) THEN RAISE EXCEPTION 'Customer not found'; END IF;
  IF customer IS NULL AND save_doc.phone IS NOT NULL AND length(save_doc.phone) >= 10 THEN
    customer := public.pos_find_customer(ws,save_doc.phone);
    IF customer IS NULL THEN
      INSERT INTO public.customers(phone, name, workspace_id, created_by)
      VALUES (save_doc.phone, nullif(trim(coalesce(_p->>'customer_name','')),''), ws, uid)
      ON CONFLICT (workspace_id, phone) DO UPDATE SET updated_at = now()
      RETURNING id INTO customer;
    END IF;
  END IF;
  IF customer IS NOT NULL THEN PERFORM public.pos_apply_bill_customer(ws, customer, _p); END IF;
  UPDATE public.pos_sales SET
    customer_id = customer, customer_name = coalesce(nullif(_p->>'customer_name',''),'Walk-in'), customer_phone = save_doc.phone,
    subtotal = round(coalesce((_p->>'subtotal')::numeric,0),2), discount_total = round(coalesce((_p->>'discount_total')::numeric,0),2),
    tax_total = round(coalesce((_p->>'tax_total')::numeric,0),2), delivery = round(coalesce((_p->>'delivery')::numeric,0),2),
    grand_total = total, paid_total = 0, balance = total, notes = _p->>'notes', payload = _p->'ui', client_ref = cref, updated_at = now()
  WHERE id = source_id AND workspace_id = ws;
  DELETE FROM public.pos_sale_items WHERE sale_id = source_id AND workspace_id = ws;
  FOR item IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    product := nullif(item->>'product_id','')::uuid;
    cost := 0;
    IF product IS NOT NULL THEN
      SELECT round(coalesce(purchase_price,0)*coalesce((item->>'stock_qty')::numeric,0),2) INTO cost FROM public.products WHERE id = product AND workspace_id = ws AND scope = 'pos';
      IF NOT FOUND THEN product := NULL; cost := 0; END IF;
    END IF;
    estimate_cost := estimate_cost + coalesce(cost,0);
    INSERT INTO public.pos_sale_items(sale_id,workspace_id,product_id,name,sku,unit,rate_type,qty,stock_qty,rate,cost,discount,tax_percent,tax_amount,line_total,note)
    VALUES(source_id,ws,product,item->>'name',item->>'sku',item->>'unit',item->>'rate_type',(item->>'qty')::numeric,coalesce((item->>'stock_qty')::numeric,0),round((item->>'rate')::numeric,2),coalesce(cost,0),round(coalesce((item->>'discount')::numeric,0),2),coalesce((item->>'tax_percent')::numeric,0),round(coalesce((item->>'tax_amount')::numeric,0),2),round((item->>'line_total')::numeric,2),item->>'note');
  END LOOP;
  UPDATE public.pos_sales SET cost_total = estimate_cost WHERE id = source_id AND workspace_id = ws;
  INSERT INTO public.audit_log(workspace_id,action,entity,entity_id,details,created_by)
  VALUES(ws,'edit','pos_quotation',source_id,jsonb_build_object('number',source_doc.doc_number,'total',total),uid);
  RETURN jsonb_build_object('id',source_id,'number',source_doc.doc_number,'payment_status',source_doc.payment_status,'change',0);
END;
$function$;


-- 10. Manufacturing PIN is enforced in the database.
CREATE TABLE IF NOT EXISTS public.pos_mfg_unlocks (
  user_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, workspace_id)
);
GRANT ALL ON public.pos_mfg_unlocks TO service_role;
ALTER TABLE public.pos_mfg_unlocks ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.pos_mfg_unlocked()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT NOT EXISTS (SELECT 1 FROM public.pos_settings WHERE workspace_id = public.current_workspace() AND mfg_pin_hash IS NOT NULL)
    OR EXISTS (SELECT 1 FROM public.pos_mfg_unlocks u WHERE u.user_id = auth.uid() AND u.workspace_id = public.current_workspace() AND u.expires_at > now())
$function$;
REVOKE ALL ON FUNCTION public.pos_mfg_unlocked() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_mfg_unlocked() TO authenticated, service_role;


CREATE OR REPLACE FUNCTION public.pos_verify_mfg_pin(_pin text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE h text;
BEGIN
  IF NOT (public.pos_is_admin() OR public.pos_can('mfg_settings')) THEN RETURN false; END IF;
  SELECT mfg_pin_hash INTO h FROM pos_settings WHERE workspace_id = public.current_workspace();
  IF h IS NULL THEN RETURN true; END IF;
  IF coalesce(_pin,'') = '' OR extensions.crypt(_pin, h) <> h THEN RETURN false; END IF;
  INSERT INTO public.pos_mfg_unlocks(user_id, workspace_id, expires_at)
  VALUES (auth.uid(), public.current_workspace(), now() + interval '8 hours')
  ON CONFLICT (user_id, workspace_id) DO UPDATE SET expires_at = EXCLUDED.expires_at;
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.pos_guard_mfg_admin()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_TABLE_NAME = 'stock_movements' THEN
    IF NEW.kind NOT IN ('manufacture_in','manufacture_out') THEN RETURN NEW; END IF;
    IF auth.uid() IS NOT NULL AND NOT (public.pos_is_admin() OR public.pos_can('manufacture')) THEN RAISE EXCEPTION 'No permission to manufacture'; END IF;
    RETURN NEW;
  END IF;
  IF auth.uid() IS NOT NULL AND NOT (public.pos_is_admin() OR public.pos_can('mfg_settings')) THEN RAISE EXCEPTION 'No permission to change manufacturing settings'; END IF;
  IF auth.uid() IS NOT NULL AND NOT (TG_OP = 'DELETE' AND pg_trigger_depth() > 1) AND NOT public.pos_mfg_unlocked() THEN
    RAISE EXCEPTION 'Manufacturing is locked. Enter the manufacturing PIN first.';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $function$;

CREATE OR REPLACE FUNCTION public.pos_set_mfg_pin(_pin text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF ws IS NULL OR NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Only admin can set the manufacturing PIN'; END IF;
  IF _pin IS NOT NULL AND _pin !~ '^[0-9]{4,8}$' THEN RAISE EXCEPTION 'PIN must be 4 to 8 digits'; END IF;
  INSERT INTO pos_settings(workspace_id, config, mfg_pin_hash, updated_at, updated_by)
  VALUES (ws, '{}'::jsonb, CASE WHEN _pin IS NULL THEN NULL ELSE extensions.crypt(_pin, extensions.gen_salt('bf')) END, now(), auth.uid())
  ON CONFLICT (workspace_id) DO UPDATE SET mfg_pin_hash = EXCLUDED.mfg_pin_hash, updated_at = now(), updated_by = auth.uid();
  DELETE FROM public.pos_mfg_unlocks WHERE workspace_id = ws;
  INSERT INTO audit_log(workspace_id, action, entity, details, created_by) VALUES (ws, 'mfg_pin_change', 'pos', jsonb_build_object('cleared', _pin IS NULL), auth.uid());
END $function$;

CREATE OR REPLACE FUNCTION public.pos_mfg_status()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('isAdmin', public.pos_is_admin(),
    'canManufacture', public.pos_is_admin() OR public.pos_can('manufacture'),
    'canSettings', public.pos_is_admin() OR public.pos_can('mfg_settings'),
    'unlocked', public.pos_mfg_unlocked(),
    'hasPin', EXISTS (SELECT 1 FROM pos_settings WHERE workspace_id = public.current_workspace() AND mfg_pin_hash IS NOT NULL))
$function$;

-- 11. A restored backup cannot link to records of another business.
CREATE OR REPLACE FUNCTION public.pos_restore_table(_t text, _rows jsonb, _ws uuid, _strip text[], _upsert boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n integer := 0; cols text; fk record; bad boolean;
BEGIN
  IF _t <> ALL (ARRAY['pos_stores','customers','suppliers','products','pos_store_stock','pos_recipes','pos_sales','pos_sale_items','purchases','purchase_items','pos_payments','expenses','stock_movements','acc_accounts','acc_journals','acc_journal_lines','acc_settings','att_labour','att_days','att_payments']) THEN
    RAISE EXCEPTION 'invalid table';
  END IF;
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' OR jsonb_array_length(_rows) = 0 THEN RETURN 0; END IF;
  CREATE TEMP TABLE IF NOT EXISTS _rst(r jsonb) ON COMMIT DROP;
  TRUNCATE _rst;
  INSERT INTO _rst
  SELECT (CASE WHEN r ? 'created_by' AND (r->>'created_by') IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id::text = r->>'created_by')
          THEN r - 'created_by' ELSE r END) - _strip || jsonb_build_object('workspace_id', _ws)
  FROM jsonb_array_elements(_rows) r;
  -- Linked records must belong to the same business.
  FOR fk IN
    SELECT a.attname AS col, c.confrelid AS ref
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND c.conrelid = format('public.%I', _t)::regclass AND array_length(c.conkey, 1) = 1
      AND (SELECT relnamespace FROM pg_class WHERE oid = c.confrelid) = 'public'::regnamespace
      AND fa.attname = 'id' AND a.attname <> ALL (_strip)
      AND EXISTS (SELECT 1 FROM pg_attribute w WHERE w.attrelid = c.confrelid AND w.attname = 'workspace_id' AND NOT w.attisdropped)
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM _rst s JOIN %s p ON p.id::text = s.r->>%L WHERE p.workspace_id <> %L::uuid)', fk.ref::regclass, fk.col, _ws) INTO bad;
    IF bad THEN RAISE EXCEPTION 'Backup refers to records of another business (%.%)', _t, fk.col; END IF;
  END LOOP;
  IF _upsert THEN
    SELECT string_agg(format('%I = EXCLUDED.%I', column_name, column_name), ', ') INTO cols
    FROM information_schema.columns WHERE table_schema='public' AND table_name=_t
      AND column_name <> ALL (ARRAY['id','workspace_id'] || _strip);
    EXECUTE format('INSERT INTO public.%I AS tgt SELECT (jsonb_populate_record(NULL::public.%I, r)).* FROM _rst ON CONFLICT (id) DO UPDATE SET %s WHERE tgt.workspace_id = %L::uuid', _t, _t, cols, _ws);
  ELSE
    EXECUTE format('INSERT INTO public.%I SELECT (jsonb_populate_record(NULL::public.%I, r)).* FROM _rst ON CONFLICT DO NOTHING', _t, _t);
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;


-- 12. Opening balances and credit limits need a finance permission.
CREATE OR REPLACE FUNCTION public.pos_guard_party_money()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'customers' THEN
    IF (TG_OP = 'INSERT' AND (coalesce(NEW.opening_balance,0) <> 0 OR coalesce(NEW.credit_limit,0) <> 0))
       OR (TG_OP = 'UPDATE' AND (coalesce(NEW.opening_balance,0) <> coalesce(OLD.opening_balance,0) OR coalesce(NEW.credit_limit,0) <> coalesce(OLD.credit_limit,0))) THEN
      IF NOT (public.pos_is_admin() OR public.pos_can('view_ar_ap')) THEN
        RAISE EXCEPTION 'You need the Receivable / payable permission to change opening balance or credit limit';
      END IF;
    END IF;
  ELSE
    IF (TG_OP = 'INSERT' AND coalesce(NEW.opening_balance,0) <> 0)
       OR (TG_OP = 'UPDATE' AND coalesce(NEW.opening_balance,0) <> coalesce(OLD.opening_balance,0)) THEN
      IF NOT (public.pos_is_admin() OR public.pos_can('manage_suppliers')) THEN
        RAISE EXCEPTION 'You need the Manage parties (purchases) permission to change a supplier opening balance';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.pos_guard_party_money() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS customers_money_guard ON public.customers;
CREATE TRIGGER customers_money_guard BEFORE INSERT OR UPDATE ON public.customers FOR EACH ROW EXECUTE FUNCTION public.pos_guard_party_money();
DROP TRIGGER IF EXISTS suppliers_money_guard ON public.suppliers;
CREATE TRIGGER suppliers_money_guard BEFORE INSERT OR UPDATE ON public.suppliers FOR EACH ROW EXECUTE FUNCTION public.pos_guard_party_money();

-- 13. Shift cash entries are written to the audit log.
CREATE OR REPLACE FUNCTION public.pos_shift_audit()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_TABLE_NAME = 'pos_shifts' THEN
    INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
    VALUES (NEW.workspace_id, 'shift_open', 'shift', NEW.id, jsonb_build_object('opening_float', NEW.opening_float), coalesce(auth.uid(), NEW.user_id));
  ELSE
    INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
    VALUES (NEW.workspace_id, 'shift_cash_' || NEW.direction, 'shift', NEW.shift_id, jsonb_build_object('amount', NEW.amount, 'note', NEW.note), coalesce(auth.uid(), NEW.created_by));
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.pos_shift_audit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS pos_shifts_audit ON public.pos_shifts;
CREATE TRIGGER pos_shifts_audit AFTER INSERT ON public.pos_shifts FOR EACH ROW EXECUTE FUNCTION public.pos_shift_audit();
DROP TRIGGER IF EXISTS pos_shift_moves_audit ON public.pos_shift_moves;
CREATE TRIGGER pos_shift_moves_audit AFTER INSERT ON public.pos_shift_moves FOR EACH ROW EXECUTE FUNCTION public.pos_shift_audit();

-- 14. Fixed assets follow the business plan.
CREATE OR REPLACE FUNCTION public.plan_feature_off(_keys text[])
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.workspace_subscriptions s
    WHERE s.workspace_id = public.firm_root(public.current_workspace()) AND s.features_off ?| _keys)
$function$;
REVOKE ALL ON FUNCTION public.plan_feature_off(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.plan_feature_off(text[]) TO authenticated, service_role;
ALTER POLICY "POS assets read" ON public.pos_fixed_assets
  USING (workspace_id = public.current_workspace() AND public.pos_can('view_pos')
    AND NOT (SELECT public.plan_feature_off(ARRAY['fixed_assets','detail:fixed_assets:fixed-asset-register']))
    AND NOT EXISTS (SELECT 1 FROM public.user_settings u WHERE u.user_id = auth.uid() AND u.allowed_sections ? '!pos'));

