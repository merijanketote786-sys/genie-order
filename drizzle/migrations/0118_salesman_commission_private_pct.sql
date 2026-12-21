CREATE TABLE public.pos_sale_commission (
  sale_id uuid PRIMARY KEY REFERENCES public.pos_sales(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  pct numeric(5,2) NOT NULL
);
CREATE INDEX pos_sale_commission_ws_idx ON public.pos_sale_commission (workspace_id);
GRANT ALL ON public.pos_sale_commission TO service_role;
ALTER TABLE public.pos_sale_commission ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.pos_sale_commission IS 'Commission % saved with a bill. No client policies on purpose: written by the pos_sales trigger, read via pos_sale_commissions (see-profit only).';

INSERT INTO public.pos_sale_commission(sale_id, workspace_id, pct)
SELECT id, workspace_id, commission_pct FROM public.pos_sales WHERE commission_pct IS NOT NULL
ON CONFLICT (sale_id) DO NOTHING;
UPDATE public.pos_sales SET commission_pct = NULL WHERE commission_pct IS NOT NULL;
COMMENT ON COLUMN public.pos_sales.commission_pct IS 'DEPRECATED: replaced by pos_sale_commission.pct (kept empty so staff who can read bills cannot read percentages).';

CREATE OR REPLACE FUNCTION public.pos_sales_set_salesman()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE sid uuid; raw text; src record;
BEGIN
  -- Restores and other server-side loads keep whatever the row already carries.
  IF auth.uid() IS NULL OR NEW.salesman_id IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.doc_type = 'return' AND NEW.ref_sale_id IS NOT NULL THEN
    SELECT coalesce(s.salesman_id, s.created_by) AS sid, s.salesman_name INTO src
    FROM public.pos_sales s WHERE s.id = NEW.ref_sale_id AND s.workspace_id = NEW.workspace_id;
    IF FOUND AND src.sid IS NOT NULL THEN
      NEW.salesman_id := src.sid;
      NEW.salesman_name := coalesce(src.salesman_name, (SELECT nullif(trim(full_name), '') FROM public.profiles WHERE id = src.sid));
      RETURN NEW;
    END IF;
  END IF;
  raw := CASE WHEN jsonb_typeof(NEW.payload) = 'object' THEN NEW.payload->>'salesmanId' END;
  IF raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN sid := raw::uuid; END IF;
  IF sid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = sid AND p.workspace_id = NEW.workspace_id AND p.is_active) THEN sid := NULL; END IF;
  sid := coalesce(sid, NEW.created_by, auth.uid());
  NEW.salesman_id := sid;
  NEW.salesman_name := (SELECT nullif(trim(full_name), '') FROM public.profiles WHERE id = sid);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.pos_sales_keep_commission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE p numeric;
BEGIN
  IF auth.uid() IS NULL OR NEW.salesman_id IS NULL THEN RETURN NULL; END IF;
  IF NEW.doc_type = 'return' AND NEW.ref_sale_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.pos_sales s WHERE s.id = NEW.ref_sale_id AND s.workspace_id = NEW.workspace_id) THEN
    -- A return follows its bill, including "no percentage saved".
    SELECT c.pct INTO p FROM public.pos_sale_commission c WHERE c.sale_id = NEW.ref_sale_id AND c.workspace_id = NEW.workspace_id;
  ELSE
    SELECT nullif(c.pct, 0) INTO p FROM public.pos_salesman_commission c WHERE c.workspace_id = NEW.workspace_id AND c.user_id = NEW.salesman_id;
  END IF;
  IF p IS NOT NULL THEN
    INSERT INTO public.pos_sale_commission(sale_id, workspace_id, pct) VALUES (NEW.id, NEW.workspace_id, p) ON CONFLICT (sale_id) DO NOTHING;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS pos_sales_keep_commission ON public.pos_sales;
CREATE TRIGGER pos_sales_keep_commission AFTER INSERT ON public.pos_sales FOR EACH ROW EXECUTE FUNCTION public.pos_sales_keep_commission();

CREATE OR REPLACE FUNCTION public.pos_sale_commissions(_from timestamptz, _to timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('view_profit') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  RETURN coalesce((
    SELECT jsonb_object_agg(c.sale_id, c.pct)
    FROM public.pos_sale_commission c JOIN public.pos_sales s ON s.id = c.sale_id
    WHERE c.workspace_id = ws AND s.workspace_id = ws AND s.created_at >= _from AND s.created_at < _to
  ), '{}'::jsonb);
END $$;

REVOKE EXECUTE ON FUNCTION public.pos_sales_keep_commission() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_sale_commissions(timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_sale_commissions(timestamptz, timestamptz) TO authenticated, service_role;