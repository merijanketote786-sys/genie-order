CREATE TABLE public.pos_commission_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  salesman_id uuid NOT NULL,
  salesman_name text,
  amount numeric NOT NULL CHECK (amount > 0),
  period_from date NOT NULL,
  period_to date NOT NULL,
  pay_date date NOT NULL DEFAULT CURRENT_DATE,
  method text NOT NULL DEFAULT 'Cash',
  note text,
  expense_id uuid REFERENCES public.expenses(id) ON DELETE SET NULL,
  client_ref uuid NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX pos_commission_payouts_ref_uq ON public.pos_commission_payouts (workspace_id, client_ref);
CREATE INDEX pos_commission_payouts_ws_period_idx ON public.pos_commission_payouts (workspace_id, period_to);
CREATE INDEX pos_commission_payouts_expense_idx ON public.pos_commission_payouts (expense_id);
GRANT ALL ON public.pos_commission_payouts TO service_role;
ALTER TABLE public.pos_commission_payouts ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.pos_commission_payouts IS 'Commission paid to salesmen. No client policies on purpose: written by pos_pay_commission, read via pos_commission_payouts_list (see-profit only).';

CREATE OR REPLACE FUNCTION public.pos_pay_commission(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  ws uuid := public.current_workspace();
  sid uuid := nullif(_p->>'salesman_id','')::uuid;
  amt numeric := round((_p->>'amount')::numeric, 2);
  d_from date := (_p->>'period_from')::date;
  d_to date := (_p->>'period_to')::date;
  d_pay date := coalesce(nullif(_p->>'pay_date','')::date, CURRENT_DATE);
  meth text := left(coalesce(nullif(trim(_p->>'method'),''), 'Cash'), 30);
  nt text := nullif(left(trim(coalesce(_p->>'note','')), 300), '');
  cref uuid := nullif(_p->>'client_ref','')::uuid;
  store uuid := nullif(_p->>'store_id','')::uuid;
  nm text; eid uuid; pid uuid;
BEGIN
  IF ws IS NULL OR NOT (public.pos_can('view_profit') AND public.pos_can('manage_expenses')) THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  IF cref IS NULL OR sid IS NULL OR amt IS NULL OR amt <= 0 OR amt > 1e9 OR d_from IS NULL OR d_to IS NULL OR d_from > d_to THEN RAISE EXCEPTION 'bad payout'; END IF;
  SELECT id INTO pid FROM public.pos_commission_payouts WHERE workspace_id = ws AND client_ref = cref;
  IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'duplicate', true); END IF;
  SELECT coalesce(nullif(trim(full_name), ''), 'User') INTO nm FROM public.profiles WHERE id = sid AND workspace_id = ws;
  IF nm IS NULL THEN RAISE EXCEPTION 'user not in workspace'; END IF;
  INSERT INTO public.expenses(workspace_id, category, amount, expense_date, method, description, client_ref, store_id, created_by)
  VALUES (ws, 'Salesman commission', amt, d_pay, meth, left('Commission — ' || nm || ' (' || d_from || ' to ' || d_to || ')' || coalesce(' · ' || nt, ''), 500), cref, store, auth.uid())
  RETURNING id INTO eid;
  INSERT INTO public.pos_commission_payouts(workspace_id, salesman_id, salesman_name, amount, period_from, period_to, pay_date, method, note, expense_id, client_ref, created_by)
  VALUES (ws, sid, nm, amt, d_from, d_to, d_pay, meth, nt, eid, cref, auth.uid()) RETURNING id INTO pid;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'pay_commission', 'pos_member', sid, jsonb_build_object('amount', amt, 'from', d_from, 'to', d_to, 'expense_id', eid), auth.uid());
  RETURN jsonb_build_object('id', pid, 'duplicate', false);
END $$;

CREATE OR REPLACE FUNCTION public.pos_commission_payouts_list(_from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('view_profit') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  -- A payment whose expense was cancelled or removed no longer counts as paid.
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('salesman_id', p.salesman_id, 'amount', p.amount, 'pay_date', p.pay_date, 'method', p.method) ORDER BY p.pay_date, p.created_at)
    FROM public.pos_commission_payouts p JOIN public.expenses e ON e.id = p.expense_id AND e.workspace_id = ws AND e.status = 'completed'
    WHERE p.workspace_id = ws AND p.period_to >= _from AND p.period_to <= _to
  ), '[]'::jsonb);
END $$;

REVOKE EXECUTE ON FUNCTION public.pos_pay_commission(jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pos_commission_payouts_list(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_pay_commission(jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_commission_payouts_list(date, date) TO authenticated, service_role;