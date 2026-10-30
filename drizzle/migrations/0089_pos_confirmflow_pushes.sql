-- ConfirmFlow order push log (HB POS -> ConfirmFlow create-only Order API). Server-only.
CREATE TABLE public.pos_confirmflow_pushes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  account_id uuid REFERENCES public.pos_courier_accounts(id) ON DELETE SET NULL,
  sale_id uuid,
  shipment_id uuid REFERENCES public.pos_shipments(id) ON DELETE SET NULL,
  external_id text NOT NULL CHECK (char_length(external_id) BETWEEN 1 AND 128),
  order_number text,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending','created','duplicate','failed','retry','conflict')),
  http_status int,
  confirmflow_order_id bigint,
  confirmflow_status text,
  message text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempts int NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, external_id)
);
CREATE INDEX pos_confirmflow_pushes_sale ON public.pos_confirmflow_pushes(workspace_id, sale_id);
CREATE INDEX pos_confirmflow_pushes_ship ON public.pos_confirmflow_pushes(workspace_id, shipment_id);
REVOKE ALL ON public.pos_confirmflow_pushes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.pos_confirmflow_pushes TO service_role;
ALTER TABLE public.pos_confirmflow_pushes ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.pos_confirmflow_pushes IS 'One row per order pushed to ConfirmFlow (external_id is stable per invoice/shipment so retries stay idempotent). Server-only: written by permission-checked server functions.';

CREATE OR REPLACE FUNCTION public.pos_confirmflow_push_tenant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.sale_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.pos_sales WHERE id = NEW.sale_id AND workspace_id = NEW.workspace_id) THEN
    RAISE EXCEPTION 'Invoice does not belong to this firm';
  END IF;
  IF NEW.shipment_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.pos_shipments WHERE id = NEW.shipment_id AND workspace_id = NEW.workspace_id) THEN
    RAISE EXCEPTION 'Shipment does not belong to this firm';
  END IF;
  IF NEW.account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.pos_courier_accounts WHERE id = NEW.account_id AND workspace_id = NEW.workspace_id) THEN
    RAISE EXCEPTION 'Courier account does not belong to this firm';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.pos_confirmflow_push_tenant() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER pos_confirmflow_push_tenant BEFORE INSERT OR UPDATE ON public.pos_confirmflow_pushes
  FOR EACH ROW EXECUTE FUNCTION public.pos_confirmflow_push_tenant();