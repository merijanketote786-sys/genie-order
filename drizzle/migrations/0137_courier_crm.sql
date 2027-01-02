-- 0137: Courier CRM (Shipments > Courier CRM).
-- Needs 0083-0089 (courier tables) and 0087 (courier_status). Only adds: new columns, one new table, three new functions,
-- two wider CHECK lists. No existing row, policy or function is removed. Safe to run more than once.
-- Shipments still never touch stock, sales or accounting: a courier payout is a record on the parcels only.

-- 1) Two more couriers with their own API: TCS and M&P.
ALTER TABLE public.pos_courier_accounts DROP CONSTRAINT IF EXISTS pos_courier_accounts_courier_check;
ALTER TABLE public.pos_courier_accounts ADD CONSTRAINT pos_courier_accounts_courier_check
  CHECK (courier IN ('postex','trax','leopards','tcs','mnp','manual','confirmflow','custom'));

-- 2) Follow-up, booking safety and payout columns on each parcel.
ALTER TABLE public.pos_shipments
  ADD COLUMN IF NOT EXISTS last_tracked_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS returned_at timestamptz,
  ADD COLUMN IF NOT EXISTS return_received_at timestamptz,
  ADD COLUMN IF NOT EXISTS return_note text,
  ADD COLUMN IF NOT EXISTS attempt_count int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS staff_note text,
  ADD COLUMN IF NOT EXISTS follow_up_on date,
  ADD COLUMN IF NOT EXISTS label_url text,
  ADD COLUMN IF NOT EXISTS booking_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS booking_uncertain boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS settlement_id uuid,
  ADD COLUMN IF NOT EXISTS cod_received numeric,
  ADD COLUMN IF NOT EXISTS courier_charge numeric,
  ADD COLUMN IF NOT EXISTS courier_tax numeric;

-- 3) One row per payout received from a courier.
CREATE TABLE IF NOT EXISTS public.pos_courier_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  account_id uuid REFERENCES public.pos_courier_accounts(id) ON DELETE SET NULL,
  courier text NOT NULL,
  client_ref uuid NOT NULL,
  reference text,
  received_on date NOT NULL,
  method text,
  note text,
  parcels int NOT NULL DEFAULT 0,
  cod_total numeric NOT NULL DEFAULT 0,
  charge_total numeric NOT NULL DEFAULT 0,
  tax_total numeric NOT NULL DEFAULT 0,
  net_expected numeric NOT NULL DEFAULT 0,
  net_received numeric NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, client_ref)
);
CREATE INDEX IF NOT EXISTS pos_courier_settlements_ws ON public.pos_courier_settlements(workspace_id, received_on DESC);
REVOKE ALL ON public.pos_courier_settlements FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.pos_courier_settlements TO service_role;
ALTER TABLE public.pos_courier_settlements ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.pos_courier_settlements IS 'COD payouts received from couriers. Server-only: written by pos_courier_settle / pos_courier_unsettle through permission-checked server functions. Never posts to accounting.';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pos_shipments_settlement_fk') THEN
    ALTER TABLE public.pos_shipments ADD CONSTRAINT pos_shipments_settlement_fk
      FOREIGN KEY (settlement_id) REFERENCES public.pos_courier_settlements(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS pos_shipments_settlement ON public.pos_shipments(settlement_id) WHERE settlement_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pos_shipments_track_due ON public.pos_shipments(last_tracked_at NULLS FIRST)
  WHERE tracking_number IS NOT NULL AND status NOT IN ('delivered','returned','cancelled');
CREATE INDEX IF NOT EXISTS pos_shipments_phone ON public.pos_shipments(workspace_id, consignee_phone);

-- 4) Delivered / returned times and the number of failed attempts are stamped by the database, whoever changes the status.
CREATE OR REPLACE FUNCTION public.pos_shipment_stamp() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF NEW.status = 'delivered' THEN NEW.delivered_at := COALESCE(NEW.delivered_at, now()); ELSE NEW.delivered_at := NULL; END IF;
  IF NEW.status = 'returned' THEN NEW.returned_at := COALESCE(NEW.returned_at, now());
  ELSE NEW.returned_at := NULL; NEW.return_received_at := NULL; END IF;
  IF NEW.status = 'attempted' THEN NEW.attempt_count := COALESCE(NEW.attempt_count, 0) + 1; END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.pos_shipment_stamp() FROM PUBLIC, anon, authenticated;
UPDATE public.pos_shipments SET delivered_at = updated_at WHERE status = 'delivered' AND delivered_at IS NULL;
UPDATE public.pos_shipments SET returned_at = updated_at WHERE status = 'returned' AND returned_at IS NULL;
DROP TRIGGER IF EXISTS pos_shipment_stamp ON public.pos_shipments;
CREATE TRIGGER pos_shipment_stamp BEFORE INSERT OR UPDATE OF status ON public.pos_shipments
  FOR EACH ROW EXECUTE FUNCTION public.pos_shipment_stamp();

-- 5) Saves one payout and marks its parcels, all or nothing. The same _client_ref saved twice returns the first payout.
CREATE OR REPLACE FUNCTION public.pos_courier_settle(
  _ws uuid, _user uuid, _client_ref uuid, _account uuid, _reference text, _received_on date, _method text, _note text, _net_received numeric, _lines jsonb
) RETURNS uuid LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  sid uuid; cour text; n int; found_n int; bad text; c numeric; f numeric; t numeric;
BEGIN
  SELECT id INTO sid FROM public.pos_courier_settlements WHERE workspace_id = _ws AND client_ref = _client_ref;
  IF sid IS NOT NULL THEN RETURN sid; END IF;
  SELECT courier INTO cour FROM public.pos_courier_accounts WHERE id = _account AND workspace_id = _ws;
  IF cour IS NULL THEN RAISE EXCEPTION 'Courier account not found'; END IF;
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) = 0 THEN RAISE EXCEPTION 'Choose at least one parcel'; END IF;
  SELECT count(*), count(DISTINCT x->>'id') INTO n, found_n FROM jsonb_array_elements(_lines) x;
  IF n <> found_n THEN RAISE EXCEPTION 'The same parcel is listed twice'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_lines) x WHERE COALESCE((x->>'cod')::numeric, -1) < 0 OR COALESCE((x->>'charge')::numeric, -1) < 0 OR COALESCE((x->>'tax')::numeric, -1) < 0) THEN
    RAISE EXCEPTION 'Amounts cannot be negative';
  END IF;
  -- Lock in id order, so two payouts saved together cannot block each other or both take one parcel.
  PERFORM 1 FROM public.pos_shipments s WHERE s.workspace_id = _ws AND s.id IN (SELECT (x->>'id')::uuid FROM jsonb_array_elements(_lines) x) ORDER BY s.id FOR UPDATE;
  SELECT id INTO sid FROM public.pos_courier_settlements WHERE workspace_id = _ws AND client_ref = _client_ref;
  IF sid IS NOT NULL THEN RETURN sid; END IF;
  SELECT count(*) INTO found_n FROM public.pos_shipments s WHERE s.workspace_id = _ws AND s.account_id = _account AND s.id IN (SELECT (x->>'id')::uuid FROM jsonb_array_elements(_lines) x);
  IF found_n <> n THEN RAISE EXCEPTION 'Some parcels do not belong to this courier account'; END IF;
  SELECT string_agg(COALESCE(s.tracking_number, s.doc_number), ', ') INTO bad FROM public.pos_shipments s
    WHERE s.workspace_id = _ws AND s.settlement_id IS NOT NULL AND s.id IN (SELECT (x->>'id')::uuid FROM jsonb_array_elements(_lines) x);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'Already in another payout: %', left(bad, 200); END IF;
  SELECT sum((x->>'cod')::numeric), sum((x->>'charge')::numeric), sum((x->>'tax')::numeric) INTO c, f, t FROM jsonb_array_elements(_lines) x;
  INSERT INTO public.pos_courier_settlements(workspace_id, account_id, courier, client_ref, reference, received_on, method, note, parcels, cod_total, charge_total, tax_total, net_expected, net_received, created_by)
    VALUES (_ws, _account, cour, _client_ref, NULLIF(btrim(_reference), ''), _received_on, NULLIF(btrim(_method), ''), NULLIF(btrim(_note), ''), n, c, f, t, c - f - t, COALESCE(_net_received, c - f - t), _user)
    RETURNING id INTO sid;
  UPDATE public.pos_shipments s SET settlement_id = sid, cod_received = (x->>'cod')::numeric, courier_charge = (x->>'charge')::numeric, courier_tax = (x->>'tax')::numeric, updated_at = now()
    FROM jsonb_array_elements(_lines) x WHERE s.id = (x->>'id')::uuid AND s.workspace_id = _ws;
  RETURN sid;
END $$;

-- 6) Removes a payout entered by mistake; its parcels become "money not received" again.
CREATE OR REPLACE FUNCTION public.pos_courier_unsettle(_ws uuid, _id uuid) RETURNS int
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE n int;
BEGIN
  PERFORM 1 FROM public.pos_courier_settlements WHERE id = _id AND workspace_id = _ws FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payout not found'; END IF;
  UPDATE public.pos_shipments SET settlement_id = NULL, cod_received = NULL, courier_charge = NULL, courier_tax = NULL, updated_at = now()
    WHERE settlement_id = _id AND workspace_id = _ws;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.pos_courier_settlements WHERE id = _id AND workspace_id = _ws;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION public.pos_courier_settle(uuid, uuid, uuid, uuid, text, date, text, text, numeric, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_courier_unsettle(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_courier_settle(uuid, uuid, uuid, uuid, text, date, text, text, numeric, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.pos_courier_unsettle(uuid, uuid) TO service_role;

-- 7) ConfirmFlow orders can show the courier and tracking number that its webhook sends.
ALTER TABLE public.pos_confirmflow_pushes
  ADD COLUMN IF NOT EXISTS tracking_number text,
  ADD COLUMN IF NOT EXISTS courier_name text;
CREATE INDEX IF NOT EXISTS pos_confirmflow_pushes_recent ON public.pos_confirmflow_pushes(workspace_id, created_at DESC);

-- 8) The automatic Google Drive backup also keeps the payouts (function from 0135, patched in place).
DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'pos_backup_json' LIMIT 1;
  IF def IS NOT NULL AND position('pos_courier_settlements' in def) = 0 AND position('''pos_shipments'',' in def) > 0 THEN
    EXECUTE replace(def, '''pos_fixed_assets'',''pos_shipments'',', '''pos_fixed_assets'',''pos_shipments'',''pos_courier_settlements'',');
  END IF;
END $$;
