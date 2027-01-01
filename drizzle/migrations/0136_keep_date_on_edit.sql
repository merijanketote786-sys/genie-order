-- 0136: an edited bill keeps its original date.
-- Needs 0092 (invoice edit keeps its number and writes the 'edit' audit row) and 0016 (pos tables).
-- Editing a saved invoice or purchase cancels the old record and saves a new one, so the new one was dated today.
-- The app calls this right after such an edit. It only adds one function: no table, policy or existing function changes.
-- Journals are left alone on purpose: the original entry stays on its day and the correction is posted on the day of the edit.
CREATE OR REPLACE FUNCTION public.pos_keep_edit_date(_kind text, _new uuid, _old uuid)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  n record; o record;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;

  IF _kind = 'sale' THEN
    SELECT id, doc_type, status, paid_total, created_at INTO n FROM public.pos_sales WHERE id = _new AND workspace_id = ws FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
    SELECT id, doc_type, status, paid_total, created_at INTO o FROM public.pos_sales WHERE id = _old AND workspace_id = ws;
    -- Estimates are edited in place and a converted estimate is a new invoice: both already have the right date.
    IF NOT FOUND OR o.id = n.id OR o.doc_type <> n.doc_type OR o.status <> 'cancelled' OR o.created_at >= n.created_at THEN RETURN n.created_at; END IF;
    IF NOT public.pos_can('edit_sale') THEN RAISE EXCEPTION 'You do not have permission to edit saved invoices'; END IF;
    -- Only a pair the save function itself recorded as "this bill replaces that one", and only straight after the edit.
    IF n.created_at < now() - interval '10 minutes' OR NOT EXISTS (
      SELECT 1 FROM public.audit_log a WHERE a.workspace_id = ws AND a.action = 'edit' AND a.entity = 'pos_sale'
        AND a.entity_id = _new AND a.details->>'replaced_id' = _old::text) THEN RETURN n.created_at; END IF;
    UPDATE public.pos_sales SET created_at = o.created_at WHERE id = _new AND workspace_id = ws;
  ELSIF _kind = 'purchase' THEN
    IF NOT public.pos_can('manage_purchases') THEN RAISE EXCEPTION 'Purchase permission required'; END IF;
    SELECT id, doc_type, status, paid_total, created_at, created_by INTO n FROM public.purchases WHERE id = _new AND workspace_id = ws FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Purchase not found'; END IF;
    SELECT id, doc_type, status, paid_total, created_at, updated_at INTO o FROM public.purchases WHERE id = _old AND workspace_id = ws;
    -- The app saves the new entry first and then cancels the old one, so the cancel must be just after the save.
    IF NOT FOUND OR o.id = n.id OR o.doc_type <> n.doc_type OR o.status <> 'cancelled' OR o.created_at >= n.created_at
       OR n.created_by IS DISTINCT FROM uid OR n.created_at < now() - interval '10 minutes' OR o.updated_at < n.created_at THEN RETURN n.created_at; END IF;
    UPDATE public.purchases SET created_at = o.created_at WHERE id = _new AND workspace_id = ws;
  ELSE
    RAISE EXCEPTION 'Invalid document type';
  END IF;

  -- Money that was already there keeps the day it came in, so the cash day book of both days stays right:
  -- a payment of the same method and amount takes the old one's date; any other takes the bill's date,
  -- unless more money was added in this edit, which belongs to today.
  WITH np AS (
    SELECT p.id, p.method, p.amount, row_number() OVER (PARTITION BY p.method, p.amount ORDER BY p.created_at, p.id) k
    FROM public.pos_payments p WHERE p.workspace_id = ws AND p.status = 'completed'
      AND CASE WHEN _kind = 'sale' THEN p.sale_id = _new ELSE p.purchase_id = _new END
  ), op AS (
    SELECT p.method, p.amount, p.created_at, row_number() OVER (PARTITION BY p.method, p.amount ORDER BY p.created_at, p.id) k
    FROM public.pos_payments p WHERE p.workspace_id = ws
      AND CASE WHEN _kind = 'sale' THEN p.sale_id = _old ELSE p.purchase_id = _old END
  ), t AS (
    SELECT np.id, coalesce(op.created_at, CASE WHEN n.paid_total <= o.paid_total THEN o.created_at END) d
    FROM np LEFT JOIN op USING (method, amount, k)
  )
  UPDATE public.pos_payments p SET created_at = t.d FROM t WHERE p.id = t.id AND t.d IS NOT NULL;

  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'keep_date', CASE _kind WHEN 'sale' THEN 'pos_sale' ELSE 'purchase' END, _new,
    jsonb_build_object('replaced_id', _old, 'date', o.created_at), uid);
  RETURN o.created_at;
END $function$;
REVOKE ALL ON FUNCTION public.pos_keep_edit_date(text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_keep_edit_date(text, uuid, uuid) TO authenticated;
