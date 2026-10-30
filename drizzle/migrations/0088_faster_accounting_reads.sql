-- Same access rule, evaluated once per query instead of once per row (faster Accounting/Reports).
DROP POLICY IF EXISTS "acc lines read" ON public.acc_journal_lines;
CREATE POLICY "acc lines read" ON public.acc_journal_lines FOR SELECT TO authenticated
  USING (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('view_accounting'::text)));

DROP POLICY IF EXISTS "acc journals read" ON public.acc_journals;
CREATE POLICY "acc journals read" ON public.acc_journals FOR SELECT TO authenticated
  USING (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('view_accounting'::text)));

CREATE INDEX IF NOT EXISTS acc_lines_ws_id_idx ON public.acc_journal_lines (workspace_id, id);
