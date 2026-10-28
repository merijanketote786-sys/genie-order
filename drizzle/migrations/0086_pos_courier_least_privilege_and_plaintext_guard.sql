-- Shipments Phase C hardening.
-- 1) Least privilege: courier and shipment tables are written only by authorization-checked server
--    functions (service role). Browsers never query courier accounts or webhook payloads directly.
REVOKE ALL ON public.pos_courier_accounts FROM anon, authenticated;
REVOKE ALL ON public.pos_courier_events FROM anon, authenticated;
REVOKE ALL ON public.pos_shipments FROM anon;
REVOKE ALL ON public.pos_shipment_events FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.pos_shipments FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.pos_shipment_events FROM authenticated;
GRANT SELECT ON public.pos_shipments, public.pos_shipment_events TO authenticated;
GRANT ALL ON public.pos_courier_accounts, public.pos_courier_events, public.pos_shipments, public.pos_shipment_events TO service_role;

-- 2) Plaintext guard: secret-named fields may only sit in the plain account row while flagged for
--    securing (needs_migration) or after a failed, switched-off migration (error).
CREATE OR REPLACE FUNCTION public.pos_courier_has_plaintext(_c jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN _c IS NULL OR jsonb_typeof(_c) <> 'object' THEN false ELSE
    (_c ?| ARRAY['token','apiKey','apiPassword','webhookSecret','username','password'])
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(_c) k WHERE k LIKE 'header:%')
  END
$$;
REVOKE EXECUTE ON FUNCTION public.pos_courier_has_plaintext(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_courier_flag_plaintext() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF public.pos_courier_has_plaintext(NEW.credentials) AND NEW.credentials_status NOT IN ('needs_migration', 'error') THEN
    NEW.credentials_status := 'needs_migration';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.pos_courier_flag_plaintext() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS pos_courier_flag_plaintext ON public.pos_courier_accounts;
CREATE TRIGGER pos_courier_flag_plaintext BEFORE INSERT OR UPDATE ON public.pos_courier_accounts
  FOR EACH ROW EXECUTE FUNCTION public.pos_courier_flag_plaintext();

ALTER TABLE public.pos_courier_accounts DROP CONSTRAINT IF EXISTS pos_courier_accounts_no_plaintext_chk;
ALTER TABLE public.pos_courier_accounts ADD CONSTRAINT pos_courier_accounts_no_plaintext_chk
  CHECK (credentials_status IN ('needs_migration', 'error') OR NOT public.pos_courier_has_plaintext(credentials));

COMMENT ON TABLE public.pos_courier_accounts IS 'Courier accounts per firm. Server-only (service role). Secret values never stay here: plaintext secret fields are auto-flagged needs_migration and moved into pos_courier_secrets by the server.';