-- Shipments Phase C: encrypted courier credentials (server-only) + custom courier configuration.
CREATE TABLE public.pos_courier_secrets (
  account_id uuid PRIMARY KEY REFERENCES public.pos_courier_accounts(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  ciphertext text NOT NULL CHECK (ciphertext LIKE 'v1.%'),
  key_id text NOT NULL,
  field_names text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
REVOKE ALL ON public.pos_courier_secrets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.pos_courier_secrets TO service_role;
ALTER TABLE public.pos_courier_secrets ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.pos_courier_secrets IS 'AES-256-GCM encrypted courier credentials. Server-only: no client grants and no policies. Key lives in a server secret, never in the database.';

CREATE OR REPLACE FUNCTION public.pos_courier_secret_tenant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pos_courier_accounts WHERE id = NEW.account_id AND workspace_id = NEW.workspace_id) THEN
    RAISE EXCEPTION 'Courier account does not belong to this firm';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.pos_courier_secret_tenant() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER pos_courier_secret_tenant BEFORE INSERT OR UPDATE ON public.pos_courier_secrets
  FOR EACH ROW EXECUTE FUNCTION public.pos_courier_secret_tenant();

ALTER TABLE public.pos_courier_accounts
  ADD COLUMN IF NOT EXISTS config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS credentials_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS last_validated_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_test_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_test_result text;
ALTER TABLE public.pos_courier_accounts ADD CONSTRAINT pos_courier_accounts_cred_status_chk
  CHECK (credentials_status IN ('none','encrypted','needs_migration','error'));
ALTER TABLE public.pos_courier_accounts DROP CONSTRAINT IF EXISTS pos_courier_accounts_courier_check;
ALTER TABLE public.pos_courier_accounts ADD CONSTRAINT pos_courier_accounts_courier_check
  CHECK (courier IN ('postex','trax','leopards','manual','confirmflow','custom'));
COMMENT ON COLUMN public.pos_courier_accounts.credentials IS 'Non-secret courier settings only. Secret values live encrypted in pos_courier_secrets.';

-- Rows still holding plaintext secrets are flagged; the server encrypts and strips them.
UPDATE public.pos_courier_accounts SET credentials_status = 'needs_migration'
  WHERE credentials ?| ARRAY['token','apiKey','apiPassword','webhookSecret'];

-- Courier accounts are read and written only by authorization-checked server functions.
REVOKE SELECT ON public.pos_courier_accounts FROM authenticated;
