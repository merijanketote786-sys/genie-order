-- Shipments Phase B: invoice link, duplicate guards, tracking events, job tables, webhook de-duplication.
ALTER TABLE public.pos_shipments
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'invoice',
  ADD COLUMN IF NOT EXISTS idempotency_key uuid,
  ADD COLUMN IF NOT EXISTS additional_parcel boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS consignment_number text,
  ADD COLUMN IF NOT EXISTS tracking_url text,
  ADD COLUMN IF NOT EXISTS postal_code text,
  ADD COLUMN IF NOT EXISTS length_cm numeric,
  ADD COLUMN IF NOT EXISTS width_cm numeric,
  ADD COLUMN IF NOT EXISTS height_cm numeric,
  ADD COLUMN IF NOT EXISTS shipping_charges numeric NOT NULL DEFAULT 0;

ALTER TABLE public.pos_shipments ADD CONSTRAINT pos_shipments_source_chk CHECK (source IN ('invoice','manual'));
ALTER TABLE public.pos_shipments ADD CONSTRAINT pos_shipments_sale_fk FOREIGN KEY (sale_id) REFERENCES public.pos_sales(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS pos_shipments_idem_uq ON public.pos_shipments(workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pos_shipments_one_active_per_sale ON public.pos_shipments(workspace_id, sale_id)
  WHERE sale_id IS NOT NULL AND NOT additional_parcel AND status NOT IN ('cancelled','returned');
CREATE INDEX IF NOT EXISTS pos_shipments_sale ON public.pos_shipments(sale_id);
CREATE INDEX IF NOT EXISTS pos_shipments_cn ON public.pos_shipments(workspace_id, consignment_number);

-- A shipment's invoice and courier account must belong to the same firm as the shipment.
CREATE OR REPLACE FUNCTION public.pos_shipment_tenant_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.sale_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.pos_sales WHERE id = NEW.sale_id AND workspace_id = NEW.workspace_id) THEN
    RAISE EXCEPTION 'Invoice does not belong to this firm';
  END IF;
  IF NEW.account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.pos_courier_accounts WHERE id = NEW.account_id AND workspace_id = NEW.workspace_id) THEN
    RAISE EXCEPTION 'Courier account does not belong to this firm';
  END IF;
  IF NEW.sale_id IS NULL THEN NEW.source := 'manual'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pos_shipment_tenant_check ON public.pos_shipments;
CREATE TRIGGER pos_shipment_tenant_check BEFORE INSERT OR UPDATE OF sale_id, account_id, workspace_id ON public.pos_shipments
  FOR EACH ROW EXECUTE FUNCTION public.pos_shipment_tenant_check();

-- Tracking / activity events (append-only).
CREATE TABLE IF NOT EXISTS public.pos_shipment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  shipment_id uuid NOT NULL REFERENCES public.pos_shipments(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'status',
  status text,
  note text,
  actor text,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pos_shipment_events_s ON public.pos_shipment_events(shipment_id, created_at);
GRANT SELECT ON public.pos_shipment_events TO authenticated;
GRANT ALL ON public.pos_shipment_events TO service_role;
ALTER TABLE public.pos_shipment_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY shipment_events_read ON public.pos_shipment_events FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace() AND public.pos_can('view_pos'));

CREATE OR REPLACE FUNCTION public.pos_shipment_event_tenant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pos_shipments WHERE id = NEW.shipment_id AND workspace_id = NEW.workspace_id) THEN
    RAISE EXCEPTION 'Shipment does not belong to this firm';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pos_shipment_event_tenant BEFORE INSERT ON public.pos_shipment_events
  FOR EACH ROW EXECUTE FUNCTION public.pos_shipment_event_tenant();

-- Background jobs for bulk actions (used from Phase D).
CREATE TABLE IF NOT EXISTS public.pos_shipment_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('book','track','label','cancel','export')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  total int NOT NULL DEFAULT 0,
  succeeded int NOT NULL DEFAULT 0,
  failed int NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS pos_shipment_jobs_ws ON public.pos_shipment_jobs(workspace_id, created_at DESC);
CREATE TABLE IF NOT EXISTS public.pos_shipment_job_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.pos_shipment_jobs(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  shipment_id uuid NOT NULL REFERENCES public.pos_shipments(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','uncertain','skipped')),
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  last_error text,
  result jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, shipment_id)
);
GRANT SELECT ON public.pos_shipment_jobs, public.pos_shipment_job_items TO authenticated;
GRANT ALL ON public.pos_shipment_jobs, public.pos_shipment_job_items TO service_role;
ALTER TABLE public.pos_shipment_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_shipment_job_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY shipment_jobs_read ON public.pos_shipment_jobs FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace() AND public.pos_can('view_pos'));
CREATE POLICY shipment_job_items_read ON public.pos_shipment_job_items FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace() AND public.pos_can('view_pos'));

-- Webhook de-duplication.
ALTER TABLE public.pos_courier_events ADD COLUMN IF NOT EXISTS dedupe_key text;
CREATE UNIQUE INDEX IF NOT EXISTS pos_courier_events_dedupe ON public.pos_courier_events(source, dedupe_key) WHERE dedupe_key IS NOT NULL;
