-- =====================================================================
-- HB POS - complete database structure (tables, rules, functions)
-- Snapshot of every database change up to 0120_salesman_commission_switch_custom_pct.
-- Run ONCE on a NEW, EMPTY Supabase project: SQL Editor -> New query -> paste -> Run.
-- It creates structure only. Business data and user logins are moved separately.
-- Database changes made after this snapshot are separate files in drizzle/migrations
-- with a higher number; run those after this file, in number order.
-- =====================================================================
-- The whole file runs as one block that first removes the hidden carriage-return characters
-- Windows adds when text is copied and pasted, so it runs the same from any computer.
-- Either everything is created or, on an error, nothing is.
DO $hbpos_run$
BEGIN
  EXECUTE replace($hbpos_schema_file$

-- >>> FILE: supabase/migrations/20260913193151_70348bac-c34a-4e21-a168-5f4272e3a372.sql <<<
CREATE TABLE public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  normalized_name text NOT NULL UNIQUE,
  unit text NOT NULL CHECK (unit IN ('kg','piece')),
  sale_price numeric(12,2) NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
  p100_staff_price numeric(12,2),
  stock numeric(12,3) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.products TO anon;
GRANT SELECT ON public.products TO authenticated;
GRANT ALL ON public.products TO service_role;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public can read active products" ON public.products FOR SELECT USING (is_active = true);

CREATE TABLE public.sync_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  synced_at timestamptz NOT NULL DEFAULT now(),
  total_rows integer NOT NULL DEFAULT 0,
  updated_count integer NOT NULL DEFAULT 0,
  inserted_count integer NOT NULL DEFAULT 0,
  skipped_count integer NOT NULL DEFAULT 0,
  error_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'success',
  error_details jsonb
);
GRANT SELECT ON public.sync_logs TO anon;
GRANT SELECT ON public.sync_logs TO authenticated;
GRANT ALL ON public.sync_logs TO service_role;
ALTER TABLE public.sync_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public can read sync logs" ON public.sync_logs FOR SELECT USING (true);

CREATE OR REPLACE FUNCTION public.products_apply_pricing()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $fn$
DECLARE v numeric;
BEGIN
  NEW.updated_at = now();
  IF NEW.unit = 'kg' THEN
    v := round(NEW.sale_price * 1.15 / 10);
    IF v < 150 THEN v := 280; END IF;
    NEW.p100_staff_price := v;
  ELSE
    NEW.p100_staff_price := NULL;
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER products_pricing
BEFORE INSERT OR UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION public.products_apply_pricing();

CREATE INDEX products_normalized_name_idx ON public.products (normalized_name);

-- >>> FILE: supabase/migrations/20260913220758_90650114-1571-4cad-b364-49c9d33f8ee6.sql <<<
DROP POLICY IF EXISTS "Public can read active products" ON public.products;
DROP POLICY IF EXISTS "Public can read sync logs" ON public.sync_logs;

REVOKE ALL ON public.products FROM anon;
REVOKE ALL ON public.products FROM authenticated;
REVOKE ALL ON public.sync_logs FROM anon;
REVOKE ALL ON public.sync_logs FROM authenticated;

GRANT ALL ON public.products TO service_role;
GRANT ALL ON public.sync_logs TO service_role;

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_logs ENABLE ROW LEVEL SECURITY;

-- >>> FILE: supabase/migrations/20260914110905_b3891c55-4dab-4f4f-a3fc-a3f98e94b4b6.sql <<<
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_unit_check;
ALTER TABLE public.products ADD CONSTRAINT products_unit_check CHECK (unit = ANY (ARRAY['kg'::text, 'piece'::text, 'litre'::text, 'grammes'::text, 'pcs'::text, 'bottles'::text, 'bundles'::text]));

CREATE OR REPLACE FUNCTION public.products_apply_pricing()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE v numeric;
BEGIN
  NEW.updated_at = now();
  IF NEW.unit = 'kg' OR NEW.unit = 'litre' THEN
    v := round(NEW.sale_price * 1.15 / 10);
    IF v < 150 THEN v := 280; END IF;
    NEW.p100_staff_price := v;
  ELSIF NEW.unit = 'grammes' THEN
    NEW.p100_staff_price := NEW.sale_price;
  ELSE
    NEW.p100_staff_price := NULL;
  END IF;
  RETURN NEW;
END;
$function$;

-- Ensure trigger exists (idempotent)
DROP TRIGGER IF EXISTS products_pricing ON public.products;
CREATE TRIGGER products_pricing
BEFORE INSERT OR UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION public.products_apply_pricing();

-- >>> FILE: supabase/migrations/20260914123245_6189639a-5228-463b-96fa-7d24e041c7f2.sql <<<
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS p250_staff_price numeric,
  ADD COLUMN IF NOT EXISTS p500_staff_price numeric;

CREATE OR REPLACE FUNCTION public.products_apply_pricing()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_unit text := lower(coalesce(NEW.unit, ''));
  v100 numeric;
  v250 numeric;
  v500 numeric;
BEGIN
  IF v_unit IN ('kg', 'litre') THEN
    v100 := round(NEW.sale_price * 1.15 / 10);
    v250 := round(NEW.sale_price * 1.08 / 4);
    v500 := round(NEW.sale_price * 1.05 / 2);
    IF v100 < 150 THEN v100 := 280; END IF;
    IF v250 < 150 THEN v250 := 280; END IF;
    IF v500 < 150 THEN v500 := 280; END IF;
    NEW.p100_staff_price := v100;
    NEW.p250_staff_price := v250;
    NEW.p500_staff_price := v500;
  ELSIF v_unit = 'grammes' THEN
    NEW.p100_staff_price := NEW.sale_price;
    NEW.p250_staff_price := NEW.sale_price;
    NEW.p500_staff_price := NEW.sale_price;
  ELSE
    NEW.p100_staff_price := NULL;
    NEW.p250_staff_price := NULL;
    NEW.p500_staff_price := NULL;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- >>> FILE: supabase/migrations/20260915144416_a8e70207-4c93-47b8-be16-ad86465f1c22.sql <<<
CREATE OR REPLACE FUNCTION public.products_apply_pricing()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_unit text := lower(coalesce(NEW.unit, ''));
  v100 numeric;
  v250 numeric;
  v500 numeric;
BEGIN
  IF v_unit IN ('kg', 'litre') THEN
    v100 := round(NEW.sale_price * 1.15 / 10);
    v250 := round(NEW.sale_price * 1.08 / 4);
    v500 := round(NEW.sale_price * 1.05 / 2);
    IF v100 < 150 THEN v100 := round(v100 * 1.85); END IF;
    IF v250 < 150 THEN v250 := 280; END IF;
    IF v500 < 150 THEN v500 := 280; END IF;
    NEW.p100_staff_price := v100;
    NEW.p250_staff_price := v250;
    NEW.p500_staff_price := v500;
  ELSIF v_unit = 'grammes' THEN
    NEW.p100_staff_price := NEW.sale_price;
    NEW.p250_staff_price := NEW.sale_price;
    NEW.p500_staff_price := NEW.sale_price;
  ELSE
    NEW.p100_staff_price := NULL;
    NEW.p250_staff_price := NULL;
    NEW.p500_staff_price := NULL;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

UPDATE public.products SET updated_at = now();

-- >>> FILE: supabase/migrations/20260915150302_9254e718-75bf-4a78-970e-0c8f2515b799.sql <<<
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS custom_sale_price numeric,
  ADD COLUMN IF NOT EXISTS custom_p100_price numeric,
  ADD COLUMN IF NOT EXISTS custom_p250_price numeric,
  ADD COLUMN IF NOT EXISTS custom_p500_price numeric;

CREATE OR REPLACE FUNCTION public.products_apply_pricing()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v100 numeric;
  v250 numeric;
  v500 numeric;
  u text;
BEGIN
  u := lower(coalesce(NEW.unit, ''));

  IF u IN ('kg', 'kilograms', 'litre', 'litres', 'liter', 'ltr') THEN
    v100 := round(NEW.sale_price * 1.15 / 10);
    v250 := round(NEW.sale_price * 1.08 / 4);
    v500 := round(NEW.sale_price * 1.05 / 2);

    IF v100 < 150 THEN
      v100 := round(v100 * 1.85);
    END IF;
    IF v250 < 150 THEN
      v250 := 280;
    END IF;
    IF v500 < 150 THEN
      v500 := 280;
    END IF;

    NEW.p100_staff_price := v100;
    NEW.p250_staff_price := v250;
    NEW.p500_staff_price := v500;
  ELSIF u IN ('grammes', 'gram', 'grams') THEN
    NEW.p100_staff_price := NEW.sale_price;
    NEW.p250_staff_price := NEW.sale_price;
    NEW.p500_staff_price := NEW.sale_price;
  ELSE
    NEW.p100_staff_price := NULL;
    NEW.p250_staff_price := NULL;
    NEW.p500_staff_price := NULL;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- >>> FILE: supabase/migrations/20260915214806_4caddd0a-98ba-40d9-9845-9445ea523afe.sql <<<
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text,
  role text NOT NULL DEFAULT 'staff',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile" ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', ''))
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- >>> FILE: supabase/migrations/20260915214825_7f79e2dd-c34c-434f-95b8-b5b4e9063ebb.sql <<<
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- >>> FILE: supabase/migrations/20260915220603_1fb096e9-63af-4fd7-8698-4e7dd2b0a303.sql <<<
-- 1. roles enum + table
DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM ('admin', 'staff');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);

GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role
  )
$$;

REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;

DROP POLICY IF EXISTS "Users can view own roles" ON public.user_roles;
CREATE POLICY "Users can view own roles"
ON public.user_roles FOR SELECT TO authenticated
USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admins manage roles" ON public.user_roles;
CREATE POLICY "Admins manage roles"
ON public.user_roles FOR ALL TO authenticated
USING (public.has_role(auth.uid(), 'admin'))
WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- 2. profiles: active flag + admin policies
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
CREATE POLICY "Admins can view all profiles"
ON public.profiles FOR SELECT TO authenticated
USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admins can update all profiles" ON public.profiles;
CREATE POLICY "Admins can update all profiles"
ON public.profiles FOR UPDATE TO authenticated
USING (public.has_role(auth.uid(), 'admin'))
WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- prevent self privilege escalation through the self-update policy
CREATE OR REPLACE FUNCTION public.profiles_guard_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_role(auth.uid(), 'admin') THEN
    NEW.role := OLD.role;
    NEW.is_active := OLD.is_active;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_guard_privileged ON public.profiles;
CREATE TRIGGER profiles_guard_privileged
BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.profiles_guard_privileged_columns();

-- 3. auto-grant admin to the owner email once verified
CREATE OR REPLACE FUNCTION public.grant_admin_for_owner_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.email_confirmed_at IS NOT NULL
     AND lower(NEW.email) = 'hhtraders008@gmail.com' THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'admin')
    ON CONFLICT (user_id, role) DO NOTHING;

    UPDATE public.profiles SET role = 'admin' WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_grant_owner_admin ON auth.users;
CREATE TRIGGER on_auth_user_created_grant_owner_admin
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.grant_admin_for_owner_email();

DROP TRIGGER IF EXISTS on_auth_user_confirmed_grant_owner_admin ON auth.users;
CREATE TRIGGER on_auth_user_confirmed_grant_owner_admin
AFTER UPDATE OF email_confirmed_at ON auth.users
FOR EACH ROW
WHEN (OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL)
EXECUTE FUNCTION public.grant_admin_for_owner_email();

-- backfill: existing verified owner account
INSERT INTO public.user_roles (user_id, role)
SELECT id, 'admin' FROM auth.users
WHERE lower(email) = 'hhtraders008@gmail.com' AND email_confirmed_at IS NOT NULL
ON CONFLICT (user_id, role) DO NOTHING;

-- everyone else gets an explicit staff role row
INSERT INTO public.user_roles (user_id, role)
SELECT id, 'staff' FROM auth.users
ON CONFLICT (user_id, role) DO NOTHING;

-- default staff role for every new signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', ''))
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'staff')
  ON CONFLICT (user_id, role) DO NOTHING;

  RETURN NEW;
END;
$$;

-- >>> FILE: supabase/migrations/20260915220635_8d74620b-ac0d-4bcd-89c3-3a5d346f93d0.sql <<<
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.grant_admin_for_owner_email() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.profiles_guard_privileged_columns() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;

-- >>> FILE: supabase/migrations/20260915222740_f0cca1cf-bfae-4398-a54e-6868228ab827.sql <<<
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.grant_admin_for_owner_email() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.profiles_guard_privileged_columns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.products_apply_pricing() FROM PUBLIC, anon, authenticated;

-- >>> FILE: supabase/migrations/20260915231557_8d911062-d1ad-4989-968b-f18061521571.sql <<<
-- Har user sirf apna role parh sakta hai (taake INVOKER function RLS ke saath kaam kare)
CREATE POLICY "Users can read their own roles"
ON public.user_roles
FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

-- has_role ko SECURITY INVOKER mein convert kiya — ab ye caller ke privileges se chalta hai
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles
    WHERE user_id = _user_id
      AND role = _role
  )
$$;

-- >>> FILE: supabase/migrations/20260915233101_f719f060-a9f1-441e-81b7-da6d2913efcb.sql <<<
CREATE TABLE public.order_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE,
  template_text text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_templates TO authenticated;
GRANT ALL ON public.order_templates TO service_role;

ALTER TABLE public.order_templates ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own order template"
ON public.order_templates
FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

CREATE POLICY "Users can create own order template"
ON public.order_templates
FOR INSERT
TO authenticated
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own order template"
ON public.order_templates
FOR UPDATE
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own order template"
ON public.order_templates
FOR DELETE
TO authenticated
USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.order_templates_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER order_templates_updated_at
BEFORE UPDATE ON public.order_templates
FOR EACH ROW
EXECUTE FUNCTION public.order_templates_set_updated_at();

-- >>> FILE: supabase/migrations/20260915235601_875fb0ff-8550-4773-8512-081709cb3646.sql <<<
CREATE TABLE public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL UNIQUE,
  name text,
  city text,
  address text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.customers TO authenticated;
GRANT ALL ON public.customers TO service_role;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Active users can view customers" ON public.customers
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "Active users can add customers" ON public.customers
  FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Active users can update customers" ON public.customers
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Admins can delete customers" ON public.customers
  FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number text,
  customer_name text,
  phone text,
  city text,
  address text,
  product text,
  qty text,
  product_total numeric,
  delivery text,
  advance text,
  status text,
  order_text text NOT NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX orders_created_at_idx ON public.orders (created_at DESC);
CREATE INDEX orders_phone_idx ON public.orders (phone);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.orders TO authenticated;
GRANT ALL ON public.orders TO service_role;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Active users can view orders" ON public.orders
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "Active users can add orders" ON public.orders
  FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Active users can update orders" ON public.orders
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Admins can delete orders" ON public.orders
  FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE SEQUENCE IF NOT EXISTS public.invoice_seq;

CREATE TABLE public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number text NOT NULL UNIQUE,
  customer_name text,
  phone text,
  total numeric,
  payment_status text NOT NULL DEFAULT 'unpaid',
  paid_at timestamptz,
  invoice_text text NOT NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX invoices_created_at_idx ON public.invoices (created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoices TO authenticated;
GRANT ALL ON public.invoices TO service_role;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Active users can view invoices" ON public.invoices
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "Active users can add invoices" ON public.invoices
  FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Active users can update invoices" ON public.invoices
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Admins can delete invoices" ON public.invoices
  FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER customers_updated_at BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER orders_updated_at BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER invoices_updated_at BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.next_invoice_number()
RETURNS text
LANGUAGE sql
VOLATILE
SET search_path = public
AS $$
  SELECT 'INV-' || to_char(now(), 'YYMM') || '-' || lpad(nextval('public.invoice_seq')::text, 4, '0');
$$;

REVOKE ALL ON FUNCTION public.next_invoice_number() FROM public;
GRANT EXECUTE ON FUNCTION public.next_invoice_number() TO service_role;
GRANT USAGE ON SEQUENCE public.invoice_seq TO service_role;

-- >>> FILE: supabase/migrations/20260916004238_9f53916b-cc2f-495d-9d69-9d8c6aaa546c.sql <<<
CREATE OR REPLACE FUNCTION public.is_active_team_member(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = _user_id
      AND p.is_active
  ) AND EXISTS (
    SELECT 1
    FROM public.user_roles r
    WHERE r.user_id = _user_id
      AND r.role IN ('admin','staff')
  )
$$;

DROP POLICY IF EXISTS "Active users can view customers" ON public.customers;
DROP POLICY IF EXISTS "Active users can add customers" ON public.customers;
DROP POLICY IF EXISTS "Active users can update customers" ON public.customers;
CREATE POLICY "Active team can view customers" ON public.customers FOR SELECT TO authenticated USING (public.is_active_team_member(auth.uid()));
CREATE POLICY "Active team can add customers" ON public.customers FOR INSERT TO authenticated WITH CHECK (public.is_active_team_member(auth.uid()));
CREATE POLICY "Active team can update customers" ON public.customers FOR UPDATE TO authenticated USING (public.is_active_team_member(auth.uid())) WITH CHECK (public.is_active_team_member(auth.uid()));

DROP POLICY IF EXISTS "Active users can view orders" ON public.orders;
DROP POLICY IF EXISTS "Active users can add orders" ON public.orders;
DROP POLICY IF EXISTS "Active users can update orders" ON public.orders;
CREATE POLICY "Active team can view orders" ON public.orders FOR SELECT TO authenticated USING (public.is_active_team_member(auth.uid()));
CREATE POLICY "Active team can add orders" ON public.orders FOR INSERT TO authenticated WITH CHECK (public.is_active_team_member(auth.uid()));
CREATE POLICY "Active team can update orders" ON public.orders FOR UPDATE TO authenticated USING (public.is_active_team_member(auth.uid())) WITH CHECK (public.is_active_team_member(auth.uid()));

DROP POLICY IF EXISTS "Active users can view invoices" ON public.invoices;
DROP POLICY IF EXISTS "Active users can add invoices" ON public.invoices;
DROP POLICY IF EXISTS "Active users can update invoices" ON public.invoices;
CREATE POLICY "Active team can view invoices" ON public.invoices FOR SELECT TO authenticated USING (public.is_active_team_member(auth.uid()));
CREATE POLICY "Active team can add invoices" ON public.invoices FOR INSERT TO authenticated WITH CHECK (public.is_active_team_member(auth.uid()));
CREATE POLICY "Active team can update invoices" ON public.invoices FOR UPDATE TO authenticated USING (public.is_active_team_member(auth.uid())) WITH CHECK (public.is_active_team_member(auth.uid()));

-- >>> FILE: supabase/migrations/20260916010640_c202483a-8785-4826-9f26-d7b11fae1225.sql <<<
-- 1) profiles.workspace_id
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS workspace_id uuid;
UPDATE public.profiles SET workspace_id = id WHERE workspace_id IS NULL;

-- HB owner workspace
DO $$
DECLARE hb uuid;
BEGIN
  SELECT id INTO hb FROM auth.users WHERE lower(email) = 'hhtraders008@gmail.com' LIMIT 1;
  IF hb IS NOT NULL THEN
    UPDATE public.profiles SET workspace_id = hb WHERE id = hb;
    UPDATE public.profiles p SET workspace_id = hb
      FROM auth.users u
      WHERE u.id = p.id AND lower(u.email) = 'merijanketote786@gmail.com';
  END IF;
END $$;

ALTER TABLE public.profiles ALTER COLUMN workspace_id SET NOT NULL;

-- 2) products.workspace_id
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS workspace_id uuid;
UPDATE public.products SET workspace_id = COALESCE(
  (SELECT id FROM auth.users WHERE lower(email) = 'hhtraders008@gmail.com' LIMIT 1),
  '00000000-0000-0000-0000-000000000000'::uuid
) WHERE workspace_id IS NULL;
ALTER TABLE public.products ALTER COLUMN workspace_id SET NOT NULL;

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_normalized_name_key;
DROP INDEX IF EXISTS products_normalized_name_key;
DROP INDEX IF EXISTS products_normalized_name_idx;
CREATE UNIQUE INDEX IF NOT EXISTS products_workspace_normalized_key
  ON public.products (workspace_id, normalized_name);

-- 3) sync_logs.workspace_id
ALTER TABLE public.sync_logs ADD COLUMN IF NOT EXISTS workspace_id uuid;
UPDATE public.sync_logs SET workspace_id = (
  SELECT id FROM auth.users WHERE lower(email) = 'hhtraders008@gmail.com' LIMIT 1
) WHERE workspace_id IS NULL;
CREATE INDEX IF NOT EXISTS sync_logs_workspace_idx ON public.sync_logs (workspace_id, synced_at DESC);

-- 4) helper
CREATE OR REPLACE FUNCTION public.current_workspace(_user_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT workspace_id FROM public.profiles WHERE id = _user_id), _user_id);
$$;

-- 5) new users get their own workspace
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, workspace_id)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', ''),
    CASE WHEN lower(NEW.email) = 'merijanketote786@gmail.com'
      THEN COALESCE((SELECT id FROM auth.users WHERE lower(email) = 'hhtraders008@gmail.com' LIMIT 1), NEW.id)
      ELSE NEW.id END
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'staff')
  ON CONFLICT (user_id, role) DO NOTHING;

  RETURN NEW;
END;
$$;

-- >>> FILE: supabase/migrations/20260916011820_bad918af-fb75-4f8d-952a-4cfff74797b6.sql <<<
-- 1) current_workspace(): SECURITY DEFINER -> SECURITY INVOKER, callable by signed-in users only
CREATE OR REPLACE FUNCTION public.current_workspace()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT p.workspace_id FROM public.profiles p WHERE p.id = auth.uid()
$$;

REVOKE ALL ON FUNCTION public.current_workspace() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_workspace() TO authenticated, service_role;

-- 2) workspace columns on business tables
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS workspace_id uuid;
ALTER TABLE public.orders    ADD COLUMN IF NOT EXISTS workspace_id uuid;
ALTER TABLE public.invoices  ADD COLUMN IF NOT EXISTS workspace_id uuid;

UPDATE public.customers c
SET workspace_id = COALESCE(
  (SELECT p.workspace_id FROM public.profiles p WHERE p.id = c.created_by),
  (SELECT p.workspace_id FROM public.profiles p ORDER BY p.created_at LIMIT 1)
)
WHERE c.workspace_id IS NULL;

UPDATE public.orders o
SET workspace_id = COALESCE(
  (SELECT p.workspace_id FROM public.profiles p WHERE p.id = o.created_by),
  (SELECT p.workspace_id FROM public.profiles p ORDER BY p.created_at LIMIT 1)
)
WHERE o.workspace_id IS NULL;

UPDATE public.invoices i
SET workspace_id = COALESCE(
  (SELECT p.workspace_id FROM public.profiles p WHERE p.id = i.created_by),
  (SELECT p.workspace_id FROM public.profiles p ORDER BY p.created_at LIMIT 1)
)
WHERE i.workspace_id IS NULL;

ALTER TABLE public.customers ALTER COLUMN workspace_id SET DEFAULT public.current_workspace();
ALTER TABLE public.orders    ALTER COLUMN workspace_id SET DEFAULT public.current_workspace();
ALTER TABLE public.invoices  ALTER COLUMN workspace_id SET DEFAULT public.current_workspace();

ALTER TABLE public.customers ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.orders    ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.invoices  ALTER COLUMN workspace_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS customers_workspace_idx ON public.customers (workspace_id);
CREATE INDEX IF NOT EXISTS orders_workspace_idx ON public.orders (workspace_id);
CREATE INDEX IF NOT EXISTS invoices_workspace_idx ON public.invoices (workspace_id);

-- phone unique per workspace instead of globally
ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_phone_key;
DROP INDEX IF EXISTS public.customers_phone_key;
CREATE UNIQUE INDEX IF NOT EXISTS customers_workspace_phone_key
  ON public.customers (workspace_id, phone);

-- 3) workspace-scoped policies for customers / orders / invoices
DROP POLICY IF EXISTS "Active team can view customers" ON public.customers;
DROP POLICY IF EXISTS "Active team can add customers" ON public.customers;
DROP POLICY IF EXISTS "Active team can update customers" ON public.customers;
DROP POLICY IF EXISTS "Admins can delete customers" ON public.customers;

CREATE POLICY "Workspace team can view customers" ON public.customers FOR SELECT TO authenticated
  USING (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace());
CREATE POLICY "Workspace team can add customers" ON public.customers FOR INSERT TO authenticated
  WITH CHECK (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace());
CREATE POLICY "Workspace team can update customers" ON public.customers FOR UPDATE TO authenticated
  USING (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace())
  WITH CHECK (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace());
CREATE POLICY "Workspace admins can delete customers" ON public.customers FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin') AND workspace_id = public.current_workspace());

DROP POLICY IF EXISTS "Active team can view orders" ON public.orders;
DROP POLICY IF EXISTS "Active team can add orders" ON public.orders;
DROP POLICY IF EXISTS "Active team can update orders" ON public.orders;
DROP POLICY IF EXISTS "Admins can delete orders" ON public.orders;

CREATE POLICY "Workspace team can view orders" ON public.orders FOR SELECT TO authenticated
  USING (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace());
CREATE POLICY "Workspace team can add orders" ON public.orders FOR INSERT TO authenticated
  WITH CHECK (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace());
CREATE POLICY "Workspace team can update orders" ON public.orders FOR UPDATE TO authenticated
  USING (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace())
  WITH CHECK (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace());
CREATE POLICY "Workspace admins can delete orders" ON public.orders FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin') AND workspace_id = public.current_workspace());

DROP POLICY IF EXISTS "Active team can view invoices" ON public.invoices;
DROP POLICY IF EXISTS "Active team can add invoices" ON public.invoices;
DROP POLICY IF EXISTS "Active team can update invoices" ON public.invoices;
DROP POLICY IF EXISTS "Admins can delete invoices" ON public.invoices;

CREATE POLICY "Workspace team can view invoices" ON public.invoices FOR SELECT TO authenticated
  USING (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace());
CREATE POLICY "Workspace team can add invoices" ON public.invoices FOR INSERT TO authenticated
  WITH CHECK (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace());
CREATE POLICY "Workspace team can update invoices" ON public.invoices FOR UPDATE TO authenticated
  USING (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace())
  WITH CHECK (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace());
CREATE POLICY "Workspace admins can delete invoices" ON public.invoices FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin') AND workspace_id = public.current_workspace());

-- 4) products + sync_logs: explicit workspace-scoped read access
GRANT SELECT ON public.products TO authenticated;
GRANT ALL ON public.products TO service_role;
DROP POLICY IF EXISTS "Workspace members can view products" ON public.products;
CREATE POLICY "Workspace members can view products" ON public.products FOR SELECT TO authenticated
  USING (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace());

GRANT SELECT ON public.sync_logs TO authenticated;
GRANT ALL ON public.sync_logs TO service_role;
DROP POLICY IF EXISTS "Workspace members can view sync logs" ON public.sync_logs;
CREATE POLICY "Workspace members can view sync logs" ON public.sync_logs FOR SELECT TO authenticated
  USING (public.is_active_team_member(auth.uid()) AND workspace_id = public.current_workspace());

-- >>> FILE: supabase/migrations/20260916011844_11100cca-5b27-4f18-a863-1d870c86c4a5.sql <<<
ALTER FUNCTION public.current_workspace() SECURITY INVOKER;
REVOKE ALL ON FUNCTION public.current_workspace() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_workspace() FROM anon;
GRANT EXECUTE ON FUNCTION public.current_workspace() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_workspace() TO service_role;

-- >>> FILE: supabase/migrations/20260916011913_77271dd2-d168-441d-aded-c8354447d243.sql <<<
DROP FUNCTION IF EXISTS public.current_workspace(uuid);

-- >>> FILE: supabase/migrations/20260916080744_610f9e36-8eba-4dac-9b0e-0fb1c481ebef.sql <<<

DROP POLICY IF EXISTS "Admins manage roles" ON public.user_roles;
DROP POLICY IF EXISTS "Users can view own roles" ON public.user_roles;

CREATE POLICY "Workspace admins manage roles"
ON public.user_roles
FOR ALL
TO authenticated
USING (
  public.has_role(auth.uid(), 'admin'::app_role)
  AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = user_roles.user_id
      AND p.workspace_id = public.current_workspace()
  )
)
WITH CHECK (
  public.has_role(auth.uid(), 'admin'::app_role)
  AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = user_roles.user_id
      AND p.workspace_id = public.current_workspace()
  )
);

CREATE POLICY "Workspace admins can view roles"
ON public.user_roles
FOR SELECT
TO authenticated
USING (
  public.has_role(auth.uid(), 'admin'::app_role)
  AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = user_roles.user_id
      AND p.workspace_id = public.current_workspace()
  )
);

-- >>> FILE: supabase/migrations/20260916081713_f1d1e5d6-c35a-466c-ba78-5a25e6f91b15.sql <<<
CREATE OR REPLACE FUNCTION public.current_workspace()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.workspace_id FROM public.profiles p WHERE p.id = auth.uid()
$$;

CREATE OR REPLACE FUNCTION public.is_active_team_member(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = _user_id AND p.is_active
  ) AND EXISTS (
    SELECT 1 FROM public.user_roles r WHERE r.user_id = _user_id AND r.role IN ('admin','staff')
  )
$$;

REVOKE ALL ON FUNCTION public.current_workspace() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_active_team_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_workspace() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_active_team_member(uuid) TO authenticated, service_role;

-- >>> FILE: supabase/migrations/20260916082729_04cc730f-2baf-4539-96a8-c75ede560c2b.sql <<<
create or replace function public.is_active_team_member(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = _user_id
      AND p.is_active
      AND p.workspace_id = (SELECT p2.workspace_id FROM public.profiles p2 WHERE p2.id = auth.uid())
  ) AND EXISTS (
    SELECT 1 FROM public.user_roles r
    WHERE r.user_id = _user_id AND r.role IN ('admin','staff')
  )
$function$;

-- >>> FILE: drizzle/migrations/0000_create_courier_profiles.sql <<<
CREATE TABLE public.courier_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT current_workspace(),
  name text NOT NULL,
  config jsonb NOT NULL,
  source_file text,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX courier_profiles_workspace_name_idx
  ON public.courier_profiles (workspace_id, lower(name));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.courier_profiles TO authenticated;
GRANT ALL ON public.courier_profiles TO service_role;

ALTER TABLE public.courier_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Workspace team can view courier profiles"
  ON public.courier_profiles FOR SELECT TO authenticated
  USING (is_active_team_member(auth.uid()) AND workspace_id = current_workspace());

CREATE POLICY "Workspace team can add courier profiles"
  ON public.courier_profiles FOR INSERT TO authenticated
  WITH CHECK (is_active_team_member(auth.uid()) AND workspace_id = current_workspace());

CREATE POLICY "Workspace team can update courier profiles"
  ON public.courier_profiles FOR UPDATE TO authenticated
  USING (is_active_team_member(auth.uid()) AND workspace_id = current_workspace())
  WITH CHECK (is_active_team_member(auth.uid()) AND workspace_id = current_workspace());

CREATE POLICY "Workspace team can delete courier profiles"
  ON public.courier_profiles FOR DELETE TO authenticated
  USING (is_active_team_member(auth.uid()) AND workspace_id = current_workspace());

CREATE TRIGGER courier_profiles_set_updated_at
  BEFORE UPDATE ON public.courier_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- >>> FILE: drizzle/migrations/0001_profiles_guard_privileged_columns_trigger.sql <<<
create or replace function public.profiles_guard_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- service role / server-side context (no session user) is trusted
  if auth.uid() is null then
    return new;
  end if;

  -- workspace admins may change privileged fields
  if public.has_role(auth.uid(), 'admin') then
    return new;
  end if;

  -- everyone else: role, is_active, workspace_id always stay unchanged
  new.role := old.role;
  new.is_active := old.is_active;
  new.workspace_id := old.workspace_id;
  return new;
end
$$;

revoke execute on function public.profiles_guard_privileged_columns() from anon, authenticated;

drop trigger if exists profiles_guard_privileged_columns on public.profiles;
create trigger profiles_guard_privileged_columns
before update on public.profiles
for each row execute function public.profiles_guard_privileged_columns();

-- >>> FILE: drizzle/migrations/0002_has_role_security_definer.sql <<<
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role
  )
$$;

UPDATE public.profiles SET role = 'admin'
WHERE id IN (SELECT user_id FROM public.user_roles WHERE role = 'admin');

-- >>> FILE: drizzle/migrations/0003_grant_has_role_execute.sql <<<
REVOKE ALL ON FUNCTION public.has_role(uuid, app_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, app_role) TO authenticated, service_role;

-- >>> FILE: drizzle/migrations/0004_add_payment_method_to_orders_invoices.sql <<<
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_method text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cod_amount numeric;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS payment_method text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS cod_amount numeric;

-- >>> FILE: drizzle/migrations/0005_multiple_order_templates.sql <<<
ALTER TABLE public.order_templates
  ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT 'My template',
  ADD COLUMN IF NOT EXISTS is_selected boolean NOT NULL DEFAULT true;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.order_templates'::regclass AND contype = 'u'
  LOOP
    EXECUTE format('ALTER TABLE public.order_templates DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

DROP INDEX IF EXISTS public.order_templates_user_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS order_templates_user_name_key
  ON public.order_templates (user_id, lower(name));

CREATE UNIQUE INDEX IF NOT EXISTS order_templates_one_selected_key
  ON public.order_templates (user_id) WHERE is_selected;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_templates TO authenticated;
GRANT ALL ON public.order_templates TO service_role;

-- >>> FILE: drizzle/migrations/0006_workspace_scope_roles_and_lock_profile_workspace.sql <<<
-- 1) Lock workspace_id (and role/is_active) for ALL session users on profiles updates
CREATE OR REPLACE FUNCTION public.profiles_guard_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
begin
  -- service role / server-side context (no session user) is trusted
  if auth.uid() is null then
    return new;
  end if;

  -- workspace_id can never be changed from a client session
  new.workspace_id := old.workspace_id;

  -- workspace admins may change the remaining privileged fields
  if public.has_role(auth.uid(), 'admin') then
    return new;
  end if;

  new.role := old.role;
  new.is_active := old.is_active;
  return new;
end
$function$;

-- 2) Scope roles to a workspace
ALTER TABLE public.user_roles ADD COLUMN IF NOT EXISTS workspace_id uuid;

UPDATE public.user_roles r
SET workspace_id = p.workspace_id
FROM public.profiles p
WHERE p.id = r.user_id AND r.workspace_id IS NULL;

DELETE FROM public.user_roles WHERE workspace_id IS NULL;

ALTER TABLE public.user_roles ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.user_roles ALTER COLUMN workspace_id SET DEFAULT public.current_workspace();

ALTER TABLE public.user_roles DROP CONSTRAINT IF EXISTS user_roles_user_id_role_key;
CREATE UNIQUE INDEX IF NOT EXISTS user_roles_user_role_workspace_key
  ON public.user_roles (user_id, role, workspace_id);

-- 3) Role checks must match the caller's workspace
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = _user_id
      AND ur.role = _role
      AND ur.workspace_id = p.workspace_id
  )
$function$;

CREATE OR REPLACE FUNCTION public.is_active_team_member(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = _user_id
      AND p.is_active
      AND p.workspace_id = (SELECT p2.workspace_id FROM public.profiles p2 WHERE p2.id = auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.user_roles r
        WHERE r.user_id = _user_id
          AND r.role IN ('admin','staff')
          AND r.workspace_id = p.workspace_id
      )
  )
$function$;

-- 4) Signup triggers must stamp the workspace
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid;
BEGIN
  ws := CASE WHEN lower(NEW.email) = 'merijanketote786@gmail.com'
    THEN COALESCE((SELECT id FROM auth.users WHERE lower(email) = 'hhtraders008@gmail.com' LIMIT 1), NEW.id)
    ELSE NEW.id END;

  INSERT INTO public.profiles (id, full_name, workspace_id)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', ''),
    ws
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role, workspace_id)
  VALUES (NEW.id, 'staff', (SELECT workspace_id FROM public.profiles WHERE id = NEW.id))
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.grant_admin_for_owner_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid;
BEGIN
  IF NEW.email_confirmed_at IS NOT NULL
     AND lower(NEW.email) = 'hhtraders008@gmail.com' THEN
    SELECT workspace_id INTO ws FROM public.profiles WHERE id = NEW.id;
    IF ws IS NOT NULL THEN
      INSERT INTO public.user_roles (user_id, role, workspace_id)
      VALUES (NEW.id, 'admin', ws)
      ON CONFLICT DO NOTHING;
      UPDATE public.profiles SET role = 'admin' WHERE id = NEW.id;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- 5) RLS policies on user_roles scoped by workspace
DROP POLICY IF EXISTS "Users can read their own roles" ON public.user_roles;
DROP POLICY IF EXISTS "Workspace admins can view roles" ON public.user_roles;
DROP POLICY IF EXISTS "Workspace admins manage roles" ON public.user_roles;

CREATE POLICY "Users can read their own roles"
ON public.user_roles FOR SELECT TO authenticated
USING (auth.uid() = user_id AND workspace_id = public.current_workspace());

CREATE POLICY "Workspace admins can view roles"
ON public.user_roles FOR SELECT TO authenticated
USING (
  public.has_role(auth.uid(), 'admin')
  AND workspace_id = public.current_workspace()
  AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = user_roles.user_id AND p.workspace_id = public.current_workspace())
);

CREATE POLICY "Workspace admins manage roles"
ON public.user_roles FOR ALL TO authenticated
USING (
  public.has_role(auth.uid(), 'admin')
  AND workspace_id = public.current_workspace()
  AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = user_roles.user_id AND p.workspace_id = public.current_workspace())
)
WITH CHECK (
  public.has_role(auth.uid(), 'admin')
  AND workspace_id = public.current_workspace()
  AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = user_roles.user_id AND p.workspace_id = public.current_workspace())
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;

-- >>> FILE: drizzle/migrations/0007_secure_sync_log_writes.sql <<<
GRANT INSERT ON public.sync_logs TO authenticated;

DROP POLICY IF EXISTS "Workspace admins can add sync logs" ON public.sync_logs;
CREATE POLICY "Workspace admins can add sync logs"
ON public.sync_logs
FOR INSERT
TO authenticated
WITH CHECK (
  public.has_role(auth.uid(), 'admin'::public.app_role)
  AND public.is_active_team_member(auth.uid())
  AND workspace_id = public.current_workspace()
);

-- >>> FILE: drizzle/migrations/0008_auto_order_numbers.sql <<<
CREATE SEQUENCE IF NOT EXISTS public.order_seq START WITH 370 INCREMENT BY 1;

CREATE OR REPLACE FUNCTION public.next_order_number()
RETURNS text
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT lpad(nextval('public.order_seq')::text, 5, '0');
$$;

GRANT EXECUTE ON FUNCTION public.next_order_number() TO authenticated;
GRANT EXECUTE ON FUNCTION public.next_order_number() TO service_role;

-- >>> FILE: drizzle/migrations/0009_workspace_and_user_settings.sql <<<
CREATE TABLE public.workspace_settings (
  workspace_id uuid PRIMARY KEY,
  business_name text NOT NULL DEFAULT '',
  business_phone text NOT NULL DEFAULT '',
  business_address text NOT NULL DEFAULT '',
  currency text NOT NULL DEFAULT 'Rs',
  invoice_prefix text NOT NULL DEFAULT 'INV-',
  order_number_start integer NOT NULL DEFAULT 370,
  default_delivery text NOT NULL DEFAULT '',
  default_payment_method text NOT NULL DEFAULT 'COD',
  allowed_sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_by uuid
);

GRANT SELECT, INSERT, UPDATE ON public.workspace_settings TO authenticated;
GRANT ALL ON public.workspace_settings TO service_role;

ALTER TABLE public.workspace_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Workspace team can view workspace settings"
ON public.workspace_settings FOR SELECT TO authenticated
USING (is_active_team_member(auth.uid()) AND workspace_id = current_workspace());

CREATE POLICY "Workspace admins can add workspace settings"
ON public.workspace_settings FOR INSERT TO authenticated
WITH CHECK (has_role(auth.uid(), 'admin'::app_role) AND workspace_id = current_workspace());

CREATE POLICY "Workspace admins can update workspace settings"
ON public.workspace_settings FOR UPDATE TO authenticated
USING (has_role(auth.uid(), 'admin'::app_role) AND workspace_id = current_workspace())
WITH CHECK (has_role(auth.uid(), 'admin'::app_role) AND workspace_id = current_workspace());

CREATE TRIGGER workspace_settings_updated_at
BEFORE UPDATE ON public.workspace_settings
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.user_settings (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL DEFAULT current_workspace(),
  theme text NOT NULL DEFAULT 'system',
  payment_enabled boolean NOT NULL DEFAULT false,
  default_payment_method text NOT NULL DEFAULT 'COD',
  default_delivery text NOT NULL DEFAULT '',
  default_city text NOT NULL DEFAULT '',
  default_courier_profile_id uuid,
  default_weight text NOT NULL DEFAULT '1',
  auto_order_number boolean NOT NULL DEFAULT true,
  compact_mode boolean NOT NULL DEFAULT false,
  allowed_sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.user_settings TO authenticated;
GRANT ALL ON public.user_settings TO service_role;

ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own settings"
ON public.user_settings FOR SELECT TO authenticated
USING (auth.uid() = user_id);

CREATE POLICY "Users can add own settings"
ON public.user_settings FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id AND workspace_id = current_workspace());

CREATE POLICY "Users can update own settings"
ON public.user_settings FOR UPDATE TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Workspace admins can view member settings"
ON public.user_settings FOR SELECT TO authenticated
USING (has_role(auth.uid(), 'admin'::app_role) AND workspace_id = current_workspace());

CREATE POLICY "Workspace admins can update member settings"
ON public.user_settings FOR UPDATE TO authenticated
USING (has_role(auth.uid(), 'admin'::app_role) AND workspace_id = current_workspace())
WITH CHECK (has_role(auth.uid(), 'admin'::app_role) AND workspace_id = current_workspace());

CREATE TRIGGER user_settings_updated_at
BEFORE UPDATE ON public.user_settings
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- >>> FILE: drizzle/migrations/0010_set_order_number_start_fn.sql <<<
CREATE OR REPLACE FUNCTION public.set_order_number_start(_start integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'only admins can change order numbering';
  END IF;
  IF _start < 1 THEN
    RAISE EXCEPTION 'start must be positive';
  END IF;
  PERFORM setval('public.order_seq', _start, false);
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_order_number_start(integer) TO authenticated;

-- >>> FILE: drizzle/migrations/0011_lock_definer_functions_and_user_settings_delete.sql <<<
REVOKE ALL ON FUNCTION public.next_order_number() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_order_number_start(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_order_number() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_order_number_start(integer) TO authenticated, service_role;

GRANT DELETE ON public.user_settings TO authenticated;
DROP POLICY IF EXISTS "Users can delete own settings" ON public.user_settings;
CREATE POLICY "Users can delete own settings"
ON public.user_settings
FOR DELETE
TO authenticated
USING (auth.uid() = user_id);

-- >>> FILE: drizzle/migrations/0012_label_settings.sql <<<
CREATE TABLE public.label_settings (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.label_settings TO authenticated;
GRANT ALL ON public.label_settings TO service_role;

ALTER TABLE public.label_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own label settings" ON public.label_settings
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users insert own label settings" ON public.label_settings
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users update own label settings" ON public.label_settings
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users delete own label settings" ON public.label_settings
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE TRIGGER label_settings_updated_at
  BEFORE UPDATE ON public.label_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- >>> FILE: drizzle/migrations/0013_order_template_kind.sql <<<
ALTER TABLE public.order_templates
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'order';

CREATE INDEX IF NOT EXISTS order_templates_user_kind_idx
  ON public.order_templates (user_id, kind);

-- >>> FILE: drizzle/migrations/0014_template_unique_per_kind.sql <<<
DROP INDEX IF EXISTS public.order_templates_user_name_key;
DROP INDEX IF EXISTS public.order_templates_one_selected_key;
CREATE UNIQUE INDEX order_templates_user_kind_name_key ON public.order_templates (user_id, kind, lower(name));
CREATE UNIQUE INDEX order_templates_one_selected_per_kind_key ON public.order_templates (user_id, kind) WHERE is_selected;

-- >>> FILE: drizzle/migrations/0015_harden_user_roles_and_workspace_settings_delete.sql <<<
-- 1) Keep user_roles.workspace_id consistent with the target user's profile,
--    and block non-admin role/workspace tampering at the data layer.
CREATE OR REPLACE FUNCTION public.user_roles_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  target_ws uuid;
BEGIN
  -- trusted server-side context (service role, triggers on auth.users)
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'only workspace admins can manage roles';
  END IF;

  SELECT p.workspace_id INTO target_ws FROM public.profiles p WHERE p.id = NEW.user_id;
  IF target_ws IS NULL THEN
    RAISE EXCEPTION 'target user has no profile';
  END IF;

  -- admins may only grant roles inside their own workspace
  IF target_ws <> public.current_workspace() THEN
    RAISE EXCEPTION 'cannot manage roles outside your workspace';
  END IF;

  -- workspace_id always mirrors the target profile; it can never be forged
  NEW.workspace_id := target_ws;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_roles_guard_ins ON public.user_roles;
CREATE TRIGGER user_roles_guard_ins
BEFORE INSERT ON public.user_roles
FOR EACH ROW EXECUTE FUNCTION public.user_roles_guard();

DROP TRIGGER IF EXISTS user_roles_guard_upd ON public.user_roles;
CREATE TRIGGER user_roles_guard_upd
BEFORE UPDATE ON public.user_roles
FOR EACH ROW EXECUTE FUNCTION public.user_roles_guard();

-- 2) workspace_settings must never be deleted from a client session.
REVOKE DELETE ON public.workspace_settings FROM authenticated;
REVOKE DELETE ON public.workspace_settings FROM anon;

DROP POLICY IF EXISTS "No one can delete workspace settings" ON public.workspace_settings;
CREATE POLICY "No one can delete workspace settings"
ON public.workspace_settings
FOR DELETE
TO authenticated
USING (false);

-- >>> FILE: drizzle/migrations/0016_pos_foundation.sql <<<
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sku text,
  ADD COLUMN IF NOT EXISTS barcode text,
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS brand text,
  ADD COLUMN IF NOT EXISTS purchase_price numeric,
  ADD COLUMN IF NOT EXISTS wholesale_price numeric,
  ADD COLUMN IF NOT EXISTS min_sale_price numeric,
  ADD COLUMN IF NOT EXISTS min_stock numeric,
  ADD COLUMN IF NOT EXISTS tax_percent numeric;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS opening_balance numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS credit_limit numeric;

CREATE TABLE public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  name text NOT NULL,
  phone text,
  address text,
  opening_balance numeric NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- doc_type: sale | return | quotation | held ; status: completed | cancelled | converted | draft
CREATE TABLE public.pos_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  doc_type text NOT NULL DEFAULT 'sale',
  doc_number text NOT NULL,
  status text NOT NULL DEFAULT 'completed',
  payment_status text NOT NULL DEFAULT 'paid',
  customer_id uuid REFERENCES public.customers(id),
  customer_name text,
  customer_phone text,
  subtotal numeric NOT NULL DEFAULT 0,
  discount_total numeric NOT NULL DEFAULT 0,
  tax_total numeric NOT NULL DEFAULT 0,
  delivery numeric NOT NULL DEFAULT 0,
  grand_total numeric NOT NULL DEFAULT 0,
  paid_total numeric NOT NULL DEFAULT 0,
  balance numeric NOT NULL DEFAULT 0,
  cost_total numeric NOT NULL DEFAULT 0,
  notes text,
  ref_sale_id uuid REFERENCES public.pos_sales(id),
  invoice_id uuid REFERENCES public.invoices(id),
  payload jsonb,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pos_sales_ws_created ON public.pos_sales(workspace_id, created_at DESC);
CREATE INDEX pos_sales_customer ON public.pos_sales(customer_id);

CREATE TABLE public.pos_sale_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid NOT NULL REFERENCES public.pos_sales(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  product_id uuid REFERENCES public.products(id),
  name text NOT NULL,
  sku text,
  unit text,
  rate_type text,
  qty numeric NOT NULL,
  stock_qty numeric NOT NULL DEFAULT 0,
  rate numeric NOT NULL,
  cost numeric NOT NULL DEFAULT 0,
  discount numeric NOT NULL DEFAULT 0,
  tax_percent numeric NOT NULL DEFAULT 0,
  tax_amount numeric NOT NULL DEFAULT 0,
  line_total numeric NOT NULL,
  note text
);
CREATE INDEX pos_sale_items_sale ON public.pos_sale_items(sale_id);

CREATE TABLE public.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  doc_type text NOT NULL DEFAULT 'purchase', -- purchase | return
  doc_number text NOT NULL,
  status text NOT NULL DEFAULT 'completed',
  payment_status text NOT NULL DEFAULT 'paid',
  supplier_id uuid REFERENCES public.suppliers(id),
  supplier_name text,
  subtotal numeric NOT NULL DEFAULT 0,
  discount_total numeric NOT NULL DEFAULT 0,
  tax_total numeric NOT NULL DEFAULT 0,
  grand_total numeric NOT NULL DEFAULT 0,
  paid_total numeric NOT NULL DEFAULT 0,
  balance numeric NOT NULL DEFAULT 0,
  notes text,
  ref_purchase_id uuid REFERENCES public.purchases(id),
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.purchase_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  product_id uuid REFERENCES public.products(id),
  name text NOT NULL,
  unit text,
  qty numeric NOT NULL,
  rate numeric NOT NULL,
  discount numeric NOT NULL DEFAULT 0,
  tax_percent numeric NOT NULL DEFAULT 0,
  tax_amount numeric NOT NULL DEFAULT 0,
  line_total numeric NOT NULL,
  batch text,
  expiry date
);

-- party payments: direction in (customer pays us) / out (we pay supplier, refunds)
CREATE TABLE public.pos_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  direction text NOT NULL,
  method text NOT NULL,
  amount numeric NOT NULL,
  customer_id uuid REFERENCES public.customers(id),
  supplier_id uuid REFERENCES public.suppliers(id),
  sale_id uuid REFERENCES public.pos_sales(id),
  purchase_id uuid REFERENCES public.purchases(id),
  kind text NOT NULL DEFAULT 'sale', -- sale | receipt | refund | purchase | supplier_payment | expense
  note text,
  status text NOT NULL DEFAULT 'completed',
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pos_payments_ws_created ON public.pos_payments(workspace_id, created_at DESC);

CREATE TABLE public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  product_id uuid NOT NULL REFERENCES public.products(id),
  kind text NOT NULL, -- opening | sale | sale_return | purchase | purchase_return | adjust_in | adjust_out | damage
  qty numeric NOT NULL, -- signed
  ref_id uuid,
  note text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_product ON public.stock_movements(product_id, created_at DESC);

CREATE TABLE public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  category text NOT NULL,
  amount numeric NOT NULL,
  expense_date date NOT NULL DEFAULT current_date,
  method text NOT NULL DEFAULT 'Cash',
  description text,
  attachment text,
  status text NOT NULL DEFAULT 'completed',
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  action text NOT NULL,
  entity text NOT NULL,
  entity_id uuid,
  details jsonb,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.suppliers, public.pos_sales, public.pos_sale_items, public.purchases, public.purchase_items, public.pos_payments, public.expenses TO authenticated;
GRANT SELECT ON public.stock_movements, public.audit_log TO authenticated;
GRANT ALL ON public.suppliers, public.pos_sales, public.pos_sale_items, public.purchases, public.purchase_items, public.pos_payments, public.stock_movements, public.expenses, public.audit_log TO service_role;

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['suppliers','pos_sales','pos_sale_items','purchases','purchase_items','pos_payments','stock_movements','expenses','audit_log'] LOOP
    EXECUTE format('CREATE POLICY "ws read %1$s" ON public.%1$I FOR SELECT TO authenticated USING (workspace_id = public.current_workspace())', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['suppliers','pos_sales','pos_sale_items','purchases','purchase_items','pos_payments','expenses'] LOOP
    EXECUTE format('CREATE POLICY "ws insert %1$s" ON public.%1$I FOR INSERT TO authenticated WITH CHECK (workspace_id = public.current_workspace())', t);
    EXECUTE format('CREATE POLICY "ws update %1$s" ON public.%1$I FOR UPDATE TO authenticated USING (workspace_id = public.current_workspace()) WITH CHECK (workspace_id = public.current_workspace())', t);
  END LOOP;
END $$;

CREATE TRIGGER suppliers_updated_at BEFORE UPDATE ON public.suppliers FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER pos_sales_updated_at BEFORE UPDATE ON public.pos_sales FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER purchases_updated_at BEFORE UPDATE ON public.purchases FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE SEQUENCE IF NOT EXISTS public.purchase_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.quote_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.return_seq START 1;

-- Internal helper: move stock for a product in caller workspace
CREATE OR REPLACE FUNCTION public.pos_move_stock(_ws uuid, _product uuid, _qty numeric, _kind text, _ref uuid, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _product IS NULL OR _qty = 0 THEN RETURN; END IF;
  UPDATE public.products SET stock = coalesce(stock,0) + _qty WHERE id = _product AND workspace_id = _ws;
  IF FOUND THEN
    INSERT INTO public.stock_movements(workspace_id, product_id, kind, qty, ref_id, note, created_by)
    VALUES (_ws, _product, _kind, _qty, _ref, _note, auth.uid());
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.pos_move_stock(uuid,uuid,numeric,text,uuid,text) FROM PUBLIC, anon, authenticated;

-- Atomic document save: sale | quotation | held | return
CREATE OR REPLACE FUNCTION public.pos_save_sale(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  dtype text := coalesce(_p->>'doc_type','sale');
  num text;
  sid uuid;
  cust uuid := nullif(_p->>'customer_id','')::uuid;
  phone text := nullif(regexp_replace(coalesce(_p->>'customer_phone',''),'\D','','g'),'');
  it jsonb; pay jsonb;
  cost_sum numeric := 0; c numeric;
  gt numeric := coalesce((_p->>'grand_total')::numeric,0);
  paid numeric := 0; credit numeric := 0;
  pstatus text; inv uuid; sign int;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN
    RAISE EXCEPTION 'Access band hai';
  END IF;
  IF dtype NOT IN ('sale','quotation','held','return') THEN RAISE EXCEPTION 'bad doc_type'; END IF;

  IF cust IS NULL AND phone IS NOT NULL AND length(phone) >= 10 THEN
    SELECT id INTO cust FROM public.customers WHERE workspace_id = ws AND phone = phone LIMIT 1;
    IF cust IS NULL THEN
      INSERT INTO public.customers(phone, name, workspace_id, created_by)
      VALUES (phone, nullif(_p->>'customer_name',''), ws, uid) RETURNING id INTO cust;
    END IF;
  END IF;
  IF cust IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers WHERE id = cust AND workspace_id = ws) THEN
    RAISE EXCEPTION 'customer not found';
  END IF;

  num := CASE dtype
    WHEN 'sale' THEN public.next_invoice_number()
    WHEN 'return' THEN 'SR-' || lpad(nextval('public.return_seq')::text,5,'0')
    WHEN 'quotation' THEN 'QT-' || lpad(nextval('public.quote_seq')::text,5,'0')
    ELSE 'HOLD-' || to_char(now(),'HH24MISS') END;

  FOR pay IN SELECT * FROM jsonb_array_elements(coalesce(_p->'payments','[]'::jsonb)) LOOP
    IF pay->>'method' = 'Credit' THEN credit := credit + (pay->>'amount')::numeric;
    ELSE paid := paid + (pay->>'amount')::numeric; END IF;
  END LOOP;

  pstatus := CASE WHEN dtype <> 'sale' THEN dtype
    WHEN paid >= gt THEN 'paid' WHEN paid > 0 THEN 'partial' ELSE 'credit' END;

  INSERT INTO public.pos_sales(workspace_id, doc_type, doc_number, status, payment_status, customer_id, customer_name, customer_phone,
    subtotal, discount_total, tax_total, delivery, grand_total, paid_total, balance, notes, ref_sale_id, payload, created_by)
  VALUES (ws, dtype, num, CASE WHEN dtype='held' THEN 'draft' ELSE 'completed' END, pstatus, cust,
    coalesce(nullif(_p->>'customer_name',''),'Walk-in'), phone,
    coalesce((_p->>'subtotal')::numeric,0), coalesce((_p->>'discount_total')::numeric,0), coalesce((_p->>'tax_total')::numeric,0),
    coalesce((_p->>'delivery')::numeric,0), gt, least(paid, gt), greatest(gt - paid, 0), _p->>'notes',
    nullif(_p->>'ref_sale_id','')::uuid, _p->'ui', uid)
  RETURNING id INTO sid;

  sign := CASE dtype WHEN 'sale' THEN -1 WHEN 'return' THEN 1 ELSE 0 END;
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    c := 0;
    IF nullif(it->>'product_id','') IS NOT NULL THEN
      SELECT coalesce(purchase_price,0) INTO c FROM public.products WHERE id = (it->>'product_id')::uuid AND workspace_id = ws;
    END IF;
    c := coalesce(c,0) * coalesce((it->>'stock_qty')::numeric,0);
    cost_sum := cost_sum + c;
    INSERT INTO public.pos_sale_items(sale_id, workspace_id, product_id, name, sku, unit, rate_type, qty, stock_qty, rate, cost, discount, tax_percent, tax_amount, line_total, note)
    VALUES (sid, ws, nullif(it->>'product_id','')::uuid, it->>'name', it->>'sku', it->>'unit', it->>'rate_type',
      (it->>'qty')::numeric, coalesce((it->>'stock_qty')::numeric,0), (it->>'rate')::numeric, c,
      coalesce((it->>'discount')::numeric,0), coalesce((it->>'tax_percent')::numeric,0), coalesce((it->>'tax_amount')::numeric,0),
      (it->>'line_total')::numeric, it->>'note');
    IF sign <> 0 THEN
      PERFORM public.pos_move_stock(ws, nullif(it->>'product_id','')::uuid, sign * coalesce((it->>'stock_qty')::numeric,0),
        CASE dtype WHEN 'sale' THEN 'sale' ELSE 'sale_return' END, sid, num);
    END IF;
  END LOOP;
  UPDATE public.pos_sales SET cost_total = cost_sum WHERE id = sid;

  IF dtype IN ('sale','return') THEN
    FOR pay IN SELECT * FROM jsonb_array_elements(coalesce(_p->'payments','[]'::jsonb)) LOOP
      IF pay->>'method' <> 'Credit' AND (pay->>'amount')::numeric > 0 THEN
        INSERT INTO public.pos_payments(workspace_id, direction, method, amount, customer_id, sale_id, kind, created_by)
        VALUES (ws, CASE dtype WHEN 'sale' THEN 'in' ELSE 'out' END, pay->>'method', (pay->>'amount')::numeric, cust, sid,
          CASE dtype WHEN 'sale' THEN 'sale' ELSE 'refund' END, uid);
      END IF;
    END LOOP;
  END IF;

  IF dtype = 'sale' THEN
    INSERT INTO public.invoices(invoice_number, customer_name, phone, total, payment_status, paid_at, payment_method, cod_amount, invoice_text, customer_id, created_by, workspace_id)
    VALUES (num, coalesce(nullif(_p->>'customer_name',''),'Walk-in'), phone, gt,
      CASE WHEN pstatus='credit' THEN 'unpaid' ELSE pstatus END,
      CASE WHEN pstatus='paid' THEN now() END, 'POS-' || coalesce(_p->>'method_label','Cash'),
      CASE WHEN pstatus='paid' THEN NULL ELSE greatest(gt-paid,0) END,
      replace(coalesce(_p->>'invoice_text',''),'{{INVOICE}}',num), cust, uid, ws)
    RETURNING id INTO inv;
    UPDATE public.pos_sales SET invoice_id = inv WHERE id = sid;
  END IF;

  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'create', 'pos_' || dtype, sid, jsonb_build_object('number',num,'total',gt), uid);

  RETURN jsonb_build_object('id', sid, 'number', num, 'payment_status', pstatus);
END $$;
REVOKE ALL ON FUNCTION public.pos_save_sale(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_sale(jsonb) TO authenticated;

-- Cancel (never delete): reverses stock + payments
CREATE OR REPLACE FUNCTION public.pos_cancel_sale(_id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid := public.current_workspace(); s record; it record;
BEGIN
  IF NOT public.is_active_team_member(auth.uid()) THEN RAISE EXCEPTION 'Access band hai'; END IF;
  SELECT * INTO s FROM public.pos_sales WHERE id = _id AND workspace_id = ws FOR UPDATE;
  IF s IS NULL OR s.status = 'cancelled' THEN RAISE EXCEPTION 'Bill nahi mila ya pehle se cancel'; END IF;
  IF s.doc_type IN ('sale','return') THEN
    FOR it IN SELECT * FROM public.pos_sale_items WHERE sale_id = _id LOOP
      PERFORM public.pos_move_stock(ws, it.product_id, CASE s.doc_type WHEN 'sale' THEN it.stock_qty ELSE -it.stock_qty END, 'cancel', _id, 'Cancel ' || s.doc_number);
    END LOOP;
    UPDATE public.pos_payments SET status = 'cancelled' WHERE sale_id = _id;
    UPDATE public.invoices SET payment_status = 'cancelled' WHERE id = s.invoice_id;
  END IF;
  UPDATE public.pos_sales SET status = 'cancelled' WHERE id = _id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details) VALUES (ws, 'cancel', 'pos_sale', _id, jsonb_build_object('reason', _reason));
END $$;
REVOKE ALL ON FUNCTION public.pos_cancel_sale(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_cancel_sale(uuid,text) TO authenticated;

-- >>> FILE: drizzle/migrations/0017_pos_fix_phone_lookup.sql <<<
CREATE OR REPLACE FUNCTION public.pos_find_customer(_ws uuid, _phone text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id FROM public.customers c WHERE c.workspace_id = _ws AND c.phone = _phone LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.pos_find_customer(uuid,text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_save_sale(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  dtype text := coalesce(_p->>'doc_type','sale');
  num text;
  sid uuid;
  cust uuid := nullif(_p->>'customer_id','')::uuid;
  v_phone text := nullif(regexp_replace(coalesce(_p->>'customer_phone',''),'\D','','g'),'');
  it jsonb; pay jsonb;
  cost_sum numeric := 0; c numeric;
  gt numeric := coalesce((_p->>'grand_total')::numeric,0);
  paid numeric := 0;
  pstatus text; inv uuid; sign int;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN
    RAISE EXCEPTION 'Access band hai';
  END IF;
  IF dtype NOT IN ('sale','quotation','held','return') THEN RAISE EXCEPTION 'bad doc_type'; END IF;

  IF cust IS NULL AND v_phone IS NOT NULL AND length(v_phone) >= 10 THEN
    cust := public.pos_find_customer(ws, v_phone);
    IF cust IS NULL THEN
      INSERT INTO public.customers(phone, name, workspace_id, created_by)
      VALUES (v_phone, nullif(_p->>'customer_name',''), ws, uid) RETURNING id INTO cust;
    END IF;
  END IF;
  IF cust IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers x WHERE x.id = cust AND x.workspace_id = ws) THEN
    RAISE EXCEPTION 'customer not found';
  END IF;

  num := CASE dtype
    WHEN 'sale' THEN public.next_invoice_number()
    WHEN 'return' THEN 'SR-' || lpad(nextval('public.return_seq')::text,5,'0')
    WHEN 'quotation' THEN 'QT-' || lpad(nextval('public.quote_seq')::text,5,'0')
    ELSE 'HOLD-' || to_char(now(),'HH24MISS') END;

  FOR pay IN SELECT * FROM jsonb_array_elements(coalesce(_p->'payments','[]'::jsonb)) LOOP
    IF pay->>'method' <> 'Credit' THEN paid := paid + coalesce((pay->>'amount')::numeric,0); END IF;
  END LOOP;

  pstatus := CASE WHEN dtype NOT IN ('sale','return') THEN dtype
    WHEN paid >= gt THEN 'paid' WHEN paid > 0 THEN 'partial' ELSE 'credit' END;

  INSERT INTO public.pos_sales(workspace_id, doc_type, doc_number, status, payment_status, customer_id, customer_name, customer_phone,
    subtotal, discount_total, tax_total, delivery, grand_total, paid_total, balance, notes, ref_sale_id, payload, created_by)
  VALUES (ws, dtype, num, CASE WHEN dtype='held' THEN 'draft' ELSE 'completed' END, pstatus, cust,
    coalesce(nullif(_p->>'customer_name',''),'Walk-in'), v_phone,
    coalesce((_p->>'subtotal')::numeric,0), coalesce((_p->>'discount_total')::numeric,0), coalesce((_p->>'tax_total')::numeric,0),
    coalesce((_p->>'delivery')::numeric,0), gt, least(paid, gt), greatest(gt - paid, 0), _p->>'notes',
    nullif(_p->>'ref_sale_id','')::uuid, _p->'ui', uid)
  RETURNING id INTO sid;

  sign := CASE dtype WHEN 'sale' THEN -1 WHEN 'return' THEN 1 ELSE 0 END;
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    c := NULL;
    IF nullif(it->>'product_id','') IS NOT NULL THEN
      SELECT purchase_price INTO c FROM public.products WHERE id = (it->>'product_id')::uuid AND workspace_id = ws;
    END IF;
    c := coalesce(c,0) * coalesce((it->>'stock_qty')::numeric,0);
    cost_sum := cost_sum + c;
    INSERT INTO public.pos_sale_items(sale_id, workspace_id, product_id, name, sku, unit, rate_type, qty, stock_qty, rate, cost, discount, tax_percent, tax_amount, line_total, note)
    VALUES (sid, ws, nullif(it->>'product_id','')::uuid, it->>'name', it->>'sku', it->>'unit', it->>'rate_type',
      (it->>'qty')::numeric, coalesce((it->>'stock_qty')::numeric,0), (it->>'rate')::numeric, c,
      coalesce((it->>'discount')::numeric,0), coalesce((it->>'tax_percent')::numeric,0), coalesce((it->>'tax_amount')::numeric,0),
      (it->>'line_total')::numeric, it->>'note');
    IF sign <> 0 THEN
      PERFORM public.pos_move_stock(ws, nullif(it->>'product_id','')::uuid, sign * coalesce((it->>'stock_qty')::numeric,0),
        CASE dtype WHEN 'sale' THEN 'sale' ELSE 'sale_return' END, sid, num);
    END IF;
  END LOOP;
  UPDATE public.pos_sales SET cost_total = cost_sum WHERE id = sid;

  IF dtype IN ('sale','return') THEN
    FOR pay IN SELECT * FROM jsonb_array_elements(coalesce(_p->'payments','[]'::jsonb)) LOOP
      IF pay->>'method' <> 'Credit' AND coalesce((pay->>'amount')::numeric,0) > 0 THEN
        INSERT INTO public.pos_payments(workspace_id, direction, method, amount, customer_id, sale_id, kind, created_by)
        VALUES (ws, CASE dtype WHEN 'sale' THEN 'in' ELSE 'out' END, pay->>'method', (pay->>'amount')::numeric, cust, sid,
          CASE dtype WHEN 'sale' THEN 'sale' ELSE 'refund' END, uid);
      END IF;
    END LOOP;
  END IF;

  IF dtype = 'sale' THEN
    INSERT INTO public.invoices(invoice_number, customer_name, phone, total, payment_status, paid_at, payment_method, cod_amount, invoice_text, customer_id, created_by, workspace_id)
    VALUES (num, coalesce(nullif(_p->>'customer_name',''),'Walk-in'), v_phone, gt,
      CASE WHEN pstatus='credit' THEN 'unpaid' ELSE pstatus END,
      CASE WHEN pstatus='paid' THEN now() END, 'POS-' || coalesce(_p->>'method_label','Cash'),
      CASE WHEN pstatus='paid' THEN NULL ELSE greatest(gt-paid,0) END,
      replace(coalesce(_p->>'invoice_text',''),'{{INVOICE}}',num), cust, uid, ws)
    RETURNING id INTO inv;
    UPDATE public.pos_sales SET invoice_id = inv WHERE id = sid;
  END IF;

  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'create', 'pos_' || dtype, sid, jsonb_build_object('number',num,'total',gt), uid);

  RETURN jsonb_build_object('id', sid, 'number', num, 'payment_status', pstatus);
END $$;
REVOKE ALL ON FUNCTION public.pos_save_sale(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_sale(jsonb) TO authenticated;

-- >>> FILE: drizzle/migrations/0018_pos_purchases_returns.sql <<<
CREATE OR REPLACE FUNCTION public.pos_save_purchase(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  dtype text := coalesce(_p->>'doc_type','purchase');
  sup uuid := nullif(_p->>'supplier_id','')::uuid;
  num text; pid uuid; it jsonb;
  gt numeric := coalesce((_p->>'grand_total')::numeric,0);
  paid numeric := least(coalesce((_p->>'paid')::numeric,0), gt);
  prod uuid; sign int;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access band hai'; END IF;
  IF dtype NOT IN ('purchase','return') THEN RAISE EXCEPTION 'bad doc_type'; END IF;
  IF sup IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = sup AND s.workspace_id = ws) THEN
    RAISE EXCEPTION 'supplier not found';
  END IF;
  num := CASE dtype WHEN 'purchase' THEN 'PUR-' ELSE 'PR-' END || lpad(nextval('public.purchase_seq')::text,5,'0');

  INSERT INTO public.purchases(workspace_id, doc_type, doc_number, payment_status, supplier_id, supplier_name, subtotal, discount_total, tax_total, grand_total, paid_total, balance, notes, ref_purchase_id, created_by)
  VALUES (ws, dtype, num, CASE WHEN paid >= gt THEN 'paid' WHEN paid > 0 THEN 'partial' ELSE 'credit' END, sup,
    coalesce((SELECT name FROM public.suppliers WHERE id = sup), nullif(_p->>'supplier_name',''), 'Cash purchase'),
    coalesce((_p->>'subtotal')::numeric,0), coalesce((_p->>'discount_total')::numeric,0), coalesce((_p->>'tax_total')::numeric,0),
    gt, paid, gt - paid, _p->>'notes', nullif(_p->>'ref_purchase_id','')::uuid, uid)
  RETURNING id INTO pid;

  sign := CASE dtype WHEN 'purchase' THEN 1 ELSE -1 END;
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    prod := nullif(it->>'product_id','')::uuid;
    IF prod IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.products x WHERE x.id = prod AND x.workspace_id = ws) THEN prod := NULL; END IF;
    INSERT INTO public.purchase_items(purchase_id, workspace_id, product_id, name, unit, qty, rate, discount, tax_percent, tax_amount, line_total, batch, expiry)
    VALUES (pid, ws, prod, it->>'name', it->>'unit', (it->>'qty')::numeric, (it->>'rate')::numeric, coalesce((it->>'discount')::numeric,0),
      coalesce((it->>'tax_percent')::numeric,0), coalesce((it->>'tax_amount')::numeric,0), (it->>'line_total')::numeric,
      nullif(it->>'batch',''), nullif(it->>'expiry','')::date);
    PERFORM public.pos_move_stock(ws, prod, sign * (it->>'qty')::numeric, CASE dtype WHEN 'purchase' THEN 'purchase' ELSE 'purchase_return' END, pid, num);
    IF dtype = 'purchase' AND prod IS NOT NULL AND (it->>'rate')::numeric > 0 THEN
      UPDATE public.products SET purchase_price = (it->>'rate')::numeric WHERE id = prod;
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
END $$;
REVOKE ALL ON FUNCTION public.pos_save_purchase(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_purchase(jsonb) TO authenticated;

-- Party payment: customer receipt ya supplier payment
CREATE OR REPLACE FUNCTION public.pos_party_payment(_kind text, _party uuid, _amount numeric, _method text, _note text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid(); pid uuid;
BEGIN
  IF uid IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access band hai'; END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Amount ghalat'; END IF;
  IF _kind = 'supplier_payment' THEN
    IF NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id = _party AND workspace_id = ws) THEN RAISE EXCEPTION 'supplier not found'; END IF;
    INSERT INTO public.pos_payments(workspace_id, direction, method, amount, supplier_id, kind, note, created_by)
    VALUES (ws, 'out', _method, _amount, _party, 'supplier_payment', _note, uid) RETURNING id INTO pid;
  ELSIF _kind = 'receipt' THEN
    IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = _party AND workspace_id = ws) THEN RAISE EXCEPTION 'customer not found'; END IF;
    INSERT INTO public.pos_payments(workspace_id, direction, method, amount, customer_id, kind, note, created_by)
    VALUES (ws, 'in', _method, _amount, _party, 'receipt', _note, uid) RETURNING id INTO pid;
  ELSE RAISE EXCEPTION 'bad kind'; END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'create', _kind, pid, jsonb_build_object('amount',_amount,'method',_method), uid);
  RETURN pid;
END $$;
REVOKE ALL ON FUNCTION public.pos_party_payment(text,uuid,numeric,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_party_payment(text,uuid,numeric,text,text) TO authenticated;

-- >>> FILE: drizzle/migrations/0019_pos_inventory_tools.sql <<<
CREATE OR REPLACE FUNCTION public.pos_update_product(_id uuid, _p jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid();
BEGIN
  IF uid IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access band hai'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = _id AND workspace_id = ws) THEN RAISE EXCEPTION 'product not found'; END IF;
  UPDATE public.products SET
    sku = nullif(trim(_p->>'sku'),''),
    barcode = nullif(trim(_p->>'barcode'),''),
    category = nullif(trim(_p->>'category'),''),
    brand = nullif(trim(_p->>'brand'),''),
    purchase_price = nullif(_p->>'purchase_price','')::numeric,
    wholesale_price = nullif(_p->>'wholesale_price','')::numeric,
    min_sale_price = nullif(_p->>'min_sale_price','')::numeric,
    min_stock = nullif(_p->>'min_stock','')::numeric,
    tax_percent = nullif(_p->>'tax_percent','')::numeric
  WHERE id = _id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'update', 'product', _id, _p, uid);
END $$;
REVOKE ALL ON FUNCTION public.pos_update_product(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_update_product(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_adjust_stock(_id uuid, _qty numeric, _kind text, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid();
BEGIN
  IF uid IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access band hai'; END IF;
  IF _kind NOT IN ('adjust_in','adjust_out','damage','opening') THEN RAISE EXCEPTION 'bad kind'; END IF;
  IF _qty IS NULL OR _qty <= 0 THEN RAISE EXCEPTION 'qty ghalat'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = _id AND workspace_id = ws) THEN RAISE EXCEPTION 'product not found'; END IF;
  PERFORM public.pos_move_stock(ws, _id, CASE WHEN _kind IN ('adjust_in','opening') THEN _qty ELSE -_qty END, _kind, NULL, _note);
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, _kind, 'stock', _id, jsonb_build_object('qty',_qty,'note',_note), uid);
END $$;
REVOKE ALL ON FUNCTION public.pos_adjust_stock(uuid, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_adjust_stock(uuid, numeric, text, text) TO authenticated;

CREATE INDEX IF NOT EXISTS stock_movements_product_idx ON public.stock_movements(product_id, created_at);
CREATE INDEX IF NOT EXISTS pos_sales_ws_created_idx ON public.pos_sales(workspace_id, created_at);

-- >>> FILE: drizzle/migrations/0020_pos_roles_permissions_settings.sql <<<
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE public.pos_member_roles (
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('manager','cashier','salesman','staff')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
GRANT SELECT ON public.pos_member_roles TO authenticated;
GRANT ALL ON public.pos_member_roles TO service_role;
ALTER TABLE public.pos_member_roles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Workspace members read pos roles" ON public.pos_member_roles FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace());

CREATE TABLE public.pos_settings (
  workspace_id uuid PRIMARY KEY DEFAULT public.current_workspace(),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  pin_hash text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
GRANT SELECT (workspace_id, config, updated_at) ON public.pos_settings TO authenticated;
GRANT ALL ON public.pos_settings TO service_role;
ALTER TABLE public.pos_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Workspace members read pos settings" ON public.pos_settings FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace());

CREATE OR REPLACE FUNCTION public.pos_role(_uid uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN public.has_role(_uid, 'admin') THEN 'admin'
    ELSE coalesce((SELECT role FROM public.pos_member_roles WHERE user_id = _uid AND workspace_id = public.current_workspace()), 'manager') END
$$;

CREATE OR REPLACE FUNCTION public.pos_perms(_role text)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE _role
    WHEN 'admin' THEN ARRAY['view_pos','create_sale','edit_price','apply_discount','cancel_invoice','view_reports','view_profit','edit_stock','edit_products','view_balances','manage_expenses','manage_purchases','manage_users','settings']
    WHEN 'manager' THEN ARRAY['view_pos','create_sale','edit_price','apply_discount','cancel_invoice','view_reports','view_profit','edit_stock','edit_products','view_balances','manage_expenses','manage_purchases']
    WHEN 'salesman' THEN ARRAY['view_pos','create_sale','apply_discount','view_balances']
    WHEN 'cashier' THEN ARRAY['view_pos','create_sale','view_balances','manage_expenses']
    ELSE ARRAY['view_pos','create_sale'] END
$$;

CREATE OR REPLACE FUNCTION public.pos_can(_perm text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND public.is_active_team_member(auth.uid()) AND _perm = ANY(public.pos_perms(public.pos_role(auth.uid())))
$$;

CREATE OR REPLACE FUNCTION public.pos_my_access()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('role', public.pos_role(auth.uid()), 'perms', to_jsonb(public.pos_perms(public.pos_role(auth.uid()))),
    'hasPin', EXISTS (SELECT 1 FROM public.pos_settings WHERE workspace_id = public.current_workspace() AND pin_hash IS NOT NULL))
$$;

CREATE OR REPLACE FUNCTION public.pos_verify_pin(_pin text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE h text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_team_member(auth.uid()) THEN RETURN false; END IF;
  SELECT pin_hash INTO h FROM public.pos_settings WHERE workspace_id = public.current_workspace();
  RETURN h IS NOT NULL AND coalesce(_pin,'') <> '' AND extensions.crypt(_pin, h) = h;
END $$;

CREATE OR REPLACE FUNCTION public.pos_set_member_role(_user uuid, _role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('manage_users') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  IF _role NOT IN ('manager','cashier','salesman','staff') THEN RAISE EXCEPTION 'bad role'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND workspace_id = ws) THEN RAISE EXCEPTION 'user not in workspace'; END IF;
  INSERT INTO public.pos_member_roles(workspace_id, user_id, role) VALUES (ws, _user, _role)
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role, updated_at = now();
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'set_role', 'pos_member', _user, jsonb_build_object('role', _role), auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.pos_save_settings(_config jsonb, _pin text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('settings') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  INSERT INTO public.pos_settings(workspace_id, config, updated_by) VALUES (ws, coalesce(_config,'{}'::jsonb), auth.uid())
  ON CONFLICT (workspace_id) DO UPDATE SET config = EXCLUDED.config, updated_at = now(), updated_by = auth.uid();
  IF _pin IS NOT NULL THEN
    IF _pin = '' THEN UPDATE public.pos_settings SET pin_hash = NULL WHERE workspace_id = ws;
    ELSIF _pin !~ '^\d{4,8}$' THEN RAISE EXCEPTION 'PIN 4-8 digits';
    ELSE UPDATE public.pos_settings SET pin_hash = extensions.crypt(_pin, extensions.gen_salt('bf')) WHERE workspace_id = ws; END IF;
  END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by) VALUES (ws, 'update', 'pos_settings', jsonb_build_object('pin_changed', _pin IS NOT NULL), auth.uid());
END $$;

-- Cancel: core (internal) + permission ya PIN wale wrappers
CREATE OR REPLACE FUNCTION public.pos_cancel_sale_core(_id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid := public.current_workspace(); s record; it record;
BEGIN
  IF NOT public.is_active_team_member(auth.uid()) THEN RAISE EXCEPTION 'Access band hai'; END IF;
  SELECT * INTO s FROM public.pos_sales WHERE id = _id AND workspace_id = ws FOR UPDATE;
  IF s IS NULL OR s.status = 'cancelled' THEN RAISE EXCEPTION 'Bill nahi mila ya pehle se cancel'; END IF;
  IF s.doc_type IN ('sale','return') THEN
    FOR it IN SELECT * FROM public.pos_sale_items WHERE sale_id = _id LOOP
      PERFORM public.pos_move_stock(ws, it.product_id, CASE s.doc_type WHEN 'sale' THEN it.stock_qty ELSE -it.stock_qty END, 'cancel', _id, 'Cancel ' || s.doc_number);
    END LOOP;
    UPDATE public.pos_payments SET status = 'cancelled' WHERE sale_id = _id;
    UPDATE public.invoices SET payment_status = 'cancelled' WHERE id = s.invoice_id;
  END IF;
  UPDATE public.pos_sales SET status = 'cancelled' WHERE id = _id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'cancel', 'pos_sale', _id, jsonb_build_object('reason', _reason), auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.pos_cancel_sale_core(uuid,text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_cancel_sale(_id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.pos_sales WHERE id = _id AND doc_type IN ('sale','return')) AND NOT public.pos_can('cancel_invoice') THEN
    RAISE EXCEPTION 'Cancel ki ijazat nahi — manager PIN chahiye';
  END IF;
  PERFORM public.pos_cancel_sale_core(_id, _reason);
END $$;

CREATE OR REPLACE FUNCTION public.pos_cancel_sale_pin(_id uuid, _reason text, _pin text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.pos_verify_pin(_pin) THEN RAISE EXCEPTION 'PIN ghalat'; END IF;
  PERFORM public.pos_cancel_sale_core(_id, coalesce(_reason,'') || ' (PIN override)');
END $$;

-- Stock / product / purchase par permission
CREATE OR REPLACE FUNCTION public.pos_adjust_stock(_id uuid, _qty numeric, _kind text, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid();
BEGIN
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock edit ki ijazat nahi'; END IF;
  IF _kind NOT IN ('adjust_in','adjust_out','damage','opening') THEN RAISE EXCEPTION 'bad kind'; END IF;
  IF _qty IS NULL OR _qty <= 0 THEN RAISE EXCEPTION 'qty ghalat'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = _id AND workspace_id = ws) THEN RAISE EXCEPTION 'product not found'; END IF;
  PERFORM public.pos_move_stock(ws, _id, CASE WHEN _kind IN ('adjust_in','opening') THEN _qty ELSE -_qty END, _kind, NULL, _note);
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, _kind, 'stock', _id, jsonb_build_object('qty',_qty,'note',_note), uid);
END $$;

CREATE OR REPLACE FUNCTION public.pos_update_product(_id uuid, _p jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid();
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product edit ki ijazat nahi'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = _id AND workspace_id = ws) THEN RAISE EXCEPTION 'product not found'; END IF;
  UPDATE public.products SET
    sku = nullif(trim(_p->>'sku'),''), barcode = nullif(trim(_p->>'barcode'),''), category = nullif(trim(_p->>'category'),''), brand = nullif(trim(_p->>'brand'),''),
    purchase_price = nullif(_p->>'purchase_price','')::numeric, wholesale_price = nullif(_p->>'wholesale_price','')::numeric,
    min_sale_price = nullif(_p->>'min_sale_price','')::numeric, min_stock = nullif(_p->>'min_stock','')::numeric, tax_percent = nullif(_p->>'tax_percent','')::numeric
  WHERE id = _id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'update', 'product', _id, _p, uid);
END $$;

CREATE OR REPLACE FUNCTION public.pos_guard_purchase()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.pos_can('manage_purchases') THEN RAISE EXCEPTION 'Purchase ki ijazat nahi'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER purchases_permission_guard BEFORE INSERT ON public.purchases FOR EACH ROW EXECUTE FUNCTION public.pos_guard_purchase();

CREATE OR REPLACE FUNCTION public.pos_guard_expense()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.pos_can('manage_expenses') THEN RAISE EXCEPTION 'Expense ki ijazat nahi'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER expenses_permission_guard BEFORE INSERT OR UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.pos_guard_expense();

REVOKE ALL ON FUNCTION public.pos_role(uuid), public.pos_can(text), public.pos_my_access(), public.pos_verify_pin(text), public.pos_set_member_role(uuid,text), public.pos_save_settings(jsonb,text), public.pos_cancel_sale(uuid,text), public.pos_cancel_sale_pin(uuid,text,text), public.pos_adjust_stock(uuid,numeric,text,text), public.pos_update_product(uuid,jsonb), public.pos_guard_purchase(), public.pos_guard_expense() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_role(uuid), public.pos_can(text), public.pos_my_access(), public.pos_verify_pin(text), public.pos_set_member_role(uuid,text), public.pos_save_settings(jsonb,text), public.pos_cancel_sale(uuid,text), public.pos_cancel_sale_pin(uuid,text,text), public.pos_adjust_stock(uuid,numeric,text,text), public.pos_update_product(uuid,jsonb) TO authenticated;

-- >>> FILE: drizzle/migrations/0021_pos_settings_hide_pin.sql <<<
REVOKE SELECT ON public.pos_settings FROM authenticated, anon;
GRANT SELECT (workspace_id, config, updated_at) ON public.pos_settings TO authenticated;

-- >>> FILE: drizzle/migrations/0022_pos_audit_hardening.sql <<<
-- Idempotency keys
ALTER TABLE public.pos_sales ADD COLUMN IF NOT EXISTS client_ref uuid;
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS client_ref uuid;
ALTER TABLE public.pos_payments ADD COLUMN IF NOT EXISTS client_ref uuid;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS client_ref uuid;
CREATE UNIQUE INDEX IF NOT EXISTS pos_sales_client_ref_uq ON public.pos_sales(workspace_id, client_ref) WHERE client_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS purchases_client_ref_uq ON public.purchases(workspace_id, client_ref) WHERE client_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pos_payments_client_ref_uq ON public.pos_payments(workspace_id, client_ref) WHERE client_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS expenses_client_ref_uq ON public.expenses(workspace_id, client_ref) WHERE client_ref IS NOT NULL;

-- Unique document numbers
CREATE UNIQUE INDEX IF NOT EXISTS pos_sales_doc_number_uq ON public.pos_sales(workspace_id, doc_type, doc_number);
CREATE UNIQUE INDEX IF NOT EXISTS purchases_doc_number_uq ON public.purchases(workspace_id, doc_number);

-- Missing indexes (ledgers, returns, reports, barcode lookup)
CREATE INDEX IF NOT EXISTS pos_payments_customer_idx ON public.pos_payments(customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pos_payments_supplier_idx ON public.pos_payments(supplier_id) WHERE supplier_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pos_payments_sale_idx ON public.pos_payments(sale_id) WHERE sale_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pos_payments_purchase_idx ON public.pos_payments(purchase_id) WHERE purchase_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pos_sale_items_product_idx ON public.pos_sale_items(product_id);
CREATE INDEX IF NOT EXISTS pos_sales_ref_sale_idx ON public.pos_sales(ref_sale_id) WHERE ref_sale_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pos_sales_ws_type_idx ON public.pos_sales(workspace_id, doc_type, created_at DESC);
CREATE INDEX IF NOT EXISTS purchase_items_purchase_idx ON public.purchase_items(purchase_id);
CREATE INDEX IF NOT EXISTS purchases_ws_created_idx ON public.purchases(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS purchases_supplier_idx ON public.purchases(supplier_id);
CREATE INDEX IF NOT EXISTS expenses_ws_date_idx ON public.expenses(workspace_id, expense_date);
CREATE INDEX IF NOT EXISTS products_ws_barcode_idx ON public.products(workspace_id, barcode) WHERE barcode IS NOT NULL;
CREATE INDEX IF NOT EXISTS products_ws_sku_idx ON public.products(workspace_id, sku) WHERE sku IS NOT NULL;
CREATE INDEX IF NOT EXISTS stock_movements_ref_idx ON public.stock_movements(ref_id) WHERE ref_id IS NOT NULL;

-- Financial rows may only be written through the audited transaction functions
DROP POLICY IF EXISTS "ws insert pos_sales" ON public.pos_sales;
DROP POLICY IF EXISTS "ws update pos_sales" ON public.pos_sales;
DROP POLICY IF EXISTS "ws insert pos_sale_items" ON public.pos_sale_items;
DROP POLICY IF EXISTS "ws update pos_sale_items" ON public.pos_sale_items;
DROP POLICY IF EXISTS "ws insert pos_payments" ON public.pos_payments;
DROP POLICY IF EXISTS "ws update pos_payments" ON public.pos_payments;
DROP POLICY IF EXISTS "ws insert purchases" ON public.purchases;
DROP POLICY IF EXISTS "ws update purchases" ON public.purchases;
DROP POLICY IF EXISTS "ws insert purchase_items" ON public.purchase_items;
DROP POLICY IF EXISTS "ws update purchase_items" ON public.purchase_items;

-- Close a held bill / quotation
CREATE OR REPLACE FUNCTION public.pos_close_doc(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_team_member(auth.uid()) THEN RAISE EXCEPTION 'Access denied'; END IF;
  UPDATE public.pos_sales SET status = 'converted', updated_at = now()
  WHERE id = _id AND workspace_id = public.current_workspace() AND doc_type IN ('held','quotation') AND status <> 'cancelled';
END $$;
REVOKE ALL ON FUNCTION public.pos_close_doc(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_close_doc(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_save_sale(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  dtype text := coalesce(_p->>'doc_type','sale');
  cref uuid := nullif(_p->>'client_ref','')::uuid;
  num text; sid uuid; ex record;
  cust uuid := nullif(_p->>'customer_id','')::uuid;
  v_phone text := nullif(regexp_replace(coalesce(_p->>'customer_phone',''),'\D','','g'),'');
  it jsonb; pay jsonb; pass int; amt numeric; remaining numeric;
  cost_sum numeric := 0; c numeric; prod uuid; pr record;
  gt numeric := round(coalesce((_p->>'grand_total')::numeric,0),2);
  paid_raw numeric := 0; paid numeric;
  pstatus text; inv uuid; sign int; refs record; sold numeric; back numeric;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF dtype NOT IN ('sale','quotation','held','return') THEN RAISE EXCEPTION 'Invalid document type'; END IF;
  IF gt < 0 THEN RAISE EXCEPTION 'Invalid total'; END IF;

  -- Idempotency: same request twice returns the first result
  IF cref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(ws::text || cref::text));
    SELECT id, doc_number, payment_status INTO ex FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref;
    IF FOUND THEN RETURN jsonb_build_object('id', ex.id, 'number', ex.doc_number, 'payment_status', ex.payment_status, 'duplicate', true); END IF;
  END IF;

  IF dtype = 'sale' AND coalesce((_p->>'discount_total')::numeric,0) > 0 AND NOT public.pos_can('apply_discount') THEN
    RAISE EXCEPTION 'Discount permission required';
  END IF;

  -- Returns: lock original bill and block over-return
  IF dtype = 'return' THEN
    SELECT * INTO refs FROM public.pos_sales WHERE id = nullif(_p->>'ref_sale_id','')::uuid AND workspace_id = ws FOR UPDATE;
    IF refs IS NULL OR refs.doc_type <> 'sale' OR refs.status = 'cancelled' THEN RAISE EXCEPTION 'Original invoice not found or cancelled'; END IF;
    FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
      prod := nullif(it->>'product_id','')::uuid;
      CONTINUE WHEN prod IS NULL;
      SELECT coalesce(sum(stock_qty),0) INTO sold FROM public.pos_sale_items WHERE sale_id = refs.id AND product_id = prod;
      SELECT coalesce(sum(i.stock_qty),0) INTO back FROM public.pos_sale_items i JOIN public.pos_sales s ON s.id = i.sale_id
        WHERE s.ref_sale_id = refs.id AND s.doc_type = 'return' AND s.status <> 'cancelled' AND i.product_id = prod;
      IF back + coalesce((it->>'stock_qty')::numeric,0) > sold + 0.0001 THEN RAISE EXCEPTION 'Return quantity exceeds sold quantity for %', it->>'name'; END IF;
    END LOOP;
  END IF;

  IF cust IS NULL AND v_phone IS NOT NULL AND length(v_phone) >= 10 THEN
    cust := public.pos_find_customer(ws, v_phone);
    IF cust IS NULL THEN
      INSERT INTO public.customers(phone, name, workspace_id, created_by)
      VALUES (v_phone, nullif(_p->>'customer_name',''), ws, uid)
      ON CONFLICT (workspace_id, phone) DO UPDATE SET updated_at = now()
      RETURNING id INTO cust;
    END IF;
  END IF;
  IF cust IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers x WHERE x.id = cust AND x.workspace_id = ws) THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  num := CASE dtype
    WHEN 'sale' THEN public.next_invoice_number()
    WHEN 'return' THEN 'SR-' || lpad(nextval('public.return_seq')::text,5,'0')
    WHEN 'quotation' THEN 'QT-' || lpad(nextval('public.quote_seq')::text,5,'0')
    ELSE 'HOLD-' || to_char(now(),'HH24MISS') || '-' || substr(md5(gen_random_uuid()::text),1,4) END;

  FOR pay IN SELECT * FROM jsonb_array_elements(coalesce(_p->'payments','[]'::jsonb)) LOOP
    IF pay->>'method' <> 'Credit' THEN paid_raw := paid_raw + greatest(coalesce((pay->>'amount')::numeric,0),0); END IF;
  END LOOP;
  paid_raw := round(paid_raw,2);
  paid := least(paid_raw, gt);

  pstatus := CASE WHEN dtype NOT IN ('sale','return') THEN dtype
    WHEN paid >= gt THEN 'paid' WHEN paid > 0 THEN 'partial' ELSE 'credit' END;

  INSERT INTO public.pos_sales(workspace_id, doc_type, doc_number, status, payment_status, customer_id, customer_name, customer_phone,
    subtotal, discount_total, tax_total, delivery, grand_total, paid_total, balance, notes, ref_sale_id, payload, created_by, client_ref)
  VALUES (ws, dtype, num, CASE WHEN dtype='held' THEN 'draft' ELSE 'completed' END, pstatus, cust,
    coalesce(nullif(_p->>'customer_name',''),'Walk-in'), v_phone,
    round(coalesce((_p->>'subtotal')::numeric,0),2), round(coalesce((_p->>'discount_total')::numeric,0),2), round(coalesce((_p->>'tax_total')::numeric,0),2),
    round(coalesce((_p->>'delivery')::numeric,0),2), gt, paid, gt - paid, _p->>'notes',
    nullif(_p->>'ref_sale_id','')::uuid, _p->'ui', uid, cref)
  RETURNING id INTO sid;

  sign := CASE dtype WHEN 'sale' THEN -1 WHEN 'return' THEN 1 ELSE 0 END;
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    prod := nullif(it->>'product_id','')::uuid; c := NULL;
    IF prod IS NOT NULL THEN
      SELECT purchase_price, is_active INTO pr FROM public.products WHERE id = prod AND workspace_id = ws;
      IF NOT FOUND THEN prod := NULL;
      ELSE
        IF dtype = 'sale' AND pr.is_active = false THEN RAISE EXCEPTION 'Product is inactive: %', it->>'name'; END IF;
        c := pr.purchase_price;
      END IF;
    END IF;
    c := round(coalesce(c,0) * coalesce((it->>'stock_qty')::numeric,0),2);
    cost_sum := cost_sum + c;
    INSERT INTO public.pos_sale_items(sale_id, workspace_id, product_id, name, sku, unit, rate_type, qty, stock_qty, rate, cost, discount, tax_percent, tax_amount, line_total, note)
    VALUES (sid, ws, prod, it->>'name', it->>'sku', it->>'unit', it->>'rate_type',
      (it->>'qty')::numeric, coalesce((it->>'stock_qty')::numeric,0), round((it->>'rate')::numeric,2), c,
      round(coalesce((it->>'discount')::numeric,0),2), coalesce((it->>'tax_percent')::numeric,0), round(coalesce((it->>'tax_amount')::numeric,0),2),
      round((it->>'line_total')::numeric,2), it->>'note');
    IF sign <> 0 THEN
      PERFORM public.pos_move_stock(ws, prod, sign * coalesce((it->>'stock_qty')::numeric,0),
        CASE dtype WHEN 'sale' THEN 'sale' ELSE 'sale_return' END, sid, num);
    END IF;
  END LOOP;
  UPDATE public.pos_sales SET cost_total = cost_sum WHERE id = sid;

  -- Record payments capped at the bill total (change returned is not income). Non-cash first, cash absorbs change.
  IF dtype IN ('sale','return') THEN
    remaining := gt;
    FOR pass IN 1..2 LOOP
      FOR pay IN SELECT * FROM jsonb_array_elements(coalesce(_p->'payments','[]'::jsonb)) LOOP
        CONTINUE WHEN pay->>'method' = 'Credit';
        CONTINUE WHEN (pass = 1 AND pay->>'method' = 'Cash') OR (pass = 2 AND pay->>'method' <> 'Cash');
        amt := least(round(coalesce((pay->>'amount')::numeric,0),2), remaining);
        IF amt > 0 THEN
          INSERT INTO public.pos_payments(workspace_id, direction, method, amount, customer_id, sale_id, kind, created_by)
          VALUES (ws, CASE dtype WHEN 'sale' THEN 'in' ELSE 'out' END, pay->>'method', amt, cust, sid,
            CASE dtype WHEN 'sale' THEN 'sale' ELSE 'refund' END, uid);
          remaining := remaining - amt;
        END IF;
      END LOOP;
    END LOOP;
  END IF;

  IF dtype = 'sale' THEN
    INSERT INTO public.invoices(invoice_number, customer_name, phone, total, payment_status, paid_at, payment_method, cod_amount, invoice_text, customer_id, created_by, workspace_id)
    VALUES (num, coalesce(nullif(_p->>'customer_name',''),'Walk-in'), v_phone, gt,
      CASE WHEN pstatus='credit' THEN 'unpaid' ELSE pstatus END,
      CASE WHEN pstatus='paid' THEN now() END, 'POS-' || coalesce(_p->>'method_label','Cash'),
      CASE WHEN pstatus='paid' THEN NULL ELSE gt-paid END,
      replace(coalesce(_p->>'invoice_text',''),'{{INVOICE}}',num), cust, uid, ws)
    RETURNING id INTO inv;
    UPDATE public.pos_sales SET invoice_id = inv WHERE id = sid;
  END IF;

  -- Converting held bill / quotation happens in the same transaction
  IF nullif(_p->>'convert_from_id','') IS NOT NULL THEN
    UPDATE public.pos_sales SET status = 'converted', updated_at = now()
    WHERE id = (_p->>'convert_from_id')::uuid AND workspace_id = ws AND doc_type IN ('held','quotation') AND status <> 'cancelled';
  END IF;

  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'create', 'pos_' || dtype, sid, jsonb_build_object('number',num,'total',gt), uid);

  RETURN jsonb_build_object('id', sid, 'number', num, 'payment_status', pstatus, 'change', greatest(paid_raw - gt, 0));
END $function$;

CREATE OR REPLACE FUNCTION public.pos_save_purchase(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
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
  IF cref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(ws::text || cref::text));
    SELECT id, doc_number INTO ex FROM public.purchases WHERE workspace_id = ws AND client_ref = cref;
    IF FOUND THEN RETURN jsonb_build_object('id', ex.id, 'number', ex.doc_number, 'duplicate', true); END IF;
  END IF;
  IF sup IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = sup AND s.workspace_id = ws) THEN
    RAISE EXCEPTION 'Supplier not found';
  END IF;
  num := CASE dtype WHEN 'purchase' THEN 'PUR-' ELSE 'PR-' END || lpad(nextval('public.purchase_seq')::text,5,'0');

  INSERT INTO public.purchases(workspace_id, doc_type, doc_number, payment_status, supplier_id, supplier_name, subtotal, discount_total, tax_total, grand_total, paid_total, balance, notes, ref_purchase_id, created_by, client_ref)
  VALUES (ws, dtype, num, CASE WHEN paid >= gt THEN 'paid' WHEN paid > 0 THEN 'partial' ELSE 'credit' END, sup,
    coalesce((SELECT name FROM public.suppliers WHERE id = sup), nullif(_p->>'supplier_name',''), 'Cash purchase'),
    round(coalesce((_p->>'subtotal')::numeric,0),2), round(coalesce((_p->>'discount_total')::numeric,0),2), round(coalesce((_p->>'tax_total')::numeric,0),2),
    gt, paid, gt - paid, _p->>'notes', nullif(_p->>'ref_purchase_id','')::uuid, uid, cref)
  RETURNING id INTO pid;

  sign := CASE dtype WHEN 'purchase' THEN 1 ELSE -1 END;
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    prod := nullif(it->>'product_id','')::uuid;
    IF prod IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.products x WHERE x.id = prod AND x.workspace_id = ws) THEN prod := NULL; END IF;
    INSERT INTO public.purchase_items(purchase_id, workspace_id, product_id, name, unit, qty, rate, discount, tax_percent, tax_amount, line_total, batch, expiry)
    VALUES (pid, ws, prod, it->>'name', it->>'unit', (it->>'qty')::numeric, round((it->>'rate')::numeric,2), round(coalesce((it->>'discount')::numeric,0),2),
      coalesce((it->>'tax_percent')::numeric,0), round(coalesce((it->>'tax_amount')::numeric,0),2), round((it->>'line_total')::numeric,2),
      nullif(it->>'batch',''), nullif(it->>'expiry','')::date);
    PERFORM public.pos_move_stock(ws, prod, sign * (it->>'qty')::numeric, CASE dtype WHEN 'purchase' THEN 'purchase' ELSE 'purchase_return' END, pid, num);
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

DROP FUNCTION IF EXISTS public.pos_party_payment(text, uuid, numeric, text, text);
CREATE FUNCTION public.pos_party_payment(_kind text, _party uuid, _amount numeric, _method text, _note text, _ref uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid(); pid uuid; amt numeric := round(_amount,2);
BEGIN
  IF uid IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF amt IS NULL OR amt <= 0 THEN RAISE EXCEPTION 'Invalid amount'; END IF;
  IF _ref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(ws::text || _ref::text));
    SELECT id INTO pid FROM public.pos_payments WHERE workspace_id = ws AND client_ref = _ref;
    IF FOUND THEN RETURN pid; END IF;
  END IF;
  IF _kind = 'supplier_payment' THEN
    IF NOT public.pos_can('manage_purchases') THEN RAISE EXCEPTION 'Purchase permission required'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id = _party AND workspace_id = ws) THEN RAISE EXCEPTION 'Supplier not found'; END IF;
    INSERT INTO public.pos_payments(workspace_id, direction, method, amount, supplier_id, kind, note, created_by, client_ref)
    VALUES (ws, 'out', _method, amt, _party, 'supplier_payment', _note, uid, _ref) RETURNING id INTO pid;
  ELSIF _kind = 'receipt' THEN
    IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = _party AND workspace_id = ws) THEN RAISE EXCEPTION 'Customer not found'; END IF;
    INSERT INTO public.pos_payments(workspace_id, direction, method, amount, customer_id, kind, note, created_by, client_ref)
    VALUES (ws, 'in', _method, amt, _party, 'receipt', _note, uid, _ref) RETURNING id INTO pid;
  ELSE RAISE EXCEPTION 'Invalid payment type'; END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'create', _kind, pid, jsonb_build_object('amount',amt,'method',_method), uid);
  RETURN pid;
END $function$;
REVOKE ALL ON FUNCTION public.pos_party_payment(text, uuid, numeric, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_party_payment(text, uuid, numeric, text, text, uuid) TO authenticated;

-- Cancel: block cancelling a sale that still has active returns (would double-restore stock)
CREATE OR REPLACE FUNCTION public.pos_cancel_sale_core(_id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE ws uuid := public.current_workspace(); s record; it record;
BEGIN
  IF NOT public.is_active_team_member(auth.uid()) THEN RAISE EXCEPTION 'Access denied'; END IF;
  SELECT * INTO s FROM public.pos_sales WHERE id = _id AND workspace_id = ws FOR UPDATE;
  IF s IS NULL OR s.status = 'cancelled' THEN RAISE EXCEPTION 'Invoice not found or already cancelled'; END IF;
  IF s.doc_type = 'sale' AND EXISTS (SELECT 1 FROM public.pos_sales r WHERE r.ref_sale_id = _id AND r.doc_type = 'return' AND r.status <> 'cancelled') THEN
    RAISE EXCEPTION 'Cancel the returns of this invoice first';
  END IF;
  IF s.doc_type IN ('sale','return') THEN
    FOR it IN SELECT * FROM public.pos_sale_items WHERE sale_id = _id LOOP
      PERFORM public.pos_move_stock(ws, it.product_id, CASE s.doc_type WHEN 'sale' THEN it.stock_qty ELSE -it.stock_qty END, 'cancel', _id, 'Cancel ' || s.doc_number);
    END LOOP;
    UPDATE public.pos_payments SET status = 'cancelled' WHERE sale_id = _id;
    UPDATE public.invoices SET payment_status = 'cancelled' WHERE id = s.invoice_id;
  END IF;
  UPDATE public.pos_sales SET status = 'cancelled', updated_at = now() WHERE id = _id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'cancel', 'pos_sale', _id, jsonb_build_object('reason', _reason), auth.uid());
END $function$;
REVOKE ALL ON FUNCTION public.pos_cancel_sale_core(uuid, text) FROM PUBLIC, anon, authenticated;

-- >>> FILE: drizzle/migrations/0023_pos_settings_printing_policies.sql <<<
CREATE OR REPLACE FUNCTION public.pos_perms(_role text)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $function$
  SELECT CASE _role
    WHEN 'admin' THEN ARRAY['view_pos','create_sale','edit_sale','return_sale','edit_price','apply_discount','cancel_invoice','view_reports','view_profit','edit_stock','edit_products','view_balances','manage_customers','manage_suppliers','manage_expenses','manage_purchases','manage_printers','manage_users','settings']
    WHEN 'manager' THEN ARRAY['view_pos','create_sale','edit_sale','return_sale','edit_price','apply_discount','cancel_invoice','view_reports','view_profit','edit_stock','edit_products','view_balances','manage_customers','manage_suppliers','manage_expenses','manage_purchases','manage_printers']
    WHEN 'salesman' THEN ARRAY['view_pos','create_sale','return_sale','apply_discount','view_balances','manage_customers']
    WHEN 'cashier' THEN ARRAY['view_pos','create_sale','return_sale','view_balances','manage_expenses','manage_customers']
    ELSE ARRAY['view_pos','create_sale'] END
$function$;

-- Audit events from the app (reprint, backup, print error, export)
CREATE OR REPLACE FUNCTION public.pos_log_event(_action text, _entity text, _entity_id uuid, _details jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_team_member(auth.uid()) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF _action NOT IN ('reprint','print','backup','export','print_error','pin_override') THEN RAISE EXCEPTION 'Invalid event'; END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (public.current_workspace(), _action, left(coalesce(_entity,'app'),40), _entity_id, coalesce(_details,'{}'::jsonb) - 'password' - 'pin', auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.pos_log_event(text,text,uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_log_event(text,text,uuid,jsonb) TO authenticated;

-- Settings save: log which sections changed; printers keys preserved unless sent
CREATE OR REPLACE FUNCTION public.pos_save_settings(_config jsonb, _pin text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions' AS $function$
DECLARE ws uuid := public.current_workspace(); old jsonb; newc jsonb; changed text[];
BEGIN
  IF NOT public.pos_can('settings') THEN RAISE EXCEPTION 'Settings permission required'; END IF;
  SELECT config INTO old FROM public.pos_settings WHERE workspace_id = ws;
  old := coalesce(old, '{}'::jsonb);
  newc := coalesce(_config,'{}'::jsonb);
  IF NOT newc ? 'printers' AND old ? 'printers' THEN newc := newc || jsonb_build_object('printers', old->'printers'); END IF;
  IF NOT newc ? 'printerDefaults' AND old ? 'printerDefaults' THEN newc := newc || jsonb_build_object('printerDefaults', old->'printerDefaults'); END IF;
  SELECT array_agg(k) INTO changed FROM (SELECT key k FROM jsonb_each(newc) WHERE old->key IS DISTINCT FROM value UNION SELECT key FROM jsonb_each(old) WHERE NOT newc ? key) x;
  INSERT INTO public.pos_settings(workspace_id, config, updated_by) VALUES (ws, newc, auth.uid())
  ON CONFLICT (workspace_id) DO UPDATE SET config = EXCLUDED.config, updated_at = now(), updated_by = auth.uid();
  IF _pin IS NOT NULL THEN
    IF _pin = '' THEN UPDATE public.pos_settings SET pin_hash = NULL WHERE workspace_id = ws;
    ELSIF _pin !~ '^\d{4,8}$' THEN RAISE EXCEPTION 'PIN 4-8 digits';
    ELSE UPDATE public.pos_settings SET pin_hash = extensions.crypt(_pin, extensions.gen_salt('bf')) WHERE workspace_id = ws; END IF;
  END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, 'settings_change', 'pos_settings', jsonb_build_object('sections', coalesce(to_jsonb(changed),'[]'::jsonb), 'pin_changed', _pin IS NOT NULL), auth.uid());
END $function$;

-- Printer configurations (settings OR manage_printers)
CREATE OR REPLACE FUNCTION public.pos_save_printers(_printers jsonb, _defaults jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT (public.pos_can('manage_printers') OR public.pos_can('settings')) THEN RAISE EXCEPTION 'Printer permission required'; END IF;
  IF jsonb_typeof(coalesce(_printers,'[]')) <> 'array' OR jsonb_array_length(coalesce(_printers,'[]')) > 30 THEN RAISE EXCEPTION 'Invalid printers'; END IF;
  INSERT INTO public.pos_settings(workspace_id, config, updated_by)
  VALUES (ws, jsonb_build_object('printers', coalesce(_printers,'[]'), 'printerDefaults', coalesce(_defaults,'{}')), auth.uid())
  ON CONFLICT (workspace_id) DO UPDATE SET config = public.pos_settings.config || jsonb_build_object('printers', coalesce(_printers,'[]'), 'printerDefaults', coalesce(_defaults,'{}')), updated_at = now(), updated_by = auth.uid();
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, 'printer_change', 'printers', jsonb_build_object('count', jsonb_array_length(coalesce(_printers,'[]')), 'defaults', coalesce(_defaults,'{}')), auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.pos_save_printers(jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_printers(jsonb,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_cfg_prefix(_cfg jsonb, _key text, _def text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(nullif(left(regexp_replace(coalesce(_cfg->'numbering'->>_key,''),'[^A-Za-z0-9/_-]','','g'),12),''), _def)
$$;

CREATE OR REPLACE FUNCTION public.pos_save_sale(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  cfg jsonb;
  role text;
  dtype text := coalesce(_p->>'doc_type','sale');
  cref uuid := nullif(_p->>'client_ref','')::uuid;
  num text; sid uuid; ex record;
  cust uuid := nullif(_p->>'customer_id','')::uuid;
  v_phone text := nullif(regexp_replace(coalesce(_p->>'customer_phone',''),'\D','','g'),'');
  it jsonb; pay jsonb; pass int; amt numeric; remaining numeric;
  cost_sum numeric := 0; c numeric; prod uuid; pr record;
  gt numeric := round(coalesce((_p->>'grand_total')::numeric,0),2);
  sub numeric := round(coalesce((_p->>'subtotal')::numeric,0),2);
  disc numeric := round(coalesce((_p->>'discount_total')::numeric,0),2);
  paid_raw numeric := 0; paid numeric;
  pstatus text; inv uuid; sign int; refs record; sold numeric; back numeric;
  lim numeric; bal numeric; maxd numeric;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF dtype NOT IN ('sale','quotation','held','return') THEN RAISE EXCEPTION 'Invalid document type'; END IF;
  IF gt < 0 THEN RAISE EXCEPTION 'Invalid total'; END IF;
  SELECT config INTO cfg FROM public.pos_settings WHERE workspace_id = ws;
  cfg := coalesce(cfg,'{}'::jsonb);
  role := public.pos_role(uid);

  IF cref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(ws::text || cref::text));
    SELECT id, doc_number, payment_status INTO ex FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref;
    IF FOUND THEN RETURN jsonb_build_object('id', ex.id, 'number', ex.doc_number, 'payment_status', ex.payment_status, 'duplicate', true); END IF;
  END IF;

  IF dtype = 'sale' AND disc > 0 THEN
    IF NOT public.pos_can('apply_discount') THEN RAISE EXCEPTION 'Discount permission required'; END IF;
    maxd := nullif(cfg->'sales'->>'maxCashierDiscountPct','')::numeric;
    IF maxd IS NOT NULL AND role NOT IN ('admin','manager') AND disc > round((sub * maxd / 100) + 0.005, 2) THEN
      RAISE EXCEPTION 'Discount exceeds the allowed maximum of %%%', maxd;
    END IF;
  END IF;
  IF dtype = 'return' AND NOT public.pos_can('return_sale') THEN RAISE EXCEPTION 'Return permission required'; END IF;

  IF dtype = 'return' THEN
    SELECT * INTO refs FROM public.pos_sales WHERE id = nullif(_p->>'ref_sale_id','')::uuid AND workspace_id = ws FOR UPDATE;
    IF refs IS NULL OR refs.doc_type <> 'sale' OR refs.status = 'cancelled' THEN RAISE EXCEPTION 'Original invoice not found or cancelled'; END IF;
    FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
      prod := nullif(it->>'product_id','')::uuid;
      CONTINUE WHEN prod IS NULL;
      SELECT coalesce(sum(stock_qty),0) INTO sold FROM public.pos_sale_items WHERE sale_id = refs.id AND product_id = prod;
      SELECT coalesce(sum(i.stock_qty),0) INTO back FROM public.pos_sale_items i JOIN public.pos_sales s ON s.id = i.sale_id
        WHERE s.ref_sale_id = refs.id AND s.doc_type = 'return' AND s.status <> 'cancelled' AND i.product_id = prod;
      IF back + coalesce((it->>'stock_qty')::numeric,0) > sold + 0.0001 THEN RAISE EXCEPTION 'Return quantity exceeds sold quantity for %', it->>'name'; END IF;
    END LOOP;
  END IF;

  FOR pay IN SELECT * FROM jsonb_array_elements(coalesce(_p->'payments','[]'::jsonb)) LOOP
    IF pay->>'method' <> 'Credit' THEN paid_raw := paid_raw + greatest(coalesce((pay->>'amount')::numeric,0),0); END IF;
  END LOOP;
  paid_raw := round(paid_raw,2);
  paid := least(paid_raw, gt);

  IF dtype = 'sale' AND paid < gt THEN
    IF coalesce(cfg->'sales'->>'requireCustomerForCredit','true') <> 'false' AND cust IS NULL AND v_phone IS NULL AND nullif(trim(coalesce(_p->>'customer_name','')),'') IS NULL THEN
      RAISE EXCEPTION 'Customer required for credit sale';
    END IF;
    IF (cfg->'customers'->>'requirePhoneForCredit') = 'true' AND cust IS NULL AND (v_phone IS NULL OR length(v_phone) < 10) THEN
      RAISE EXCEPTION 'Customer phone required for credit sale';
    END IF;
  END IF;

  IF cust IS NULL AND v_phone IS NOT NULL AND length(v_phone) >= 10 THEN
    cust := public.pos_find_customer(ws, v_phone);
    IF cust IS NULL THEN
      INSERT INTO public.customers(phone, name, workspace_id, created_by, credit_limit)
      VALUES (v_phone, nullif(_p->>'customer_name',''), ws, uid, nullif(cfg->'customers'->>'defaultCreditLimit','')::numeric)
      ON CONFLICT (workspace_id, phone) DO UPDATE SET updated_at = now()
      RETURNING id INTO cust;
    END IF;
  END IF;
  IF cust IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers x WHERE x.id = cust AND x.workspace_id = ws) THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  IF dtype = 'sale' AND paid < gt AND cust IS NOT NULL AND (cfg->'sales'->>'enforceCreditLimit') = 'true' THEN
    SELECT credit_limit, coalesce(opening_balance,0) INTO lim, bal FROM public.customers WHERE id = cust;
    IF lim IS NOT NULL THEN
      bal := bal + coalesce((SELECT sum(CASE WHEN doc_type='sale' THEN grand_total ELSE -grand_total END) FROM public.pos_sales WHERE customer_id = cust AND doc_type IN ('sale','return') AND status <> 'cancelled'),0)
                 - coalesce((SELECT sum(CASE WHEN direction='in' THEN amount ELSE -amount END) FROM public.pos_payments WHERE customer_id = cust AND status = 'completed'),0);
      IF bal + (gt - paid) > lim + 0.005 THEN RAISE EXCEPTION 'Credit limit exceeded (limit %, balance after sale %)', lim, round(bal + gt - paid, 2); END IF;
    END IF;
  END IF;

  num := CASE dtype
    WHEN 'sale' THEN regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-'))
    WHEN 'return' THEN public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0')
    WHEN 'quotation' THEN public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0')
    ELSE 'HOLD-' || to_char(now(),'HH24MISS') || '-' || substr(md5(gen_random_uuid()::text),1,4) END;

  pstatus := CASE WHEN dtype NOT IN ('sale','return') THEN dtype
    WHEN paid >= gt THEN 'paid' WHEN paid > 0 THEN 'partial' ELSE 'credit' END;

  INSERT INTO public.pos_sales(workspace_id, doc_type, doc_number, status, payment_status, customer_id, customer_name, customer_phone,
    subtotal, discount_total, tax_total, delivery, grand_total, paid_total, balance, notes, ref_sale_id, payload, created_by, client_ref)
  VALUES (ws, dtype, num, CASE WHEN dtype='held' THEN 'draft' ELSE 'completed' END, pstatus, cust,
    coalesce(nullif(_p->>'customer_name',''),'Walk-in'), v_phone,
    sub, disc, round(coalesce((_p->>'tax_total')::numeric,0),2),
    round(coalesce((_p->>'delivery')::numeric,0),2), gt, paid, gt - paid, _p->>'notes',
    nullif(_p->>'ref_sale_id','')::uuid, _p->'ui', uid, cref)
  RETURNING id INTO sid;

  sign := CASE dtype WHEN 'sale' THEN -1 WHEN 'return' THEN 1 ELSE 0 END;
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    prod := nullif(it->>'product_id','')::uuid; c := NULL;
    IF dtype = 'sale' AND (cfg->'inventory'->>'allowFractional') = 'false' AND (it->>'qty')::numeric <> trunc((it->>'qty')::numeric) THEN
      RAISE EXCEPTION 'Fractional quantity not allowed: %', it->>'name';
    END IF;
    IF prod IS NOT NULL THEN
      SELECT purchase_price, is_active, stock INTO pr FROM public.products WHERE id = prod AND workspace_id = ws FOR UPDATE;
      IF NOT FOUND THEN prod := NULL;
      ELSE
        IF dtype = 'sale' AND pr.is_active = false THEN RAISE EXCEPTION 'Product is inactive: %', it->>'name'; END IF;
        IF dtype = 'sale' AND (cfg->'inventory'->>'allowNegativeStock') = 'false' AND coalesce(cfg->'inventory'->>'trackStock','true') <> 'false'
           AND coalesce(pr.stock,0) < coalesce((it->>'stock_qty')::numeric,0) THEN
          RAISE EXCEPTION 'Insufficient stock: % (available %)', it->>'name', coalesce(pr.stock,0);
        END IF;
        c := pr.purchase_price;
      END IF;
    END IF;
    c := round(coalesce(c,0) * coalesce((it->>'stock_qty')::numeric,0),2);
    cost_sum := cost_sum + c;
    INSERT INTO public.pos_sale_items(sale_id, workspace_id, product_id, name, sku, unit, rate_type, qty, stock_qty, rate, cost, discount, tax_percent, tax_amount, line_total, note)
    VALUES (sid, ws, prod, it->>'name', it->>'sku', it->>'unit', it->>'rate_type',
      (it->>'qty')::numeric, coalesce((it->>'stock_qty')::numeric,0), round((it->>'rate')::numeric,2), c,
      round(coalesce((it->>'discount')::numeric,0),2), coalesce((it->>'tax_percent')::numeric,0), round(coalesce((it->>'tax_amount')::numeric,0),2),
      round((it->>'line_total')::numeric,2), it->>'note');
    IF sign <> 0 AND coalesce(cfg->'inventory'->>'trackStock','true') <> 'false' THEN
      PERFORM public.pos_move_stock(ws, prod, sign * coalesce((it->>'stock_qty')::numeric,0),
        CASE dtype WHEN 'sale' THEN 'sale' ELSE 'sale_return' END, sid, num);
    END IF;
  END LOOP;
  UPDATE public.pos_sales SET cost_total = cost_sum WHERE id = sid;

  IF dtype IN ('sale','return') THEN
    remaining := gt;
    FOR pass IN 1..2 LOOP
      FOR pay IN SELECT * FROM jsonb_array_elements(coalesce(_p->'payments','[]'::jsonb)) LOOP
        CONTINUE WHEN pay->>'method' = 'Credit';
        CONTINUE WHEN (pass = 1 AND pay->>'method' = 'Cash') OR (pass = 2 AND pay->>'method' <> 'Cash');
        amt := least(round(coalesce((pay->>'amount')::numeric,0),2), remaining);
        IF amt > 0 THEN
          INSERT INTO public.pos_payments(workspace_id, direction, method, amount, customer_id, sale_id, kind, created_by)
          VALUES (ws, CASE dtype WHEN 'sale' THEN 'in' ELSE 'out' END, left(pay->>'method',30), amt, cust, sid,
            CASE dtype WHEN 'sale' THEN 'sale' ELSE 'refund' END, uid);
          remaining := remaining - amt;
        END IF;
      END LOOP;
    END LOOP;
  END IF;

  IF dtype = 'sale' THEN
    INSERT INTO public.invoices(invoice_number, customer_name, phone, total, payment_status, paid_at, payment_method, cod_amount, invoice_text, customer_id, created_by, workspace_id)
    VALUES (num, coalesce(nullif(_p->>'customer_name',''),'Walk-in'), v_phone, gt,
      CASE WHEN pstatus='credit' THEN 'unpaid' ELSE pstatus END,
      CASE WHEN pstatus='paid' THEN now() END, 'POS-' || coalesce(_p->>'method_label','Cash'),
      CASE WHEN pstatus='paid' THEN NULL ELSE gt-paid END,
      replace(coalesce(_p->>'invoice_text',''),'{{INVOICE}}',num), cust, uid, ws)
    RETURNING id INTO inv;
    UPDATE public.pos_sales SET invoice_id = inv WHERE id = sid;
  END IF;

  IF nullif(_p->>'convert_from_id','') IS NOT NULL THEN
    UPDATE public.pos_sales SET status = 'converted', updated_at = now()
    WHERE id = (_p->>'convert_from_id')::uuid AND workspace_id = ws AND doc_type IN ('held','quotation') AND status <> 'cancelled';
  END IF;

  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'create', 'pos_' || dtype, sid, jsonb_build_object('number',num,'total',gt,'discount',disc), uid);

  RETURN jsonb_build_object('id', sid, 'number', num, 'payment_status', pstatus, 'change', greatest(paid_raw - gt, 0));
END $function$;

CREATE OR REPLACE FUNCTION public.pos_save_purchase(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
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
  num := CASE dtype WHEN 'purchase' THEN public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') ELSE public.pos_cfg_prefix(cfg,'purchaseReturnPrefix','PR-') END
         || lpad(nextval('public.purchase_seq')::text,5,'0');

  INSERT INTO public.purchases(workspace_id, doc_type, doc_number, payment_status, supplier_id, supplier_name, subtotal, discount_total, tax_total, grand_total, paid_total, balance, notes, ref_purchase_id, created_by, client_ref)
  VALUES (ws, dtype, num, CASE WHEN paid >= gt THEN 'paid' WHEN paid > 0 THEN 'partial' ELSE 'credit' END, sup,
    coalesce((SELECT name FROM public.suppliers WHERE id = sup), nullif(_p->>'supplier_name',''), 'Cash purchase'),
    round(coalesce((_p->>'subtotal')::numeric,0),2), round(coalesce((_p->>'discount_total')::numeric,0),2), round(coalesce((_p->>'tax_total')::numeric,0),2),
    gt, paid, gt - paid, _p->>'notes', nullif(_p->>'ref_purchase_id','')::uuid, uid, cref)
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

-- >>> FILE: drizzle/migrations/0024_products_pos_scope.sql <<<
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'rates';
ALTER TABLE public.products ADD CONSTRAINT products_scope_check CHECK (scope IN ('rates','pos'));
CREATE UNIQUE INDEX IF NOT EXISTS products_ws_norm_scope_key ON public.products (workspace_id, normalized_name, scope);
DROP INDEX IF EXISTS public.products_workspace_normalized_key;
CREATE INDEX IF NOT EXISTS products_ws_scope_idx ON public.products (workspace_id, scope);

-- >>> FILE: drizzle/migrations/0025_pos_update_product_sale_price.sql <<<
CREATE OR REPLACE FUNCTION public.pos_update_product(_id uuid, _p jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid();
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product edit ki ijazat nahi'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = _id AND workspace_id = ws) THEN RAISE EXCEPTION 'product not found'; END IF;
  UPDATE public.products SET
    sku = nullif(trim(_p->>'sku'),''), barcode = nullif(trim(_p->>'barcode'),''), category = nullif(trim(_p->>'category'),''), brand = nullif(trim(_p->>'brand'),''),
    purchase_price = nullif(_p->>'purchase_price','')::numeric, wholesale_price = nullif(_p->>'wholesale_price','')::numeric,
    min_sale_price = nullif(_p->>'min_sale_price','')::numeric, min_stock = nullif(_p->>'min_stock','')::numeric, tax_percent = nullif(_p->>'tax_percent','')::numeric,
    sale_price = CASE WHEN scope = 'pos' AND _p ? 'sale_price' AND nullif(_p->>'sale_price','') IS NOT NULL THEN greatest(0, (_p->>'sale_price')::numeric) ELSE sale_price END
  WHERE id = _id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'update', 'product', _id, _p, uid);
END $$;

-- >>> FILE: drizzle/migrations/0026_pos_bulk_update_products.sql <<<
CREATE OR REPLACE FUNCTION public.pos_bulk_update_products(_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid(); r jsonb; pid uuid; cur record; nm text; target numeric; diff numeric; cnt int := 0;
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product edit permission required'; END IF;
  IF jsonb_typeof(_rows) <> 'array' OR jsonb_array_length(_rows) > 2000 THEN RAISE EXCEPTION 'Invalid rows'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(_rows) LOOP
    pid := (r->>'id')::uuid;
    SELECT * INTO cur FROM public.products WHERE id = pid AND workspace_id = ws AND scope = 'pos' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
    nm := nullif(trim(coalesce(r->>'name','')),'');
    IF r ? 'name' AND nm IS NULL THEN RAISE EXCEPTION 'Product name khali nahi ho sakta'; END IF;
    UPDATE public.products SET
      name = CASE WHEN r ? 'name' THEN left(nm,200) ELSE name END,
      normalized_name = CASE WHEN r ? 'name' THEN lower(regexp_replace(nm,'\s+',' ','g')) ELSE normalized_name END,
      unit = CASE WHEN r ? 'unit' AND nullif(trim(r->>'unit'),'') IS NOT NULL THEN left(trim(r->>'unit'),20) ELSE unit END,
      sku = CASE WHEN r ? 'sku' THEN nullif(trim(r->>'sku'),'') ELSE sku END,
      barcode = CASE WHEN r ? 'barcode' THEN nullif(trim(r->>'barcode'),'') ELSE barcode END,
      category = CASE WHEN r ? 'category' THEN nullif(trim(r->>'category'),'') ELSE category END,
      brand = CASE WHEN r ? 'brand' THEN nullif(trim(r->>'brand'),'') ELSE brand END,
      sale_price = CASE WHEN r ? 'sale_price' AND nullif(r->>'sale_price','') IS NOT NULL THEN greatest(0, round((r->>'sale_price')::numeric,2)) ELSE sale_price END,
      purchase_price = CASE WHEN r ? 'purchase_price' THEN round(nullif(r->>'purchase_price','')::numeric,2) ELSE purchase_price END,
      wholesale_price = CASE WHEN r ? 'wholesale_price' THEN round(nullif(r->>'wholesale_price','')::numeric,2) ELSE wholesale_price END,
      min_sale_price = CASE WHEN r ? 'min_sale_price' THEN round(nullif(r->>'min_sale_price','')::numeric,2) ELSE min_sale_price END,
      min_stock = CASE WHEN r ? 'min_stock' THEN nullif(r->>'min_stock','')::numeric ELSE min_stock END,
      tax_percent = CASE WHEN r ? 'tax_percent' THEN nullif(r->>'tax_percent','')::numeric ELSE tax_percent END,
      is_active = CASE WHEN r ? 'is_active' THEN (r->>'is_active')::boolean ELSE is_active END
    WHERE id = pid;
    IF r ? 'stock' AND nullif(r->>'stock','') IS NOT NULL THEN
      target := (r->>'stock')::numeric;
      diff := target - coalesce(cur.stock,0);
      IF diff <> 0 THEN
        IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock edit permission required'; END IF;
        PERFORM public.pos_move_stock(ws, pid, diff, CASE WHEN diff > 0 THEN 'adjust_in' ELSE 'adjust_out' END, NULL, 'Bulk update');
      END IF;
    END IF;
    cnt := cnt + 1;
  END LOOP;
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, 'bulk_update', 'product', jsonb_build_object('count', cnt), uid);
  RETURN jsonb_build_object('updated', cnt);
END $$;
REVOKE ALL ON FUNCTION public.pos_bulk_update_products(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_bulk_update_products(jsonb) TO authenticated;

-- >>> FILE: drizzle/migrations/0027_pos_create_delete_products.sql <<<
CREATE OR REPLACE FUNCTION public.pos_create_product(_p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid := public.current_workspace(); nm text; nn text; pid uuid; st numeric;
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product add karne ki ijazat nahi'; END IF;
  nm := left(btrim(coalesce(_p->>'name','')), 200);
  IF nm = '' THEN RAISE EXCEPTION 'Product name likhein'; END IF;
  nn := lower(regexp_replace(nm, '\s+', ' ', 'g'));
  SELECT id INTO pid FROM products WHERE workspace_id = ws AND scope = 'pos' AND normalized_name = nn FOR UPDATE;
  IF pid IS NOT NULL AND EXISTS (SELECT 1 FROM products WHERE id = pid AND is_active) THEN RAISE EXCEPTION 'Is naam ka product pehle se maujood hai'; END IF;
  IF pid IS NULL THEN
    INSERT INTO products (workspace_id, scope, name, normalized_name, unit, sale_price, stock, is_active)
    VALUES (ws, 'pos', nm, nn, 'piece', 0, 0, true) RETURNING id INTO pid;
  END IF;
  UPDATE products SET name = nm, is_active = true,
    unit = coalesce(nullif(btrim(_p->>'unit'), ''), 'piece'),
    sku = nullif(btrim(_p->>'sku'), ''), barcode = nullif(btrim(_p->>'barcode'), ''),
    category = nullif(btrim(_p->>'category'), ''), brand = nullif(btrim(_p->>'brand'), ''),
    sale_price = round(greatest(coalesce(nullif(_p->>'sale_price','')::numeric, 0), 0), 2),
    purchase_price = round(nullif(_p->>'purchase_price','')::numeric, 2),
    wholesale_price = round(nullif(_p->>'wholesale_price','')::numeric, 2),
    min_stock = nullif(_p->>'min_stock','')::numeric,
    tax_percent = nullif(_p->>'tax_percent','')::numeric,
    updated_at = now()
  WHERE id = pid;
  st := coalesce(nullif(_p->>'stock','')::numeric, 0) - (SELECT stock FROM products WHERE id = pid);
  IF st <> 0 THEN PERFORM public.pos_move_stock(ws, pid, st, CASE WHEN st > 0 THEN 'opening' ELSE 'adjust_out' END, NULL, 'Naya item'); END IF;
  INSERT INTO audit_log (workspace_id, action, entity, entity_id, created_by) VALUES (ws, 'create', 'product', pid, auth.uid());
  RETURN pid;
END $$;

CREATE OR REPLACE FUNCTION public.pos_delete_products(_ids uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid := public.current_workspace(); n integer;
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product delete karne ki ijazat nahi'; END IF;
  IF coalesce(array_length(_ids,1),0) > 2000 THEN RAISE EXCEPTION 'Zyada products'; END IF;
  UPDATE products SET is_active = false, updated_at = now() WHERE id = ANY(_ids) AND workspace_id = ws AND scope = 'pos' AND is_active;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO audit_log (workspace_id, action, entity, details, created_by) VALUES (ws, 'delete', 'product', jsonb_build_object('ids', to_jsonb(_ids), 'count', n), auth.uid());
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.pos_create_product(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pos_delete_products(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_create_product(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pos_delete_products(uuid[]) TO authenticated;

-- >>> FILE: drizzle/migrations/0028_accounting_module.sql <<<

-- ================= Permissions =================
CREATE OR REPLACE FUNCTION public.pos_perms(_role text)
 RETURNS text[] LANGUAGE sql IMMUTABLE
AS $function$
  SELECT CASE _role
    WHEN 'admin' THEN ARRAY['view_pos','create_sale','edit_sale','return_sale','edit_price','apply_discount','cancel_invoice','view_reports','view_profit','edit_stock','edit_products','view_balances','manage_customers','manage_suppliers','manage_expenses','manage_purchases','manage_printers','manage_users','settings',
      'view_accounting','create_journal','post_journal','view_ledger','view_trial_balance','view_pnl','view_balance_sheet','view_ar_ap','manage_accounts','close_period']
    WHEN 'manager' THEN ARRAY['view_pos','create_sale','edit_sale','return_sale','edit_price','apply_discount','cancel_invoice','view_reports','view_profit','edit_stock','edit_products','view_balances','manage_customers','manage_suppliers','manage_expenses','manage_purchases','manage_printers',
      'view_accounting','create_journal','view_ledger','view_trial_balance','view_pnl','view_balance_sheet','view_ar_ap']
    WHEN 'salesman' THEN ARRAY['view_pos','create_sale','return_sale','apply_discount','view_balances','manage_customers']
    WHEN 'cashier' THEN ARRAY['view_pos','create_sale','return_sale','view_balances','manage_expenses','manage_customers']
    ELSE ARRAY['view_pos','create_sale'] END
$function$;

-- ================= Tables =================
CREATE TABLE public.acc_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('asset','liability','equity','income','cogs','expense')),
  parent_id uuid REFERENCES public.acc_accounts(id) ON DELETE RESTRICT,
  opening_balance numeric NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  is_system boolean NOT NULL DEFAULT false,
  system_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, code)
);
CREATE UNIQUE INDEX acc_accounts_sys_key ON public.acc_accounts(workspace_id, system_key) WHERE system_key IS NOT NULL;
GRANT SELECT ON public.acc_accounts TO authenticated;
GRANT ALL ON public.acc_accounts TO service_role;
ALTER TABLE public.acc_accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "acc accounts read" ON public.acc_accounts FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace() AND public.pos_can('view_accounting'));

CREATE TABLE public.acc_journals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  entry_date date NOT NULL,
  reference text,
  description text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted','cancelled')),
  source_type text NOT NULL DEFAULT 'manual',
  source_id uuid,
  reversal_of uuid REFERENCES public.acc_journals(id),
  reversed_by uuid REFERENCES public.acc_journals(id),
  total numeric NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  posted_at timestamptz,
  posted_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX acc_journals_source_uq ON public.acc_journals(workspace_id, source_type, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX acc_journals_ws_date ON public.acc_journals(workspace_id, entry_date);
GRANT SELECT ON public.acc_journals TO authenticated;
GRANT ALL ON public.acc_journals TO service_role;
ALTER TABLE public.acc_journals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "acc journals read" ON public.acc_journals FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace() AND public.pos_can('view_accounting'));

CREATE TABLE public.acc_journal_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_id uuid NOT NULL REFERENCES public.acc_journals(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  account_id uuid NOT NULL REFERENCES public.acc_accounts(id) ON DELETE RESTRICT,
  debit numeric NOT NULL DEFAULT 0,
  credit numeric NOT NULL DEFAULT 0,
  memo text,
  line_no int NOT NULL DEFAULT 0,
  CHECK (debit >= 0 AND credit >= 0 AND (debit = 0 OR credit = 0) AND (debit + credit) > 0)
);
CREATE INDEX acc_lines_journal ON public.acc_journal_lines(journal_id);
CREATE INDEX acc_lines_account ON public.acc_journal_lines(workspace_id, account_id);
GRANT SELECT ON public.acc_journal_lines TO authenticated;
GRANT ALL ON public.acc_journal_lines TO service_role;
ALTER TABLE public.acc_journal_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY "acc lines read" ON public.acc_journal_lines FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace() AND public.pos_can('view_accounting'));

CREATE TABLE public.acc_settings (
  workspace_id uuid PRIMARY KEY,
  fy_start date,
  fy_end date,
  lock_date date,
  credit_days int NOT NULL DEFAULT 30,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
GRANT SELECT ON public.acc_settings TO authenticated;
GRANT ALL ON public.acc_settings TO service_role;
ALTER TABLE public.acc_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "acc settings read" ON public.acc_settings FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace() AND public.pos_can('view_accounting'));

-- ================= Integrity guards =================
CREATE OR REPLACE FUNCTION public.acc_guard_journal() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE lk date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'Posted or cancelled journals cannot be deleted'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'posted' THEN
    IF NEW.status <> 'posted' OR NEW.entry_date <> OLD.entry_date OR NEW.total <> OLD.total
       OR NEW.source_id IS DISTINCT FROM OLD.source_id OR NEW.workspace_id <> OLD.workspace_id THEN
      RAISE EXCEPTION 'Posted journals cannot be edited. Reverse it instead.';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'cancelled' AND NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'Cancelled journals cannot be reopened';
  END IF;
  IF NEW.status = 'posted' AND (TG_OP = 'INSERT' OR OLD.status <> 'posted') THEN
    SELECT lock_date INTO lk FROM public.acc_settings WHERE workspace_id = NEW.workspace_id;
    IF lk IS NOT NULL AND NEW.entry_date <= lk THEN RAISE EXCEPTION 'Period is locked up to %', lk; END IF;
    IF (SELECT coalesce(sum(debit),0) <> coalesce(sum(credit),0) OR coalesce(sum(debit),0) = 0 FROM public.acc_journal_lines WHERE journal_id = NEW.id) THEN
      RAISE EXCEPTION 'Journal is not balanced (total debit must equal total credit)';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER acc_guard_journal BEFORE INSERT OR UPDATE OR DELETE ON public.acc_journals FOR EACH ROW EXECUTE FUNCTION public.acc_guard_journal();

CREATE OR REPLACE FUNCTION public.acc_guard_line() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM public.acc_journals WHERE id = coalesce(NEW.journal_id, OLD.journal_id);
  IF st IS NOT NULL AND st <> 'draft' THEN RAISE EXCEPTION 'Lines of posted journals cannot be changed'; END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER acc_guard_line BEFORE INSERT OR UPDATE OR DELETE ON public.acc_journal_lines FOR EACH ROW EXECUTE FUNCTION public.acc_guard_line();

-- ================= Default chart =================
CREATE OR REPLACE FUNCTION public.acc_ensure_accounts(_ws uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r record;
BEGIN
  IF _ws IS NULL OR EXISTS (SELECT 1 FROM public.acc_accounts WHERE workspace_id = _ws AND system_key = 'other_expenses') THEN RETURN; END IF;
  FOR r IN SELECT * FROM (VALUES
    ('cash','1000','Cash','asset'),('bank','1010','Bank','asset'),('ar','1100','Accounts Receivable','asset'),
    ('inventory','1200','Inventory','asset'),
    ('ap','2000','Accounts Payable','liability'),('tax','2100','Sales Tax Payable','liability'),
    ('capital','3000','Capital','equity'),('drawings','3100','Drawings','equity'),
    ('retained','3200','Retained Earnings','equity'),('opening_equity','3900','Opening Balance Equity','equity'),
    ('sales','4000','Sales','income'),('sales_returns','4010','Sales Returns','income'),('other_income','4100','Other Income','income'),
    ('cogs','5000','Cost of Goods Sold','cogs'),('purchases','5100','Purchases','cogs'),('purchase_returns','5110','Purchase Returns','cogs'),
    ('expenses','6000','Expenses','expense'),('other_expenses','6900','Other Expenses','expense')
  ) v(k,c,n,t) LOOP
    INSERT INTO public.acc_accounts(workspace_id, code, name, type, is_system, system_key)
    VALUES (_ws, r.c, r.n, r.t, true, r.k)
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.acc_sys(_ws uuid, _key text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT id FROM public.acc_accounts WHERE workspace_id = _ws AND system_key = _key
$$;

CREATE OR REPLACE FUNCTION public.acc_expense_account(_ws uuid, _cat text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE pid uuid := public.acc_sys(_ws,'expenses'); aid uuid; n int;
BEGIN
  IF coalesce(trim(_cat),'') = '' THEN RETURN pid; END IF;
  SELECT id INTO aid FROM public.acc_accounts WHERE workspace_id = _ws AND parent_id = pid AND lower(name) = lower(trim(_cat));
  IF aid IS NOT NULL THEN RETURN aid; END IF;
  SELECT coalesce(max(code::int),6000) + 1 INTO n FROM public.acc_accounts WHERE workspace_id = _ws AND code ~ '^60[0-9]{2}$';
  WHILE EXISTS (SELECT 1 FROM public.acc_accounts WHERE workspace_id = _ws AND code = n::text) LOOP n := n + 1; END LOOP;
  INSERT INTO public.acc_accounts(workspace_id, code, name, type, parent_id) VALUES (_ws, n::text, left(trim(_cat),100), 'expense', pid) RETURNING id INTO aid;
  RETURN aid;
END $$;

-- ================= Journal creation helper =================
-- _lines: [{a: account uuid, d: numeric, c: numeric, m: memo}]
CREATE OR REPLACE FUNCTION public.acc_make_journal(_ws uuid, _date date, _ref text, _desc text, _stype text, _sid uuid, _lines jsonb, _reversal_of uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE jid uuid; l jsonb; td numeric := 0; tc numeric := 0; lk date; d date := _date; i int := 0; dv numeric; cv numeric;
BEGIN
  FOR l IN SELECT * FROM jsonb_array_elements(_lines) LOOP
    td := td + round(coalesce((l->>'d')::numeric,0),2); tc := tc + round(coalesce((l->>'c')::numeric,0),2);
  END LOOP;
  IF td = 0 AND tc = 0 THEN RETURN NULL; END IF;
  IF td <> tc THEN RAISE EXCEPTION 'Unbalanced auto journal % %', _stype, _sid; END IF;
  SELECT lock_date INTO lk FROM public.acc_settings WHERE workspace_id = _ws;
  IF lk IS NOT NULL AND d <= lk THEN d := lk + 1; END IF;
  INSERT INTO public.acc_journals(workspace_id, entry_date, reference, description, status, source_type, source_id, reversal_of, total, created_by)
  VALUES (_ws, d, left(_ref,120), left(_desc,300), 'draft', _stype, _sid, _reversal_of, td, auth.uid())
  ON CONFLICT (workspace_id, source_type, source_id) WHERE source_id IS NOT NULL DO NOTHING
  RETURNING id INTO jid;
  IF jid IS NULL THEN RETURN NULL; END IF;
  FOR l IN SELECT * FROM jsonb_array_elements(_lines) LOOP
    dv := round(coalesce((l->>'d')::numeric,0),2); cv := round(coalesce((l->>'c')::numeric,0),2);
    CONTINUE WHEN dv = 0 AND cv = 0;
    IF dv < 0 THEN cv := cv - dv; dv := 0; END IF;
    IF cv < 0 THEN dv := dv - cv; cv := 0; END IF;
    i := i + 1;
    INSERT INTO public.acc_journal_lines(journal_id, workspace_id, account_id, debit, credit, memo, line_no)
    VALUES (jid, _ws, (l->>'a')::uuid, dv, cv, l->>'m', i);
  END LOOP;
  UPDATE public.acc_journals SET status = 'posted', posted_at = now(), posted_by = auth.uid() WHERE id = jid;
  RETURN jid;
END $$;

-- Reverse a posted journal (mirror lines), idempotent per original journal
CREATE OR REPLACE FUNCTION public.acc_reverse_core(_jid uuid, _date date, _why text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE j record; lines jsonb; rid uuid;
BEGIN
  SELECT * INTO j FROM public.acc_journals WHERE id = _jid FOR UPDATE;
  IF j IS NULL OR j.status <> 'posted' OR j.reversed_by IS NOT NULL OR j.reversal_of IS NOT NULL THEN RETURN NULL; END IF;
  SELECT jsonb_agg(jsonb_build_object('a', account_id, 'd', credit, 'c', debit, 'm', memo) ORDER BY line_no) INTO lines FROM public.acc_journal_lines WHERE journal_id = _jid;
  rid := public.acc_make_journal(j.workspace_id, _date, 'REV ' || coalesce(j.reference,''), coalesce(_why, 'Reversal of ' || coalesce(j.reference,'journal')), 'reversal', _jid, lines, _jid);
  IF rid IS NOT NULL THEN UPDATE public.acc_journals SET reversed_by = rid WHERE id = _jid; END IF;
  RETURN rid;
END $$;

-- ================= Automatic posting from operational transactions =================
CREATE OR REPLACE FUNCTION public.acc_post_source(_type text, _id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s record; ws uuid; active boolean; jid uuid; d date; money uuid; net numeric; lines jsonb;
BEGIN
  IF _type = 'sale' THEN
    SELECT * INTO s FROM public.pos_sales WHERE id = _id;
    IF s IS NULL OR s.doc_type NOT IN ('sale','return') THEN RETURN; END IF;
    ws := s.workspace_id; active := s.status <> 'cancelled';
  ELSIF _type = 'payment' THEN
    SELECT * INTO s FROM public.pos_payments WHERE id = _id;
    IF s IS NULL THEN RETURN; END IF;
    ws := s.workspace_id; active := s.status = 'completed';
  ELSIF _type = 'purchase' THEN
    SELECT * INTO s FROM public.purchases WHERE id = _id;
    IF s IS NULL THEN RETURN; END IF;
    ws := s.workspace_id; active := s.status <> 'cancelled';
  ELSIF _type = 'expense' THEN
    SELECT * INTO s FROM public.expenses WHERE id = _id;
    IF s IS NULL THEN RETURN; END IF;
    ws := s.workspace_id; active := s.status = 'completed';
  ELSE RETURN; END IF;

  PERFORM public.acc_ensure_accounts(ws);
  SELECT id INTO jid FROM public.acc_journals WHERE workspace_id = ws AND source_type = _type AND source_id = _id;

  IF NOT active THEN
    IF jid IS NOT NULL THEN PERFORM public.acc_reverse_core(jid, (now() AT TIME ZONE 'Asia/Karachi')::date, 'Auto reversal (cancelled)'); END IF;
    RETURN;
  END IF;
  IF jid IS NOT NULL THEN RETURN; END IF;

  d := (s.created_at AT TIME ZONE 'Asia/Karachi')::date;
  IF _type = 'sale' THEN
    net := s.grand_total - s.tax_total;
    IF s.doc_type = 'sale' THEN
      lines := jsonb_build_array(
        jsonb_build_object('a', public.acc_sys(ws,'ar'), 'd', s.grand_total, 'm', 'Invoice'),
        jsonb_build_object('a', public.acc_sys(ws,'sales'), 'c', net),
        jsonb_build_object('a', public.acc_sys(ws,'tax'), 'c', s.tax_total),
        jsonb_build_object('a', public.acc_sys(ws,'cogs'), 'd', s.cost_total),
        jsonb_build_object('a', public.acc_sys(ws,'inventory'), 'c', s.cost_total));
    ELSE
      lines := jsonb_build_array(
        jsonb_build_object('a', public.acc_sys(ws,'sales_returns'), 'd', net),
        jsonb_build_object('a', public.acc_sys(ws,'tax'), 'd', s.tax_total),
        jsonb_build_object('a', public.acc_sys(ws,'ar'), 'c', s.grand_total, 'm', 'Return'),
        jsonb_build_object('a', public.acc_sys(ws,'inventory'), 'd', s.cost_total),
        jsonb_build_object('a', public.acc_sys(ws,'cogs'), 'c', s.cost_total));
    END IF;
    PERFORM public.acc_make_journal(ws, d, s.doc_number, CASE s.doc_type WHEN 'sale' THEN 'Sale' ELSE 'Sales return' END || ' - ' || coalesce(s.customer_name,''), 'sale', _id, lines);
  ELSIF _type = 'purchase' THEN
    IF s.doc_type = 'purchase' THEN
      lines := jsonb_build_array(jsonb_build_object('a', public.acc_sys(ws,'inventory'), 'd', s.grand_total), jsonb_build_object('a', public.acc_sys(ws,'ap'), 'c', s.grand_total));
    ELSE
      lines := jsonb_build_array(jsonb_build_object('a', public.acc_sys(ws,'ap'), 'd', s.grand_total), jsonb_build_object('a', public.acc_sys(ws,'inventory'), 'c', s.grand_total));
    END IF;
    PERFORM public.acc_make_journal(ws, d, s.doc_number, CASE s.doc_type WHEN 'purchase' THEN 'Purchase' ELSE 'Purchase return' END || ' - ' || coalesce(s.supplier_name,''), 'purchase', _id, lines);
  ELSIF _type = 'payment' THEN
    money := public.acc_sys(ws, CASE WHEN s.method = 'Cash' THEN 'cash' ELSE 'bank' END);
    IF s.kind IN ('sale','receipt') OR (s.direction = 'in' AND s.customer_id IS NOT NULL AND s.supplier_id IS NULL AND s.kind NOT IN ('purchase_refund')) THEN
      lines := jsonb_build_array(jsonb_build_object('a', money, 'd', s.amount), jsonb_build_object('a', public.acc_sys(ws,'ar'), 'c', s.amount));
    ELSIF s.kind = 'refund' THEN
      lines := jsonb_build_array(jsonb_build_object('a', public.acc_sys(ws,'ar'), 'd', s.amount), jsonb_build_object('a', money, 'c', s.amount));
    ELSIF s.kind IN ('purchase','supplier_payment') THEN
      lines := jsonb_build_array(jsonb_build_object('a', public.acc_sys(ws,'ap'), 'd', s.amount), jsonb_build_object('a', money, 'c', s.amount));
    ELSIF s.kind = 'purchase_refund' THEN
      lines := jsonb_build_array(jsonb_build_object('a', money, 'd', s.amount), jsonb_build_object('a', public.acc_sys(ws,'ap'), 'c', s.amount));
    ELSE RETURN; END IF;
    PERFORM public.acc_make_journal(ws, d, left(s.kind || ' ' || s.method, 120), coalesce(s.note, initcap(replace(s.kind,'_',' '))), 'payment', _id, lines);
  ELSIF _type = 'expense' THEN
    money := public.acc_sys(ws, CASE WHEN s.method = 'Cash' THEN 'cash' ELSE 'bank' END);
    lines := jsonb_build_array(jsonb_build_object('a', public.acc_expense_account(ws, s.category), 'd', s.amount), jsonb_build_object('a', money, 'c', s.amount));
    PERFORM public.acc_make_journal(ws, s.expense_date, 'EXP ' || s.category, coalesce(s.description, s.category), 'expense', _id, lines);
  END IF;
END $$;

-- Trigger wrapper: accounting failures never block POS
CREATE OR REPLACE FUNCTION public.acc_on_source() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  BEGIN
    PERFORM public.acc_post_source(TG_ARGV[0], NEW.id);
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
      VALUES (NEW.workspace_id, 'acc_error', TG_ARGV[0], NEW.id, jsonb_build_object('error', SQLERRM), auth.uid());
    EXCEPTION WHEN OTHERS THEN NULL; END;
  END;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER acc_pos_sales AFTER INSERT OR UPDATE ON public.pos_sales DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.acc_on_source('sale');
CREATE CONSTRAINT TRIGGER acc_pos_payments AFTER INSERT OR UPDATE ON public.pos_payments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.acc_on_source('payment');
CREATE CONSTRAINT TRIGGER acc_purchases AFTER INSERT OR UPDATE ON public.purchases DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.acc_on_source('purchase');
CREATE CONSTRAINT TRIGGER acc_expenses AFTER INSERT OR UPDATE ON public.expenses DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.acc_on_source('expense');

-- Backfill / resync (idempotent)
CREATE OR REPLACE FUNCTION public.acc_sync_all() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); r record; n int := 0;
BEGIN
  IF NOT public.pos_can('view_accounting') THEN RAISE EXCEPTION 'Accounting permission required'; END IF;
  PERFORM public.acc_ensure_accounts(ws);
  FOR r IN
    SELECT 'sale' t, id, created_at FROM public.pos_sales WHERE workspace_id = ws AND doc_type IN ('sale','return')
    UNION ALL SELECT 'purchase', id, created_at FROM public.purchases WHERE workspace_id = ws
    UNION ALL SELECT 'payment', id, created_at FROM public.pos_payments WHERE workspace_id = ws
    UNION ALL SELECT 'expense', id, created_at FROM public.expenses WHERE workspace_id = ws
    ORDER BY created_at
  LOOP
    PERFORM public.acc_post_source(r.t, r.id); n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- ================= Manual journal RPCs =================
CREATE OR REPLACE FUNCTION public.acc_save_journal(_p jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid(); jid uuid := nullif(_p->>'id','')::uuid; l jsonb;
  td numeric := 0; tc numeric := 0; dv numeric; cv numeric; i int := 0; st text; lk date; d date := (_p->>'date')::date;
BEGIN
  IF uid IS NULL OR NOT public.pos_can('create_journal') THEN RAISE EXCEPTION 'Journal permission required'; END IF;
  PERFORM public.acc_ensure_accounts(ws);
  IF d IS NULL THEN RAISE EXCEPTION 'Date is required'; END IF;
  IF jsonb_array_length(coalesce(_p->'lines','[]'::jsonb)) < 2 THEN RAISE EXCEPTION 'At least two lines are required'; END IF;
  FOR l IN SELECT * FROM jsonb_array_elements(_p->'lines') LOOP
    dv := round(coalesce((l->>'debit')::numeric,0),2); cv := round(coalesce((l->>'credit')::numeric,0),2);
    IF dv < 0 OR cv < 0 OR (dv > 0 AND cv > 0) OR (dv = 0 AND cv = 0) THEN RAISE EXCEPTION 'Each line needs either a debit or a credit amount'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.acc_accounts WHERE id = (l->>'account_id')::uuid AND workspace_id = ws AND is_active) THEN RAISE EXCEPTION 'Invalid or inactive account'; END IF;
    td := td + dv; tc := tc + cv;
  END LOOP;
  IF td <> tc THEN RAISE EXCEPTION 'Journal is not balanced: debit % vs credit %', td, tc; END IF;
  IF jid IS NULL THEN
    INSERT INTO public.acc_journals(workspace_id, entry_date, reference, description, status, source_type, total, created_by)
    VALUES (ws, d, left(_p->>'reference',120), left(_p->>'description',300), 'draft', 'manual', td, uid) RETURNING id INTO jid;
  ELSE
    SELECT status INTO st FROM public.acc_journals WHERE id = jid AND workspace_id = ws AND source_type = 'manual' FOR UPDATE;
    IF st IS NULL THEN RAISE EXCEPTION 'Journal not found'; END IF;
    IF st <> 'draft' THEN RAISE EXCEPTION 'Only draft journals can be edited'; END IF;
    UPDATE public.acc_journals SET entry_date = d, reference = left(_p->>'reference',120), description = left(_p->>'description',300), total = td WHERE id = jid;
    DELETE FROM public.acc_journal_lines WHERE journal_id = jid;
  END IF;
  FOR l IN SELECT * FROM jsonb_array_elements(_p->'lines') LOOP
    i := i + 1;
    INSERT INTO public.acc_journal_lines(journal_id, workspace_id, account_id, debit, credit, memo, line_no)
    VALUES (jid, ws, (l->>'account_id')::uuid, round(coalesce((l->>'debit')::numeric,0),2), round(coalesce((l->>'credit')::numeric,0),2), left(l->>'memo',200), i);
  END LOOP;
  IF coalesce((_p->>'post')::boolean, false) THEN PERFORM public.acc_post_journal(jid); END IF;
  RETURN jid;
END $$;

CREATE OR REPLACE FUNCTION public.acc_post_journal(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('post_journal') THEN RAISE EXCEPTION 'Post journal permission required'; END IF;
  UPDATE public.acc_journals SET status = 'posted', posted_at = now(), posted_by = auth.uid()
  WHERE id = _id AND workspace_id = ws AND status = 'draft';
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft journal not found'; END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'post', 'journal', _id, '{}'::jsonb, auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.acc_reverse_journal(_id uuid, _date date, _reason text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); rid uuid; lk date;
BEGIN
  IF NOT public.pos_can('post_journal') THEN RAISE EXCEPTION 'Post journal permission required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.acc_journals WHERE id = _id AND workspace_id = ws AND status = 'posted' AND reversed_by IS NULL AND reversal_of IS NULL) THEN
    RAISE EXCEPTION 'Only posted, un-reversed journals can be reversed';
  END IF;
  SELECT lock_date INTO lk FROM public.acc_settings WHERE workspace_id = ws;
  IF lk IS NOT NULL AND coalesce(_date, current_date) <= lk THEN RAISE EXCEPTION 'Period is locked up to %', lk; END IF;
  rid := public.acc_reverse_core(_id, coalesce(_date, current_date), nullif(trim(_reason),''));
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'reverse', 'journal', _id, jsonb_build_object('reason', _reason, 'reversal', rid), auth.uid());
  RETURN rid;
END $$;

CREATE OR REPLACE FUNCTION public.acc_cancel_draft(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.pos_can('create_journal') THEN RAISE EXCEPTION 'Journal permission required'; END IF;
  UPDATE public.acc_journals SET status = 'cancelled' WHERE id = _id AND workspace_id = public.current_workspace() AND status = 'draft';
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft journal not found'; END IF;
END $$;

-- ================= Chart of accounts RPCs =================
CREATE OR REPLACE FUNCTION public.acc_save_account(_p jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); aid uuid := nullif(_p->>'id','')::uuid; a record; par uuid := nullif(_p->>'parent_id','')::uuid;
BEGIN
  IF NOT public.pos_can('manage_accounts') THEN RAISE EXCEPTION 'Chart of accounts permission required'; END IF;
  PERFORM public.acc_ensure_accounts(ws);
  IF coalesce(trim(_p->>'code'),'') = '' OR coalesce(trim(_p->>'name'),'') = '' THEN RAISE EXCEPTION 'Code and name are required'; END IF;
  IF par IS NOT NULL AND (par = aid OR NOT EXISTS (SELECT 1 FROM public.acc_accounts WHERE id = par AND workspace_id = ws)) THEN RAISE EXCEPTION 'Invalid parent account'; END IF;
  IF aid IS NULL THEN
    INSERT INTO public.acc_accounts(workspace_id, code, name, type, parent_id, opening_balance, is_active)
    VALUES (ws, trim(_p->>'code'), left(trim(_p->>'name'),120), _p->>'type', par, round(coalesce((_p->>'opening_balance')::numeric,0),2), coalesce((_p->>'is_active')::boolean,true))
    RETURNING id INTO aid;
  ELSE
    SELECT * INTO a FROM public.acc_accounts WHERE id = aid AND workspace_id = ws FOR UPDATE;
    IF a IS NULL THEN RAISE EXCEPTION 'Account not found'; END IF;
    IF a.is_system AND (_p->>'type') <> a.type THEN RAISE EXCEPTION 'System account type cannot be changed'; END IF;
    IF a.is_system AND coalesce((_p->>'is_active')::boolean,true) = false THEN RAISE EXCEPTION 'System accounts cannot be deactivated'; END IF;
    UPDATE public.acc_accounts SET code = trim(_p->>'code'), name = left(trim(_p->>'name'),120), type = _p->>'type', parent_id = par,
      opening_balance = round(coalesce((_p->>'opening_balance')::numeric,0),2), is_active = coalesce((_p->>'is_active')::boolean,true), updated_at = now()
    WHERE id = aid;
  END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'save', 'account', aid, _p, auth.uid());
  RETURN aid;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Account code already exists';
END $$;

CREATE OR REPLACE FUNCTION public.acc_delete_account(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); a record;
BEGIN
  IF NOT public.pos_can('manage_accounts') THEN RAISE EXCEPTION 'Chart of accounts permission required'; END IF;
  SELECT * INTO a FROM public.acc_accounts WHERE id = _id AND workspace_id = ws FOR UPDATE;
  IF a IS NULL THEN RAISE EXCEPTION 'Account not found'; END IF;
  IF a.system_key IS NOT NULL THEN RAISE EXCEPTION 'System accounts cannot be deleted'; END IF;
  IF EXISTS (SELECT 1 FROM public.acc_journal_lines WHERE account_id = _id) THEN RAISE EXCEPTION 'Account has transactions; deactivate it instead'; END IF;
  IF EXISTS (SELECT 1 FROM public.acc_accounts WHERE parent_id = _id) THEN RAISE EXCEPTION 'Account has sub-accounts'; END IF;
  DELETE FROM public.acc_accounts WHERE id = _id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'delete', 'account', _id, jsonb_build_object('code', a.code, 'name', a.name), auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.acc_save_settings(_p jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('close_period') OR NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only admin can change accounting periods'; END IF;
  IF nullif(_p->>'fy_start','') IS NOT NULL AND nullif(_p->>'fy_end','') IS NOT NULL AND (_p->>'fy_end')::date <= (_p->>'fy_start')::date THEN
    RAISE EXCEPTION 'Financial year end must be after start';
  END IF;
  INSERT INTO public.acc_settings(workspace_id, fy_start, fy_end, lock_date, credit_days, updated_at, updated_by)
  VALUES (ws, nullif(_p->>'fy_start','')::date, nullif(_p->>'fy_end','')::date, nullif(_p->>'lock_date','')::date, greatest(coalesce((_p->>'credit_days')::int,30),0), now(), auth.uid())
  ON CONFLICT (workspace_id) DO UPDATE SET fy_start = EXCLUDED.fy_start, fy_end = EXCLUDED.fy_end, lock_date = EXCLUDED.lock_date, credit_days = EXCLUDED.credit_days, updated_at = now(), updated_by = auth.uid();
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by) VALUES (ws, 'settings', 'accounting', _p, auth.uid());
END $$;

-- Aggregated balances for reports (posted only)
CREATE OR REPLACE FUNCTION public.acc_balances(_from date, _to date) RETURNS TABLE(account_id uuid, before_dr numeric, before_cr numeric, dr numeric, cr numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT l.account_id,
    coalesce(sum(l.debit) FILTER (WHERE _from IS NOT NULL AND j.entry_date < _from),0),
    coalesce(sum(l.credit) FILTER (WHERE _from IS NOT NULL AND j.entry_date < _from),0),
    coalesce(sum(l.debit) FILTER (WHERE (_from IS NULL OR j.entry_date >= _from)),0),
    coalesce(sum(l.credit) FILTER (WHERE (_from IS NULL OR j.entry_date >= _from)),0)
  FROM public.acc_journal_lines l JOIN public.acc_journals j ON j.id = l.journal_id
  WHERE public.pos_can('view_accounting') AND j.workspace_id = public.current_workspace() AND j.status = 'posted'
    AND (_to IS NULL OR j.entry_date <= _to)
  GROUP BY l.account_id
$$;

REVOKE EXECUTE ON FUNCTION public.acc_ensure_accounts(uuid), public.acc_sys(uuid,text), public.acc_expense_account(uuid,text),
  public.acc_make_journal(uuid,date,text,text,text,uuid,jsonb,uuid), public.acc_reverse_core(uuid,date,text), public.acc_post_source(text,uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.acc_sync_all(), public.acc_save_journal(jsonb), public.acc_post_journal(uuid), public.acc_reverse_journal(uuid,date,text),
  public.acc_cancel_draft(uuid), public.acc_save_account(jsonb), public.acc_delete_account(uuid), public.acc_save_settings(jsonb), public.acc_balances(date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acc_sync_all(), public.acc_save_journal(jsonb), public.acc_post_journal(uuid), public.acc_reverse_journal(uuid,date,text),
  public.acc_cancel_draft(uuid), public.acc_save_account(jsonb), public.acc_delete_account(uuid), public.acc_save_settings(jsonb), public.acc_balances(date,date) TO authenticated;

-- >>> FILE: drizzle/migrations/0029_add_wholesale_min_qty.sql <<<
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS wholesale_min_qty numeric;

CREATE OR REPLACE FUNCTION public.pos_bulk_update_products(_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid(); r jsonb; pid uuid; cur record; nm text; target numeric; diff numeric; cnt int := 0;
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product edit permission required'; END IF;
  IF jsonb_typeof(_rows) <> 'array' OR jsonb_array_length(_rows) > 2000 THEN RAISE EXCEPTION 'Invalid rows'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(_rows) LOOP
    pid := (r->>'id')::uuid;
    SELECT * INTO cur FROM public.products WHERE id = pid AND workspace_id = ws AND scope = 'pos' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
    nm := nullif(trim(coalesce(r->>'name','')),'');
    IF r ? 'name' AND nm IS NULL THEN RAISE EXCEPTION 'Product name khali nahi ho sakta'; END IF;
    UPDATE public.products SET
      name = CASE WHEN r ? 'name' THEN left(nm,200) ELSE name END,
      normalized_name = CASE WHEN r ? 'name' THEN lower(regexp_replace(nm,'\s+',' ','g')) ELSE normalized_name END,
      unit = CASE WHEN r ? 'unit' AND nullif(trim(r->>'unit'),'') IS NOT NULL THEN left(trim(r->>'unit'),20) ELSE unit END,
      sku = CASE WHEN r ? 'sku' THEN nullif(trim(r->>'sku'),'') ELSE sku END,
      barcode = CASE WHEN r ? 'barcode' THEN nullif(trim(r->>'barcode'),'') ELSE barcode END,
      category = CASE WHEN r ? 'category' THEN nullif(trim(r->>'category'),'') ELSE category END,
      brand = CASE WHEN r ? 'brand' THEN nullif(trim(r->>'brand'),'') ELSE brand END,
      sale_price = CASE WHEN r ? 'sale_price' AND nullif(r->>'sale_price','') IS NOT NULL THEN greatest(0, round((r->>'sale_price')::numeric,2)) ELSE sale_price END,
      purchase_price = CASE WHEN r ? 'purchase_price' THEN round(nullif(r->>'purchase_price','')::numeric,2) ELSE purchase_price END,
      wholesale_price = CASE WHEN r ? 'wholesale_price' THEN round(nullif(r->>'wholesale_price','')::numeric,2) ELSE wholesale_price END,
      wholesale_min_qty = CASE WHEN r ? 'wholesale_min_qty' THEN nullif(r->>'wholesale_min_qty','')::numeric ELSE wholesale_min_qty END,
      min_sale_price = CASE WHEN r ? 'min_sale_price' THEN round(nullif(r->>'min_sale_price','')::numeric,2) ELSE min_sale_price END,
      min_stock = CASE WHEN r ? 'min_stock' THEN nullif(r->>'min_stock','')::numeric ELSE min_stock END,
      tax_percent = CASE WHEN r ? 'tax_percent' THEN nullif(r->>'tax_percent','')::numeric ELSE tax_percent END,
      is_active = CASE WHEN r ? 'is_active' THEN (r->>'is_active')::boolean ELSE is_active END
    WHERE id = pid;
    IF r ? 'stock' AND nullif(r->>'stock','') IS NOT NULL THEN
      target := (r->>'stock')::numeric;
      diff := target - coalesce(cur.stock,0);
      IF diff <> 0 THEN
        IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock edit permission required'; END IF;
        PERFORM public.pos_move_stock(ws, pid, diff, CASE WHEN diff > 0 THEN 'adjust_in' ELSE 'adjust_out' END, NULL, 'Bulk update');
      END IF;
    END IF;
    cnt := cnt + 1;
  END LOOP;
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, 'bulk_update', 'product', jsonb_build_object('count', cnt), uid);
  RETURN jsonb_build_object('updated', cnt);
END $function$;

CREATE OR REPLACE FUNCTION public.pos_create_product(_p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); nm text; nn text; pid uuid; st numeric;
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product add karne ki ijazat nahi'; END IF;
  nm := left(btrim(coalesce(_p->>'name','')), 200);
  IF nm = '' THEN RAISE EXCEPTION 'Product name likhein'; END IF;
  nn := lower(regexp_replace(nm, '\s+', ' ', 'g'));
  SELECT id INTO pid FROM products WHERE workspace_id = ws AND scope = 'pos' AND normalized_name = nn FOR UPDATE;
  IF pid IS NOT NULL AND EXISTS (SELECT 1 FROM products WHERE id = pid AND is_active) THEN RAISE EXCEPTION 'Is naam ka product pehle se maujood hai'; END IF;
  IF pid IS NULL THEN
    INSERT INTO products (workspace_id, scope, name, normalized_name, unit, sale_price, stock, is_active)
    VALUES (ws, 'pos', nm, nn, 'piece', 0, 0, true) RETURNING id INTO pid;
  END IF;
  UPDATE products SET name = nm, is_active = true,
    unit = coalesce(nullif(btrim(_p->>'unit'), ''), 'piece'),
    sku = nullif(btrim(_p->>'sku'), ''), barcode = nullif(btrim(_p->>'barcode'), ''),
    category = nullif(btrim(_p->>'category'), ''), brand = nullif(btrim(_p->>'brand'), ''),
    sale_price = round(greatest(coalesce(nullif(_p->>'sale_price','')::numeric, 0), 0), 2),
    purchase_price = round(nullif(_p->>'purchase_price','')::numeric, 2),
    wholesale_price = round(nullif(_p->>'wholesale_price','')::numeric, 2),
    wholesale_min_qty = nullif(_p->>'wholesale_min_qty','')::numeric,
    min_stock = nullif(_p->>'min_stock','')::numeric,
    tax_percent = nullif(_p->>'tax_percent','')::numeric,
    updated_at = now()
  WHERE id = pid;
  st := coalesce(nullif(_p->>'stock','')::numeric, 0) - (SELECT stock FROM products WHERE id = pid);
  IF st <> 0 THEN PERFORM public.pos_move_stock(ws, pid, st, CASE WHEN st > 0 THEN 'opening' ELSE 'adjust_out' END, NULL, 'Naya item'); END IF;
  INSERT INTO audit_log (workspace_id, action, entity, entity_id, created_by) VALUES (ws, 'create', 'product', pid, auth.uid());
  RETURN pid;
END $function$;

CREATE OR REPLACE FUNCTION public.pos_update_product(_id uuid, _p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid();
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product edit ki ijazat nahi'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = _id AND workspace_id = ws) THEN RAISE EXCEPTION 'product not found'; END IF;
  UPDATE public.products SET
    sku = nullif(trim(_p->>'sku'),''), barcode = nullif(trim(_p->>'barcode'),''), category = nullif(trim(_p->>'category'),''), brand = nullif(trim(_p->>'brand'),''),
    purchase_price = nullif(_p->>'purchase_price','')::numeric, wholesale_price = nullif(_p->>'wholesale_price','')::numeric,
    wholesale_min_qty = CASE WHEN _p ? 'wholesale_min_qty' THEN nullif(_p->>'wholesale_min_qty','')::numeric ELSE wholesale_min_qty END,
    min_sale_price = nullif(_p->>'min_sale_price','')::numeric, min_stock = nullif(_p->>'min_stock','')::numeric, tax_percent = nullif(_p->>'tax_percent','')::numeric,
    sale_price = CASE WHEN scope = 'pos' AND _p ? 'sale_price' AND nullif(_p->>'sale_price','') IS NOT NULL THEN greatest(0, (_p->>'sale_price')::numeric) ELSE sale_price END
  WHERE id = _id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'update', 'product', _id, _p, uid);
END $function$;

-- >>> FILE: drizzle/migrations/0030_customer_delivery_details.sql <<<
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS courier_service_name text;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS goods_adda_name text;

-- >>> FILE: drizzle/migrations/0031_optional_unlinked_pos_sales_return.sql <<<
CREATE OR REPLACE FUNCTION public.pos_save_unlinked_return(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  ws uuid := public.current_workspace(); uid uuid := auth.uid();
  cref uuid := nullif(_p->>'client_ref','')::uuid;
  cust uuid := nullif(_p->>'customer_id','')::uuid;
  num text; sid uuid; ex record; it jsonb; prod uuid; pr record;
  qty numeric; rate numeric; line_total numeric; total numeric := 0; cost_total numeric := 0;
  method text := left(coalesce(nullif(_p->>'method',''),'Cash'),30);
  mode text := coalesce(_p->>'mode','refund');
  cfg jsonb; count_items int := 0;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) OR NOT public.pos_can('return_sale') THEN RAISE EXCEPTION 'Return permission required'; END IF;
  IF mode NOT IN ('refund','credit') THEN RAISE EXCEPTION 'Invalid return mode'; END IF;
  IF method NOT IN ('Cash','Bank','JazzCash','Easypaisa','Card','Cheque','Other') AND mode = 'refund' THEN RAISE EXCEPTION 'Invalid refund method'; END IF;
  IF cust IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers WHERE id = cust AND workspace_id = ws AND is_active) THEN RAISE EXCEPTION 'Customer not found'; END IF;
  IF mode = 'credit' AND cust IS NULL THEN RAISE EXCEPTION 'Select a saved customer for account credit'; END IF;
  IF jsonb_typeof(_p->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(_p->'items') NOT BETWEEN 1 AND 300 THEN RAISE EXCEPTION 'Add 1 to 300 return items'; END IF;
  IF cref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(ws::text || cref::text));
    SELECT id, doc_number INTO ex FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref;
    IF FOUND THEN RETURN jsonb_build_object('id',ex.id,'number',ex.doc_number,'duplicate',true,'total',ex.grand_total); END IF;
  END IF;
  SELECT config INTO cfg FROM public.pos_settings WHERE workspace_id = ws;
  cfg := coalesce(cfg,'{}'::jsonb);
  FOR it IN SELECT * FROM jsonb_array_elements(_p->'items') LOOP
    prod := nullif(it->>'product_id','')::uuid;
    qty := (it->>'qty')::numeric; rate := (it->>'rate')::numeric;
    IF prod IS NULL OR qty IS NULL OR rate IS NULL OR qty <= 0 OR qty > 10000000 OR rate < 0 OR rate > 1000000000 OR nullif(trim(coalesce(it->>'name','')),'') IS NULL THEN RAISE EXCEPTION 'Invalid return item'; END IF;
    SELECT id, name, purchase_price INTO pr FROM public.products WHERE id = prod AND workspace_id = ws AND scope = 'pos' AND is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Select an active POS product'; END IF;
    IF (it->>'name') <> pr.name THEN RAISE EXCEPTION 'Product name does not match inventory'; END IF;
    line_total := round(qty * rate, 2);
    total := total + line_total;
    cost_total := cost_total + round(coalesce(pr.purchase_price,0) * qty, 2);
    count_items := count_items + 1;
  END LOOP;
  IF count_items = 0 OR total <= 0 OR total > 1000000000 THEN RAISE EXCEPTION 'Enter a positive refund total'; END IF;
  total := round(total,2);
  num := public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0');
  INSERT INTO public.pos_sales(workspace_id,doc_type,doc_number,status,payment_status,customer_id,customer_name,customer_phone,subtotal,grand_total,paid_total,balance,cost_total,notes,payload,created_by,client_ref)
  VALUES (ws,'return',num,'completed',CASE mode WHEN 'refund' THEN 'paid' ELSE 'credit' END,cust,
    coalesce((SELECT name FROM public.customers WHERE id = cust),nullif(left(trim(coalesce(_p->>'customer_name','')),120),''),'Walk-in'),
    (SELECT phone FROM public.customers WHERE id = cust),total,total,CASE mode WHEN 'refund' THEN total ELSE 0 END,CASE mode WHEN 'refund' THEN 0 ELSE total END,cost_total,
    left(coalesce(_p->>'reason',''),300),jsonb_build_object('unlinked',true,'items',_p->'items'),uid,cref)
  RETURNING id INTO sid;
  FOR it IN SELECT * FROM jsonb_array_elements(_p->'items') LOOP
    prod := (it->>'product_id')::uuid; qty := (it->>'qty')::numeric; rate := (it->>'rate')::numeric;
    SELECT purchase_price INTO pr FROM public.products WHERE id = prod AND workspace_id = ws FOR UPDATE;
    line_total := round(qty * rate,2);
    INSERT INTO public.pos_sale_items(sale_id,workspace_id,product_id,name,unit,rate_type,qty,stock_qty,rate,cost,line_total)
    VALUES(sid,ws,prod,it->>'name',left(coalesce(it->>'unit',''),40),'sale',qty,qty,round(rate,2),round(coalesce(pr.purchase_price,0)*qty,2),line_total);
    IF coalesce(cfg->'inventory'->>'trackStock','true') <> 'false' THEN PERFORM public.pos_move_stock(ws,prod,qty,'sale_return',sid,num); END IF;
  END LOOP;
  IF mode = 'refund' THEN
    INSERT INTO public.pos_payments(workspace_id,direction,method,amount,customer_id,sale_id,kind,created_by)
    VALUES(ws,'out',method,total,cust,sid,'refund',uid);
  END IF;
  INSERT INTO public.audit_log(workspace_id,action,entity,entity_id,details,created_by)
  VALUES(ws,'create','pos_return',sid,jsonb_build_object('number',num,'total',total,'unlinked',true),uid);
  RETURN jsonb_build_object('id',sid,'number',num,'total',total);
END $$;
REVOKE ALL ON FUNCTION public.pos_save_unlinked_return(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_unlinked_return(jsonb) TO authenticated;

-- >>> FILE: drizzle/migrations/0032_pos_multi_store.sql <<<
CREATE TABLE public.pos_stores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'store' CHECK (kind IN ('store','godown')),
  is_default boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX pos_stores_ws_name ON public.pos_stores(workspace_id, lower(name));
CREATE UNIQUE INDEX pos_stores_ws_default ON public.pos_stores(workspace_id) WHERE is_default;
GRANT SELECT ON public.pos_stores TO authenticated;
GRANT ALL ON public.pos_stores TO service_role;
ALTER TABLE public.pos_stores ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ws members read stores" ON public.pos_stores FOR SELECT TO authenticated USING (workspace_id = public.current_workspace());

CREATE TABLE public.pos_store_stock (
  workspace_id uuid NOT NULL,
  store_id uuid NOT NULL REFERENCES public.pos_stores(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  qty numeric NOT NULL DEFAULT 0,
  PRIMARY KEY (store_id, product_id)
);
GRANT SELECT ON public.pos_store_stock TO authenticated;
GRANT ALL ON public.pos_store_stock TO service_role;
ALTER TABLE public.pos_store_stock ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ws members read store stock" ON public.pos_store_stock FOR SELECT TO authenticated USING (workspace_id = public.current_workspace());

ALTER TABLE public.products ADD COLUMN store_id uuid REFERENCES public.pos_stores(id) ON DELETE SET NULL;
ALTER TABLE public.stock_movements ADD COLUMN store_id uuid REFERENCES public.pos_stores(id) ON DELETE SET NULL;

-- Default store resolve (creates Main Store lazily)
CREATE OR REPLACE FUNCTION public.pos_default_store(_ws uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE sid uuid;
BEGIN
  SELECT id INTO sid FROM pos_stores WHERE workspace_id = _ws AND is_default;
  IF sid IS NULL THEN
    INSERT INTO pos_stores(workspace_id, name, kind, is_default) VALUES (_ws, 'Main Store', 'store', true)
    ON CONFLICT DO NOTHING RETURNING id INTO sid;
    IF sid IS NULL THEN SELECT id INTO sid FROM pos_stores WHERE workspace_id = _ws AND is_default; END IF;
  END IF;
  RETURN sid;
END $$;
REVOKE ALL ON FUNCTION public.pos_default_store(uuid) FROM PUBLIC, anon, authenticated;

-- Store chosen for the current request (x-pos-store header), fallback default
CREATE OR REPLACE FUNCTION public.pos_request_store(_ws uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE h text; sid uuid;
BEGIN
  BEGIN h := current_setting('request.headers', true)::json->>'x-pos-store'; EXCEPTION WHEN others THEN h := NULL; END;
  IF h ~ '^[0-9a-fA-F-]{36}$' THEN
    SELECT id INTO sid FROM pos_stores WHERE id = h::uuid AND workspace_id = _ws AND is_active;
  END IF;
  RETURN coalesce(sid, public.pos_default_store(_ws));
END $$;
REVOKE ALL ON FUNCTION public.pos_request_store(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_move_stock(_ws uuid, _product uuid, _qty numeric, _kind text, _ref uuid, _note text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE sid uuid;
BEGIN
  IF _product IS NULL OR _qty = 0 THEN RETURN; END IF;
  UPDATE public.products SET stock = coalesce(stock,0) + _qty WHERE id = _product AND workspace_id = _ws;
  IF FOUND THEN
    IF _kind = 'cancel' AND _ref IS NOT NULL THEN
      SELECT store_id INTO sid FROM stock_movements WHERE ref_id = _ref AND product_id = _product AND kind <> 'cancel' AND store_id IS NOT NULL ORDER BY created_at LIMIT 1;
    END IF;
    sid := coalesce(sid, public.pos_request_store(_ws));
    INSERT INTO pos_store_stock(workspace_id, store_id, product_id, qty) VALUES (_ws, sid, _product, _qty)
    ON CONFLICT (store_id, product_id) DO UPDATE SET qty = pos_store_stock.qty + EXCLUDED.qty;
    INSERT INTO public.stock_movements(workspace_id, product_id, kind, qty, ref_id, note, created_by, store_id)
    VALUES (_ws, _product, _kind, _qty, _ref, _note, auth.uid(), sid);
  END IF;
END $function$;

-- Backfill: Main Store per workspace with all current POS stock
DO $$ DECLARE w uuid; sid uuid; BEGIN
  FOR w IN SELECT DISTINCT workspace_id FROM products WHERE scope = 'pos' LOOP
    sid := public.pos_default_store(w);
    INSERT INTO pos_store_stock(workspace_id, store_id, product_id, qty)
    SELECT w, sid, id, stock FROM products WHERE workspace_id = w AND scope = 'pos' AND coalesce(stock,0) <> 0
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;

-- Assign store to new products when products are not common
CREATE OR REPLACE FUNCTION public.products_assign_store() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.scope = 'pos' AND NEW.store_id IS NULL AND EXISTS (
    SELECT 1 FROM pos_settings WHERE workspace_id = NEW.workspace_id AND coalesce(config->'inventory'->>'commonProducts','true') = 'false') THEN
    NEW.store_id := public.pos_request_store(NEW.workspace_id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER products_assign_store BEFORE INSERT ON public.products FOR EACH ROW EXECUTE FUNCTION public.products_assign_store();

CREATE OR REPLACE FUNCTION public.pos_list_stores() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF ws IS NULL OR NOT public.pos_can('view_pos') THEN RAISE EXCEPTION 'No access'; END IF;
  PERFORM public.pos_default_store(ws);
  RETURN jsonb_build_object(
    'stores', (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'kind',kind,'isDefault',is_default,'isActive',is_active) ORDER BY is_default DESC, name), '[]') FROM pos_stores WHERE workspace_id = ws),
    'commonProducts', coalesce((SELECT config->'inventory'->>'commonProducts' FROM pos_settings WHERE workspace_id = ws), 'true') <> 'false');
END $$;
GRANT EXECUTE ON FUNCTION public.pos_list_stores() TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_save_store(_id uuid, _name text, _kind text, _active boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); nm text := left(btrim(coalesce(_name,'')),80); sid uuid;
BEGIN
  IF NOT public.pos_can('settings') THEN RAISE EXCEPTION 'Store manage karne ki ijazat nahi'; END IF;
  IF nm = '' THEN RAISE EXCEPTION 'Store name likhein'; END IF;
  IF _kind NOT IN ('store','godown') THEN RAISE EXCEPTION 'bad kind'; END IF;
  IF _id IS NULL THEN
    INSERT INTO pos_stores(workspace_id, name, kind, is_active) VALUES (ws, nm, _kind, true) RETURNING id INTO sid;
  ELSE
    UPDATE pos_stores SET name = nm, kind = _kind, is_active = CASE WHEN is_default THEN true ELSE coalesce(_active, true) END
    WHERE id = _id AND workspace_id = ws RETURNING id INTO sid;
    IF sid IS NULL THEN RAISE EXCEPTION 'Store not found'; END IF;
  END IF;
  INSERT INTO audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'save', 'store', sid, jsonb_build_object('name',nm,'kind',_kind), auth.uid());
  RETURN sid;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Is naam ka store pehle se maujood hai';
END $$;
GRANT EXECUTE ON FUNCTION public.pos_save_store(uuid,text,text,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_set_common_products(_on boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('settings') THEN RAISE EXCEPTION 'Settings ki ijazat nahi'; END IF;
  INSERT INTO pos_settings(workspace_id, config) VALUES (ws, jsonb_build_object('inventory', jsonb_build_object('commonProducts', _on)))
  ON CONFLICT (workspace_id) DO UPDATE SET config = jsonb_set(coalesce(pos_settings.config,'{}'::jsonb), '{inventory}',
    coalesce(pos_settings.config->'inventory','{}'::jsonb) || jsonb_build_object('commonProducts', _on)), updated_at = now(), updated_by = auth.uid();
END $$;
GRANT EXECUTE ON FUNCTION public.pos_set_common_products(boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_transfer_stock(_from uuid, _to uuid, _items jsonb, _note text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); it jsonb; pid uuid; q numeric; have numeric; n int := 0; ref uuid := gen_random_uuid(); fn text; tn text;
BEGIN
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  IF _from = _to THEN RAISE EXCEPTION 'From aur To store alag hon'; END IF;
  SELECT name INTO fn FROM pos_stores WHERE id = _from AND workspace_id = ws AND is_active;
  SELECT name INTO tn FROM pos_stores WHERE id = _to AND workspace_id = ws AND is_active;
  IF fn IS NULL OR tn IS NULL THEN RAISE EXCEPTION 'Store not found'; END IF;
  IF jsonb_typeof(_items) <> 'array' OR jsonb_array_length(_items) = 0 THEN RAISE EXCEPTION 'Items add karein'; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(_items) LOOP
    pid := (it->>'product_id')::uuid; q := (it->>'qty')::numeric;
    IF q IS NULL OR q <= 0 THEN RAISE EXCEPTION 'qty ghalat'; END IF;
    IF NOT EXISTS (SELECT 1 FROM products WHERE id = pid AND workspace_id = ws) THEN RAISE EXCEPTION 'product not found'; END IF;
    SELECT qty INTO have FROM pos_store_stock WHERE store_id = _from AND product_id = pid FOR UPDATE;
    IF coalesce(have,0) < q THEN RAISE EXCEPTION 'Stock kam hai: %', (SELECT name FROM products WHERE id = pid); END IF;
    UPDATE pos_store_stock SET qty = qty - q WHERE store_id = _from AND product_id = pid;
    INSERT INTO pos_store_stock(workspace_id, store_id, product_id, qty) VALUES (ws, _to, pid, q)
    ON CONFLICT (store_id, product_id) DO UPDATE SET qty = pos_store_stock.qty + EXCLUDED.qty;
    INSERT INTO stock_movements(workspace_id, product_id, kind, qty, ref_id, note, created_by, store_id) VALUES
      (ws, pid, 'transfer_out', -q, ref, left(coalesce(_note,'') || ' → ' || tn, 300), auth.uid(), _from),
      (ws, pid, 'transfer_in', q, ref, left(coalesce(_note,'') || ' ← ' || fn, 300), auth.uid(), _to);
    n := n + 1;
  END LOOP;
  INSERT INTO audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'transfer', 'stock', ref, jsonb_build_object('from',fn,'to',tn,'items',_items,'note',_note), auth.uid());
  RETURN n;
END $$;
GRANT EXECUTE ON FUNCTION public.pos_transfer_stock(uuid,uuid,jsonb,text) TO authenticated;

-- >>> FILE: drizzle/migrations/0033_own_workspace_admin_for_new_users.sql <<<
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid;
  shared boolean;
BEGIN
  shared := lower(NEW.email) IN ('merijanketote786@gmail.com','hhtraders008@gmail.com');
  ws := CASE WHEN lower(NEW.email) = 'merijanketote786@gmail.com'
    THEN COALESCE((SELECT id FROM auth.users WHERE lower(email) = 'hhtraders008@gmail.com' LIMIT 1), NEW.id)
    ELSE NEW.id END;

  INSERT INTO public.profiles (id, full_name, workspace_id, role)
  VALUES (NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', ''),
    ws, CASE WHEN shared THEN 'staff' ELSE 'admin' END)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role, workspace_id)
  VALUES (NEW.id, CASE WHEN shared THEN 'staff'::app_role ELSE 'admin'::app_role END,
    (SELECT workspace_id FROM public.profiles WHERE id = NEW.id))
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$function$;

-- >>> FILE: drizzle/migrations/0034_pos_item_manufacturing.sql <<<
CREATE TABLE public.pos_recipes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  output_qty numeric NOT NULL DEFAULT 1,
  materials jsonb NOT NULL DEFAULT '[]',
  expenses jsonb NOT NULL DEFAULT '[]',
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, product_id)
);
GRANT SELECT ON public.pos_recipes TO authenticated;
GRANT ALL ON public.pos_recipes TO service_role;
ALTER TABLE public.pos_recipes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ws members read recipes" ON public.pos_recipes FOR SELECT TO authenticated USING (workspace_id = public.current_workspace());

CREATE OR REPLACE FUNCTION public.pos_save_recipe(_p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); pid uuid := (_p->>'product_id')::uuid; oq numeric := coalesce((_p->>'output_qty')::numeric,0); rid uuid; m jsonb;
BEGIN
  IF ws IS NULL OR NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'No permission to edit manufacturing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM products WHERE id = pid AND workspace_id = ws) THEN RAISE EXCEPTION 'Product not found'; END IF;
  IF oq <= 0 THEN RAISE EXCEPTION 'Output quantity must be greater than 0'; END IF;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(_p->'materials','[]')) LOOP
    IF (m->>'product_id')::uuid = pid THEN RAISE EXCEPTION 'A product cannot use itself as raw material'; END IF;
    IF NOT EXISTS (SELECT 1 FROM products WHERE id = (m->>'product_id')::uuid AND workspace_id = ws) THEN RAISE EXCEPTION 'Raw material not found'; END IF;
    IF coalesce((m->>'qty')::numeric,0) <= 0 THEN RAISE EXCEPTION 'Raw material quantity must be greater than 0'; END IF;
  END LOOP;
  INSERT INTO pos_recipes(workspace_id, product_id, output_qty, materials, expenses, updated_by, updated_at)
  VALUES (ws, pid, oq, coalesce(_p->'materials','[]'), coalesce(_p->'expenses','[]'), auth.uid(), now())
  ON CONFLICT (workspace_id, product_id) DO UPDATE SET output_qty = EXCLUDED.output_qty, materials = EXCLUDED.materials, expenses = EXCLUDED.expenses, updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING id INTO rid;
  INSERT INTO audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'update', 'recipe', pid, _p, auth.uid());
  RETURN rid;
END $$;
REVOKE ALL ON FUNCTION public.pos_save_recipe(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_recipe(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_delete_recipe(_product uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF ws IS NULL OR NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'No permission to edit manufacturing'; END IF;
  DELETE FROM pos_recipes WHERE workspace_id = ws AND product_id = _product;
END $$;
REVOKE ALL ON FUNCTION public.pos_delete_recipe(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_delete_recipe(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_manufacture(_product uuid, _qty numeric, _note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); r pos_recipes; f numeric; m jsonb; need numeric; have numeric; sid uuid;
  mat_cost numeric := 0; exp_cost numeric := 0; ref uuid := gen_random_uuid(); pname text; mname text;
BEGIN
  IF ws IS NULL OR NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'No permission to change stock'; END IF;
  IF _qty IS NULL OR _qty <= 0 THEN RAISE EXCEPTION 'Enter a quantity to manufacture'; END IF;
  SELECT * INTO r FROM pos_recipes WHERE workspace_id = ws AND product_id = _product;
  IF NOT FOUND THEN RAISE EXCEPTION 'No manufacturing setup for this product — set it in Item Manufacturing'; END IF;
  IF jsonb_array_length(r.materials) = 0 THEN RAISE EXCEPTION 'Add raw materials in Item Manufacturing first'; END IF;
  SELECT name INTO pname FROM products WHERE id = _product;
  f := _qty / r.output_qty;
  sid := public.pos_request_store(ws);
  FOR m IN SELECT * FROM jsonb_array_elements(r.materials) LOOP
    need := round((m->>'qty')::numeric * f, 4);
    SELECT coalesce(s.qty,0), p.name INTO have, mname FROM products p LEFT JOIN pos_store_stock s ON s.product_id = p.id AND s.store_id = sid WHERE p.id = (m->>'product_id')::uuid AND p.workspace_id = ws;
    IF mname IS NULL THEN RAISE EXCEPTION 'A raw material no longer exists'; END IF;
    IF coalesce(have,0) < need THEN RAISE EXCEPTION 'Not enough stock of % (need %, have %)', mname, need, coalesce(have,0); END IF;
    mat_cost := mat_cost + need * coalesce((SELECT purchase_price FROM products WHERE id = (m->>'product_id')::uuid),0);
    PERFORM public.pos_move_stock(ws, (m->>'product_id')::uuid, -need, 'manufacture_out', ref, 'Used for ' || pname);
  END LOOP;
  SELECT coalesce(sum(coalesce((e->>'amount')::numeric,0)),0) * f INTO exp_cost FROM jsonb_array_elements(r.expenses) e;
  PERFORM public.pos_move_stock(ws, _product, _qty, 'manufacture_in', ref, coalesce(nullif(_note,''),'Manufactured'));
  UPDATE products SET purchase_price = round((mat_cost + exp_cost) / _qty, 2) WHERE id = _product;
  INSERT INTO audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'manufacture', 'product', _product, jsonb_build_object('qty',_qty,'material_cost',mat_cost,'expenses',exp_cost,'ref',ref), auth.uid());
  RETURN jsonb_build_object('qty',_qty,'materialCost',round(mat_cost,2),'expenses',round(exp_cost,2),'unitCost',round((mat_cost+exp_cost)/_qty,2));
END $$;
REVOKE ALL ON FUNCTION public.pos_manufacture(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_manufacture(uuid, numeric, text) TO authenticated;

-- >>> FILE: drizzle/migrations/0035_pos_manufacture_material_cost_override.sql <<<
CREATE OR REPLACE FUNCTION public.pos_manufacture(_product uuid, _qty numeric, _note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); r pos_recipes; f numeric; m jsonb; need numeric; have numeric; sid uuid;
  mat_cost numeric := 0; exp_cost numeric := 0; ref uuid := gen_random_uuid(); pname text; mname text;
BEGIN
  IF ws IS NULL OR NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'No permission to change stock'; END IF;
  IF _qty IS NULL OR _qty <= 0 THEN RAISE EXCEPTION 'Enter a quantity to manufacture'; END IF;
  SELECT * INTO r FROM pos_recipes WHERE workspace_id = ws AND product_id = _product;
  IF NOT FOUND THEN RAISE EXCEPTION 'No manufacturing setup for this product — set it in Item Manufacturing'; END IF;
  IF jsonb_array_length(r.materials) = 0 THEN RAISE EXCEPTION 'Add raw materials in Item Manufacturing first'; END IF;
  SELECT name INTO pname FROM products WHERE id = _product;
  f := _qty / r.output_qty;
  sid := public.pos_request_store(ws);
  FOR m IN SELECT * FROM jsonb_array_elements(r.materials) LOOP
    need := round((m->>'qty')::numeric * f, 4);
    SELECT coalesce(s.qty,0), p.name INTO have, mname FROM products p LEFT JOIN pos_store_stock s ON s.product_id = p.id AND s.store_id = sid WHERE p.id = (m->>'product_id')::uuid AND p.workspace_id = ws;
    IF mname IS NULL THEN RAISE EXCEPTION 'A raw material no longer exists'; END IF;
    IF coalesce(have,0) < need THEN RAISE EXCEPTION 'Not enough stock of % (need %, have %)', mname, need, coalesce(have,0); END IF;
    mat_cost := mat_cost + need * coalesce(nullif(m->>'cost','')::numeric, (SELECT purchase_price FROM products WHERE id = (m->>'product_id')::uuid), 0);
    PERFORM public.pos_move_stock(ws, (m->>'product_id')::uuid, -need, 'manufacture_out', ref, 'Used for ' || pname);
  END LOOP;
  SELECT coalesce(sum(coalesce((e->>'amount')::numeric,0)),0) * f INTO exp_cost FROM jsonb_array_elements(r.expenses) e;
  PERFORM public.pos_move_stock(ws, _product, _qty, 'manufacture_in', ref, coalesce(nullif(_note,''),'Manufactured'));
  UPDATE products SET purchase_price = round((mat_cost + exp_cost) / _qty, 2) WHERE id = _product;
  INSERT INTO audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'manufacture', 'product', _product, jsonb_build_object('qty',_qty,'material_cost',mat_cost,'expenses',exp_cost,'ref',ref), auth.uid());
  RETURN jsonb_build_object('qty',_qty,'materialCost',round(mat_cost,2),'expenses',round(exp_cost,2),'unitCost',round((mat_cost+exp_cost)/_qty,2));
END $function$;

-- >>> FILE: drizzle/migrations/0036_customers_pos_scope.sql <<<
ALTER TABLE public.customers ADD COLUMN pos_scoped boolean NOT NULL DEFAULT false;

-- Backfill: customers already used in POS sales/payments are POS parties
UPDATE public.customers c SET pos_scoped = true
WHERE EXISTS (SELECT 1 FROM public.pos_sales s WHERE s.customer_id = c.id)
   OR EXISTS (SELECT 1 FROM public.pos_payments p WHERE p.customer_id = c.id);

-- Future POS transactions auto-mark their customer as a POS party
CREATE OR REPLACE FUNCTION public.customers_mark_pos_scoped()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.customer_id IS NOT NULL THEN
    UPDATE public.customers SET pos_scoped = true WHERE id = NEW.customer_id AND NOT pos_scoped;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER pos_sales_mark_customer_scoped
  AFTER INSERT ON public.pos_sales
  FOR EACH ROW EXECUTE FUNCTION public.customers_mark_pos_scoped();

CREATE TRIGGER pos_payments_mark_customer_scoped
  AFTER INSERT ON public.pos_payments
  FOR EACH ROW EXECUTE FUNCTION public.customers_mark_pos_scoped();

-- >>> FILE: drizzle/migrations/0037_party_payment_in_out.sql <<<
CREATE OR REPLACE FUNCTION public.pos_party_payment(_kind text, _party uuid, _amount numeric, _method text, _note text, _ref uuid DEFAULT NULL::uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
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
    IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = _party AND workspace_id = ws) THEN RAISE EXCEPTION 'Customer not found'; END IF;
    INSERT INTO public.pos_payments(workspace_id, direction, method, amount, customer_id, kind, note, created_by, client_ref)
    VALUES (ws, CASE WHEN _kind = 'receipt' THEN 'in' ELSE 'out' END, _method, amt, _party,
            CASE WHEN _kind = 'receipt' THEN 'receipt' ELSE 'refund' END, _note, uid, _ref) RETURNING id INTO pid;
  ELSE RAISE EXCEPTION 'Invalid payment type'; END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'create', _kind, pid, jsonb_build_object('amount',amt,'method',_method), uid);
  RETURN pid;
END $function$;

-- >>> FILE: drizzle/migrations/0038_rls_initplan_speedup.sql <<<
DO $$
DECLARE r record; q text; c text;
  FUNCTION_RX text := 'SELECT (is_active_team_member|has_role|current_workspace)';
BEGIN
  FOR r IN SELECT schemaname, tablename, policyname, qual, with_check FROM pg_policies WHERE schemaname = 'public' LOOP
    q := r.qual; c := r.with_check;
    IF q IS NOT NULL AND q !~ FUNCTION_RX THEN
      q := regexp_replace(q, 'is_active_team_member\(auth\.uid\(\)\)', '(SELECT is_active_team_member(auth.uid()))', 'g');
      q := regexp_replace(q, 'has_role\(auth\.uid\(\), (''\w+''::app_role)\)', '(SELECT has_role(auth.uid(), \1))', 'g');
      q := regexp_replace(q, '(?<!SELECT )current_workspace\(\)', '(SELECT current_workspace())', 'g');
    END IF;
    IF c IS NOT NULL AND c !~ FUNCTION_RX THEN
      c := regexp_replace(c, 'is_active_team_member\(auth\.uid\(\)\)', '(SELECT is_active_team_member(auth.uid()))', 'g');
      c := regexp_replace(c, 'has_role\(auth\.uid\(\), (''\w+''::app_role)\)', '(SELECT has_role(auth.uid(), \1))', 'g');
      c := regexp_replace(c, '(?<!SELECT )current_workspace\(\)', '(SELECT current_workspace())', 'g');
    END IF;
    IF q IS DISTINCT FROM r.qual THEN
      EXECUTE format('ALTER POLICY %I ON %I.%I USING (%s)', r.policyname, r.schemaname, r.tablename, q);
    END IF;
    IF c IS DISTINCT FROM r.with_check THEN
      EXECUTE format('ALTER POLICY %I ON %I.%I WITH CHECK (%s)', r.policyname, r.schemaname, r.tablename, c);
    END IF;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS products_ws_scope_active_idx ON public.products (workspace_id, scope, is_active);
CREATE INDEX IF NOT EXISTS customers_ws_created_idx ON public.customers (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_ws_created_idx ON public.orders (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS invoices_ws_created_idx ON public.invoices (workspace_id, created_at DESC);

-- >>> FILE: drizzle/migrations/0039_mfg_admin_pin.sql <<<
ALTER TABLE public.pos_settings ADD COLUMN IF NOT EXISTS mfg_pin_hash text;

CREATE OR REPLACE FUNCTION public.pos_is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin') AND public.is_active_team_member(auth.uid())
$$;

CREATE OR REPLACE FUNCTION public.pos_set_mfg_pin(_pin text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF ws IS NULL OR NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Only admin can set the manufacturing PIN'; END IF;
  IF _pin IS NOT NULL AND _pin !~ '^[0-9]{4,8}$' THEN RAISE EXCEPTION 'PIN must be 4 to 8 digits'; END IF;
  INSERT INTO pos_settings(workspace_id, config, mfg_pin_hash, updated_at, updated_by)
  VALUES (ws, '{}'::jsonb, CASE WHEN _pin IS NULL THEN NULL ELSE extensions.crypt(_pin, extensions.gen_salt('bf')) END, now(), auth.uid())
  ON CONFLICT (workspace_id) DO UPDATE SET mfg_pin_hash = EXCLUDED.mfg_pin_hash, updated_at = now(), updated_by = auth.uid();
  INSERT INTO audit_log(workspace_id, action, entity, details, created_by) VALUES (ws, 'mfg_pin_change', 'pos', jsonb_build_object('cleared', _pin IS NULL), auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.pos_mfg_status() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('isAdmin', public.pos_is_admin(),
    'hasPin', EXISTS (SELECT 1 FROM pos_settings WHERE workspace_id = public.current_workspace() AND mfg_pin_hash IS NOT NULL))
$$;

CREATE OR REPLACE FUNCTION public.pos_verify_mfg_pin(_pin text) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE h text;
BEGIN
  IF NOT public.pos_is_admin() THEN RETURN false; END IF;
  SELECT mfg_pin_hash INTO h FROM pos_settings WHERE workspace_id = public.current_workspace();
  IF h IS NULL THEN RETURN true; END IF;
  RETURN coalesce(_pin,'') <> '' AND extensions.crypt(_pin, h) = h;
END $$;

CREATE OR REPLACE FUNCTION public.pos_guard_mfg_admin() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_TABLE_NAME = 'stock_movements' AND NEW.kind NOT IN ('manufacture_in','manufacture_out') THEN RETURN NEW; END IF;
  IF auth.uid() IS NOT NULL AND NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Only admin can use manufacturing'; END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

DROP TRIGGER IF EXISTS pos_recipes_admin_only ON public.pos_recipes;
CREATE TRIGGER pos_recipes_admin_only BEFORE INSERT OR UPDATE OR DELETE ON public.pos_recipes FOR EACH ROW EXECUTE FUNCTION public.pos_guard_mfg_admin();
DROP TRIGGER IF EXISTS stock_mfg_admin_only ON public.stock_movements;
CREATE TRIGGER stock_mfg_admin_only BEFORE INSERT ON public.stock_movements FOR EACH ROW EXECUTE FUNCTION public.pos_guard_mfg_admin();

REVOKE EXECUTE ON FUNCTION public.pos_set_mfg_pin(text), public.pos_verify_mfg_pin(text), public.pos_mfg_status(), public.pos_is_admin() FROM anon, public;
GRANT EXECUTE ON FUNCTION public.pos_set_mfg_pin(text), public.pos_verify_mfg_pin(text), public.pos_mfg_status(), public.pos_is_admin() TO authenticated;

-- >>> FILE: drizzle/migrations/0040_pos_member_custom_perms.sql <<<
ALTER TABLE public.pos_member_roles ADD COLUMN IF NOT EXISTS perms text[];

CREATE OR REPLACE FUNCTION public.pos_user_perms(_uid uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN public.has_role(_uid, 'admin') THEN public.pos_perms('admin')
    ELSE coalesce((SELECT perms FROM public.pos_member_roles WHERE user_id = _uid AND workspace_id = public.current_workspace()), public.pos_perms(public.pos_role(_uid))) END
$$;

CREATE OR REPLACE FUNCTION public.pos_can(_perm text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT auth.uid() IS NOT NULL AND public.is_active_team_member(auth.uid()) AND _perm = ANY(public.pos_user_perms(auth.uid()))
$$;

CREATE OR REPLACE FUNCTION public.pos_my_access()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('role', public.pos_role(auth.uid()), 'perms', to_jsonb(public.pos_user_perms(auth.uid())),
    'hasPin', EXISTS (SELECT 1 FROM public.pos_settings WHERE workspace_id = public.current_workspace() AND pin_hash IS NOT NULL))
$$;

CREATE OR REPLACE FUNCTION public.pos_set_member_role(_user uuid, _role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('manage_users') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  IF _role NOT IN ('manager','cashier','salesman','staff') THEN RAISE EXCEPTION 'bad role'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND workspace_id = ws) THEN RAISE EXCEPTION 'user not in workspace'; END IF;
  INSERT INTO public.pos_member_roles(workspace_id, user_id, role, perms) VALUES (ws, _user, _role, NULL)
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role, perms = NULL, updated_at = now();
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'set_role', 'pos_member', _user, jsonb_build_object('role', _role), auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.pos_set_member_perms(_user uuid, _perms text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); clean text[];
BEGIN
  IF NOT public.pos_can('manage_users') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND workspace_id = ws) THEN RAISE EXCEPTION 'user not in workspace'; END IF;
  SELECT coalesce(array_agg(DISTINCT p), '{}') INTO clean FROM unnest(_perms) p WHERE p = ANY(public.pos_perms('admin'));
  INSERT INTO public.pos_member_roles(workspace_id, user_id, role, perms) VALUES (ws, _user, 'manager', clean)
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET perms = EXCLUDED.perms, updated_at = now();
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'set_perms', 'pos_member', _user, jsonb_build_object('perms', clean), auth.uid());
END $$;

-- >>> FILE: drizzle/migrations/0041_pos_mfg_user_perms.sql <<<
CREATE OR REPLACE FUNCTION public.pos_perms(_role text)
 RETURNS text[] LANGUAGE sql IMMUTABLE AS $function$
  SELECT CASE _role
    WHEN 'admin' THEN ARRAY['view_pos','create_sale','edit_sale','return_sale','edit_price','apply_discount','cancel_invoice','view_reports','view_profit','edit_stock','edit_products','view_balances','manage_customers','manage_suppliers','manage_expenses','manage_purchases','manage_printers','manage_users','settings',
      'view_accounting','create_journal','post_journal','view_ledger','view_trial_balance','view_pnl','view_balance_sheet','view_ar_ap','manage_accounts','close_period','manufacture','mfg_settings']
    WHEN 'manager' THEN ARRAY['view_pos','create_sale','edit_sale','return_sale','edit_price','apply_discount','cancel_invoice','view_reports','view_profit','edit_stock','edit_products','view_balances','manage_customers','manage_suppliers','manage_expenses','manage_purchases','manage_printers',
      'view_accounting','create_journal','view_ledger','view_trial_balance','view_pnl','view_balance_sheet','view_ar_ap']
    WHEN 'salesman' THEN ARRAY['view_pos','create_sale','return_sale','apply_discount','view_balances','manage_customers']
    WHEN 'cashier' THEN ARRAY['view_pos','create_sale','return_sale','view_balances','manage_expenses','manage_customers']
    ELSE ARRAY['view_pos','create_sale'] END
$function$;

CREATE OR REPLACE FUNCTION public.pos_guard_mfg_admin()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF TG_TABLE_NAME = 'stock_movements' THEN
    IF NEW.kind NOT IN ('manufacture_in','manufacture_out') THEN RETURN NEW; END IF;
    IF auth.uid() IS NOT NULL AND NOT (public.pos_is_admin() OR public.pos_can('manufacture')) THEN RAISE EXCEPTION 'No permission to manufacture'; END IF;
    RETURN NEW;
  END IF;
  IF auth.uid() IS NOT NULL AND NOT (public.pos_is_admin() OR public.pos_can('mfg_settings')) THEN RAISE EXCEPTION 'No permission to change manufacturing settings'; END IF;
  RETURN COALESCE(NEW, OLD);
END $function$;

CREATE OR REPLACE FUNCTION public.pos_mfg_status()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT jsonb_build_object('isAdmin', public.pos_is_admin(),
    'canManufacture', public.pos_is_admin() OR public.pos_can('manufacture'),
    'canSettings', public.pos_is_admin() OR public.pos_can('mfg_settings'),
    'hasPin', EXISTS (SELECT 1 FROM pos_settings WHERE workspace_id = public.current_workspace() AND mfg_pin_hash IS NOT NULL))
$function$;

CREATE OR REPLACE FUNCTION public.pos_verify_mfg_pin(_pin text)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'extensions' AS $function$
DECLARE h text;
BEGIN
  IF NOT (public.pos_is_admin() OR public.pos_can('mfg_settings')) THEN RETURN false; END IF;
  SELECT mfg_pin_hash INTO h FROM pos_settings WHERE workspace_id = public.current_workspace();
  IF h IS NULL THEN RETURN true; END IF;
  RETURN coalesce(_pin,'') <> '' AND extensions.crypt(_pin, h) = h;
END $function$;

-- >>> FILE: drizzle/migrations/0042_pos_mfg_fn_perms.sql <<<
DO $$ BEGIN
  EXECUTE replace(pg_get_functiondef('public.pos_manufacture(uuid,numeric,text)'::regprocedure), 'pos_can(''edit_stock'')', 'pos_can(''manufacture'')');
  EXECUTE replace(pg_get_functiondef('public.pos_save_recipe(jsonb)'::regprocedure), 'pos_can(''edit_products'')', 'pos_can(''mfg_settings'')');
  EXECUTE replace(pg_get_functiondef('public.pos_delete_recipe(uuid)'::regprocedure), 'pos_can(''edit_products'')', 'pos_can(''mfg_settings'')');
END $$;

-- >>> FILE: drizzle/migrations/0043_allow_negative_stock.sql <<<
CREATE OR REPLACE FUNCTION public.pos_manufacture(_product uuid, _qty numeric, _note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); r pos_recipes; f numeric; m jsonb; need numeric; sid uuid;
  mat_cost numeric := 0; exp_cost numeric := 0; ref uuid := gen_random_uuid(); pname text; mname text;
BEGIN
  IF ws IS NULL OR NOT public.pos_can('manufacture') THEN RAISE EXCEPTION 'No permission to change stock'; END IF;
  IF _qty IS NULL OR _qty <= 0 THEN RAISE EXCEPTION 'Enter a quantity to manufacture'; END IF;
  SELECT * INTO r FROM pos_recipes WHERE workspace_id = ws AND product_id = _product;
  IF NOT FOUND THEN RAISE EXCEPTION 'No manufacturing setup for this product — set it in Item Manufacturing'; END IF;
  IF jsonb_array_length(r.materials) = 0 THEN RAISE EXCEPTION 'Add raw materials in Item Manufacturing first'; END IF;
  SELECT name INTO pname FROM products WHERE id = _product;
  f := _qty / r.output_qty;
  sid := public.pos_request_store(ws);
  FOR m IN SELECT * FROM jsonb_array_elements(r.materials) LOOP
    need := round((m->>'qty')::numeric * f, 4);
    SELECT p.name INTO mname FROM products p WHERE p.id = (m->>'product_id')::uuid AND p.workspace_id = ws;
    IF mname IS NULL THEN RAISE EXCEPTION 'A raw material no longer exists'; END IF;
    mat_cost := mat_cost + need * coalesce(nullif(m->>'cost','')::numeric, (SELECT purchase_price FROM products WHERE id = (m->>'product_id')::uuid), 0);
    PERFORM public.pos_move_stock(ws, (m->>'product_id')::uuid, -need, 'manufacture_out', ref, 'Used for ' || pname);
  END LOOP;
  SELECT coalesce(sum(coalesce((e->>'amount')::numeric,0)),0) * f INTO exp_cost FROM jsonb_array_elements(r.expenses) e;
  PERFORM public.pos_move_stock(ws, _product, _qty, 'manufacture_in', ref, coalesce(nullif(_note,''),'Manufactured'));
  UPDATE products SET purchase_price = round((mat_cost + exp_cost) / _qty, 2) WHERE id = _product;
  INSERT INTO audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'manufacture', 'product', _product, jsonb_build_object('qty',_qty,'material_cost',mat_cost,'expenses',exp_cost,'ref',ref), auth.uid());
  RETURN jsonb_build_object('qty',_qty,'materialCost',round(mat_cost,2),'expenses',round(exp_cost,2),'unitCost',round((mat_cost+exp_cost)/_qty,2));
END $function$;

CREATE OR REPLACE FUNCTION public.pos_save_sale(_p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  cfg jsonb;
  role text;
  dtype text := coalesce(_p->>'doc_type','sale');
  cref uuid := nullif(_p->>'client_ref','')::uuid;
  num text; sid uuid; ex record;
  manual text := nullif(trim(coalesce(_p->>'doc_number','')),'') ;
  cust uuid := nullif(_p->>'customer_id','')::uuid;
  v_phone text := nullif(regexp_replace(coalesce(_p->>'customer_phone',''),'\D','','g'),'');
  it jsonb; pay jsonb; pass int; amt numeric; remaining numeric;
  cost_sum numeric := 0; c numeric; prod uuid; pr record;
  gt numeric := round(coalesce((_p->>'grand_total')::numeric,0),2);
  sub numeric := round(coalesce((_p->>'subtotal')::numeric,0),2);
  disc numeric := round(coalesce((_p->>'discount_total')::numeric,0),2);
  paid_raw numeric := 0; paid numeric;
  pstatus text; inv uuid; sign int; refs record; sold numeric; back numeric;
  lim numeric; bal numeric; maxd numeric;
  edit_id uuid := nullif(_p->>'convert_from_id','')::uuid;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF dtype NOT IN ('sale','quotation','held','return') THEN RAISE EXCEPTION 'Invalid document type'; END IF;
  IF gt < 0 THEN RAISE EXCEPTION 'Invalid total'; END IF;
  SELECT config INTO cfg FROM public.pos_settings WHERE workspace_id = ws;
  cfg := coalesce(cfg,'{}'::jsonb);
  role := public.pos_role(uid);

  IF cref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(ws::text || cref::text));
    SELECT id, doc_number, payment_status INTO ex FROM public.pos_sales WHERE workspace_id = ws AND client_ref = cref;
    IF FOUND THEN RETURN jsonb_build_object('id', ex.id, 'number', ex.doc_number, 'payment_status', ex.payment_status, 'duplicate', true); END IF;
  END IF;

  IF dtype = 'sale' AND disc > 0 THEN
    IF NOT public.pos_can('apply_discount') THEN RAISE EXCEPTION 'Discount permission required'; END IF;
    maxd := nullif(cfg->'sales'->>'maxCashierDiscountPct','')::numeric;
    IF maxd IS NOT NULL AND role NOT IN ('admin','manager') AND disc > round((sub * maxd / 100) + 0.005, 2) THEN
      RAISE EXCEPTION 'Discount exceeds the allowed maximum of %%%', maxd;
    END IF;
  END IF;
  IF dtype = 'return' AND NOT public.pos_can('return_sale') THEN RAISE EXCEPTION 'Return permission required'; END IF;

  IF edit_id IS NOT NULL THEN
    PERFORM 1 FROM public.pos_sales WHERE id = edit_id AND workspace_id = ws AND doc_type IN ('sale','return') AND status <> 'cancelled';
    IF FOUND THEN
      PERFORM public.pos_cancel_sale_core(edit_id, 'Edited — replaced by new bill');
    END IF;
  END IF;

  IF dtype = 'return' THEN
    SELECT * INTO refs FROM public.pos_sales WHERE id = nullif(_p->>'ref_sale_id','')::uuid AND workspace_id = ws FOR UPDATE;
    IF refs IS NULL OR refs.doc_type <> 'sale' OR refs.status = 'cancelled' THEN RAISE EXCEPTION 'Original invoice not found or cancelled'; END IF;
    FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
      prod := nullif(it->>'product_id','')::uuid;
      CONTINUE WHEN prod IS NULL;
      SELECT coalesce(sum(stock_qty),0) INTO sold FROM public.pos_sale_items WHERE sale_id = refs.id AND product_id = prod;
      SELECT coalesce(sum(i.stock_qty),0) INTO back FROM public.pos_sale_items i JOIN public.pos_sales s ON s.id = i.sale_id
        WHERE s.ref_sale_id = refs.id AND s.doc_type = 'return' AND s.status <> 'cancelled' AND i.product_id = prod;
      IF back + coalesce((it->>'stock_qty')::numeric,0) > sold + 0.0001 THEN RAISE EXCEPTION 'Return quantity exceeds sold quantity for %', it->>'name'; END IF;
    END LOOP;
  END IF;

  FOR pay IN SELECT * FROM jsonb_array_elements(coalesce(_p->'payments','[]'::jsonb)) LOOP
    IF pay->>'method' <> 'Credit' THEN paid_raw := paid_raw + greatest(coalesce((pay->>'amount')::numeric,0),0); END IF;
  END LOOP;
  paid_raw := round(paid_raw,2);
  paid := least(paid_raw, gt);

  IF dtype = 'sale' AND paid < gt THEN
    IF coalesce(cfg->'sales'->>'requireCustomerForCredit','true') <> 'false' AND cust IS NULL AND v_phone IS NULL AND nullif(trim(coalesce(_p->>'customer_name','')),'') IS NULL THEN
      RAISE EXCEPTION 'Customer required for credit sale';
    END IF;
    IF (cfg->'customers'->>'requirePhoneForCredit') = 'true' AND cust IS NULL AND (v_phone IS NULL OR length(v_phone) < 10) THEN
      RAISE EXCEPTION 'Customer phone required for credit sale';
    END IF;
  END IF;

  IF cust IS NULL AND v_phone IS NOT NULL AND length(v_phone) >= 10 THEN
    cust := public.pos_find_customer(ws, v_phone);
    IF cust IS NULL THEN
      INSERT INTO public.customers(phone, name, workspace_id, created_by, credit_limit)
      VALUES (v_phone, nullif(_p->>'customer_name',''), ws, uid, nullif(cfg->'customers'->>'defaultCreditLimit','')::numeric)
      ON CONFLICT (workspace_id, phone) DO UPDATE SET updated_at = now()
      RETURNING id INTO cust;
    END IF;
  END IF;
  IF cust IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers x WHERE x.id = cust AND x.workspace_id = ws) THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  IF dtype = 'sale' AND paid < gt AND cust IS NOT NULL AND (cfg->'sales'->>'enforceCreditLimit') = 'true' THEN
    SELECT credit_limit, coalesce(opening_balance,0) INTO lim, bal FROM public.customers WHERE id = cust;
    IF lim IS NOT NULL THEN
      bal := bal + coalesce((SELECT sum(CASE WHEN doc_type='sale' THEN grand_total ELSE -grand_total END) FROM public.pos_sales WHERE customer_id = cust AND doc_type IN ('sale','return') AND status <> 'cancelled'),0)
                 - coalesce((SELECT sum(CASE WHEN direction='in' THEN amount ELSE -amount END) FROM public.pos_payments WHERE customer_id = cust AND status = 'completed'),0);
      IF bal + (gt - paid) > lim + 0.005 THEN RAISE EXCEPTION 'Credit limit exceeded (limit %, balance after sale %)', lim, round(bal + gt - paid, 2); END IF;
    END IF;
  END IF;

  IF manual IS NOT NULL AND dtype IN ('sale','return','quotation') THEN
    IF length(manual) > 40 THEN RAISE EXCEPTION 'Invoice number too long (max 40 characters)'; END IF;
    IF EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = ws AND doc_type = dtype AND doc_number = manual AND id IS DISTINCT FROM edit_id) THEN
      RAISE EXCEPTION 'Invoice number % already used', manual;
    END IF;
    num := manual;
  ELSE
    num := CASE dtype
      WHEN 'sale' THEN regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-'))
      WHEN 'return' THEN public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0')
      WHEN 'quotation' THEN public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0')
      ELSE 'HOLD-' || to_char(now(),'HH24MISS') || '-' || substr(md5(gen_random_uuid()::text),1,4) END;
  END IF;

  pstatus := CASE WHEN dtype NOT IN ('sale','return') THEN dtype
    WHEN paid >= gt THEN 'paid' WHEN paid > 0 THEN 'partial' ELSE 'credit' END;

  INSERT INTO public.pos_sales(workspace_id, doc_type, doc_number, status, payment_status, customer_id, customer_name, customer_phone,
    subtotal, discount_total, tax_total, delivery, grand_total, paid_total, balance, notes, ref_sale_id, payload, created_by, client_ref)
  VALUES (ws, dtype, num, CASE WHEN dtype='held' THEN 'draft' ELSE 'completed' END, pstatus, cust,
    coalesce(nullif(_p->>'customer_name',''),'Walk-in'), v_phone,
    sub, disc, round(coalesce((_p->>'tax_total')::numeric,0),2),
    round(coalesce((_p->>'delivery')::numeric,0),2), gt, paid, gt - paid, _p->'notes',
    nullif(_p->>'ref_sale_id','')::uuid, _p->'ui', uid, cref)
  RETURNING id INTO sid;

  sign := CASE dtype WHEN 'sale' THEN -1 WHEN 'return' THEN 1 ELSE 0 END;
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    prod := nullif(it->>'product_id','')::uuid; c := NULL;
    IF dtype = 'sale' AND (cfg->'inventory'->>'allowFractional') = 'false' AND (it->>'qty')::numeric <> trunc((it->>'qty')::numeric) THEN
      RAISE EXCEPTION 'Fractional quantity not allowed: %', it->>'name';
    END IF;
    IF prod IS NOT NULL THEN
      SELECT purchase_price, is_active, stock INTO pr FROM public.products WHERE id = prod AND workspace_id = ws FOR UPDATE;
      IF NOT FOUND THEN prod := NULL;
      ELSE
        IF dtype = 'sale' AND pr.is_active = false THEN RAISE EXCEPTION 'Product is inactive: %', it->>'name'; END IF;
        c := pr.purchase_price;
      END IF;
    END IF;
    c := round(coalesce(c,0) * coalesce((it->>'stock_qty')::numeric,0),2);
    cost_sum := cost_sum + c;
    INSERT INTO public.pos_sale_items(sale_id, workspace_id, product_id, name, sku, unit, rate_type, qty, stock_qty, rate, cost, discount, tax_percent, tax_amount, line_total, note)
    VALUES (sid, ws, prod, it->>'name', it->>'sku', it->>'unit', it->>'rate_type',
      (it->>'qty')::numeric, coalesce((it->>'stock_qty')::numeric,0), round((it->>'rate')::numeric,2), c,
      round(coalesce((it->>'discount')::numeric,0),2), coalesce((it->>'tax_percent')::numeric,0), round(coalesce((it->>'tax_amount')::numeric,0),2),
      round((it->>'line_total')::numeric,2), it->>'note');
    IF sign <> 0 AND coalesce(cfg->'inventory'->>'trackStock','true') <> 'false' THEN
      PERFORM public.pos_move_stock(ws, prod, sign * coalesce((it->>'stock_qty')::numeric,0),
        CASE dtype WHEN 'sale' THEN 'sale' ELSE 'sale_return' END, sid, num);
    END IF;
  END LOOP;
  UPDATE public.pos_sales SET cost_total = cost_sum WHERE id = sid;

  IF dtype IN ('sale','return') THEN
    remaining := gt;
    FOR pass IN 1..2 LOOP
      FOR pay IN SELECT * FROM jsonb_array_elements(coalesce(_p->'payments','[]'::jsonb)) LOOP
        CONTINUE WHEN pay->>'method' = 'Credit';
        CONTINUE WHEN (pass = 1 AND pay->>'method' = 'Cash') OR (pass = 2 AND pay->>'method' <> 'Cash');
        amt := least(round(coalesce((pay->>'amount')::numeric,0),2), remaining);
        IF amt > 0 THEN
          INSERT INTO public.pos_payments(workspace_id, direction, method, amount, customer_id, sale_id, kind, created_by)
          VALUES (ws, CASE dtype WHEN 'sale' THEN 'in' ELSE 'out' END, left(pay->>'method',30), amt, cust, sid,
            CASE dtype WHEN 'sale' THEN 'sale' ELSE 'refund' END, uid);
          remaining := remaining - amt;
        END IF;
      END LOOP;
    END LOOP;
  END IF;

  IF dtype = 'sale' THEN
    INSERT INTO public.invoices(invoice_number, customer_name, phone, total, payment_status, paid_at, payment_method, cod_amount, invoice_text, customer_id, created_by, workspace_id)
    VALUES (num, coalesce(nullif(_p->>'customer_name',''),'Walk-in'), v_phone, gt,
      CASE WHEN pstatus='credit' THEN 'unpaid' ELSE pstatus END,
      CASE WHEN pstatus='paid' THEN now() END, 'POS-' || coalesce(_p->>'method_label','Cash'),
      CASE WHEN pstatus='paid' THEN NULL ELSE gt-paid END,
      replace(coalesce(_p->>'invoice_text',''),'{{INVOICE}}',num), cust, uid, ws)
    RETURNING id INTO inv;
    UPDATE public.pos_sales SET invoice_id = inv WHERE id = sid;
  END IF;

  IF edit_id IS NOT NULL THEN
    UPDATE public.pos_sales SET status = 'converted', updated_at = now()
    WHERE id = edit_id AND workspace_id = ws AND doc_type IN ('held','quotation') AND status <> 'cancelled';
  END IF;

  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'create', 'pos_' || dtype, sid, jsonb_build_object('number',num,'total',gt,'discount',disc), uid);

  RETURN jsonb_build_object('id', sid, 'number', num, 'payment_status', pstatus, 'change', greatest(paid_raw - gt, 0));
END $function$;

-- >>> FILE: drizzle/migrations/0044_attendance_labour_salary.sql <<<
CREATE TABLE public.att_labour (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  name text NOT NULL,
  phone text,
  bio_id text,
  salary_type text NOT NULL DEFAULT 'daily' CHECK (salary_type IN ('daily','weekly','monthly')),
  rate numeric NOT NULL DEFAULT 0,
  work_days numeric NOT NULL DEFAULT 6,
  full_hours numeric NOT NULL DEFAULT 8,
  half_hours numeric NOT NULL DEFAULT 4,
  paid_leaves integer NOT NULL DEFAULT 0,
  ot_rate numeric NOT NULL DEFAULT 0,
  post_expense boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX att_labour_ws_bio ON public.att_labour(workspace_id, bio_id);

CREATE TABLE public.att_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'wifi' CHECK (kind IN ('wifi','usb')),
  serial text,
  token text NOT NULL DEFAULT encode(extensions.gen_random_bytes(16),'hex'),
  last_seen timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX att_devices_serial ON public.att_devices(upper(serial)) WHERE serial IS NOT NULL AND serial <> '';
CREATE UNIQUE INDEX att_devices_token ON public.att_devices(token);

CREATE TABLE public.att_punches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  bio_id text NOT NULL,
  day date NOT NULL,
  tm time NOT NULL,
  device_id uuid REFERENCES public.att_devices(id) ON DELETE SET NULL,
  source text NOT NULL DEFAULT 'file',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, bio_id, day, tm)
);

CREATE TABLE public.att_days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  labour_id uuid NOT NULL REFERENCES public.att_labour(id) ON DELETE CASCADE,
  day date NOT NULL,
  status text NOT NULL CHECK (status IN ('full','half','leave','absent')),
  in_time time,
  out_time time,
  ot_hours numeric NOT NULL DEFAULT 0,
  source text NOT NULL DEFAULT 'manual',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (labour_id, day)
);
CREATE INDEX att_days_ws_day ON public.att_days(workspace_id, day);

CREATE TABLE public.att_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  labour_id uuid NOT NULL REFERENCES public.att_labour(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('salary','advance')),
  amount numeric NOT NULL CHECK (amount > 0),
  pay_date date NOT NULL DEFAULT CURRENT_DATE,
  method text NOT NULL DEFAULT 'Cash',
  period_from date,
  period_to date,
  note text,
  expense_posted boolean NOT NULL DEFAULT false,
  client_ref uuid UNIQUE,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.att_labour, public.att_devices, public.att_punches, public.att_days, public.att_payments TO authenticated;
GRANT ALL ON public.att_labour, public.att_devices, public.att_punches, public.att_days, public.att_payments TO service_role;

ALTER TABLE public.att_labour ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.att_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.att_punches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.att_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.att_payments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "ws read" ON public.att_labour FOR SELECT TO authenticated USING (workspace_id = (SELECT public.current_workspace()));
CREATE POLICY "ws write" ON public.att_labour FOR ALL TO authenticated USING (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('manage_expenses'))) WITH CHECK (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('manage_expenses')));
CREATE POLICY "ws read" ON public.att_devices FOR SELECT TO authenticated USING (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('settings')));
CREATE POLICY "ws write" ON public.att_devices FOR ALL TO authenticated USING (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('settings'))) WITH CHECK (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('settings')));
CREATE POLICY "ws read" ON public.att_punches FOR SELECT TO authenticated USING (workspace_id = (SELECT public.current_workspace()));
CREATE POLICY "ws insert" ON public.att_punches FOR INSERT TO authenticated WITH CHECK (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('manage_expenses')));
CREATE POLICY "ws read" ON public.att_days FOR SELECT TO authenticated USING (workspace_id = (SELECT public.current_workspace()));
CREATE POLICY "ws write" ON public.att_days FOR ALL TO authenticated USING (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('manage_expenses'))) WITH CHECK (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('manage_expenses')));
CREATE POLICY "ws read" ON public.att_payments FOR SELECT TO authenticated USING (workspace_id = (SELECT public.current_workspace()));
CREATE POLICY "ws insert" ON public.att_payments FOR INSERT TO authenticated WITH CHECK (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('manage_expenses')));

CREATE OR REPLACE FUNCTION public.att_recalc_day(_ws uuid, _bio text, _day date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l record; mn time; mx time; n int; hrs numeric; st text;
BEGIN
  SELECT * INTO l FROM att_labour WHERE workspace_id = _ws AND bio_id = _bio AND is_active ORDER BY created_at LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT min(tm), max(tm), count(*) INTO mn, mx, n FROM att_punches WHERE workspace_id = _ws AND bio_id = _bio AND day = _day;
  IF n = 0 THEN RETURN; END IF;
  hrs := extract(epoch FROM (mx - mn)) / 3600.0;
  st := CASE WHEN n > 1 AND hrs >= l.full_hours THEN 'full' ELSE 'half' END;
  INSERT INTO att_days (workspace_id, labour_id, day, status, in_time, out_time, ot_hours, source)
  VALUES (_ws, l.id, _day, st, mn, CASE WHEN n > 1 THEN mx END, round(greatest(0, hrs - l.full_hours)::numeric, 2), 'device')
  ON CONFLICT (labour_id, day) DO UPDATE SET status = EXCLUDED.status, in_time = EXCLUDED.in_time, out_time = EXCLUDED.out_time, ot_hours = EXCLUDED.ot_hours, updated_at = now()
  WHERE att_days.source <> 'manual';
END $$;
REVOKE ALL ON FUNCTION public.att_recalc_day(uuid, text, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.att_on_punch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.att_recalc_day(NEW.workspace_id, NEW.bio_id, NEW.day);
  RETURN NEW;
END $$;
CREATE TRIGGER att_punch_after AFTER INSERT ON public.att_punches FOR EACH ROW EXECUTE FUNCTION public.att_on_punch();

-- >>> FILE: drizzle/migrations/0045_pos_cancel_purchase.sql <<<
CREATE OR REPLACE FUNCTION public.pos_cancel_purchase(_id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); p record; it record; cfg jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_team_member(auth.uid()) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF NOT public.pos_can('manage_purchases') THEN RAISE EXCEPTION 'Purchase permission required'; END IF;
  SELECT * INTO p FROM public.purchases WHERE id = _id AND workspace_id = ws FOR UPDATE;
  IF p IS NULL OR p.status = 'cancelled' THEN RAISE EXCEPTION 'Purchase not found or already cancelled'; END IF;
  IF p.doc_type = 'purchase' AND EXISTS (SELECT 1 FROM public.purchases r WHERE r.ref_purchase_id = _id AND r.status <> 'cancelled') THEN
    RAISE EXCEPTION 'Cancel the returns of this purchase first';
  END IF;
  SELECT config INTO cfg FROM public.pos_settings WHERE workspace_id = ws;
  IF coalesce(cfg->'inventory'->>'trackStock','true') <> 'false' THEN
    FOR it IN SELECT * FROM public.purchase_items WHERE purchase_id = _id LOOP
      PERFORM public.pos_move_stock(ws, it.product_id, CASE p.doc_type WHEN 'purchase' THEN -it.qty ELSE it.qty END, 'cancel', _id, 'Cancel ' || p.doc_number);
    END LOOP;
  END IF;
  UPDATE public.pos_payments SET status = 'cancelled' WHERE purchase_id = _id;
  UPDATE public.purchases SET status = 'cancelled', updated_at = now() WHERE id = _id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'cancel', 'purchase', _id, jsonb_build_object('reason', _reason, 'number', p.doc_number), auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.pos_cancel_purchase(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pos_cancel_purchase(uuid, text) TO authenticated;

-- >>> FILE: drizzle/migrations/0046_pos_backup_restore.sql <<<
CREATE OR REPLACE FUNCTION public.pos_restore_table(_t text, _rows jsonb, _ws uuid, _strip text[], _upsert boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer := 0; cols text;
BEGIN
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' OR jsonb_array_length(_rows) = 0 THEN RETURN 0; END IF;
  CREATE TEMP TABLE IF NOT EXISTS _rst(r jsonb) ON COMMIT DROP;
  TRUNCATE _rst;
  INSERT INTO _rst
  SELECT (CASE WHEN r ? 'created_by' AND (r->>'created_by') IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id::text = r->>'created_by')
          THEN r - 'created_by' ELSE r END) - _strip || jsonb_build_object('workspace_id', _ws)
  FROM jsonb_array_elements(_rows) r;
  IF _upsert THEN
    SELECT string_agg(format('%I = EXCLUDED.%I', column_name, column_name), ', ') INTO cols
    FROM information_schema.columns WHERE table_schema='public' AND table_name=_t
      AND column_name <> ALL (ARRAY['id','workspace_id'] || _strip);
    EXECUTE format('INSERT INTO public.%I SELECT (jsonb_populate_record(NULL::public.%I, r)).* FROM _rst ON CONFLICT (id) DO UPDATE SET %s', _t, _t, cols);
  ELSE
    EXECUTE format('INSERT INTO public.%I SELECT (jsonb_populate_record(NULL::public.%I, r)).* FROM _rst ON CONFLICT DO NOTHING', _t, _t);
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.pos_restore_table(text, jsonb, uuid, text[], boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_restore_selfref(_t text, _col text, _rows jsonb, _ws uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' THEN RETURN; END IF;
  EXECUTE format('UPDATE public.%I t SET %I = (r->>%L)::uuid FROM jsonb_array_elements($1) r
    WHERE t.id = (r->>''id'')::uuid AND t.workspace_id = $2 AND r->>%L IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.%I x WHERE x.id = (r->>%L)::uuid)', _t, _col, _col, _col, _t, _col)
  USING _rows, _ws;
END $$;
REVOKE ALL ON FUNCTION public.pos_restore_selfref(text, text, jsonb, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_restore_backup(_data jsonb, _mode text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  ws uuid := public.current_workspace();
  t text; res jsonb := '{}'::jsonb; n integer;
  trig_tables text[] := ARRAY['pos_stores','customers','suppliers','products','pos_store_stock','pos_recipes','pos_sales','pos_sale_items','purchases','purchase_items','pos_payments','expenses','stock_movements','acc_accounts','acc_journals','acc_journal_lines','acc_settings','att_labour','att_days','att_payments'];
  up boolean := _mode = 'replace';
BEGIN
  IF ws IS NULL OR NOT public.pos_can('settings') THEN RAISE EXCEPTION 'permission denied'; END IF;
  IF _mode NOT IN ('merge','replace') THEN RAISE EXCEPTION 'invalid mode'; END IF;
  IF jsonb_typeof(_data) <> 'object' THEN RAISE EXCEPTION 'invalid backup'; END IF;

  FOREACH t IN ARRAY trig_tables LOOP EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', t); END LOOP;

  IF _mode = 'replace' THEN
    UPDATE acc_journals SET reversal_of = NULL, reversed_by = NULL WHERE workspace_id = ws;
    DELETE FROM acc_journal_lines WHERE workspace_id = ws;
    DELETE FROM acc_journals WHERE workspace_id = ws;
    DELETE FROM pos_payments WHERE workspace_id = ws;
    DELETE FROM pos_sale_items WHERE workspace_id = ws;
    UPDATE pos_sales SET ref_sale_id = NULL WHERE workspace_id = ws;
    DELETE FROM pos_sales WHERE workspace_id = ws;
    DELETE FROM purchase_items WHERE workspace_id = ws;
    UPDATE purchases SET ref_purchase_id = NULL WHERE workspace_id = ws;
    DELETE FROM purchases WHERE workspace_id = ws;
    DELETE FROM expenses WHERE workspace_id = ws;
    DELETE FROM stock_movements WHERE workspace_id = ws;
    DELETE FROM pos_store_stock WHERE workspace_id = ws;
    DELETE FROM pos_recipes WHERE workspace_id = ws;
    DELETE FROM att_payments WHERE workspace_id = ws;
    DELETE FROM att_days WHERE workspace_id = ws;
  END IF;

  res := res || jsonb_build_object('pos_stores', pos_restore_table('pos_stores', _data->'pos_stores', ws, '{}', up));
  res := res || jsonb_build_object('customers', pos_restore_table('customers', _data->'customers', ws, '{}', false));
  res := res || jsonb_build_object('suppliers', pos_restore_table('suppliers', _data->'suppliers', ws, '{}', false));
  res := res || jsonb_build_object('products', pos_restore_table('products', _data->'products', ws, '{}', up));
  res := res || jsonb_build_object('pos_store_stock', pos_restore_table('pos_store_stock', _data->'pos_store_stock', ws, '{}', false));
  res := res || jsonb_build_object('pos_recipes', pos_restore_table('pos_recipes', _data->'pos_recipes', ws, '{}', false));
  res := res || jsonb_build_object('pos_sales', pos_restore_table('pos_sales', _data->'pos_sales', ws, ARRAY['ref_sale_id','invoice_id'], false));
  PERFORM pos_restore_selfref('pos_sales', 'ref_sale_id', _data->'pos_sales', ws);
  res := res || jsonb_build_object('pos_sale_items', pos_restore_table('pos_sale_items', _data->'pos_sale_items', ws, '{}', false));
  res := res || jsonb_build_object('purchases', pos_restore_table('purchases', _data->'purchases', ws, ARRAY['ref_purchase_id'], false));
  PERFORM pos_restore_selfref('purchases', 'ref_purchase_id', _data->'purchases', ws);
  res := res || jsonb_build_object('purchase_items', pos_restore_table('purchase_items', _data->'purchase_items', ws, '{}', false));
  res := res || jsonb_build_object('pos_payments', pos_restore_table('pos_payments', _data->'pos_payments', ws, '{}', false));
  res := res || jsonb_build_object('expenses', pos_restore_table('expenses', _data->'expenses', ws, '{}', false));
  res := res || jsonb_build_object('stock_movements', pos_restore_table('stock_movements', _data->'stock_movements', ws, '{}', false));
  res := res || jsonb_build_object('acc_accounts', pos_restore_table('acc_accounts', _data->'acc_accounts', ws, ARRAY['parent_id'], false));
  PERFORM pos_restore_selfref('acc_accounts', 'parent_id', _data->'acc_accounts', ws);
  res := res || jsonb_build_object('acc_journals', pos_restore_table('acc_journals', _data->'acc_journals', ws, ARRAY['reversal_of','reversed_by'], false));
  PERFORM pos_restore_selfref('acc_journals', 'reversal_of', _data->'acc_journals', ws);
  PERFORM pos_restore_selfref('acc_journals', 'reversed_by', _data->'acc_journals', ws);
  res := res || jsonb_build_object('acc_journal_lines', pos_restore_table('acc_journal_lines', _data->'acc_journal_lines', ws, '{}', false));
  res := res || jsonb_build_object('acc_settings', pos_restore_table('acc_settings', _data->'acc_settings', ws, '{}', false));
  res := res || jsonb_build_object('att_labour', pos_restore_table('att_labour', _data->'att_labour', ws, '{}', up));
  res := res || jsonb_build_object('att_days', pos_restore_table('att_days', _data->'att_days', ws, '{}', false));
  res := res || jsonb_build_object('att_payments', pos_restore_table('att_payments', _data->'att_payments', ws, '{}', false));

  IF _mode = 'replace' AND jsonb_typeof(_data->'pos_settings_config') = 'object' THEN
    UPDATE pos_settings SET config = _data->'pos_settings_config', updated_at = now() WHERE workspace_id = ws;
  END IF;

  FOREACH t IN ARRAY trig_tables LOOP EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', t); END LOOP;

  INSERT INTO audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, 'restore', 'pos', jsonb_build_object('mode', _mode, 'rows', res), auth.uid());
  RETURN res;
END $$;
REVOKE ALL ON FUNCTION public.pos_restore_backup(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_restore_backup(jsonb, text) TO authenticated;

-- Daily Drive backup log
CREATE TABLE IF NOT EXISTS public.pos_backup_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  target text NOT NULL,
  status text NOT NULL,
  file_name text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.pos_backup_runs TO authenticated;
GRANT ALL ON public.pos_backup_runs TO service_role;
ALTER TABLE public.pos_backup_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "workspace reads backup runs" ON public.pos_backup_runs FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace());

-- >>> FILE: drizzle/migrations/0047_daybook_manual_entries.sql <<<
CREATE TABLE public.pos_cash_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  entry_date date NOT NULL,
  direction text NOT NULL CHECK (direction IN ('in','out')),
  method text NOT NULL DEFAULT 'Cash',
  account_id uuid REFERENCES public.acc_accounts(id),
  category text NOT NULL DEFAULT 'Other',
  party text,
  amount numeric NOT NULL CHECK (amount > 0),
  note text,
  status text NOT NULL DEFAULT 'completed',
  journal_id uuid,
  client_ref uuid UNIQUE,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.pos_cash_entries TO authenticated;
GRANT ALL ON public.pos_cash_entries TO service_role;
ALTER TABLE public.pos_cash_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ws read cash entries" ON public.pos_cash_entries FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace() AND (public.pos_can('view_reports') OR public.pos_can('manage_expenses')));
CREATE INDEX pos_cash_entries_ws_date ON public.pos_cash_entries(workspace_id, entry_date);

CREATE OR REPLACE FUNCTION public.pos_save_cash_entry(_p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); nid uuid; acc uuid; money uuid; amt numeric; dir text; jid uuid; ref uuid;
BEGIN
  IF NOT public.pos_can('manage_expenses') THEN RAISE EXCEPTION 'permission denied'; END IF;
  amt := (_p->>'amount')::numeric; dir := _p->>'direction';
  IF amt IS NULL OR amt <= 0 OR dir NOT IN ('in','out') THEN RAISE EXCEPTION 'Invalid entry'; END IF;
  ref := nullif(_p->>'client_ref','')::uuid;
  IF ref IS NOT NULL THEN SELECT id INTO nid FROM public.pos_cash_entries WHERE client_ref = ref; IF nid IS NOT NULL THEN RETURN nid; END IF; END IF;
  acc := nullif(_p->>'account_id','')::uuid;
  IF acc IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.acc_accounts WHERE id = acc AND workspace_id = ws) THEN RAISE EXCEPTION 'Invalid account'; END IF;
  INSERT INTO public.pos_cash_entries(workspace_id, entry_date, direction, method, account_id, category, party, amount, note, client_ref)
  VALUES (ws, (_p->>'date')::date, dir, coalesce(nullif(_p->>'method',''),'Cash'), acc, coalesce(nullif(_p->>'category',''),'Other'), nullif(_p->>'party',''), amt, nullif(_p->>'note',''), ref)
  RETURNING id INTO nid;
  -- Accounting: failure must never block the POS entry
  BEGIN
    PERFORM public.acc_ensure_accounts(ws);
    money := public.acc_sys(ws, CASE WHEN coalesce(_p->>'method','Cash') = 'Cash' THEN 'cash' ELSE 'bank' END);
    IF acc IS NULL THEN
      acc := CASE WHEN dir = 'out' THEN public.acc_expense_account(ws, coalesce(nullif(_p->>'category',''),'Other')) ELSE public.acc_sys(ws,'sales') END;
    END IF;
    jid := public.acc_make_journal(ws, (_p->>'date')::date, 'DB-' || left(nid::text, 8),
      'Day book ' || CASE WHEN dir='in' THEN 'cash in' ELSE 'cash out' END || ' - ' || coalesce(nullif(_p->>'category',''),'Other') || coalesce(' - ' || nullif(_p->>'note',''), ''),
      'cash_entry', nid,
      CASE WHEN dir = 'in' THEN jsonb_build_array(jsonb_build_object('a', money, 'd', amt), jsonb_build_object('a', acc, 'c', amt))
           ELSE jsonb_build_array(jsonb_build_object('a', acc, 'd', amt), jsonb_build_object('a', money, 'c', amt)) END, NULL);
    UPDATE public.pos_cash_entries SET journal_id = jid WHERE id = nid;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'acc_error', 'cash_entry', nid, jsonb_build_object('error', SQLERRM), auth.uid());
  END;
  RETURN nid;
END $$;

CREATE OR REPLACE FUNCTION public.pos_cancel_cash_entry(_id uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r record;
BEGIN
  IF NOT public.pos_can('manage_expenses') THEN RAISE EXCEPTION 'permission denied'; END IF;
  SELECT * INTO r FROM public.pos_cash_entries WHERE id = _id AND workspace_id = public.current_workspace() FOR UPDATE;
  IF r IS NULL OR r.status = 'cancelled' THEN RETURN; END IF;
  UPDATE public.pos_cash_entries SET status = 'cancelled', note = coalesce(note,'') || ' [Cancelled: ' || coalesce(_reason,'') || ']' WHERE id = _id;
  IF r.journal_id IS NOT NULL THEN
    BEGIN PERFORM public.acc_reverse_core(r.journal_id, (now() AT TIME ZONE 'Asia/Karachi')::date, 'Day book entry cancelled');
    EXCEPTION WHEN OTHERS THEN NULL; END;
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION public.pos_save_cash_entry(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pos_cancel_cash_entry(uuid, text) TO authenticated;

-- >>> FILE: drizzle/migrations/0048_bank_accounts_cash_counts.sql <<<
ALTER TABLE public.acc_accounts ADD COLUMN IF NOT EXISTS is_payment boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.acc_money(_ws uuid, _method text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(
    (SELECT id FROM public.acc_accounts WHERE workspace_id = _ws AND is_payment AND is_active AND lower(name) = lower(coalesce(_method,'')) LIMIT 1),
    public.acc_sys(_ws, CASE WHEN _method = 'Cash' THEN 'cash' ELSE 'bank' END))
$$;

DO $do$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.acc_post_source(text,uuid)'::regprocedure);
  d := replace(d, $x$public.acc_sys(ws, CASE WHEN s.method = 'Cash' THEN 'cash' ELSE 'bank' END)$x$, 'public.acc_money(ws, s.method)');
  EXECUTE d;
  d := pg_get_functiondef('public.pos_save_cash_entry(jsonb)'::regprocedure);
  d := replace(d, $x$public.acc_sys(ws, CASE WHEN coalesce(_p->>'method','Cash') = 'Cash' THEN 'cash' ELSE 'bank' END)$x$, $x$public.acc_money(ws, coalesce(_p->>'method','Cash'))$x$);
  d := replace(d, $x$acc := CASE WHEN dir = 'out'$x$, $x$acc := CASE WHEN (_p->>'category') IN ('Cash adjustment','Balance adjustment','Opening cash','Opening balance') THEN public.acc_sys(ws,'opening_equity') WHEN dir = 'out'$x$);
  EXECUTE d;
END $do$;

CREATE OR REPLACE FUNCTION public.pos_add_bank_account(_name text, _opening numeric) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); nid uuid; nm text := btrim(_name); code text; n int;
BEGIN
  IF NOT (public.pos_can('manage_accounts') OR public.pos_can('settings')) THEN RAISE EXCEPTION 'permission denied'; END IF;
  IF nm IS NULL OR length(nm) < 2 OR length(nm) > 60 OR lower(nm) IN ('cash','credit') THEN RAISE EXCEPTION 'Invalid account name'; END IF;
  IF EXISTS (SELECT 1 FROM public.acc_accounts WHERE workspace_id = ws AND lower(name) = lower(nm) AND is_payment) THEN RAISE EXCEPTION 'An account with this name already exists'; END IF;
  PERFORM public.acc_ensure_accounts(ws);
  SELECT count(*) INTO n FROM public.acc_accounts WHERE workspace_id = ws AND code LIKE '101%';
  code := (1010 + n)::text;
  WHILE EXISTS (SELECT 1 FROM public.acc_accounts WHERE workspace_id = ws AND acc_accounts.code = pos_add_bank_account.code) LOOP code := (code::int + 1)::text; END LOOP;
  INSERT INTO public.acc_accounts(workspace_id, code, name, type, parent_id, opening_balance, is_active, is_system, is_payment)
  VALUES (ws, code, nm, 'asset', public.acc_sys(ws,'bank'), coalesce(_opening,0), true, false, true) RETURNING id INTO nid;
  UPDATE public.pos_settings SET config = jsonb_set(coalesce(config,'{}'::jsonb), '{payments,custom}',
    coalesce(config->'payments'->'custom','[]'::jsonb) || to_jsonb(nm), true)
  WHERE workspace_id = ws AND NOT coalesce(config->'payments'->'custom','[]'::jsonb) ? nm;
  RETURN nid;
END $$;
GRANT EXECUTE ON FUNCTION public.pos_add_bank_account(text, numeric) TO authenticated;

CREATE TABLE public.pos_cash_counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  count_date date NOT NULL,
  counted numeric NOT NULL,
  expected numeric NOT NULL,
  note text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, count_date)
);
GRANT SELECT ON public.pos_cash_counts TO authenticated;
GRANT ALL ON public.pos_cash_counts TO service_role;
ALTER TABLE public.pos_cash_counts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ws read cash counts" ON public.pos_cash_counts FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace() AND (public.pos_can('view_reports') OR public.pos_can('manage_expenses')));

CREATE OR REPLACE FUNCTION public.pos_save_cash_count(_date date, _counted numeric, _expected numeric, _note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT (public.pos_can('manage_expenses') OR public.pos_can('view_reports')) THEN RAISE EXCEPTION 'permission denied'; END IF;
  IF _counted IS NULL OR _counted < 0 THEN RAISE EXCEPTION 'Invalid amount'; END IF;
  INSERT INTO public.pos_cash_counts(workspace_id, count_date, counted, expected, note)
  VALUES (public.current_workspace(), _date, _counted, coalesce(_expected,0), nullif(_note,''))
  ON CONFLICT (workspace_id, count_date) DO UPDATE SET counted = EXCLUDED.counted, expected = EXCLUDED.expected, note = EXCLUDED.note, created_by = auth.uid(), created_at = now();
END $$;
GRANT EXECUTE ON FUNCTION public.pos_save_cash_count(date, numeric, numeric, text) TO authenticated;

-- >>> FILE: drizzle/migrations/0049_pos_units_categories.sql <<<
CREATE TABLE public.pos_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  name text NOT NULL,
  short_name text,
  parent_id uuid REFERENCES public.pos_units(id) ON DELETE CASCADE,
  factor numeric NOT NULL DEFAULT 1 CHECK (factor > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, name)
);
COMMENT ON COLUMN public.pos_units.factor IS 'For sub units: how many of this unit make 1 parent (main) unit';
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pos_units TO authenticated;
GRANT ALL ON public.pos_units TO service_role;
ALTER TABLE public.pos_units ENABLE ROW LEVEL SECURITY;
CREATE POLICY "pos units read" ON public.pos_units FOR SELECT TO authenticated USING (workspace_id = public.current_workspace() AND public.is_active_team_member(auth.uid()));
CREATE POLICY "pos units insert" ON public.pos_units FOR INSERT TO authenticated WITH CHECK (workspace_id = public.current_workspace() AND (public.pos_can('edit_stock') OR public.pos_is_admin()));
CREATE POLICY "pos units update" ON public.pos_units FOR UPDATE TO authenticated USING (workspace_id = public.current_workspace() AND (public.pos_can('edit_stock') OR public.pos_is_admin())) WITH CHECK (workspace_id = public.current_workspace());
CREATE POLICY "pos units delete" ON public.pos_units FOR DELETE TO authenticated USING (workspace_id = public.current_workspace() AND (public.pos_can('edit_stock') OR public.pos_is_admin()));

CREATE TABLE public.pos_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, name)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pos_categories TO authenticated;
GRANT ALL ON public.pos_categories TO service_role;
ALTER TABLE public.pos_categories ENABLE ROW LEVEL SECURITY;
CREATE POLICY "pos cats read" ON public.pos_categories FOR SELECT TO authenticated USING (workspace_id = public.current_workspace() AND public.is_active_team_member(auth.uid()));
CREATE POLICY "pos cats insert" ON public.pos_categories FOR INSERT TO authenticated WITH CHECK (workspace_id = public.current_workspace() AND (public.pos_can('edit_stock') OR public.pos_is_admin()));
CREATE POLICY "pos cats update" ON public.pos_categories FOR UPDATE TO authenticated USING (workspace_id = public.current_workspace() AND (public.pos_can('edit_stock') OR public.pos_is_admin())) WITH CHECK (workspace_id = public.current_workspace());
CREATE POLICY "pos cats delete" ON public.pos_categories FOR DELETE TO authenticated USING (workspace_id = public.current_workspace() AND (public.pos_can('edit_stock') OR public.pos_is_admin()));

-- >>> FILE: drizzle/migrations/0050_relax_products_unit_check.sql <<<
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_unit_check;
ALTER TABLE public.products ADD CONSTRAINT products_unit_check CHECK (length(btrim(unit)) BETWEEN 1 AND 40);

-- >>> FILE: drizzle/migrations/0051_workspace_subscriptions.sql <<<
CREATE TABLE public.workspace_subscriptions (
  workspace_id uuid PRIMARY KEY,
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.workspace_subscriptions TO authenticated;
GRANT ALL ON public.workspace_subscriptions TO service_role;
ALTER TABLE public.workspace_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own workspace sub read" ON public.workspace_subscriptions FOR SELECT TO authenticated USING (workspace_id = public.current_workspace());

-- existing workspaces stay unlimited
INSERT INTO public.workspace_subscriptions (workspace_id, expires_at)
SELECT DISTINCT workspace_id, NULL::timestamptz FROM public.profiles ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.is_platform_owner() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT lower(coalesce(auth.jwt() ->> 'email','')) IN ('hhtraders008@gmail.com','merijanketote786@gmail.com')
$$;

CREATE OR REPLACE FUNCTION public.ws_active(_ws uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.workspace_subscriptions s WHERE s.workspace_id = _ws AND (s.expires_at IS NULL OR s.expires_at > now()))
$$;

CREATE OR REPLACE FUNCTION public.my_subscription() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('active', public.is_platform_owner() OR public.ws_active(public.current_workspace()),
    'expires_at', (SELECT expires_at FROM public.workspace_subscriptions WHERE workspace_id = public.current_workspace()),
    'owner', public.is_platform_owner())
$$;

CREATE OR REPLACE FUNCTION public.sub_list() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_platform_owner() THEN RAISE EXCEPTION 'permission denied'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'workspace_id', w.ws, 'email', w.email, 'name', w.name, 'created_at', w.created_at,
      'business', (SELECT business_name FROM public.workspace_settings ws WHERE ws.workspace_id = w.ws),
      'expires_at', s.expires_at) ORDER BY w.created_at DESC)
    FROM (SELECT p.workspace_id ws, min(u.email) FILTER (WHERE p.id = p.workspace_id) email,
                 min(p.full_name) FILTER (WHERE p.id = p.workspace_id) name, min(p.created_at) created_at
          FROM public.profiles p LEFT JOIN auth.users u ON u.id = p.id GROUP BY p.workspace_id) w
    LEFT JOIN public.workspace_subscriptions s ON s.workspace_id = w.ws), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.sub_set(_ws uuid, _expires timestamptz) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_platform_owner() THEN RAISE EXCEPTION 'permission denied'; END IF;
  INSERT INTO public.workspace_subscriptions (workspace_id, expires_at, updated_at) VALUES (_ws, _expires, now())
  ON CONFLICT (workspace_id) DO UPDATE SET expires_at = EXCLUDED.expires_at, updated_at = now();
END $$;

CREATE OR REPLACE FUNCTION public.sub_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN ws := (to_jsonb(OLD) ->> 'workspace_id')::uuid; ELSE ws := (to_jsonb(NEW) ->> 'workspace_id')::uuid; END IF;
  IF auth.uid() IS NOT NULL AND ws IS NOT NULL AND NOT public.is_platform_owner() AND NOT public.ws_active(ws) THEN
    RAISE EXCEPTION 'Subscription expired. Your account is read-only. Please contact the admin to renew.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['acc_accounts','acc_journal_lines','acc_journals','acc_settings','att_days','att_devices','att_labour','att_payments','courier_profiles','customers','expenses','invoices','orders','pos_cash_counts','pos_cash_entries','pos_categories','pos_payments','pos_recipes','pos_sale_items','pos_sales','pos_settings','pos_store_stock','pos_stores','pos_units','products','purchase_items','purchases','stock_movements','suppliers','workspace_settings'] LOOP
    EXECUTE format('CREATE TRIGGER zz_sub_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.sub_guard()', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.sub_on_profile() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- no trial: new workspaces start expired (read-only) until the owner activates them
  INSERT INTO public.workspace_subscriptions (workspace_id, expires_at) VALUES (NEW.workspace_id, now()) ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER sub_on_profile_insert AFTER INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.sub_on_profile();

-- >>> FILE: drizzle/migrations/0052_auto_confirm_phone_signups.sql <<<
CREATE OR REPLACE FUNCTION public.auto_confirm_phone_signup()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF lower(NEW.email) LIKE '%@phone.hbchemicalspakistan.com' AND NEW.email_confirmed_at IS NULL THEN
    NEW.email_confirmed_at := now();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS auto_confirm_phone_signup ON auth.users;
CREATE TRIGGER auto_confirm_phone_signup BEFORE INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.auto_confirm_phone_signup();

-- >>> FILE: drizzle/migrations/0053_subscription_module_access.sql <<<
ALTER TABLE public.workspace_subscriptions ADD COLUMN IF NOT EXISTS pos_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE public.workspace_subscriptions ADD COLUMN IF NOT EXISTS ws_enabled boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.sub_guard()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid; s record; t text := TG_TABLE_NAME;
BEGIN
  IF TG_OP = 'DELETE' THEN ws := (to_jsonb(OLD) ->> 'workspace_id')::uuid; ELSE ws := (to_jsonb(NEW) ->> 'workspace_id')::uuid; END IF;
  IF auth.uid() IS NOT NULL AND ws IS NOT NULL AND NOT public.is_platform_owner() THEN
    IF NOT public.ws_active(ws) THEN
      RAISE EXCEPTION 'Subscription expired. Your account is read-only. Please contact the admin to renew.';
    END IF;
    SELECT pos_enabled, ws_enabled INTO s FROM public.workspace_subscriptions WHERE workspace_id = ws;
    IF FOUND THEN
      IF NOT s.pos_enabled AND (t LIKE 'pos\_%' OR t LIKE 'acc\_%' OR t LIKE 'att\_%' OR t IN ('purchases','purchase_items','suppliers','stock_movements','expenses')) THEN
        RAISE EXCEPTION 'POS is not included in your subscription. Please contact the admin.';
      END IF;
      IF NOT s.ws_enabled AND t IN ('orders','invoices','courier_profiles','workspace_settings') THEN
        RAISE EXCEPTION 'Workspace is not included in your subscription. Please contact the admin.';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.sub_list()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_platform_owner() THEN RAISE EXCEPTION 'permission denied'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'workspace_id', w.ws, 'email', w.email, 'name', w.name, 'created_at', w.created_at,
      'business', (SELECT business_name FROM public.workspace_settings ws WHERE ws.workspace_id = w.ws),
      'expires_at', s.expires_at,
      'pos_enabled', coalesce(s.pos_enabled, true), 'ws_enabled', coalesce(s.ws_enabled, true)) ORDER BY w.created_at DESC)
    FROM (SELECT p.workspace_id ws, min(u.email) FILTER (WHERE p.id = p.workspace_id) email,
                 min(p.full_name) FILTER (WHERE p.id = p.workspace_id) name, min(p.created_at) created_at
          FROM public.profiles p LEFT JOIN auth.users u ON u.id = p.id GROUP BY p.workspace_id) w
    LEFT JOIN public.workspace_subscriptions s ON s.workspace_id = w.ws), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.my_subscription()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('active', public.is_platform_owner() OR public.ws_active(public.current_workspace()),
    'expires_at', (SELECT expires_at FROM public.workspace_subscriptions WHERE workspace_id = public.current_workspace()),
    'pos', public.is_platform_owner() OR coalesce((SELECT pos_enabled FROM public.workspace_subscriptions WHERE workspace_id = public.current_workspace()), true),
    'workspace', public.is_platform_owner() OR coalesce((SELECT ws_enabled FROM public.workspace_subscriptions WHERE workspace_id = public.current_workspace()), true),
    'owner', public.is_platform_owner())
$function$;

CREATE OR REPLACE FUNCTION public.sub_set_modules(_ws uuid, _pos boolean, _workspace boolean)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_platform_owner() THEN RAISE EXCEPTION 'permission denied'; END IF;
  IF NOT _pos AND NOT _workspace THEN RAISE EXCEPTION 'Keep at least one of POS or Workspace enabled'; END IF;
  INSERT INTO public.workspace_subscriptions (workspace_id, expires_at, pos_enabled, ws_enabled, updated_at) VALUES (_ws, now(), _pos, _workspace, now())
  ON CONFLICT (workspace_id) DO UPDATE SET pos_enabled = EXCLUDED.pos_enabled, ws_enabled = EXCLUDED.ws_enabled, updated_at = now();
END $function$;
REVOKE ALL ON FUNCTION public.sub_set_modules(uuid, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sub_set_modules(uuid, boolean, boolean) TO authenticated;

-- >>> FILE: drizzle/migrations/0054_sub_guard_user_tables.sql <<<
CREATE OR REPLACE FUNCTION public.sub_guard_user()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE uid uuid; ws uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN uid := (to_jsonb(OLD) ->> 'user_id')::uuid; ELSE uid := (to_jsonb(NEW) ->> 'user_id')::uuid; END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_platform_owner() THEN
    SELECT workspace_id INTO ws FROM public.profiles WHERE id = uid;
    IF ws IS NOT NULL AND NOT public.ws_active(ws) THEN
      RAISE EXCEPTION 'Subscription expired. Your account is read-only. Please contact the admin to renew.';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS sub_guard_order_templates ON public.order_templates;
CREATE TRIGGER sub_guard_order_templates BEFORE INSERT OR UPDATE OR DELETE ON public.order_templates
  FOR EACH ROW EXECUTE FUNCTION public.sub_guard_user();
DROP TRIGGER IF EXISTS sub_guard_att_punches ON public.att_punches;
CREATE TRIGGER sub_guard_att_punches BEFORE INSERT OR UPDATE OR DELETE ON public.att_punches
  FOR EACH ROW EXECUTE FUNCTION public.sub_guard();

-- >>> FILE: drizzle/migrations/0055_phone_signup_approval.sql <<<
CREATE TABLE public.signup_requests (
  user_id uuid PRIMARY KEY,
  login_email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz
);
GRANT SELECT ON public.signup_requests TO authenticated;
GRANT ALL ON public.signup_requests TO service_role;
ALTER TABLE public.signup_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own request read" ON public.signup_requests FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.flag_phone_signup()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE em text;
BEGIN
  SELECT email INTO em FROM auth.users WHERE id = NEW.id;
  IF em ILIKE '%@phone.hbchemicalspakistan.com' AND NEW.workspace_id IS NOT DISTINCT FROM NEW.id THEN
    INSERT INTO public.signup_requests(user_id, login_email) VALUES (NEW.id, em) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END $$;
CREATE TRIGGER trg_flag_phone_signup AFTER INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.flag_phone_signup();

-- >>> FILE: drizzle/migrations/0056_per_user_module_guard.sql <<<
CREATE OR REPLACE FUNCTION public.sub_guard()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid; s record; t text := TG_TABLE_NAME; is_pos boolean; is_wsx boolean; ua jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN ws := (to_jsonb(OLD) ->> 'workspace_id')::uuid; ELSE ws := (to_jsonb(NEW) ->> 'workspace_id')::uuid; END IF;
  is_pos := (t LIKE 'pos\_%' OR t LIKE 'acc\_%' OR t LIKE 'att\_%' OR t IN ('purchases','purchase_items','suppliers','stock_movements','expenses'));
  is_wsx := t IN ('orders','invoices','courier_profiles','workspace_settings');
  IF auth.uid() IS NOT NULL AND ws IS NOT NULL AND NOT public.is_platform_owner() THEN
    IF NOT public.ws_active(ws) THEN
      RAISE EXCEPTION 'Subscription expired. Your account is read-only. Please contact the admin to renew.';
    END IF;
    SELECT pos_enabled, ws_enabled INTO s FROM public.workspace_subscriptions WHERE workspace_id = ws;
    IF FOUND THEN
      IF NOT s.pos_enabled AND is_pos THEN
        RAISE EXCEPTION 'POS is not included in your subscription. Please contact the admin.';
      END IF;
      IF NOT s.ws_enabled AND is_wsx THEN
        RAISE EXCEPTION 'Workspace is not included in your subscription. Please contact the admin.';
      END IF;
    END IF;
    IF (is_pos OR is_wsx) AND NOT public.has_role(auth.uid(), 'admin') THEN
      SELECT allowed_sections INTO ua FROM public.user_settings WHERE user_id = auth.uid();
      IF ua IS NOT NULL AND jsonb_typeof(ua) = 'array' THEN
        IF is_pos AND ua ? '!pos' THEN
          RAISE EXCEPTION 'You do not have POS access. Please contact the admin.';
        END IF;
        IF is_wsx AND ua ? '!ws' THEN
          RAISE EXCEPTION 'You do not have Workspace access. Please contact the admin.';
        END IF;
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;

-- >>> FILE: drizzle/migrations/0057_user_settings_access_lock.sql <<<
CREATE OR REPLACE FUNCTION public.user_settings_lock_access()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_platform_owner() OR public.has_role(auth.uid(), 'admin') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Only an admin can remove these settings.';
  ELSIF TG_OP = 'UPDATE' AND NEW.allowed_sections IS DISTINCT FROM OLD.allowed_sections THEN
    RAISE EXCEPTION 'Only an admin can change feature access.';
  ELSIF TG_OP = 'INSERT' AND COALESCE(NEW.allowed_sections, '[]'::jsonb) <> '[]'::jsonb THEN
    NEW.allowed_sections := '[]'::jsonb;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS user_settings_lock_access ON public.user_settings;
CREATE TRIGGER user_settings_lock_access BEFORE INSERT OR UPDATE OR DELETE ON public.user_settings
FOR EACH ROW EXECUTE FUNCTION public.user_settings_lock_access();

-- >>> FILE: drizzle/migrations/0058_grant_pos_settings_read.sql <<<
GRANT SELECT ON public.pos_settings TO authenticated;
GRANT ALL ON public.pos_settings TO service_role;

-- >>> FILE: drizzle/migrations/0059_pos_receive_sale_payment.sql <<<
CREATE OR REPLACE FUNCTION public.pos_receive_sale_payment(_sale uuid, _amount numeric, _method text, _note text, _ref uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid(); s record; amt numeric := round(_amount,2); pid uuid; nb numeric; np numeric;
BEGIN
  IF uid IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF amt IS NULL OR amt <= 0 THEN RAISE EXCEPTION 'Invalid amount'; END IF;
  IF coalesce(_method,'') = '' OR _method = 'Credit' THEN RAISE EXCEPTION 'Choose a payment method'; END IF;
  IF _ref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(ws::text || _ref::text));
    SELECT id INTO pid FROM public.pos_payments WHERE workspace_id = ws AND client_ref = _ref;
    IF FOUND THEN RETURN jsonb_build_object('payment_id', pid, 'duplicate', true); END IF;
  END IF;
  SELECT * INTO s FROM public.pos_sales WHERE id = _sale AND workspace_id = ws FOR UPDATE;
  IF s IS NULL THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF s.doc_type <> 'sale' OR s.status = 'cancelled' THEN RAISE EXCEPTION 'Payment can only be received on an active sale invoice'; END IF;
  IF amt > s.balance + 0.005 THEN RAISE EXCEPTION 'Amount is more than the invoice balance (%)', s.balance; END IF;
  INSERT INTO public.pos_payments(workspace_id, direction, method, amount, customer_id, sale_id, kind, note, created_by, client_ref)
  VALUES (ws, 'in', left(_method,30), amt, s.customer_id, s.id, 'sale', nullif(left(coalesce(_note,''),300),''), uid, _ref) RETURNING id INTO pid;
  np := round(s.paid_total + amt, 2); nb := greatest(round(s.grand_total - np, 2), 0);
  UPDATE public.pos_sales SET paid_total = np, balance = nb, payment_status = CASE WHEN nb <= 0.005 THEN 'paid' ELSE 'partial' END WHERE id = s.id;
  IF nb <= 0.005 AND s.invoice_id IS NOT NULL THEN
    UPDATE public.invoices SET payment_status = 'paid', paid_at = now() WHERE id = s.invoice_id;
  END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'receive_payment', 'pos_sale', s.id, jsonb_build_object('amount',amt,'method',_method,'payment_id',pid), uid);
  RETURN jsonb_build_object('payment_id', pid, 'paid_total', np, 'balance', nb);
END $$;
REVOKE ALL ON FUNCTION public.pos_receive_sale_payment(uuid, numeric, text, text, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pos_receive_sale_payment(uuid, numeric, text, text, uuid) TO authenticated, service_role;

-- >>> FILE: drizzle/migrations/0060_purchase_supplier_bill_freight.sql <<<
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS supplier_bill_no text, ADD COLUMN IF NOT EXISTS freight numeric NOT NULL DEFAULT 0;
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
  num := CASE dtype WHEN 'purchase' THEN public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') ELSE public.pos_cfg_prefix(cfg,'purchaseReturnPrefix','PR-') END
         || lpad(nextval('public.purchase_seq')::text,5,'0');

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

-- >>> FILE: drizzle/migrations/0061_label_settings_per_scope.sql <<<
ALTER TABLE public.label_settings ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'workspace';
ALTER TABLE public.label_settings DROP CONSTRAINT label_settings_pkey;
ALTER TABLE public.label_settings ADD CONSTRAINT label_settings_pkey PRIMARY KEY (user_id, scope);

-- >>> FILE: drizzle/migrations/0062_pos_fixed_assets_register.sql <<<
CREATE TABLE public.pos_fixed_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  category text NOT NULL DEFAULT 'Other' CHECK (length(trim(category)) BETWEEN 1 AND 80),
  quantity numeric NOT NULL DEFAULT 1 CHECK (quantity > 0 AND quantity <= 1000000000),
  purchase_cost numeric NOT NULL DEFAULT 0 CHECK (purchase_cost >= 0 AND purchase_cost <= 1000000000000),
  purchase_date date,
  serial_number text NOT NULL DEFAULT '',
  location text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','repair','retired','archived')),
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.pos_fixed_assets TO authenticated;
GRANT ALL ON public.pos_fixed_assets TO service_role;
ALTER TABLE public.pos_fixed_assets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "POS assets read" ON public.pos_fixed_assets FOR SELECT TO authenticated USING (workspace_id = public.current_workspace() AND public.pos_can('view_pos') AND NOT EXISTS (SELECT 1 FROM public.user_settings u WHERE u.user_id = auth.uid() AND u.allowed_sections ? '!pos'));
CREATE POLICY "POS assets insert" ON public.pos_fixed_assets FOR INSERT TO authenticated WITH CHECK (workspace_id = public.current_workspace() AND public.pos_can('edit_stock'));
CREATE POLICY "POS assets update" ON public.pos_fixed_assets FOR UPDATE TO authenticated USING (workspace_id = public.current_workspace() AND public.pos_can('edit_stock')) WITH CHECK (workspace_id = public.current_workspace() AND public.pos_can('edit_stock'));
CREATE INDEX pos_fixed_assets_workspace_name_idx ON public.pos_fixed_assets(workspace_id, name);
CREATE TRIGGER pos_fixed_assets_updated BEFORE UPDATE ON public.pos_fixed_assets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER pos_fixed_assets_subscription BEFORE INSERT OR UPDATE OR DELETE ON public.pos_fixed_assets FOR EACH ROW EXECUTE FUNCTION public.sub_guard();
COMMENT ON TABLE public.pos_fixed_assets IS 'POS-only asset register; no inventory, payments or journal entries are posted by register edits.';

-- >>> ADDED: older delete function that exists in the live database but in no migration file <<<
CREATE OR REPLACE FUNCTION public.pos_delete_doc(_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare _d public.pos_sales%rowtype;
begin
  select * into _d from public.pos_sales where id = _id;
  if not found then raise exception 'Document not found'; end if;
  if _d.workspace_id is distinct from public.current_workspace() then raise exception 'Not allowed'; end if;
  if _d.doc_type not in ('quotation','held') then raise exception 'Only estimates and held bills can be deleted; cancel invoices instead'; end if;
  delete from public.pos_sale_items where sale_id = _id;
  delete from public.pos_payments where sale_id = _id;
  delete from public.pos_sales where id = _id;
  perform public.pos_log_event('delete', 'pos_sale', _id, jsonb_build_object('number', _d.doc_number, 'type', _d.doc_type));
end $function$;
REVOKE ALL ON FUNCTION public.pos_delete_doc(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_delete_doc(uuid) TO authenticated, service_role;

-- >>> FILE: drizzle/migrations/0063_add_estimate_save_delete_functions.sql <<<
CREATE FUNCTION public.pos_save_doc_v2(_p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $function$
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
  cost_total numeric := 0;
  total numeric := round(coalesce((_p->>'grand_total')::numeric,0),2);
  customer uuid := nullif(_p->>'customer_id','')::uuid;
  phone text := nullif(regexp_replace(coalesce(_p->>'customer_phone',''),'\D','','g'),'');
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
  IF source_doc.doc_type <> 'quotation' THEN RETURN public.pos_save_sale(_p); END IF;
  IF NOT public.pos_can('view_pos') OR NOT (public.pos_can('create_sale') OR public.pos_can('edit_sale')) THEN RAISE EXCEPTION 'POS sales permission required'; END IF;
  IF source_doc.status NOT IN ('draft','completed') THEN RAISE EXCEPTION 'Estimate already converted or cancelled'; END IF;
  IF dtype NOT IN ('quotation','sale') THEN RAISE EXCEPTION 'Estimate can only be saved or converted to invoice'; END IF;
  _p := jsonb_set(_p,'{doc_number}',to_jsonb(source_doc.doc_number));
  IF dtype = 'sale' THEN RETURN public.pos_save_sale(_p); END IF;
  IF total < 0 THEN RAISE EXCEPTION 'Invalid total'; END IF;
  IF customer IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers WHERE id = customer AND workspace_id = ws) THEN RAISE EXCEPTION 'Customer not found'; END IF;
  IF customer IS NULL AND phone IS NOT NULL AND length(phone) >= 10 THEN customer := public.pos_find_customer(ws,phone); END IF;
  UPDATE public.pos_sales SET
    customer_id = customer, customer_name = coalesce(nullif(_p->>'customer_name',''),'Walk-in'), customer_phone = phone,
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
    cost_total := cost_total + coalesce(cost,0);
    INSERT INTO public.pos_sale_items(sale_id,workspace_id,product_id,name,sku,unit,rate_type,qty,stock_qty,rate,cost,discount,tax_percent,tax_amount,line_total,note)
    VALUES(source_id,ws,product,item->>'name',item->>'sku',item->>'unit',item->>'rate_type',(item->>'qty')::numeric,coalesce((item->>'stock_qty')::numeric,0),round((item->>'rate')::numeric,2),coalesce(cost,0),round(coalesce((item->>'discount')::numeric,0),2),coalesce((item->>'tax_percent')::numeric,0),round(coalesce((item->>'tax_amount')::numeric,0),2),round((item->>'line_total')::numeric,2),item->>'note');
  END LOOP;
  UPDATE public.pos_sales SET cost_total = cost_total WHERE id = source_id AND workspace_id = ws;
  INSERT INTO public.audit_log(workspace_id,action,entity,entity_id,details,created_by)
  VALUES(ws,'edit','pos_quotation',source_id,jsonb_build_object('number',source_doc.doc_number,'total',total),uid);
  RETURN jsonb_build_object('id',source_id,'number',source_doc.doc_number,'payment_status',source_doc.payment_status,'change',0);
END;
$function$;
REVOKE ALL ON FUNCTION public.pos_save_doc_v2(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_doc_v2(jsonb) TO authenticated;
COMMENT ON FUNCTION public.pos_save_doc_v2(jsonb) IS 'Additive POS save entrypoint: stable estimate identity and serial; other writes delegate to existing atomic sale function.';

CREATE FUNCTION public.pos_delete_doc_v2(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $function$
DECLARE
  ws uuid := public.current_workspace(); uid uuid := auth.uid(); d public.pos_sales%rowtype;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid)
    OR NOT public.pos_can('view_pos') OR NOT (public.pos_can('create_sale') OR public.pos_can('edit_sale')) THEN RAISE EXCEPTION 'POS sales permission required'; END IF;
  SELECT * INTO d FROM public.pos_sales WHERE id = _id AND workspace_id = ws FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document not found'; END IF;
  IF d.doc_type NOT IN ('quotation','held') THEN RAISE EXCEPTION 'Only estimates and held bills can be deleted; cancel invoices instead'; END IF;
  DELETE FROM public.pos_sale_items WHERE sale_id = _id AND workspace_id = ws;
  DELETE FROM public.pos_payments WHERE sale_id = _id AND workspace_id = ws;
  DELETE FROM public.pos_sales WHERE id = _id AND workspace_id = ws;
  INSERT INTO public.audit_log(workspace_id,action,entity,entity_id,details,created_by)
  VALUES(ws,'delete','pos_sale',_id,jsonb_build_object('number',d.doc_number,'type',d.doc_type),uid);
END;
$function$;
REVOKE ALL ON FUNCTION public.pos_delete_doc_v2(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_delete_doc_v2(uuid) TO authenticated;
COMMENT ON FUNCTION public.pos_delete_doc(uuid) IS 'DEPRECATED: new app uses pos_delete_doc_v2; retained for older deployed callers.';

-- >>> FILE: drizzle/migrations/0064_clarify_estimate_cost_variable.sql <<<
DO $migration$
DECLARE definition text;
BEGIN
  SELECT pg_get_functiondef('public.pos_save_doc_v2(jsonb)'::regprocedure) INTO definition;
  definition := replace(definition,'cost_total numeric := 0;', 'estimate_cost numeric := 0;');
  definition := replace(definition,'cost_total := cost_total + coalesce(cost,0);','estimate_cost := estimate_cost + coalesce(cost,0);');
  definition := replace(definition,'SET cost_total = cost_total WHERE','SET cost_total = estimate_cost WHERE');
  EXECUTE definition;
END;
$migration$;

-- >>> FILE: drizzle/migrations/0065_pos_conversion_prefix_and_party_details.sql <<<
DO $migration$
DECLARE definition text;
BEGIN
  SELECT pg_get_functiondef('public.pos_save_doc_v2(jsonb)'::regprocedure) INTO definition;
  definition := replace(definition, 'public.pos_save_doc_v2(', 'public.pos_save_doc_v3(');
  definition := replace(definition, 'to_jsonb(source_doc.doc_number)', 'to_jsonb(CASE WHEN dtype = ''sale'' THEN regexp_replace(source_doc.doc_number, ''^QT'', ''INV'') ELSE source_doc.doc_number END)');
  EXECUTE definition;
END;
$migration$;
REVOKE ALL ON FUNCTION public.pos_save_doc_v3(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_doc_v3(jsonb) TO authenticated;
COMMENT ON FUNCTION public.pos_save_doc_v3(jsonb) IS 'Additive POS save: estimate edits retain their number; invoice conversion replaces QT with INV only; v2 remains for existing callers.';

CREATE FUNCTION public.pos_edit_party_details(_customer uuid, _supplier uuid, _details jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $function$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid();
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF _customer IS NULL AND _supplier IS NULL THEN RAISE EXCEPTION 'Party not found'; END IF;
  IF length(trim(coalesce(_details->>'name',''))) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Party name is required (max 120 characters)'; END IF;
  IF length(coalesce(_details->>'phone','')) > 30 OR length(coalesce(_details->>'address','')) > 300 THEN RAISE EXCEPTION 'Party details too long'; END IF;
  IF _customer IS NOT NULL THEN
    PERFORM 1 FROM public.customers c WHERE c.id = _customer AND c.workspace_id = ws AND
      (c.pos_scoped OR EXISTS (SELECT 1 FROM public.pos_sales s WHERE s.customer_id=c.id AND s.workspace_id=ws AND s.doc_type IN ('sale','return')) OR EXISTS (SELECT 1 FROM public.pos_payments p WHERE p.customer_id=c.id AND p.workspace_id=ws)) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'POS party not found'; END IF;
  END IF;
  IF _supplier IS NOT NULL THEN
    PERFORM 1 FROM public.suppliers WHERE id = _supplier AND workspace_id = ws AND is_active FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Party not found'; END IF;
  END IF;
  IF _customer IS NOT NULL THEN
    UPDATE public.customers SET name=trim(_details->>'name'), phone=coalesce(_details->>'phone',''), address=nullif(_details->>'address',''), updated_at=now() WHERE id=_customer AND workspace_id=ws;
    IF NOT FOUND THEN RAISE EXCEPTION 'Party could not be saved'; END IF;
  END IF;
  IF _supplier IS NOT NULL THEN
    UPDATE public.suppliers SET name=trim(_details->>'name'), phone=nullif(_details->>'phone',''), address=nullif(_details->>'address','') WHERE id=_supplier AND workspace_id=ws;
    IF NOT FOUND THEN RAISE EXCEPTION 'Party could not be saved'; END IF;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.pos_edit_party_details(uuid,uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_edit_party_details(uuid,uuid,jsonb) TO authenticated;

-- >>> FILE: drizzle/migrations/0066_purchase_orders.sql <<<
ALTER TABLE public.purchases ADD COLUMN IF NOT EXISTS ref_order_id uuid REFERENCES public.purchases(id);

-- Orders must never post accounting journals (the ELSE branch would treat them
-- as purchase returns). Guard added to the existing purchase branch.
CREATE OR REPLACE FUNCTION public.acc_post_source(_type text, _id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s record; ws uuid; active boolean; jid uuid; d date; money uuid; net numeric; lines jsonb;
BEGIN
  IF _type = 'sale' THEN
    SELECT * INTO s FROM public.pos_sales WHERE id = _id;
    IF s IS NULL OR s.doc_type NOT IN ('sale','return') THEN RETURN; END IF;
    ws := s.workspace_id; active := s.status <> 'cancelled';
  ELSIF _type = 'payment' THEN
    SELECT * INTO s FROM public.pos_payments WHERE id = _id;
    IF s IS NULL THEN RETURN; END IF;
    ws := s.workspace_id; active := s.status = 'completed';
  ELSIF _type = 'purchase' THEN
    SELECT * INTO s FROM public.purchases WHERE id = _id;
    IF s IS NULL THEN RETURN; END IF;
    IF s.doc_type = 'order' THEN RETURN; END IF;
    ws := s.workspace_id; active := s.status <> 'cancelled';
  ELSIF _type = 'expense' THEN
    SELECT * INTO s FROM public.expenses WHERE id = _id;
    IF s IS NULL THEN RETURN; END IF;
    ws := s.workspace_id; active := s.status = 'completed';
  ELSE RETURN; END IF;

  PERFORM public.acc_ensure_accounts(ws);
  SELECT id INTO jid FROM public.acc_journals WHERE workspace_id = ws AND source_type = _type AND source_id = _id;

  IF NOT active THEN
    IF jid IS NOT NULL THEN PERFORM public.acc_reverse_core(jid, (now() AT TIME ZONE 'Asia/Karachi')::date, 'Auto reversal (cancelled)'); END IF;
    RETURN;
  END IF;
  IF jid IS NOT NULL THEN RETURN; END IF;

  d := (s.created_at AT TIME ZONE 'Asia/Karachi')::date;
  IF _type = 'sale' THEN
    net := s.grand_total - s.tax_total;
    IF s.doc_type = 'sale' THEN
      lines := jsonb_build_array(
        jsonb_build_object('a', public.acc_sys(ws,'ar'), 'd', s.grand_total, 'm', 'Invoice'),
        jsonb_build_object('a', public.acc_sys(ws,'sales'), 'c', net),
        jsonb_build_object('a', public.acc_sys(ws,'tax'), 'c', s.tax_total),
        jsonb_build_object('a', public.acc_sys(ws,'cogs'), 'd', s.cost_total),
        jsonb_build_object('a', public.acc_sys(ws,'inventory'), 'c', s.cost_total));
    ELSE
      lines := jsonb_build_array(
        jsonb_build_object('a', public.acc_sys(ws,'sales_returns'), 'd', net),
        jsonb_build_object('a', public.acc_sys(ws,'tax'), 'd', s.tax_total),
        jsonb_build_object('a', public.acc_sys(ws,'ar'), 'c', s.grand_total, 'm', 'Return'),
        jsonb_build_object('a', public.acc_sys(ws,'inventory'), 'd', s.cost_total),
        jsonb_build_object('a', public.acc_sys(ws,'cogs'), 'c', s.cost_total));
    END IF;
    PERFORM public.acc_make_journal(ws, d, s.doc_number, CASE s.doc_type WHEN 'sale' THEN 'Sale' ELSE 'Sales return' END || ' - ' || coalesce(s.customer_name,''), 'sale', _id, lines);
  ELSIF _type = 'purchase' THEN
    IF s.doc_type = 'purchase' THEN
      lines := jsonb_build_array(jsonb_build_object('a', public.acc_sys(ws,'inventory'), 'd', s.grand_total), jsonb_build_object('a', public.acc_sys(ws,'ap'), 'c', s.grand_total));
    ELSE
      lines := jsonb_build_array(jsonb_build_object('a', public.acc_sys(ws,'ap'), 'd', s.grand_total), jsonb_build_object('a', public.acc_sys(ws,'inventory'), 'c', s.grand_total));
    END IF;
    PERFORM public.acc_make_journal(ws, d, s.doc_number, CASE s.doc_type WHEN 'purchase' THEN 'Purchase' ELSE 'Purchase return' END || ' - ' || coalesce(s.supplier_name,''), 'purchase', _id, lines);
  ELSIF _type = 'payment' THEN
    money := public.acc_sys(ws, CASE WHEN s.method = 'Cash' THEN 'cash' ELSE 'bank' END);
    IF s.kind IN ('sale','receipt') OR (s.direction = 'in' AND s.customer_id IS NOT NULL AND s.supplier_id IS NULL AND s.kind NOT IN ('purchase_refund')) THEN
      lines := jsonb_build_array(jsonb_build_object('a', money, 'd', s.amount), jsonb_build_object('a', public.acc_sys(ws,'ar'), 'c', s.amount));
    ELSIF s.kind = 'refund' THEN
      lines := jsonb_build_array(jsonb_build_object('a', public.acc_sys(ws,'ar'), 'd', s.amount), jsonb_build_object('a', money, 'c', s.amount));
    ELSIF s.kind IN ('purchase','supplier_payment') THEN
      lines := jsonb_build_array(jsonb_build_object('a', public.acc_sys(ws,'ap'), 'd', s.amount), jsonb_build_object('a', money, 'c', s.amount));
    ELSIF s.kind = 'purchase_refund' THEN
      lines := jsonb_build_array(jsonb_build_object('a', money, 'd', s.amount), jsonb_build_object('a', public.acc_sys(ws,'ap'), 'c', s.amount));
    ELSE RETURN; END IF;
    PERFORM public.acc_make_journal(ws, d, left(s.kind || ' ' || s.method, 120), coalesce(s.note, initcap(replace(s.kind,'_',' '))), 'payment', _id, lines);
  ELSIF _type = 'expense' THEN
    money := public.acc_sys(ws, CASE WHEN s.method = 'Cash' THEN 'cash' ELSE 'bank' END);
    lines := jsonb_build_array(jsonb_build_object('a', public.acc_expense_account(ws, s.category), 'd', s.amount), jsonb_build_object('a', money, 'c', s.amount));
    PERFORM public.acc_make_journal(ws, s.expense_date, 'EXP ' || s.category, coalesce(s.description, s.category), 'expense', _id, lines);
  END IF;
END $$;

-- Save a purchase order: party + items, rate optional. No stock, no payment,
-- no purchase-price update, no accounting. Status stays 'open'.
CREATE OR REPLACE FUNCTION public.pos_save_purchase_order(_p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  cfg jsonb;
  sup uuid := nullif(_p->>'supplier_id','')::uuid;
  cref uuid := nullif(_p->>'client_ref','')::uuid;
  num text; pid uuid; it jsonb; ex record;
  gt numeric := round(coalesce((_p->>'grand_total')::numeric,0),2);
  prod uuid;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF NOT public.pos_can('manage_purchases') THEN RAISE EXCEPTION 'Purchase permission required'; END IF;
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
  num := public.pos_cfg_prefix(cfg,'purchaseOrderPrefix','PO-') || lpad(nextval('public.purchase_seq')::text,5,'0');

  INSERT INTO public.purchases(workspace_id, doc_type, doc_number, status, payment_status, supplier_id, supplier_name, subtotal, discount_total, tax_total, grand_total, paid_total, balance, notes, created_by, client_ref, supplier_bill_no, freight)
  VALUES (ws, 'order', num, 'open', 'pending', sup,
    coalesce((SELECT name FROM public.suppliers WHERE id = sup), nullif(_p->>'supplier_name',''), 'Cash purchase'),
    round(coalesce((_p->>'subtotal')::numeric,0),2), round(coalesce((_p->>'discount_total')::numeric,0),2), round(coalesce((_p->>'tax_total')::numeric,0),2),
    gt, 0, 0, _p->>'notes', uid, cref,
    nullif(left(coalesce(_p->>'supplier_bill_no',''),60),''), round(greatest(coalesce((_p->>'freight')::numeric,0),0),2))
  RETURNING id INTO pid;

  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    prod := nullif(it->>'product_id','')::uuid;
    IF prod IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.products x WHERE x.id = prod AND x.workspace_id = ws) THEN prod := NULL; END IF;
    INSERT INTO public.purchase_items(purchase_id, workspace_id, product_id, name, unit, qty, rate, discount, tax_percent, tax_amount, line_total, batch, expiry)
    VALUES (pid, ws, prod, it->>'name', it->>'unit', (it->>'qty')::numeric, round(coalesce((it->>'rate')::numeric,0),2), round(coalesce((it->>'discount')::numeric,0),2),
      coalesce((it->>'tax_percent')::numeric,0), round(coalesce((it->>'tax_amount')::numeric,0),2), round(coalesce((it->>'line_total')::numeric,0),2),
      nullif(it->>'batch',''), nullif(it->>'expiry','')::date);
  END LOOP;

  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'create', 'purchase_order', pid, jsonb_build_object('number',num,'total',gt), uid);
  RETURN jsonb_build_object('id', pid, 'number', num);
END $function$;

-- Convert an open order into a real purchase. Editable fields (rates, paid,
-- discount, freight, bill no, notes) come in with the payload; stock moves,
-- payment posting, price update and accounting all happen here, exactly like a
-- normal purchase. The order is locked and marked 'converted' atomically.
CREATE OR REPLACE FUNCTION public.pos_convert_purchase_order(_p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := public.current_workspace();
  uid uuid := auth.uid();
  cfg jsonb; ord record;
  oid uuid := nullif(_p->>'order_id','')::uuid;
  sup uuid; num text; pid uuid; it jsonb;
  gt numeric := round(coalesce((_p->>'grand_total')::numeric,0),2);
  paid numeric := round(least(greatest(coalesce((_p->>'paid')::numeric,0),0), gt),2);
  prod uuid;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF NOT public.pos_can('manage_purchases') THEN RAISE EXCEPTION 'Purchase permission required'; END IF;
  IF oid IS NULL THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  SELECT * INTO ord FROM public.purchases WHERE id = oid AND workspace_id = ws FOR UPDATE;
  IF ord IS NULL OR ord.doc_type <> 'order' THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  IF ord.status <> 'open' THEN RAISE EXCEPTION 'This order is already %', ord.status; END IF;
  sup := coalesce(nullif(_p->>'supplier_id','')::uuid, ord.supplier_id);
  SELECT config INTO cfg FROM public.pos_settings WHERE workspace_id = ws;
  cfg := coalesce(cfg,'{}'::jsonb);
  IF sup IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = sup AND s.workspace_id = ws) THEN
    RAISE EXCEPTION 'Supplier not found';
  END IF;
  num := public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || lpad(nextval('public.purchase_seq')::text,5,'0');

  INSERT INTO public.purchases(workspace_id, doc_type, doc_number, payment_status, supplier_id, supplier_name, subtotal, discount_total, tax_total, grand_total, paid_total, balance, notes, ref_order_id, created_by, supplier_bill_no, freight)
  VALUES (ws, 'purchase', num, CASE WHEN paid >= gt THEN 'paid' WHEN paid > 0 THEN 'partial' ELSE 'credit' END, sup,
    coalesce((SELECT name FROM public.suppliers WHERE id = sup), ord.supplier_name, 'Cash purchase'),
    round(coalesce((_p->>'subtotal')::numeric,0),2), round(coalesce((_p->>'discount_total')::numeric,0),2), round(coalesce((_p->>'tax_total')::numeric,0),2),
    gt, paid, gt - paid, coalesce(nullif(_p->>'notes',''), ord.notes), oid, uid,
    nullif(left(coalesce(_p->>'supplier_bill_no',''),60),''), round(greatest(coalesce((_p->>'freight')::numeric,0),0),2))
  RETURNING id INTO pid;

  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(_p->'items','[]'::jsonb)) LOOP
    prod := nullif(it->>'product_id','')::uuid;
    IF prod IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.products x WHERE x.id = prod AND x.workspace_id = ws) THEN prod := NULL; END IF;
    INSERT INTO public.purchase_items(purchase_id, workspace_id, product_id, name, unit, qty, rate, discount, tax_percent, tax_amount, line_total, batch, expiry)
    VALUES (pid, ws, prod, it->>'name', it->>'unit', (it->>'qty')::numeric, round(coalesce((it->>'rate')::numeric,0),2), round(coalesce((it->>'discount')::numeric,0),2),
      coalesce((it->>'tax_percent')::numeric,0), round(coalesce((it->>'tax_amount')::numeric,0),2), round(coalesce((it->>'line_total')::numeric,0),2),
      nullif(it->>'batch',''), nullif(it->>'expiry','')::date);
    IF coalesce(cfg->'inventory'->>'trackStock','true') <> 'false' THEN
      PERFORM public.pos_move_stock(ws, prod, (it->>'qty')::numeric, 'purchase', pid, num);
    END IF;
    IF prod IS NOT NULL AND (it->>'rate')::numeric > 0 THEN
      UPDATE public.products SET purchase_price = round((it->>'rate')::numeric,2) WHERE id = prod;
    END IF;
  END LOOP;

  IF paid > 0 THEN
    INSERT INTO public.pos_payments(workspace_id, direction, method, amount, supplier_id, purchase_id, kind, created_by)
    VALUES (ws, 'out', coalesce(_p->>'method','Cash'), paid, sup, pid, 'purchase', uid);
  END IF;

  UPDATE public.purchases SET status = 'converted', updated_at = now() WHERE id = oid;

  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'create', 'purchase', pid, jsonb_build_object('number',num,'total',gt,'order',ord.doc_number), uid);
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'convert', 'purchase_order', oid, jsonb_build_object('number',ord.doc_number,'purchase',num), uid);
  RETURN jsonb_build_object('id', pid, 'number', num);
END $function$;

-- Cancel an open order: no stock, no payments, no accounting — just a status
-- change. Converted orders cannot be cancelled (cancel the purchase instead).
CREATE OR REPLACE FUNCTION public.pos_cancel_purchase_order(_id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); p record;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_team_member(auth.uid()) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF NOT public.pos_can('manage_purchases') THEN RAISE EXCEPTION 'Purchase permission required'; END IF;
  SELECT * INTO p FROM public.purchases WHERE id = _id AND workspace_id = ws FOR UPDATE;
  IF p IS NULL OR p.doc_type <> 'order' THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  IF p.status = 'converted' THEN RAISE EXCEPTION 'This order was converted to a purchase — cancel the purchase instead'; END IF;
  IF p.status = 'cancelled' THEN RAISE EXCEPTION 'Purchase order already cancelled'; END IF;
  UPDATE public.purchases SET status = 'cancelled', updated_at = now() WHERE id = _id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'cancel', 'purchase_order', _id, jsonb_build_object('reason', _reason, 'number', p.doc_number), auth.uid());
END $$;

REVOKE ALL ON FUNCTION public.pos_save_purchase_order(jsonb) FROM public, anon;
REVOKE ALL ON FUNCTION public.pos_convert_purchase_order(jsonb) FROM public, anon;
REVOKE ALL ON FUNCTION public.pos_cancel_purchase_order(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_purchase_order(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pos_convert_purchase_order(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pos_cancel_purchase_order(uuid, text) TO authenticated;

-- >>> FILE: drizzle/migrations/0067_purchase_order_conversion_safety.sql <<<
-- Preserve the existing conversion implementation and permission checks; add guards before any writes.
DO $migration$
DECLARE definition text;
BEGIN
  SELECT pg_get_functiondef('public.pos_convert_purchase_order(jsonb)'::regprocedure) INTO definition;
  IF position('  IF oid IS NULL THEN' IN definition) = 0 OR position('  sup := coalesce(nullif(_p->>''supplier_id'','''')::uuid, ord.supplier_id);' IN definition) = 0 THEN
    RAISE EXCEPTION 'Unexpected purchase order conversion definition';
  END IF;
  definition := replace(definition, '  IF oid IS NULL THEN', E'  IF coalesce(nullif(current_setting(''request.headers'', true), '''')::jsonb->>''x-pos-store'', '''') = ''all-stores'' THEN\n    RAISE EXCEPTION ''Select a specific store before saving a purchase'';\n  END IF;\n  IF oid IS NULL THEN');
  definition := replace(definition, '  sup := coalesce(nullif(_p->>''supplier_id'','''')::uuid, ord.supplier_id);', E'  sup := coalesce(nullif(_p->>''supplier_id'','''')::uuid, ord.supplier_id);\n  IF paid < gt AND sup IS NULL THEN\n    RAISE EXCEPTION ''Select a party for a credit purchase'';\n  END IF;');
  EXECUTE definition;
END $migration$;

-- >>> FILE: drizzle/migrations/0068_pos_party_all_details.sql <<<
CREATE OR REPLACE FUNCTION public.pos_edit_party_details(_customer uuid, _supplier uuid, _details jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $function$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid(); cl numeric;
BEGIN
  IF uid IS NULL OR ws IS NULL OR NOT public.is_active_team_member(uid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF _customer IS NULL AND _supplier IS NULL THEN RAISE EXCEPTION 'Party not found'; END IF;
  IF length(trim(coalesce(_details->>'name',''))) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Party name is required (max 120 characters)'; END IF;
  IF length(coalesce(_details->>'phone','')) > 30 OR length(coalesce(_details->>'address','')) > 300
     OR length(coalesce(_details->>'city','')) > 80 OR length(coalesce(_details->>'email','')) > 160
     OR length(coalesce(_details->>'courier','')) > 120 OR length(coalesce(_details->>'adda','')) > 120 THEN RAISE EXCEPTION 'Party details too long'; END IF;
  IF _details ? 'creditLimit' AND nullif(_details->>'creditLimit','') IS NOT NULL THEN
    cl := (_details->>'creditLimit')::numeric;
    IF cl < 0 OR cl > 1000000000 THEN RAISE EXCEPTION 'Invalid credit limit'; END IF;
  END IF;
  IF _customer IS NOT NULL THEN
    PERFORM 1 FROM public.customers c WHERE c.id = _customer AND c.workspace_id = ws AND
      (c.pos_scoped OR EXISTS (SELECT 1 FROM public.pos_sales s WHERE s.customer_id=c.id AND s.workspace_id=ws AND s.doc_type IN ('sale','return')) OR EXISTS (SELECT 1 FROM public.pos_payments p WHERE p.customer_id=c.id AND p.workspace_id=ws)) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'POS party not found'; END IF;
  END IF;
  IF _supplier IS NOT NULL THEN
    PERFORM 1 FROM public.suppliers WHERE id = _supplier AND workspace_id = ws AND is_active FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Party not found'; END IF;
  END IF;
  IF _customer IS NOT NULL THEN
    UPDATE public.customers SET name=trim(_details->>'name'), phone=coalesce(_details->>'phone',''), address=nullif(_details->>'address',''),
      city = CASE WHEN _details ? 'city' THEN nullif(trim(_details->>'city'),'') ELSE city END,
      email = CASE WHEN _details ? 'email' THEN nullif(trim(_details->>'email'),'') ELSE email END,
      courier_service_name = CASE WHEN _details ? 'courier' THEN nullif(trim(_details->>'courier'),'') ELSE courier_service_name END,
      goods_adda_name = CASE WHEN _details ? 'adda' THEN nullif(trim(_details->>'adda'),'') ELSE goods_adda_name END,
      credit_limit = CASE WHEN _details ? 'creditLimit' THEN coalesce(cl, 0) ELSE credit_limit END,
      updated_at=now() WHERE id=_customer AND workspace_id=ws;
    IF NOT FOUND THEN RAISE EXCEPTION 'Party could not be saved'; END IF;
  END IF;
  IF _supplier IS NOT NULL THEN
    UPDATE public.suppliers SET name=trim(_details->>'name'), phone=nullif(_details->>'phone',''), address=nullif(_details->>'address','') WHERE id=_supplier AND workspace_id=ws;
    IF NOT FOUND THEN RAISE EXCEPTION 'Party could not be saved'; END IF;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.pos_edit_party_details(uuid,uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_edit_party_details(uuid,uuid,jsonb) TO authenticated;

-- >>> FILE: drizzle/migrations/0069_bulk_update_store_stock.sql <<<
CREATE OR REPLACE FUNCTION public.pos_bulk_update_products(_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid(); r jsonb; pid uuid; cur record; nm text; target numeric; diff numeric; cnt int := 0; sid uuid; hdr text; cur_qty numeric;
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product edit permission required'; END IF;
  IF jsonb_typeof(_rows) <> 'array' OR jsonb_array_length(_rows) > 2000 THEN RAISE EXCEPTION 'Invalid rows'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(_rows) LOOP
    pid := (r->>'id')::uuid;
    SELECT * INTO cur FROM public.products WHERE id = pid AND workspace_id = ws AND scope = 'pos' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
    nm := nullif(trim(coalesce(r->>'name','')),'');
    IF r ? 'name' AND nm IS NULL THEN RAISE EXCEPTION 'Product name khali nahi ho sakta'; END IF;
    UPDATE public.products SET
      name = CASE WHEN r ? 'name' THEN left(nm,200) ELSE name END,
      normalized_name = CASE WHEN r ? 'name' THEN lower(regexp_replace(nm,'\s+',' ','g')) ELSE normalized_name END,
      unit = CASE WHEN r ? 'unit' AND nullif(trim(r->>'unit'),'') IS NOT NULL THEN left(trim(r->>'unit'),20) ELSE unit END,
      sku = CASE WHEN r ? 'sku' THEN nullif(trim(r->>'sku'),'') ELSE sku END,
      barcode = CASE WHEN r ? 'barcode' THEN nullif(trim(r->>'barcode'),'') ELSE barcode END,
      category = CASE WHEN r ? 'category' THEN nullif(trim(r->>'category'),'') ELSE category END,
      brand = CASE WHEN r ? 'brand' THEN nullif(trim(r->>'brand'),'') ELSE brand END,
      sale_price = CASE WHEN r ? 'sale_price' AND nullif(r->>'sale_price','') IS NOT NULL THEN greatest(0, round((r->>'sale_price')::numeric,2)) ELSE sale_price END,
      purchase_price = CASE WHEN r ? 'purchase_price' THEN round(nullif(r->>'purchase_price','')::numeric,2) ELSE purchase_price END,
      wholesale_price = CASE WHEN r ? 'wholesale_price' THEN round(nullif(r->>'wholesale_price','')::numeric,2) ELSE wholesale_price END,
      wholesale_min_qty = CASE WHEN r ? 'wholesale_min_qty' THEN nullif(r->>'wholesale_min_qty','')::numeric ELSE wholesale_min_qty END,
      min_sale_price = CASE WHEN r ? 'min_sale_price' THEN round(nullif(r->>'min_sale_price','')::numeric,2) ELSE min_sale_price END,
      min_stock = CASE WHEN r ? 'min_stock' THEN nullif(r->>'min_stock','')::numeric ELSE min_stock END,
      tax_percent = CASE WHEN r ? 'tax_percent' THEN nullif(r->>'tax_percent','')::numeric ELSE tax_percent END,
      is_active = CASE WHEN r ? 'is_active' THEN (r->>'is_active')::boolean ELSE is_active END
    WHERE id = pid;
    IF r ? 'stock' AND nullif(r->>'stock','') IS NOT NULL THEN
      target := (r->>'stock')::numeric;
      BEGIN hdr := current_setting('request.headers', true)::json->>'x-pos-store'; EXCEPTION WHEN others THEN hdr := NULL; END;
      IF hdr = 'all-stores' THEN RAISE EXCEPTION 'Select a specific store before changing stock'; END IF;
      sid := public.pos_request_store(ws);
      SELECT qty INTO cur_qty FROM public.pos_store_stock WHERE workspace_id = ws AND store_id = sid AND product_id = pid;
      diff := target - coalesce(cur_qty,0);
      IF diff <> 0 THEN
        IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock edit permission required'; END IF;
        PERFORM public.pos_move_stock(ws, pid, diff, CASE WHEN diff > 0 THEN 'adjust_in' ELSE 'adjust_out' END, NULL, 'Bulk update');
      END IF;
    END IF;
    cnt := cnt + 1;
  END LOOP;
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, 'bulk_update', 'product', jsonb_build_object('count', cnt), uid);
  RETURN jsonb_build_object('updated', cnt);
END $function$;

-- >>> FILE: drizzle/migrations/0070_expense_store.sql <<<
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS store_id uuid REFERENCES public.pos_stores(id);
CREATE INDEX IF NOT EXISTS expenses_ws_store_idx ON public.expenses(workspace_id, store_id);
CREATE OR REPLACE FUNCTION public.expenses_check_store() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.store_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.pos_stores WHERE id = NEW.store_id AND workspace_id = NEW.workspace_id) THEN
    RAISE EXCEPTION 'Store not found';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.expenses_check_store() FROM PUBLIC, anon;
DROP TRIGGER IF EXISTS expenses_store_guard ON public.expenses;
CREATE TRIGGER expenses_store_guard BEFORE INSERT OR UPDATE OF store_id ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.expenses_check_store();
UPDATE public.expenses e SET store_id = s.id FROM public.pos_stores s WHERE e.store_id IS NULL AND s.workspace_id = e.workspace_id AND s.is_default;

-- >>> FILE: drizzle/migrations/0071_multi_firm.sql <<<
CREATE TABLE IF NOT EXISTS public.pos_firms (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  root_id uuid NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.pos_firms TO authenticated;
GRANT ALL ON public.pos_firms TO service_role;
ALTER TABLE public.pos_firms ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their firms" ON public.pos_firms FOR SELECT TO authenticated USING (owner_id = auth.uid());
CREATE INDEX IF NOT EXISTS pos_firms_owner_idx ON public.pos_firms(owner_id);

CREATE OR REPLACE FUNCTION public.firm_root(_ws uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT root_id FROM public.pos_firms WHERE id = _ws), _ws)
$$;

CREATE OR REPLACE FUNCTION public.ws_active(_ws uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.workspace_subscriptions s WHERE s.workspace_id = public.firm_root(_ws) AND (s.expires_at IS NULL OR s.expires_at > now()))
$$;

CREATE OR REPLACE FUNCTION public.my_subscription() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('active', public.is_platform_owner() OR public.ws_active(public.current_workspace()),
    'expires_at', (SELECT expires_at FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())),
    'pos', public.is_platform_owner() OR coalesce((SELECT pos_enabled FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())), true),
    'workspace', public.is_platform_owner() OR coalesce((SELECT ws_enabled FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())), true),
    'owner', public.is_platform_owner())
$$;

DO $migration$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.sub_guard()'::regprocedure);
  IF position('FROM public.workspace_subscriptions WHERE workspace_id = ws;' IN def) = 0 THEN
    RAISE EXCEPTION 'sub_guard has unexpected shape';
  END IF;
  def := replace(def, 'FROM public.workspace_subscriptions WHERE workspace_id = ws;', 'FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(ws);');
  EXECUTE def;
END $migration$;

CREATE OR REPLACE FUNCTION public.profiles_guard_privileged_columns() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
begin
  if auth.uid() is null then
    return new;
  end if;
  -- workspace_id may only change to a firm owned by this same user (firm switch)
  if new.workspace_id is distinct from old.workspace_id then
    if not (new.id = auth.uid() and (new.workspace_id = new.id
        or exists (select 1 from public.pos_firms f where f.id = new.workspace_id and f.owner_id = new.id))) then
      new.workspace_id := old.workspace_id;
    end if;
  end if;
  if public.has_role(auth.uid(), 'admin') then
    return new;
  end if;
  new.role := old.role;
  new.is_active := old.is_active;
  return new;
end
$$;

CREATE OR REPLACE FUNCTION public.pos_list_firms() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (SELECT auth.uid() AS uid),
  own AS (
    SELECT me.uid AS id, coalesce((SELECT name FROM public.pos_firms WHERE id = me.uid), nullif((SELECT business_name FROM public.workspace_settings WHERE workspace_id = me.uid), ''), 'Main firm') AS name, (SELECT created_at FROM auth.users WHERE id = me.uid) AS created_at
    FROM me WHERE EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = me.uid AND r.workspace_id = me.uid AND r.role = 'admin')
    UNION ALL
    SELECT f.id, f.name, f.created_at FROM public.pos_firms f, me WHERE f.owner_id = me.uid AND f.id <> me.uid
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'current', id = public.current_workspace()) ORDER BY created_at), '[]'::jsonb) FROM own
$$;

CREATE OR REPLACE FUNCTION public.pos_create_firm(_name text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); nm text := btrim(coalesce(_name, '')); nid uuid := gen_random_uuid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND workspace_id = uid AND role = 'admin') THEN
    RAISE EXCEPTION 'Only the business owner can add firms';
  END IF;
  IF length(nm) < 1 OR length(nm) > 120 THEN RAISE EXCEPTION 'Enter a firm name (max 120 characters)'; END IF;
  IF (SELECT count(*) FROM public.pos_firms WHERE owner_id = uid) >= 20 THEN RAISE EXCEPTION 'Firm limit reached'; END IF;
  INSERT INTO public.pos_firms(id, owner_id, root_id, name)
    VALUES (uid, uid, uid, coalesce(nullif((SELECT business_name FROM public.workspace_settings WHERE workspace_id = uid), ''), 'Main firm'))
    ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.pos_firms(id, owner_id, root_id, name) VALUES (nid, uid, uid, nm);
  INSERT INTO public.user_roles(user_id, role, workspace_id) VALUES (uid, 'admin', nid) ON CONFLICT DO NOTHING;
  INSERT INTO public.workspace_settings(workspace_id, business_name, updated_by) VALUES (nid, nm, uid) ON CONFLICT DO NOTHING;
  PERFORM public.pos_default_store(nid);
  RETURN nid;
END $$;

CREATE OR REPLACE FUNCTION public.pos_rename_firm(_id uuid, _name text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); nm text := btrim(coalesce(_name, ''));
BEGIN
  IF length(nm) < 1 OR length(nm) > 120 THEN RAISE EXCEPTION 'Enter a firm name (max 120 characters)'; END IF;
  UPDATE public.pos_firms SET name = nm WHERE id = _id AND owner_id = uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Firm not found'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pos_switch_firm(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT (_id = uid AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND workspace_id = uid AND role = 'admin'))
     AND NOT EXISTS (SELECT 1 FROM public.pos_firms WHERE id = _id AND owner_id = uid) THEN
    RAISE EXCEPTION 'Firm not found';
  END IF;
  UPDATE public.profiles SET workspace_id = _id WHERE id = uid;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, created_by) VALUES (_id, 'switch', 'firm', _id, uid);
END $$;

REVOKE ALL ON FUNCTION public.firm_root(uuid), public.pos_list_firms(), public.pos_create_firm(text), public.pos_rename_firm(uuid, text), public.pos_switch_firm(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_list_firms(), public.pos_create_firm(text), public.pos_rename_firm(uuid, text), public.pos_switch_firm(uuid) TO authenticated;

-- >>> FILE: drizzle/migrations/0072_correct_platform_owner_staff_identity.sql <<<
CREATE OR REPLACE FUNCTION public.is_platform_owner()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND lower(coalesce(auth.jwt() ->> 'email', '')) = 'hhtraders008@gmail.com'
    AND public.has_role(auth.uid(), 'admin');
$$;
REVOKE ALL ON FUNCTION public.is_platform_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_platform_owner() TO authenticated, service_role;

-- >>> FILE: drizzle/migrations/0073_firm_pin_and_firm_stock_transfer.sql <<<
ALTER TABLE public.pos_firms ADD COLUMN pin_hash text;
COMMENT ON COLUMN public.pos_firms.pin_hash IS 'Optional PIN lock: bcrypt hash; switching to this firm requires the PIN';

CREATE OR REPLACE FUNCTION public.pos_set_firm_pin(_firm uuid, _pin text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT (_firm = uid AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND workspace_id = uid AND role = 'admin'))
     AND NOT EXISTS (SELECT 1 FROM public.pos_firms WHERE id = _firm AND owner_id = uid) THEN
    RAISE EXCEPTION 'Firm not found';
  END IF;
  IF _pin IS NOT NULL AND _pin <> '' AND _pin !~ '^[0-9]{4,8}$' THEN RAISE EXCEPTION 'PIN must be 4 to 8 digits'; END IF;
  UPDATE public.pos_firms SET pin_hash = CASE WHEN _pin IS NULL OR _pin = '' THEN NULL ELSE extensions.crypt(_pin, extensions.gen_salt('bf')) END WHERE id = _firm;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (_firm, 'firm_pin_change', 'firm', _firm, jsonb_build_object('cleared', _pin IS NULL OR _pin = ''), uid);
END $function$;
GRANT EXECUTE ON FUNCTION public.pos_set_firm_pin(uuid, text) TO authenticated;

DROP FUNCTION IF EXISTS public.pos_switch_firm(uuid);

CREATE OR REPLACE FUNCTION public.pos_switch_firm(_id uuid, _pin text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE uid uuid := auth.uid(); h text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT (_id = uid AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND workspace_id = uid AND role = 'admin'))
     AND NOT EXISTS (SELECT 1 FROM public.pos_firms WHERE id = _id AND owner_id = uid) THEN
    RAISE EXCEPTION 'Firm not found';
  END IF;
  SELECT pin_hash INTO h FROM public.pos_firms WHERE id = _id;
  IF h IS NOT NULL AND (coalesce(_pin, '') = '' OR extensions.crypt(_pin, h) <> h) THEN
    RAISE EXCEPTION 'Firm PIN required';
  END IF;
  UPDATE public.profiles SET workspace_id = _id WHERE id = uid;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, created_by) VALUES (_id, 'switch', 'firm', _id, uid);
END $function$;
GRANT EXECUTE ON FUNCTION public.pos_switch_firm(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_list_firms()
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT auth.uid() AS uid),
  own AS (
    SELECT me.uid AS id, coalesce((SELECT name FROM public.pos_firms WHERE id = me.uid), nullif((SELECT business_name FROM public.workspace_settings WHERE workspace_id = me.uid), ''), 'Main firm') AS name, (SELECT created_at FROM auth.users WHERE id = me.uid) AS created_at, (SELECT pin_hash FROM public.pos_firms WHERE id = me.uid) AS pin_hash
    FROM me WHERE EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = me.uid AND r.workspace_id = me.uid AND r.role = 'admin')
    UNION ALL
    SELECT f.id, f.name, f.created_at, f.pin_hash FROM public.pos_firms f, me WHERE f.owner_id = me.uid AND f.id <> me.uid
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'current', id = public.current_workspace(), 'has_pin', pin_hash IS NOT NULL) ORDER BY created_at), '[]'::jsonb) FROM own
$function$;
GRANT EXECUTE ON FUNCTION public.pos_list_firms() TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_list_firm_stores(_firm uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF _firm <> public.current_workspace()
     AND NOT (_firm = uid OR EXISTS (SELECT 1 FROM public.pos_firms WHERE id = _firm AND owner_id = uid)) THEN
    RAISE EXCEPTION 'Firm not found';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'kind', s.kind, 'isDefault', s.is_default, 'isActive', s.is_active) ORDER BY s.is_default DESC, s.created_at) FROM public.pos_stores s WHERE s.workspace_id = _firm AND s.is_active), '[]'::jsonb);
END $function$;
GRANT EXECUTE ON FUNCTION public.pos_list_firm_stores(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_transfer_firm_stock(_from_store uuid, _to_store uuid, _items jsonb, _note text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE uid uuid := auth.uid(); sws uuid; tws uuid; fn text; tn text; it jsonb; pid uuid; q numeric; have numeric; n int := 0; ref uuid := gen_random_uuid(); tpid uuid; p record;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  sws := public.current_workspace();
  IF sws IS NULL THEN RAISE EXCEPTION 'Workspace not found'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  SELECT name INTO fn FROM pos_stores WHERE id = _from_store AND workspace_id = sws AND is_active;
  IF fn IS NULL THEN RAISE EXCEPTION 'Store not found'; END IF;
  SELECT workspace_id, name INTO tws, tn FROM pos_stores WHERE id = _to_store AND is_active;
  IF tn IS NULL THEN RAISE EXCEPTION 'Store not found'; END IF;
  IF tws = sws THEN RAISE EXCEPTION 'Same firm ke stores ke liye normal transfer use karein'; END IF;
  IF tws <> uid AND NOT EXISTS (SELECT 1 FROM pos_firms WHERE id = tws AND owner_id = uid) THEN RAISE EXCEPTION 'Firm not found'; END IF;
  IF jsonb_typeof(_items) <> 'array' OR jsonb_array_length(_items) = 0 THEN RAISE EXCEPTION 'Items add karein'; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(_items) LOOP
    pid := (it->>'product_id')::uuid; q := (it->>'qty')::numeric;
    IF q IS NULL OR q <= 0 THEN RAISE EXCEPTION 'qty ghalat'; END IF;
    SELECT * INTO p FROM products WHERE id = pid AND workspace_id = sws AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'product not found'; END IF;
    SELECT qty INTO have FROM pos_store_stock WHERE store_id = _from_store AND product_id = pid FOR UPDATE;
    IF coalesce(have, 0) < q THEN RAISE EXCEPTION 'Stock kam hai: %', p.name; END IF;
    UPDATE pos_store_stock SET qty = qty - q WHERE store_id = _from_store AND product_id = pid;
    UPDATE products SET stock = stock - q, updated_at = now() WHERE id = pid;
    SELECT id INTO tpid FROM products WHERE workspace_id = tws AND normalized_name = p.normalized_name AND is_active LIMIT 1;
    IF tpid IS NULL THEN
      INSERT INTO products(workspace_id, name, normalized_name, unit, sale_price, wholesale_price, purchase_price, p100_staff_price, p250_staff_price, p500_staff_price, tax_percent, min_stock, scope, store_id)
      VALUES (tws, p.name, p.normalized_name, p.unit, p.sale_price, p.wholesale_price, p.purchase_price, p.p100_staff_price, p.p250_staff_price, p.p500_staff_price, p.tax_percent, p.min_stock, 'pos', _to_store)
      RETURNING id INTO tpid;
    END IF;
    INSERT INTO pos_store_stock(workspace_id, store_id, product_id, qty) VALUES (tws, _to_store, tpid, q)
    ON CONFLICT (store_id, product_id) DO UPDATE SET qty = pos_store_stock.qty + EXCLUDED.qty;
    UPDATE products SET stock = stock + q, updated_at = now() WHERE id = tpid;
    INSERT INTO stock_movements(workspace_id, product_id, kind, qty, ref_id, note, created_by, store_id) VALUES
      (sws, pid, 'transfer_out', -q, ref, left(coalesce(_note, '') || ' → ' || tn || ' (firm transfer)', 300), uid, _from_store),
      (tws, tpid, 'transfer_in', q, ref, left(coalesce(_note, '') || ' ← ' || fn || ' (firm transfer)', 300), uid, _to_store);
    n := n + 1;
  END LOOP;
  INSERT INTO audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES
    (sws, 'firm_transfer', 'stock', ref, jsonb_build_object('from', fn, 'to', tn, 'items', _items, 'note', _note, 'direction', 'out'), uid),
    (tws, 'firm_transfer', 'stock', ref, jsonb_build_object('from', fn, 'to', tn, 'items', _items, 'note', _note, 'direction', 'in'), uid);
  RETURN n;
END $function$;
GRANT EXECUTE ON FUNCTION public.pos_transfer_firm_stock(uuid, uuid, jsonb, text) TO authenticated;

-- >>> FILE: drizzle/migrations/0074_fix_main_firm_pin_set.sql <<<
CREATE OR REPLACE FUNCTION public.pos_set_firm_pin(_firm uuid, _pin text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT (_firm = uid AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND workspace_id = uid AND role = 'admin'))
     AND NOT EXISTS (SELECT 1 FROM public.pos_firms WHERE id = _firm AND owner_id = uid) THEN
    RAISE EXCEPTION 'Firm not found';
  END IF;
  IF _pin IS NOT NULL AND _pin <> '' AND _pin !~ '^[0-9]{4,8}$' THEN RAISE EXCEPTION 'PIN must be 4 to 8 digits'; END IF;
  -- The main firm has no pos_firms row until a second firm is created; create it so the PIN has somewhere to live.
  IF NOT EXISTS (SELECT 1 FROM public.pos_firms WHERE id = _firm) THEN
    INSERT INTO public.pos_firms(id, owner_id, root_id, name)
    VALUES (_firm, uid, uid, coalesce(nullif((SELECT business_name FROM public.workspace_settings WHERE workspace_id = uid), ''), 'Main firm'));
  END IF;
  UPDATE public.pos_firms SET pin_hash = CASE WHEN _pin IS NULL OR _pin = '' THEN NULL ELSE extensions.crypt(_pin, extensions.gen_salt('bf')) END WHERE id = _firm;
  IF NOT FOUND THEN RAISE EXCEPTION 'Firm not found'; END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (_firm, 'firm_pin_change', 'firm', _firm, jsonb_build_object('cleared', _pin IS NULL OR _pin = ''), uid);
END $function$;
GRANT EXECUTE ON FUNCTION public.pos_set_firm_pin(uuid, text) TO authenticated;

-- >>> FILE: drizzle/migrations/0075_keep_pos_invoice_saves_in_pos.sql <<<
DO $migration$
DECLARE definition text; mirror_start integer; mirror_end integer; legacy_update text := '    UPDATE public.invoices SET payment_status = ''cancelled'' WHERE id = s.invoice_id;';
BEGIN
  SELECT pg_get_functiondef('public.pos_save_sale(jsonb)'::regprocedure) INTO definition;
  mirror_start := strpos(definition, E'  IF dtype = ''sale'' THEN\n    INSERT INTO public.invoices(');
  mirror_end := strpos(definition, E'  IF edit_id IS NOT NULL THEN\n    UPDATE public.pos_sales SET status = ''converted''');
  IF mirror_start = 0 OR mirror_end <= mirror_start THEN
    RAISE EXCEPTION 'Unexpected POS save function shape; no changes applied';
  END IF;
  definition := substr(definition, 1, mirror_start - 1) || E'  -- POS invoices are stored only in pos_sales and pos_sale_items.\n\n' || substr(definition, mirror_end);
  EXECUTE definition;
  SELECT pg_get_functiondef('public.pos_cancel_sale_core(uuid,text)'::regprocedure) INTO definition;
  IF strpos(definition, legacy_update) = 0 THEN
    RAISE EXCEPTION 'Unexpected POS cancel function shape; no changes applied';
  END IF;
  EXECUTE replace(definition, legacy_update, '    -- Workspace invoice mirrors are legacy records; POS cancellation stays in POS.');
END $migration$;
COMMENT ON COLUMN public.pos_sales.invoice_id IS 'DEPRECATED: legacy Workspace invoice mirror link. New POS invoices are stored only in pos_sales/pos_sale_items; retained for historical references.';

-- >>> FILE: drizzle/migrations/0076_keep_pos_payment_updates_in_pos.sql <<<
DO $migration$
DECLARE definition text; legacy text := E'  IF nb <= 0.005 AND s.invoice_id IS NOT NULL THEN\n    UPDATE public.invoices SET payment_status = ''paid'', paid_at = now() WHERE id = s.invoice_id;\n  END IF;';
BEGIN
  SELECT pg_get_functiondef('public.pos_receive_sale_payment(uuid,numeric,text,text,uuid)'::regprocedure) INTO definition;
  IF strpos(definition, legacy) = 0 THEN RAISE EXCEPTION 'Unexpected receive-payment function shape; no changes applied'; END IF;
  EXECUTE replace(definition,legacy,'  -- Payment status belongs to the POS invoice; do not write legacy Workspace mirrors.');
END $migration$;

-- >>> FILE: drizzle/migrations/0077_pos_shifts.sql <<<
CREATE TABLE public.pos_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  opened_at timestamptz NOT NULL DEFAULT now(),
  opening_float numeric NOT NULL DEFAULT 0,
  closed_at timestamptz,
  counted_cash numeric,
  expected_cash numeric,
  summary jsonb,
  note text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed'))
);
CREATE UNIQUE INDEX pos_shifts_one_open ON public.pos_shifts(workspace_id, user_id) WHERE status = 'open';
CREATE TABLE public.pos_shift_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id uuid NOT NULL REFERENCES public.pos_shifts(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  direction text NOT NULL CHECK (direction IN ('in','out')),
  amount numeric NOT NULL CHECK (amount > 0),
  note text,
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.pos_shifts TO authenticated;
GRANT SELECT, INSERT ON public.pos_shift_moves TO authenticated;
GRANT ALL ON public.pos_shifts, public.pos_shift_moves TO service_role;
ALTER TABLE public.pos_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_shift_moves ENABLE ROW LEVEL SECURITY;
CREATE POLICY shifts_read ON public.pos_shifts FOR SELECT TO authenticated USING (workspace_id = public.current_workspace() AND (user_id = auth.uid() OR public.pos_is_admin()));
CREATE POLICY shifts_open ON public.pos_shifts FOR INSERT TO authenticated WITH CHECK (workspace_id = public.current_workspace() AND user_id = auth.uid() AND status = 'open' AND public.pos_can('view_pos'));
CREATE POLICY shifts_close ON public.pos_shifts FOR UPDATE TO authenticated USING (workspace_id = public.current_workspace() AND user_id = auth.uid() AND status = 'open') WITH CHECK (workspace_id = public.current_workspace() AND user_id = auth.uid());
CREATE POLICY moves_read ON public.pos_shift_moves FOR SELECT TO authenticated USING (workspace_id = public.current_workspace() AND (created_by = auth.uid() OR public.pos_is_admin()));
CREATE POLICY moves_add ON public.pos_shift_moves FOR INSERT TO authenticated WITH CHECK (workspace_id = public.current_workspace() AND created_by = auth.uid() AND EXISTS (SELECT 1 FROM public.pos_shifts s WHERE s.id = shift_id AND s.user_id = auth.uid() AND s.status = 'open'));

-- >>> FILE: drizzle/migrations/0078_subscription_plans.sql <<<
CREATE TABLE public.subscription_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  price numeric NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'PKR',
  period text NOT NULL DEFAULT 'month',
  features text NOT NULL DEFAULT '',
  highlight boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.subscription_plans TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.subscription_plans TO authenticated;
GRANT ALL ON public.subscription_plans TO service_role;
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone sees active plans" ON public.subscription_plans FOR SELECT TO anon, authenticated USING (is_active OR public.is_platform_owner());
CREATE POLICY "Owner inserts plans" ON public.subscription_plans FOR INSERT TO authenticated WITH CHECK (public.is_platform_owner());
CREATE POLICY "Owner updates plans" ON public.subscription_plans FOR UPDATE TO authenticated USING (public.is_platform_owner()) WITH CHECK (public.is_platform_owner());
CREATE POLICY "Owner deletes plans" ON public.subscription_plans FOR DELETE TO authenticated USING (public.is_platform_owner());

-- >>> FILE: drizzle/migrations/0079_seed_demo_workspace.sql <<<
-- One-time demo workspace: lets new visitors try the full POS before signing up.
-- All rows use fixed UUIDs so re-running is a no-op.

-- 1) Demo auth user (handle_new_user trigger auto-creates profile + admin role)
INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES (
  '00000000-0000-0000-0000-000000000000',
  '11111111-1111-4111-8111-111111111111',
  'authenticated', 'authenticated',
  'demo@hbpos.demo',
  crypt('hbpos-demo-2026', gen_salt('bf')),
  now(), now(), now(),
  '{"provider":"email","providers":["email"]}',
  '{"full_name":"Demo User"}'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
SELECT gen_random_uuid(), '11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'email',
  jsonb_build_object('sub','11111111-1111-4111-8111-111111111111','email','demo@hbpos.demo','email_verified',true,'full_name','Demo User'),
  now(), now(), now()
WHERE NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = '11111111-1111-4111-8111-111111111111' AND provider = 'email');

-- 2) Demo firm + store
INSERT INTO public.pos_firms (id, owner_id, root_id, name)
VALUES ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'Demo Business')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.pos_stores (id, workspace_id, name, kind, is_default, is_active)
VALUES ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 'Main Store', 'store', true, true)
ON CONFLICT (id) DO NOTHING;

-- 3) Subscription stays active for the demo workspace
INSERT INTO public.workspace_subscriptions (workspace_id, expires_at, pos_enabled, ws_enabled)
VALUES ('11111111-1111-4111-8111-111111111111', now() + interval '10 years', true, true)
ON CONFLICT (workspace_id) DO NOTHING;

-- 4) Sample products (clearly-labelled demo items)
INSERT INTO public.products (id, workspace_id, name, normalized_name, unit, purchase_price, sale_price, wholesale_price, wholesale_min_qty, stock, tax_percent, category, brand, scope, is_active)
VALUES
 ('44444444-4444-4444-8444-000000000001','11111111-1111-4111-8111-111111111111','Demo Detergent Powder 500g','demo detergent powder 500g','piece',180,240,210,12,120,0,'Cleaning','Demo Brand','pos',true),
 ('44444444-4444-4444-8444-000000000002','11111111-1111-4111-8111-111111111111','Demo Bleach 1L','demo bleach 1l','litre',90,130,115,12,80,0,'Cleaning','Demo Brand','pos',true),
 ('44444444-4444-4444-8444-000000000003','11111111-1111-4111-8111-111111111111','Demo Glass Cleaner 500ml','demo glass cleaner 500ml','piece',120,170,150,12,100,0,'Cleaning','Demo Brand','pos',true),
 ('44444444-4444-4444-8444-000000000004','11111111-1111-4111-8111-111111111111','Demo Dishwash Gel 1L','demo dishwash gel 1l','litre',200,280,250,10,60,0,'Cleaning','Demo Brand','pos',true),
 ('44444444-4444-4444-8444-000000000005','11111111-1111-4111-8111-111111111111','Demo Floor Cleaner 5L','demo floor cleaner 5l','litre',850,1100,1000,5,24,0,'Cleaning','Demo Brand','pos',true),
 ('44444444-4444-4444-8444-000000000006','11111111-1111-4111-8111-111111111111','Demo Hand Wash 250ml','demo hand wash 250ml','piece',70,110,95,24,150,0,'Personal Care','Demo Brand','pos',true),
 ('44444444-4444-4444-8444-000000000007','11111111-1111-4111-8111-111111111111','Demo Caustic Soda 1kg','demo caustic soda 1kg','kg',260,340,310,10,50,17,'Raw Material','Demo Brand','pos',true),
 ('44444444-4444-4444-8444-000000000008','11111111-1111-4111-8111-111111111111','Demo Soda Ash 1kg','demo soda ash 1kg','kg',180,230,210,10,70,17,'Raw Material','Demo Brand','pos',true),
 ('44444444-4444-4444-8444-000000000009','11111111-1111-4111-8111-111111111111','Demo Soap Base 5kg','demo soap base 5kg','kg',900,1150,1050,5,20,0,'Raw Material','Demo Brand','pos',true),
 ('44444444-4444-4444-8444-000000000010','11111111-1111-4111-8111-111111111111','Demo Fragrance Oil 100ml','demo fragrance oil 100ml','piece',150,220,190,12,90,0,'Fragrance','Demo Brand','pos',true),
 ('44444444-4444-4444-8444-000000000011','11111111-1111-4111-8111-111111111111','Demo Plastic Bottles (Pack of 12)','demo plastic bottles pack of 12','piece',300,420,370,10,40,0,'Packaging','Demo Brand','pos',true),
 ('44444444-4444-4444-8444-000000000012','11111111-1111-4111-8111-111111111111','Demo Labels Roll (1000 pcs)','demo labels roll 1000 pcs','piece',250,350,310,10,35,0,'Packaging','Demo Brand','pos',true)
ON CONFLICT (id) DO NOTHING;

-- 5) Per-store stock for the demo store
INSERT INTO public.pos_store_stock (workspace_id, store_id, product_id, qty)
SELECT '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333', p.id, p.stock
FROM public.products p
WHERE p.workspace_id = '11111111-1111-4111-8111-111111111111'
  AND NOT EXISTS (
    SELECT 1 FROM public.pos_store_stock s
    WHERE s.workspace_id = p.workspace_id AND s.store_id = '33333333-3333-4333-8333-333333333333' AND s.product_id = p.id
  );

-- 6) Sample customers
INSERT INTO public.customers (id, workspace_id, created_by, name, phone, city, address, email, opening_balance, credit_limit, pos_scoped)
VALUES
 ('55555555-5555-4555-8555-000000000001','11111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','Demo Shop (Sample)','03001110001','Karachi','Sample Market, Karachi',null,0,50000,true),
 ('55555555-5555-4555-8555-000000000002','11111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','Demo Traders (Sample)','03001110002','Lahore','Sample Plaza, Lahore',null,2500,100000,true),
 ('55555555-5555-4555-8555-000000000003','11111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','Demo Mart (Sample)','03001110003','Islamabad','Sample Road, Islamabad',null,0,null,true),
 ('55555555-5555-4555-8555-000000000004','11111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','Demo General Store (Sample)','03001110004','Faisalabad','Sample Bazaar, Faisalabad',null,0,30000,true),
 ('55555555-5555-4555-8555-000000000005','11111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','Demo Wholesaler (Sample)','03001110005','Multan','Sample Chowk, Multan',null,5000,200000,true)
ON CONFLICT (id) DO NOTHING;

-- >>> FILE: drizzle/migrations/0080_pos_demo_workspace_reset.sql <<<
-- Resets the shared demo workspace to a clean sample state.
-- Wipes all visitor-made changes (transactions, stock moves, settings, added users/roles)
-- and restores sample products, customers, store, subscription and the demo login.
-- The demo firm PIN is always cleared so no visitor can PIN-lock the demo.
CREATE OR REPLACE FUNCTION public.pos_reset_demo_workspace()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ws uuid := '11111111-1111-4111-8111-111111111111';   -- demo user/workspace
  firm uuid := '22222222-2222-4222-8222-222222222222'; -- demo firm
  store uuid := '33333333-3333-4333-8333-333333333333'; -- demo store
BEGIN
  -- 1) Delete transactional data (children first)
  DELETE FROM public.pos_sale_items WHERE workspace_id = ws;
  DELETE FROM public.pos_payments WHERE workspace_id = ws;
  DELETE FROM public.pos_sales WHERE workspace_id = ws;

  DELETE FROM public.acc_journal_lines WHERE workspace_id = ws;
  DELETE FROM public.acc_journals WHERE workspace_id = ws;

  DELETE FROM public.purchase_items WHERE workspace_id = ws;
  DELETE FROM public.purchases WHERE workspace_id = ws;

  DELETE FROM public.stock_movements WHERE workspace_id = ws;

  DELETE FROM public.pos_cash_counts WHERE workspace_id = ws;
  DELETE FROM public.pos_cash_entries WHERE workspace_id = ws;
  DELETE FROM public.pos_shift_moves WHERE workspace_id = ws;
  DELETE FROM public.pos_shifts WHERE workspace_id = ws;

  DELETE FROM public.pos_recipes WHERE workspace_id = ws;
  DELETE FROM public.pos_fixed_assets WHERE workspace_id = ws;
  DELETE FROM public.pos_store_stock WHERE workspace_id = ws;
  DELETE FROM public.pos_backup_runs WHERE workspace_id = ws;
  DELETE FROM public.sync_logs WHERE workspace_id = ws;
  DELETE FROM public.audit_log WHERE workspace_id = ws;
  DELETE FROM public.label_settings WHERE workspace_id = ws;
  DELETE FROM public.courier_profiles WHERE workspace_id = ws;

  DELETE FROM public.att_punches WHERE workspace_id = ws;
  DELETE FROM public.att_payments WHERE workspace_id = ws;
  DELETE FROM public.att_labour WHERE workspace_id = ws;
  DELETE FROM public.att_days WHERE workspace_id = ws;
  DELETE FROM public.att_devices WHERE workspace_id = ws;

  DELETE FROM public.expenses WHERE workspace_id = ws;
  DELETE FROM public.orders WHERE workspace_id = ws;
  DELETE FROM public.invoices WHERE workspace_id = ws;

  DELETE FROM public.customers WHERE workspace_id = ws;
  DELETE FROM public.suppliers WHERE workspace_id = ws;
  DELETE FROM public.products WHERE workspace_id = ws;

  -- 2) Stores: keep only the fixed demo store; drop anything a visitor added
  DELETE FROM public.pos_stores WHERE workspace_id = ws;

  -- 3) Settings back to defaults (visitor tweaks removed)
  DELETE FROM public.pos_settings WHERE workspace_id = ws;
  DELETE FROM public.workspace_settings WHERE workspace_id = ws;
  DELETE FROM public.user_settings WHERE workspace_id = ws;
  DELETE FROM public.acc_settings WHERE workspace_id = ws;
  DELETE FROM public.pos_categories WHERE workspace_id = ws;
  DELETE FROM public.pos_units WHERE workspace_id = ws;

  -- 4) Roles: remove roles visitors granted to themselves/others (keep demo owner's own)
  DELETE FROM public.pos_member_roles WHERE workspace_id = ws;
  DELETE FROM public.user_roles WHERE workspace_id = ws AND user_id <> ws;

  -- 5) Extra firms a visitor may have created under the demo root
  DELETE FROM public.pos_firms WHERE root_id = ws AND id <> firm;

  -- 6) Restore firm (and always clear its PIN so the demo can never be locked)
  INSERT INTO public.pos_firms (id, owner_id, root_id, name, pin_hash)
  VALUES (firm, ws, ws, 'Demo Business', NULL)
  ON CONFLICT (id) DO UPDATE SET owner_id = EXCLUDED.owner_id, root_id = EXCLUDED.root_id, name = EXCLUDED.name, pin_hash = NULL;

  -- 7) Restore store + subscription
  INSERT INTO public.pos_stores (id, workspace_id, name, kind, is_default, is_active)
  VALUES (store, ws, 'Main Store', 'store', true, true)
  ON CONFLICT (id) DO UPDATE SET workspace_id = EXCLUDED.workspace_id, name = EXCLUDED.name, is_active = true;

  INSERT INTO public.workspace_subscriptions (workspace_id, expires_at, pos_enabled, ws_enabled)
  VALUES (ws, now() + interval '10 years', true, true)
  ON CONFLICT (workspace_id) DO UPDATE SET expires_at = now() + interval '10 years', pos_enabled = true;

  -- 8) Reseed sample products
  INSERT INTO public.products (id, workspace_id, name, normalized_name, unit, purchase_price, sale_price, wholesale_price, wholesale_min_qty, stock, tax_percent, category, brand, scope, is_active)
  VALUES
   ('44444444-4444-4444-8444-000000000001', ws, 'Demo Detergent Powder 500g','demo detergent powder 500g','piece',180,240,210,12,120,0,'Cleaning','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000002', ws, 'Demo Bleach 1L','demo bleach 1l','litre',90,130,115,12,80,0,'Cleaning','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000003', ws, 'Demo Glass Cleaner 500ml','demo glass cleaner 500ml','piece',120,170,150,12,100,0,'Cleaning','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000004', ws, 'Demo Dishwash Gel 1L','demo dishwash gel 1l','litre',200,280,250,10,60,0,'Cleaning','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000005', ws, 'Demo Floor Cleaner 5L','demo floor cleaner 5l','litre',850,1100,1000,5,24,0,'Cleaning','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000006', ws, 'Demo Hand Wash 250ml','demo hand wash 250ml','piece',70,110,95,24,150,0,'Personal Care','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000007', ws, 'Demo Caustic Soda 1kg','demo caustic soda 1kg','kg',260,340,310,10,50,17,'Raw Material','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000008', ws, 'Demo Soda Ash 1kg','demo soda ash 1kg','kg',180,230,210,10,70,17,'Raw Material','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000009', ws, 'Demo Soap Base 5kg','demo soap base 5kg','kg',900,1150,1050,5,20,0,'Raw Material','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000010', ws, 'Demo Fragrance Oil 100ml','demo fragrance oil 100ml','piece',150,220,190,12,90,0,'Fragrance','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000011', ws, 'Demo Plastic Bottles (Pack of 12)','demo plastic bottles pack of 12','piece',300,420,370,10,40,0,'Packaging','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000012', ws, 'Demo Labels Roll (1000 pcs)','demo labels roll 1000 pcs','piece',250,350,310,10,35,0,'Packaging','Demo Brand','pos',true)
  ON CONFLICT (id) DO NOTHING;

  -- 9) Per-store stock for the demo store
  INSERT INTO public.pos_store_stock (workspace_id, store_id, product_id, qty)
  SELECT ws, store, p.id, p.stock
  FROM public.products p
  WHERE p.workspace_id = ws;

  -- 10) Reseed sample customers
  INSERT INTO public.customers (id, workspace_id, created_by, name, phone, city, address, email, opening_balance, credit_limit, pos_scoped)
  VALUES
   ('55555555-5555-4555-8555-000000000001', ws, ws, 'Demo Shop (Sample)','03001110001','Karachi','Sample Market, Karachi',null,0,50000,true),
   ('55555555-5555-4555-8555-000000000002', ws, ws, 'Demo Traders (Sample)','03001110002','Lahore','Sample Plaza, Lahore',null,2500,100000,true),
   ('55555555-5555-4555-8555-000000000003', ws, ws, 'Demo Mart (Sample)','03001110003','Islamabad','Sample Road, Islamabad',null,0,null,true),
   ('55555555-5555-4555-8555-000000000004', ws, ws, 'Demo General Store (Sample)','03001110004','Faisalabad','Sample Bazaar, Faisalabad',null,0,30000,true),
   ('55555555-5555-4555-8555-000000000005', ws, ws, 'Demo Wholesaler (Sample)','03001110005','Multan','Sample Chowk, Multan',null,5000,200000,true)
  ON CONFLICT (id) DO NOTHING;

  -- 11) Restore demo profile (name + home workspace)
  UPDATE public.profiles
  SET full_name = 'Demo User', workspace_id = ws
  WHERE id = ws;

  -- 12) Restore demo login: fixed password + email so no visitor can lock others out
  UPDATE auth.users
  SET encrypted_password = crypt('hbpos-demo-2026', gen_salt('bf')),
      email = 'demo@hbpos.demo',
      updated_at = now()
  WHERE id = ws;

  UPDATE auth.identities
  SET identity_data = identity_data || jsonb_build_object('email', 'demo@hbpos.demo')
  WHERE user_id = ws AND provider = 'email';
END;
$$;

-- >>> FILE: drizzle/migrations/0081_enable_pg_cron.sql <<<
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- >>> FILE: drizzle/migrations/0082_fix_demo_reset_search_path.sql <<<
CREATE OR REPLACE FUNCTION public.pos_reset_demo_workspace()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  ws uuid := '11111111-1111-4111-8111-111111111111';
  firm uuid := '22222222-2222-4222-8222-222222222222';
  store uuid := '33333333-3333-4333-8333-333333333333';
BEGIN
  DELETE FROM public.pos_sale_items WHERE workspace_id = ws;
  DELETE FROM public.pos_payments WHERE workspace_id = ws;
  DELETE FROM public.pos_sales WHERE workspace_id = ws;

  DELETE FROM public.acc_journal_lines WHERE workspace_id = ws;
  DELETE FROM public.acc_journals WHERE workspace_id = ws;

  DELETE FROM public.purchase_items WHERE workspace_id = ws;
  DELETE FROM public.purchases WHERE workspace_id = ws;

  DELETE FROM public.stock_movements WHERE workspace_id = ws;

  DELETE FROM public.pos_cash_counts WHERE workspace_id = ws;
  DELETE FROM public.pos_cash_entries WHERE workspace_id = ws;
  DELETE FROM public.pos_shift_moves WHERE workspace_id = ws;
  DELETE FROM public.pos_shifts WHERE workspace_id = ws;

  DELETE FROM public.pos_recipes WHERE workspace_id = ws;
  DELETE FROM public.pos_fixed_assets WHERE workspace_id = ws;
  DELETE FROM public.pos_store_stock WHERE workspace_id = ws;
  DELETE FROM public.pos_backup_runs WHERE workspace_id = ws;
  DELETE FROM public.sync_logs WHERE workspace_id = ws;
  DELETE FROM public.audit_log WHERE workspace_id = ws;
  DELETE FROM public.label_settings WHERE workspace_id = ws;
  DELETE FROM public.courier_profiles WHERE workspace_id = ws;

  DELETE FROM public.att_punches WHERE workspace_id = ws;
  DELETE FROM public.att_payments WHERE workspace_id = ws;
  DELETE FROM public.att_labour WHERE workspace_id = ws;
  DELETE FROM public.att_days WHERE workspace_id = ws;
  DELETE FROM public.att_devices WHERE workspace_id = ws;

  DELETE FROM public.expenses WHERE workspace_id = ws;
  DELETE FROM public.orders WHERE workspace_id = ws;
  DELETE FROM public.invoices WHERE workspace_id = ws;

  DELETE FROM public.customers WHERE workspace_id = ws;
  DELETE FROM public.suppliers WHERE workspace_id = ws;
  DELETE FROM public.products WHERE workspace_id = ws;

  DELETE FROM public.pos_stores WHERE workspace_id = ws;

  DELETE FROM public.pos_settings WHERE workspace_id = ws;
  DELETE FROM public.workspace_settings WHERE workspace_id = ws;
  DELETE FROM public.user_settings WHERE workspace_id = ws;
  DELETE FROM public.acc_settings WHERE workspace_id = ws;
  DELETE FROM public.pos_categories WHERE workspace_id = ws;
  DELETE FROM public.pos_units WHERE workspace_id = ws;

  DELETE FROM public.pos_member_roles WHERE workspace_id = ws;
  DELETE FROM public.user_roles WHERE workspace_id = ws AND user_id <> ws;

  DELETE FROM public.pos_firms WHERE root_id = ws AND id <> firm;

  INSERT INTO public.pos_firms (id, owner_id, root_id, name, pin_hash)
  VALUES (firm, ws, ws, 'Demo Business', NULL)
  ON CONFLICT (id) DO UPDATE SET owner_id = EXCLUDED.owner_id, root_id = EXCLUDED.root_id, name = EXCLUDED.name, pin_hash = NULL;

  INSERT INTO public.pos_stores (id, workspace_id, name, kind, is_default, is_active)
  VALUES (store, ws, 'Main Store', 'store', true, true)
  ON CONFLICT (id) DO UPDATE SET workspace_id = EXCLUDED.workspace_id, name = EXCLUDED.name, is_active = true;

  INSERT INTO public.workspace_subscriptions (workspace_id, expires_at, pos_enabled, ws_enabled)
  VALUES (ws, now() + interval '10 years', true, true)
  ON CONFLICT (workspace_id) DO UPDATE SET expires_at = now() + interval '10 years', pos_enabled = true;

  INSERT INTO public.products (id, workspace_id, name, normalized_name, unit, purchase_price, sale_price, wholesale_price, wholesale_min_qty, stock, tax_percent, category, brand, scope, is_active)
  VALUES
   ('44444444-4444-4444-8444-000000000001', ws, 'Demo Detergent Powder 500g','demo detergent powder 500g','piece',180,240,210,12,120,0,'Cleaning','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000002', ws, 'Demo Bleach 1L','demo bleach 1l','litre',90,130,115,12,80,0,'Cleaning','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000003', ws, 'Demo Glass Cleaner 500ml','demo glass cleaner 500ml','piece',120,170,150,12,100,0,'Cleaning','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000004', ws, 'Demo Dishwash Gel 1L','demo dishwash gel 1l','litre',200,280,250,10,60,0,'Cleaning','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000005', ws, 'Demo Floor Cleaner 5L','demo floor cleaner 5l','litre',850,1100,1000,5,24,0,'Cleaning','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000006', ws, 'Demo Hand Wash 250ml','demo hand wash 250ml','piece',70,110,95,24,150,0,'Personal Care','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000007', ws, 'Demo Caustic Soda 1kg','demo caustic soda 1kg','kg',260,340,310,10,50,17,'Raw Material','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000008', ws, 'Demo Soda Ash 1kg','demo soda ash 1kg','kg',180,230,210,10,70,17,'Raw Material','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000009', ws, 'Demo Soap Base 5kg','demo soap base 5kg','kg',900,1150,1050,5,20,0,'Raw Material','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000010', ws, 'Demo Fragrance Oil 100ml','demo fragrance oil 100ml','piece',150,220,190,12,90,0,'Fragrance','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000011', ws, 'Demo Plastic Bottles (Pack of 12)','demo plastic bottles pack of 12','piece',300,420,370,10,40,0,'Packaging','Demo Brand','pos',true),
   ('44444444-4444-4444-8444-000000000012', ws, 'Demo Labels Roll (1000 pcs)','demo labels roll 1000 pcs','piece',250,350,310,10,35,0,'Packaging','Demo Brand','pos',true)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.pos_store_stock (workspace_id, store_id, product_id, qty)
  SELECT ws, store, p.id, p.stock
  FROM public.products p
  WHERE p.workspace_id = ws;

  INSERT INTO public.customers (id, workspace_id, created_by, name, phone, city, address, email, opening_balance, credit_limit, pos_scoped)
  VALUES
   ('55555555-5555-4555-8555-000000000001', ws, ws, 'Demo Shop (Sample)','03001110001','Karachi','Sample Market, Karachi',null,0,50000,true),
   ('55555555-5555-4555-8555-000000000002', ws, ws, 'Demo Traders (Sample)','03001110002','Lahore','Sample Plaza, Lahore',null,2500,100000,true),
   ('55555555-5555-4555-8555-000000000003', ws, ws, 'Demo Mart (Sample)','03001110003','Islamabad','Sample Road, Islamabad',null,0,null,true),
   ('55555555-5555-4555-8555-000000000004', ws, ws, 'Demo General Store (Sample)','03001110004','Faisalabad','Sample Bazaar, Faisalabad',null,0,30000,true),
   ('55555555-5555-4555-8555-000000000005', ws, ws, 'Demo Wholesaler (Sample)','03001110005','Multan','Sample Chowk, Multan',null,5000,200000,true)
  ON CONFLICT (id) DO NOTHING;

  UPDATE public.profiles
  SET full_name = 'Demo User', workspace_id = ws
  WHERE id = ws;

  UPDATE auth.users
  SET encrypted_password = crypt('hbpos-demo-2026', gen_salt('bf')),
      email = 'demo@hbpos.demo',
      updated_at = now()
  WHERE id = ws;

  UPDATE auth.identities
  SET identity_data = identity_data || jsonb_build_object('email', 'demo@hbpos.demo')
  WHERE user_id = ws AND provider = 'email';
END;
$$;

-- >>> FILE: drizzle/migrations/0083_pos_courier_booking.sql <<<
CREATE TABLE public.pos_courier_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  courier text NOT NULL CHECK (courier IN ('postex','trax','leopards','manual','confirmflow')),
  label text NOT NULL DEFAULT '',
  credentials jsonb NOT NULL DEFAULT '{}'::jsonb,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  webhook_token text UNIQUE,
  is_active boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pos_courier_accounts_ws ON public.pos_courier_accounts(workspace_id);

CREATE TABLE public.pos_shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT public.current_workspace(),
  sale_id uuid,
  doc_number text NOT NULL,
  account_id uuid REFERENCES public.pos_courier_accounts(id) ON DELETE SET NULL,
  courier text NOT NULL,
  confirm_token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''),
  confirmation text NOT NULL DEFAULT 'pending' CHECK (confirmation IN ('pending','confirmed','cancelled','not_required')),
  status text NOT NULL DEFAULT 'draft',
  tracking_number text,
  consignee_name text NOT NULL DEFAULT '',
  consignee_phone text NOT NULL DEFAULT '',
  consignee_address text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  city_code text,
  cod_amount numeric NOT NULL DEFAULT 0,
  weight_kg numeric NOT NULL DEFAULT 0.5,
  pieces int NOT NULL DEFAULT 1,
  item_summary text NOT NULL DEFAULT '',
  remarks text,
  history jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_error text,
  booked_at timestamptz,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pos_shipments_ws ON public.pos_shipments(workspace_id, created_at DESC);
CREATE INDEX pos_shipments_doc ON public.pos_shipments(workspace_id, doc_number);
CREATE INDEX pos_shipments_tn ON public.pos_shipments(tracking_number);

CREATE TABLE public.pos_courier_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid,
  source text NOT NULL,
  payload jsonb NOT NULL,
  shipment_id uuid,
  result text,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pos_courier_events_ws ON public.pos_courier_events(workspace_id, received_at DESC);

GRANT SELECT ON public.pos_courier_accounts TO authenticated;
GRANT SELECT ON public.pos_shipments TO authenticated;
GRANT SELECT ON public.pos_courier_events TO authenticated;
GRANT ALL ON public.pos_courier_accounts, public.pos_shipments, public.pos_courier_events TO service_role;

ALTER TABLE public.pos_courier_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_courier_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY courier_accounts_admin_read ON public.pos_courier_accounts FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace() AND public.pos_is_admin());
CREATE POLICY shipments_read ON public.pos_shipments FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace() AND public.pos_can('view_pos'));
CREATE POLICY courier_events_admin_read ON public.pos_courier_events FOR SELECT TO authenticated
  USING (workspace_id = public.current_workspace() AND public.pos_is_admin());

-- >>> FILE: drizzle/migrations/0084_pos_shipments_phase_b.sql <<<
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

-- >>> FILE: drizzle/migrations/0085_pos_courier_secrets.sql <<<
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

-- >>> FILE: drizzle/migrations/0086_pos_courier_least_privilege_and_plaintext_guard.sql <<<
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

-- >>> FILE: drizzle/migrations/0087_shipment_courier_status.sql <<<
ALTER TABLE public.pos_shipments ADD COLUMN IF NOT EXISTS courier_status text;
ALTER TABLE public.pos_shipments ADD COLUMN IF NOT EXISTS pickup_requested_at timestamptz;
COMMENT ON COLUMN public.pos_shipments.courier_status IS 'Exact status text last reported by the courier (shown as-is to staff).';
COMMENT ON COLUMN public.pos_shipments.pickup_requested_at IS 'When a courier pickup/load sheet was requested for this parcel.';

-- >>> FILE: drizzle/migrations/0088_faster_accounting_reads.sql <<<
-- Same access rule, evaluated once per query instead of once per row (faster Accounting/Reports).
DROP POLICY IF EXISTS "acc lines read" ON public.acc_journal_lines;
CREATE POLICY "acc lines read" ON public.acc_journal_lines FOR SELECT TO authenticated
  USING (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('view_accounting'::text)));

DROP POLICY IF EXISTS "acc journals read" ON public.acc_journals;
CREATE POLICY "acc journals read" ON public.acc_journals FOR SELECT TO authenticated
  USING (workspace_id = (SELECT public.current_workspace()) AND (SELECT public.pos_can('view_accounting'::text)));

CREATE INDEX IF NOT EXISTS acc_lines_ws_id_idx ON public.acc_journal_lines (workspace_id, id);

-- >>> FILE: drizzle/migrations/0089_pos_confirmflow_pushes.sql <<<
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

-- >>> FILE: drizzle/migrations/0090_pos_reserve_doc_number.sql <<<
CREATE OR REPLACE FUNCTION public.pos_reserve_doc_number(_ws uuid, _kind text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE cfg jsonb; num text;
BEGIN
  IF _kind NOT IN ('sale','quotation') THEN RAISE EXCEPTION 'Invalid document type'; END IF;
  SELECT config INTO cfg FROM public.pos_settings WHERE workspace_id = _ws;
  cfg := coalesce(cfg,'{}'::jsonb);
  LOOP
    num := CASE _kind
      WHEN 'sale' THEN regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-'))
      ELSE public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0') END;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = _ws AND doc_type = _kind AND doc_number = num);
  END LOOP;
  RETURN num;
END $$;
COMMENT ON FUNCTION public.pos_reserve_doc_number(uuid, text) IS 'Takes the next real invoice/estimate number for an unsaved bill pushed to ConfirmFlow; the bill later saves with this number. Server-only.';
REVOKE ALL ON FUNCTION public.pos_reserve_doc_number(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_reserve_doc_number(uuid, text) TO service_role;

-- >>> FILE: drizzle/migrations/0091_products_sync_item_code_barcode.sql <<<
CREATE OR REPLACE FUNCTION public.products_sync_codes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.sku := nullif(btrim(NEW.sku), '');
  NEW.barcode := nullif(btrim(NEW.barcode), '');
  IF TG_OP = 'UPDATE' THEN
    IF NEW.sku IS DISTINCT FROM OLD.sku AND NEW.barcode IS NOT DISTINCT FROM OLD.barcode THEN
      NEW.barcode := NEW.sku;
    ELSIF NEW.barcode IS DISTINCT FROM OLD.barcode AND NEW.sku IS NOT DISTINCT FROM OLD.sku THEN
      NEW.sku := NEW.barcode;
    END IF;
  END IF;
  -- Item code and barcode are always the same value; the item code wins a conflict.
  IF NEW.sku IS NULL THEN
    NEW.sku := NEW.barcode;
  ELSIF NEW.barcode IS DISTINCT FROM NEW.sku THEN
    NEW.barcode := NEW.sku;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS products_sync_codes ON public.products;
CREATE TRIGGER products_sync_codes
BEFORE INSERT OR UPDATE OF sku, barcode ON public.products
FOR EACH ROW EXECUTE FUNCTION public.products_sync_codes();

UPDATE public.products
SET barcode = sku
WHERE sku IS NOT NULL AND barcode IS DISTINCT FROM sku;

UPDATE public.products
SET sku = barcode
WHERE sku IS NULL AND barcode IS NOT NULL;

-- >>> FILE: drizzle/migrations/0092_pos_invoice_edit_keeps_number.sql <<<
CREATE OR REPLACE FUNCTION public.pos_save_doc_v3(_p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  IF source_doc.status NOT IN ('draft','completed') THEN RAISE EXCEPTION 'Estimate already converted or cancelled'; END IF;
  IF dtype NOT IN ('quotation','sale') THEN RAISE EXCEPTION 'Estimate can only be saved or converted to invoice'; END IF;
  _p := jsonb_set(_p,'{doc_number}',to_jsonb(CASE WHEN dtype = 'sale' THEN regexp_replace(source_doc.doc_number, '^QT', 'INV') ELSE source_doc.doc_number END));
  IF dtype = 'sale' THEN RETURN public.pos_save_sale(_p); END IF;
  IF total < 0 THEN RAISE EXCEPTION 'Invalid total'; END IF;
  IF customer IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers WHERE id = customer AND workspace_id = ws) THEN RAISE EXCEPTION 'Customer not found'; END IF;
  IF customer IS NULL AND phone IS NOT NULL AND length(phone) >= 10 THEN customer := public.pos_find_customer(ws,phone); END IF;
  UPDATE public.pos_sales SET
    customer_id = customer, customer_name = coalesce(nullif(_p->>'customer_name',''),'Walk-in'), customer_phone = phone,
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
REVOKE ALL ON FUNCTION public.pos_save_doc_v3(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_doc_v3(jsonb) TO authenticated;
COMMENT ON FUNCTION public.pos_save_doc_v3(jsonb) IS 'POS save: estimate edits retain their number; invoice conversion replaces QT with INV only; invoice/return edits keep their number (old record cancelled and tagged "(old N)", shipments relinked); v2 remains for existing callers.';

-- >>> FILE: drizzle/migrations/0093_stock_transfer_orders.sql <<<
-- see file
SELECT 1;

-- >>> FILE: drizzle/migrations/0094_stock_transfer_orders_setup.sql <<<
CREATE TABLE public.pos_transfer_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  root_id uuid NOT NULL,
  ref_no text NOT NULL,
  workspace_id uuid NOT NULL,
  to_store_id uuid NOT NULL REFERENCES public.pos_stores(id),
  from_workspace uuid NOT NULL,
  from_store_id uuid NOT NULL REFERENCES public.pos_stores(id),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','completed','cancelled','rejected')),
  items jsonb NOT NULL,
  note text,
  requested_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid,
  closed_at timestamptz,
  close_note text,
  movement_ref uuid,
  UNIQUE (root_id, ref_no)
);
COMMENT ON TABLE public.pos_transfer_orders IS 'Stock transfer orders. workspace_id = receiving firm (raised the order), from_workspace = sending firm. Accessed only through pos_*_transfer_order functions.';
CREATE INDEX pos_transfer_orders_ws_idx ON public.pos_transfer_orders(workspace_id, created_at DESC);
CREATE INDEX pos_transfer_orders_from_idx ON public.pos_transfer_orders(from_workspace, status, created_at DESC);

GRANT ALL ON public.pos_transfer_orders TO service_role;
REVOKE ALL ON public.pos_transfer_orders FROM anon, authenticated;
ALTER TABLE public.pos_transfer_orders ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER zz_sub_guard BEFORE INSERT OR UPDATE OR DELETE ON public.pos_transfer_orders FOR EACH ROW EXECUTE FUNCTION public.sub_guard();

CREATE OR REPLACE FUNCTION public.pos_firm_group(_ws uuid)
RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT public.firm_root(_ws)
  UNION
  SELECT f.id FROM public.pos_firms f WHERE f.root_id = public.firm_root(_ws)
$$;
REVOKE ALL ON FUNCTION public.pos_firm_group(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_firm_name(_ws uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT coalesce((SELECT name FROM public.pos_firms WHERE id = _ws), nullif((SELECT business_name FROM public.workspace_settings WHERE workspace_id = _ws), ''), 'Main firm')
$$;
REVOKE ALL ON FUNCTION public.pos_firm_name(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_norm_sto_ref(_ref text)
RETURNS text
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE v text := upper(regexp_replace(coalesce(_ref, ''), '\s', '', 'g'));
BEGIN
  IF v ~ '^(STO-?)?[0-9]{1,12}$' THEN
    RETURN 'STO-' || lpad((regexp_replace(v, '[^0-9]', '', 'g')::bigint)::text, 5, '0');
  END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.pos_transfer_order_targets()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'firmId', g.id, 'firmName', public.pos_firm_name(g.id), 'current', g.id = ws,
      'stores', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'kind', s.kind) ORDER BY s.is_default DESC, s.name), '[]'::jsonb)
                 FROM public.pos_stores s WHERE s.workspace_id = g.id AND s.is_active))
      ORDER BY (g.id = ws) DESC, public.pos_firm_name(g.id))
    FROM public.pos_firm_group(ws) g), '[]'::jsonb);
END $$;
GRANT EXECUTE ON FUNCTION public.pos_transfer_order_targets() TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_create_transfer_order(_p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE uid uuid := auth.uid(); ws uuid := public.current_workspace(); r uuid;
  tst record; fst record; it jsonb; pid uuid; q numeric; p record; lines jsonb := '[]'::jsonb; seen uuid[] := '{}'; n bigint; ref text; oid uuid;
BEGIN
  IF uid IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  r := public.firm_root(ws);
  SELECT id, name INTO tst FROM public.pos_stores WHERE id = (_p->>'to_store')::uuid AND workspace_id = ws AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receiving store not found'; END IF;
  SELECT id, name, workspace_id INTO fst FROM public.pos_stores
   WHERE id = (_p->>'from_store')::uuid AND is_active AND workspace_id IN (SELECT g.id FROM public.pos_firm_group(ws) g);
  IF NOT FOUND THEN RAISE EXCEPTION 'Sending store not found'; END IF;
  IF fst.id = tst.id THEN RAISE EXCEPTION 'From aur To store alag hon'; END IF;
  IF jsonb_typeof(_p->'items') <> 'array' OR jsonb_array_length(_p->'items') = 0 THEN RAISE EXCEPTION 'Items add karein'; END IF;
  IF jsonb_array_length(_p->'items') > 500 THEN RAISE EXCEPTION 'Zyada se zyada 500 items'; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(_p->'items') LOOP
    pid := (it->>'product_id')::uuid; q := (it->>'qty')::numeric;
    IF q IS NULL OR q <= 0 OR q > 10000000 THEN RAISE EXCEPTION 'qty ghalat'; END IF;
    IF pid = ANY(seen) THEN RAISE EXCEPTION 'Aik item do dafa add hai'; END IF;
    SELECT id, name, normalized_name, unit INTO p FROM public.products WHERE id = pid AND workspace_id = ws AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'product not found'; END IF;
    seen := seen || pid;
    lines := lines || jsonb_build_array(jsonb_build_object('line', jsonb_array_length(lines) + 1, 'product_id', p.id, 'name', p.name,
      'normalized_name', p.normalized_name, 'unit', p.unit, 'qty', q, 'sent_qty', 0));
  END LOOP;
  PERFORM pg_advisory_xact_lock(hashtext('pos_sto:' || r::text));
  SELECT coalesce(max(nullif(regexp_replace(ref_no, '[^0-9]', '', 'g'), '')::bigint), 0) + 1 INTO n
    FROM public.pos_transfer_orders WHERE root_id = r;
  ref := 'STO-' || lpad(n::text, 5, '0');
  INSERT INTO public.pos_transfer_orders(root_id, ref_no, workspace_id, to_store_id, from_workspace, from_store_id, items, note, requested_by)
  VALUES (r, ref, ws, tst.id, fst.workspace_id, fst.id, lines, nullif(left(trim(coalesce(_p->>'note', '')), 200), ''), uid)
  RETURNING id INTO oid;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'transfer_order_create', 'stock', oid, jsonb_build_object('ref', ref, 'from', fst.name, 'to', tst.name, 'items', jsonb_array_length(lines)), uid);
  RETURN jsonb_build_object('id', oid, 'refNo', ref);
END $$;
GRANT EXECUTE ON FUNCTION public.pos_create_transfer_order(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_list_transfer_orders()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  RETURN jsonb_build_object(
    'requests', (SELECT coalesce(jsonb_agg(x.j ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT o.created_at, jsonb_build_object('id', o.id, 'refNo', o.ref_no, 'status', o.status, 'createdAt', o.created_at, 'closedAt', o.closed_at,
        'fromFirm', public.pos_firm_name(o.from_workspace), 'fromStore', fs.name, 'toStore', ts.name, 'otherFirm', o.from_workspace <> ws,
        'note', o.note, 'closeNote', o.close_note, 'items', o.items) AS j
      FROM public.pos_transfer_orders o JOIN public.pos_stores fs ON fs.id = o.from_store_id JOIN public.pos_stores ts ON ts.id = o.to_store_id
      WHERE o.workspace_id = ws ORDER BY o.created_at DESC LIMIT 100) x),
    'incoming', (SELECT coalesce(jsonb_agg(x.j ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT o.created_at, jsonb_build_object('id', o.id, 'refNo', CASE WHEN o.status = 'open' THEN NULL ELSE o.ref_no END, 'status', o.status,
        'createdAt', o.created_at, 'closedAt', o.closed_at, 'toFirm', public.pos_firm_name(o.workspace_id), 'toStore', ts.name, 'fromStore', fs.name,
        'otherFirm', o.workspace_id <> ws, 'itemCount', jsonb_array_length(o.items)) AS j
      FROM public.pos_transfer_orders o JOIN public.pos_stores fs ON fs.id = o.from_store_id JOIN public.pos_stores ts ON ts.id = o.to_store_id
      WHERE o.from_workspace = ws ORDER BY (o.status = 'open') DESC, o.created_at DESC LIMIT 100) x));
END $$;
GRANT EXECUTE ON FUNCTION public.pos_list_transfer_orders() TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_open_transfer_order(_ref text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE ws uuid := public.current_workspace(); o record; fs text; ts text; lines jsonb := '[]'::jsonb; ln jsonb; spid uuid; have numeric;
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  SELECT * INTO o FROM public.pos_transfer_orders WHERE root_id = public.firm_root(ws) AND ref_no = public.pos_norm_sto_ref(_ref) AND from_workspace = ws;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer order nahi mila. Reference number check karein.'; END IF;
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
END $$;
GRANT EXECUTE ON FUNCTION public.pos_open_transfer_order(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_fulfil_transfer_order(_ref text, _items jsonb, _note text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE uid uuid := auth.uid(); ws uuid := public.current_workspace(); o record; fs text; ts text; ln jsonb; lines jsonb := '[]'::jsonb;
  q numeric; spid uuid; dpid uuid; have numeric; nm text; mref uuid := gen_random_uuid(); n int := 0; cross_firm boolean;
BEGIN
  IF uid IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  IF coalesce(trim(_ref), '') = '' THEN RAISE EXCEPTION 'Transfer order ka reference number darj karein'; END IF;
  SELECT * INTO o FROM public.pos_transfer_orders WHERE root_id = public.firm_root(ws) AND ref_no = public.pos_norm_sto_ref(_ref) AND from_workspace = ws FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer order nahi mila. Reference number check karein.'; END IF;
  IF o.status <> 'open' THEN RAISE EXCEPTION 'Ye transfer order pehle hi band ho chuka hai (%)', o.status; END IF;
  SELECT name INTO fs FROM public.pos_stores WHERE id = o.from_store_id AND is_active;
  SELECT name INTO ts FROM public.pos_stores WHERE id = o.to_store_id AND is_active;
  IF fs IS NULL OR ts IS NULL THEN RAISE EXCEPTION 'Store not found'; END IF;
  IF jsonb_typeof(_items) <> 'array' THEN RAISE EXCEPTION 'Items ghalat'; END IF;
  cross_firm := o.workspace_id <> o.from_workspace;
  FOR ln IN SELECT * FROM jsonb_array_elements(o.items) LOOP
    SELECT (x->>'qty')::numeric INTO q FROM jsonb_array_elements(_items) x WHERE (x->>'line')::int = (ln->>'line')::int LIMIT 1;
    q := coalesce(q, 0);
    nm := ln->>'name';
    IF q < 0 THEN RAISE EXCEPTION 'qty ghalat: %', nm; END IF;
    IF q > (ln->>'qty')::numeric THEN RAISE EXCEPTION 'Order se zyada nahi bhej sakte: %', nm; END IF;
    IF q > 0 THEN
      dpid := (ln->>'product_id')::uuid;
      IF NOT cross_firm THEN spid := dpid;
      ELSE
        spid := NULL;
        SELECT id INTO spid FROM public.products WHERE workspace_id = ws AND normalized_name = ln->>'normalized_name' AND is_active ORDER BY (scope = 'pos') DESC, created_at LIMIT 1;
        IF spid IS NULL THEN RAISE EXCEPTION 'Item is firm mein nahi mila: %', nm; END IF;
      END IF;
      have := NULL;
      SELECT qty INTO have FROM public.pos_store_stock WHERE store_id = o.from_store_id AND product_id = spid FOR UPDATE;
      IF coalesce(have, 0) < q THEN RAISE EXCEPTION 'Stock kam hai: %', nm; END IF;
      UPDATE public.pos_store_stock SET qty = qty - q WHERE store_id = o.from_store_id AND product_id = spid;
      INSERT INTO public.pos_store_stock(workspace_id, store_id, product_id, qty) VALUES (o.workspace_id, o.to_store_id, dpid, q)
      ON CONFLICT (store_id, product_id) DO UPDATE SET qty = pos_store_stock.qty + EXCLUDED.qty;
      IF cross_firm THEN
        UPDATE public.products SET stock = stock - q, updated_at = now() WHERE id = spid;
        UPDATE public.products SET stock = stock + q, updated_at = now() WHERE id = dpid AND workspace_id = o.workspace_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Item receiving firm mein nahi mila: %', nm; END IF;
      END IF;
      INSERT INTO public.stock_movements(workspace_id, product_id, kind, qty, ref_id, note, created_by, store_id) VALUES
        (ws, spid, 'transfer_out', -q, mref, left(o.ref_no || ' → ' || ts || CASE WHEN cross_firm THEN ' (' || public.pos_firm_name(o.workspace_id) || ')' ELSE '' END, 300), uid, o.from_store_id),
        (o.workspace_id, dpid, 'transfer_in', q, mref, left(o.ref_no || ' ← ' || fs || CASE WHEN cross_firm THEN ' (' || public.pos_firm_name(ws) || ')' ELSE '' END, 300), uid, o.to_store_id);
      n := n + 1;
    END IF;
    lines := lines || jsonb_build_array(jsonb_set(ln, '{sent_qty}', to_jsonb(q)));
  END LOOP;
  IF n = 0 THEN RAISE EXCEPTION 'Kam az kam aik item ki qty darj karein'; END IF;
  UPDATE public.pos_transfer_orders SET status = 'completed', items = lines, closed_by = uid, closed_at = now(),
    close_note = nullif(left(trim(coalesce(_note, '')), 200), ''), movement_ref = mref WHERE id = o.id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES
    (ws, 'transfer_order_send', 'stock', o.id, jsonb_build_object('ref', o.ref_no, 'from', fs, 'to', ts, 'items', n), uid);
  IF cross_firm THEN
    INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES
      (o.workspace_id, 'transfer_order_receive', 'stock', o.id, jsonb_build_object('ref', o.ref_no, 'from', fs, 'to', ts, 'items', n), uid);
  END IF;
  RETURN jsonb_build_object('refNo', o.ref_no, 'count', n);
END $$;
GRANT EXECUTE ON FUNCTION public.pos_fulfil_transfer_order(text, jsonb, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_close_transfer_order(_id uuid, _ref text, _reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE uid uuid := auth.uid(); ws uuid := public.current_workspace(); o record; st text;
BEGIN
  IF uid IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  SELECT * INTO o FROM public.pos_transfer_orders WHERE id = _id AND root_id = public.firm_root(ws) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer order nahi mila'; END IF;
  IF coalesce(trim(_ref), '') <> '' AND o.from_workspace = ws AND o.ref_no = public.pos_norm_sto_ref(_ref) THEN st := 'rejected';
  ELSIF o.workspace_id = ws THEN st := 'cancelled';
  ELSE RAISE EXCEPTION 'Transfer order nahi mila'; END IF;
  IF o.status <> 'open' THEN RAISE EXCEPTION 'Sirf open transfer order band ho sakta hai'; END IF;
  UPDATE public.pos_transfer_orders SET status = st, closed_by = uid, closed_at = now(), close_note = nullif(left(trim(coalesce(_reason, '')), 200), '') WHERE id = o.id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'transfer_order_' || st, 'stock', o.id, jsonb_build_object('ref', o.ref_no, 'reason', _reason), uid);
END $$;
GRANT EXECUTE ON FUNCTION public.pos_close_transfer_order(uuid, text, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.pos_transfer_stock(uuid, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_transfer_firm_stock(uuid, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION public.pos_transfer_stock(uuid, uuid, jsonb, text) IS 'DEPRECATED: stock transfers now require a transfer order (pos_fulfil_transfer_order).';
COMMENT ON FUNCTION public.pos_transfer_firm_stock(uuid, uuid, jsonb, text) IS 'DEPRECATED: stock transfers now require a transfer order (pos_fulfil_transfer_order).';

-- >>> FILE: drizzle/migrations/0095_shared_docs_upload_policy.sql <<<
-- WhatsApp PDF links: signed-in active POS users (not the shared demo login) may upload new PDFs only.
-- Nobody can list, read, overwrite or delete through the API; links are served by the app's /d/<id> route.
CREATE POLICY "POS users upload shared PDFs"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'shared-docs'
  AND name ~ '^[A-Za-z0-9_-]{22,40}\.pdf$'
  AND public.is_active_team_member(auth.uid())
  AND coalesce(auth.jwt() ->> 'email', '') <> 'demo@hbpos.demo'
);

-- >>> FILE: drizzle/migrations/0096_pos_member_store_access.sql <<<
ALTER TABLE public.pos_member_roles ADD COLUMN IF NOT EXISTS store_ids uuid[];
ALTER TABLE public.pos_member_roles ADD COLUMN IF NOT EXISTS default_store_id uuid REFERENCES public.pos_stores(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.pos_member_roles.store_ids IS 'Stores this user may work in; NULL = all stores (including new ones). Admins always have all.';
COMMENT ON COLUMN public.pos_member_roles.default_store_id IS 'Store selected for this user when the POS opens.';

CREATE OR REPLACE FUNCTION public.pos_store_allowed(_store uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.has_role(auth.uid(), 'admin') OR coalesce((
    SELECT m.store_ids IS NULL OR _store = ANY(m.store_ids)
    FROM public.pos_member_roles m WHERE m.user_id = auth.uid() AND m.workspace_id = public.current_workspace()), true)
$$;

CREATE OR REPLACE FUNCTION public.pos_user_default_store(_ws uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE m record; sid uuid;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    SELECT store_ids, default_store_id INTO m FROM public.pos_member_roles WHERE user_id = auth.uid() AND workspace_id = _ws;
    IF FOUND THEN
      IF m.default_store_id IS NOT NULL AND (m.store_ids IS NULL OR m.default_store_id = ANY(m.store_ids)) THEN
        SELECT id INTO sid FROM public.pos_stores WHERE id = m.default_store_id AND workspace_id = _ws AND is_active;
        IF sid IS NOT NULL THEN RETURN sid; END IF;
      END IF;
      IF m.store_ids IS NOT NULL THEN
        SELECT id INTO sid FROM public.pos_stores WHERE workspace_id = _ws AND is_active AND id = ANY(m.store_ids)
          ORDER BY is_default DESC, name LIMIT 1;
        IF sid IS NOT NULL THEN RETURN sid; END IF;
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.pos_request_store(_ws uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE h text; sid uuid;
BEGIN
  BEGIN h := current_setting('request.headers', true)::json->>'x-pos-store'; EXCEPTION WHEN others THEN h := NULL; END;
  IF h ~ '^[0-9a-fA-F-]{36}$' THEN
    SELECT id INTO sid FROM pos_stores WHERE id = h::uuid AND workspace_id = _ws AND is_active;
  END IF;
  IF sid IS NOT NULL AND public.pos_store_allowed(sid) THEN RETURN sid; END IF;
  RETURN coalesce(public.pos_user_default_store(_ws), public.pos_default_store(_ws));
END $function$;

CREATE OR REPLACE FUNCTION public.pos_list_stores()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); m record; adm boolean := public.has_role(auth.uid(), 'admin');
BEGIN
  IF ws IS NULL OR NOT public.pos_can('view_pos') THEN RAISE EXCEPTION 'No access'; END IF;
  PERFORM public.pos_default_store(ws);
  SELECT store_ids, default_store_id INTO m FROM pos_member_roles WHERE user_id = auth.uid() AND workspace_id = ws;
  RETURN jsonb_build_object(
    'stores', (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'kind',kind,'isDefault',is_default,'isActive',is_active) ORDER BY is_default DESC, name), '[]')
               FROM pos_stores WHERE workspace_id = ws AND public.pos_store_allowed(id)),
    'restricted', (NOT adm AND m.store_ids IS NOT NULL) IS TRUE,
    'myDefault', CASE WHEN adm OR m.default_store_id IS NULL THEN NULL ELSE public.pos_user_default_store(ws) END,
    'commonProducts', coalesce((SELECT config->'inventory'->>'commonProducts' FROM pos_settings WHERE workspace_id = ws), 'true') <> 'false');
END $function$;

CREATE OR REPLACE FUNCTION public.pos_set_member_stores(_user uuid, _stores uuid[], _default uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); clean uuid[];
BEGIN
  IF NOT public.pos_can('manage_users') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND workspace_id = ws) THEN RAISE EXCEPTION 'user not in workspace'; END IF;
  IF public.has_role(_user, 'admin') THEN RAISE EXCEPTION 'Admin ke paas hamesha sab stores hain'; END IF;
  IF _stores IS NOT NULL THEN
    SELECT coalesce(array_agg(DISTINCT s.id), '{}') INTO clean FROM public.pos_stores s WHERE s.workspace_id = ws AND s.id = ANY(_stores);
    IF cardinality(clean) = 0 THEN RAISE EXCEPTION 'Kam az kam aik store on rakhein'; END IF;
  END IF;
  IF _default IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.pos_stores WHERE id = _default AND workspace_id = ws AND is_active) THEN RAISE EXCEPTION 'Default store nahi mila'; END IF;
    IF clean IS NOT NULL AND NOT (_default = ANY(clean)) THEN RAISE EXCEPTION 'Default store ki access on honi chahiye'; END IF;
  END IF;
  INSERT INTO public.pos_member_roles(workspace_id, user_id, role, store_ids, default_store_id) VALUES (ws, _user, 'manager', clean, _default)
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET store_ids = EXCLUDED.store_ids, default_store_id = EXCLUDED.default_store_id, updated_at = now();
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'set_stores', 'pos_member', _user, jsonb_build_object('stores', clean, 'default', _default), auth.uid());
END $function$;

REVOKE ALL ON FUNCTION public.pos_store_allowed(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pos_user_default_store(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pos_set_member_stores(uuid, uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_store_allowed(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_user_default_store(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_set_member_stores(uuid, uuid[], uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pos_create_transfer_order(_p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE uid uuid := auth.uid(); ws uuid := public.current_workspace(); r uuid;
  tst record; fst record; it jsonb; pid uuid; q numeric; p record; lines jsonb := '[]'::jsonb; seen uuid[] := '{}'; n bigint; ref text; oid uuid;
BEGIN
  IF uid IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  r := public.firm_root(ws);
  SELECT id, name INTO tst FROM public.pos_stores WHERE id = (_p->>'to_store')::uuid AND workspace_id = ws AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receiving store not found'; END IF;
  IF NOT public.pos_store_allowed(tst.id) THEN RAISE EXCEPTION 'Is store ki access aap ke paas nahi'; END IF;
  SELECT id, name, workspace_id INTO fst FROM public.pos_stores
   WHERE id = (_p->>'from_store')::uuid AND is_active AND workspace_id IN (SELECT g.id FROM public.pos_firm_group(ws) g);
  IF NOT FOUND THEN RAISE EXCEPTION 'Sending store not found'; END IF;
  IF fst.id = tst.id THEN RAISE EXCEPTION 'From aur To store alag hon'; END IF;
  IF jsonb_typeof(_p->'items') <> 'array' OR jsonb_array_length(_p->'items') = 0 THEN RAISE EXCEPTION 'Items add karein'; END IF;
  IF jsonb_array_length(_p->'items') > 500 THEN RAISE EXCEPTION 'Zyada se zyada 500 items'; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(_p->'items') LOOP
    pid := (it->>'product_id')::uuid; q := (it->>'qty')::numeric;
    IF q IS NULL OR q <= 0 OR q > 10000000 THEN RAISE EXCEPTION 'qty ghalat'; END IF;
    IF pid = ANY(seen) THEN RAISE EXCEPTION 'Aik item do dafa add hai'; END IF;
    SELECT id, name, normalized_name, unit INTO p FROM public.products WHERE id = pid AND workspace_id = ws AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'product not found'; END IF;
    seen := seen || pid;
    lines := lines || jsonb_build_array(jsonb_build_object('line', jsonb_array_length(lines) + 1, 'product_id', p.id, 'name', p.name,
      'normalized_name', p.normalized_name, 'unit', p.unit, 'qty', q, 'sent_qty', 0));
  END LOOP;
  PERFORM pg_advisory_xact_lock(hashtext('pos_sto:' || r::text));
  SELECT coalesce(max(nullif(regexp_replace(ref_no, '[^0-9]', '', 'g'), '')::bigint), 0) + 1 INTO n
    FROM public.pos_transfer_orders WHERE root_id = r;
  ref := 'STO-' || lpad(n::text, 5, '0');
  INSERT INTO public.pos_transfer_orders(root_id, ref_no, workspace_id, to_store_id, from_workspace, from_store_id, items, note, requested_by)
  VALUES (r, ref, ws, tst.id, fst.workspace_id, fst.id, lines, nullif(left(trim(coalesce(_p->>'note', '')), 200), ''), uid)
  RETURNING id INTO oid;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'transfer_order_create', 'stock', oid, jsonb_build_object('ref', ref, 'from', fst.name, 'to', tst.name, 'items', jsonb_array_length(lines)), uid);
  RETURN jsonb_build_object('id', oid, 'refNo', ref);
END $function$;

CREATE OR REPLACE FUNCTION public.pos_fulfil_transfer_order(_ref text, _items jsonb, _note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE uid uuid := auth.uid(); ws uuid := public.current_workspace(); o record; fs text; ts text; ln jsonb; lines jsonb := '[]'::jsonb;
  q numeric; spid uuid; dpid uuid; have numeric; nm text; mref uuid := gen_random_uuid(); n int := 0; cross_firm boolean;
BEGIN
  IF uid IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  IF coalesce(trim(_ref), '') = '' THEN RAISE EXCEPTION 'Transfer order ka reference number darj karein'; END IF;
  SELECT * INTO o FROM public.pos_transfer_orders WHERE root_id = public.firm_root(ws) AND ref_no = public.pos_norm_sto_ref(_ref) AND from_workspace = ws FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer order nahi mila. Reference number check karein.'; END IF;
  IF o.status <> 'open' THEN RAISE EXCEPTION 'Ye transfer order pehle hi band ho chuka hai (%)', o.status; END IF;
  SELECT name INTO fs FROM public.pos_stores WHERE id = o.from_store_id AND is_active;
  SELECT name INTO ts FROM public.pos_stores WHERE id = o.to_store_id AND is_active;
  IF fs IS NULL OR ts IS NULL THEN RAISE EXCEPTION 'Store not found'; END IF;
  IF NOT public.pos_store_allowed(o.from_store_id) THEN RAISE EXCEPTION 'Is store ki access aap ke paas nahi'; END IF;
  IF jsonb_typeof(_items) <> 'array' THEN RAISE EXCEPTION 'Items ghalat'; END IF;
  cross_firm := o.workspace_id <> o.from_workspace;
  FOR ln IN SELECT * FROM jsonb_array_elements(o.items) LOOP
    SELECT (x->>'qty')::numeric INTO q FROM jsonb_array_elements(_items) x WHERE (x->>'line')::int = (ln->>'line')::int LIMIT 1;
    q := coalesce(q, 0);
    nm := ln->>'name';
    IF q < 0 THEN RAISE EXCEPTION 'qty ghalat: %', nm; END IF;
    IF q > (ln->>'qty')::numeric THEN RAISE EXCEPTION 'Order se zyada nahi bhej sakte: %', nm; END IF;
    IF q > 0 THEN
      dpid := (ln->>'product_id')::uuid;
      IF NOT cross_firm THEN spid := dpid;
      ELSE
        spid := NULL;
        SELECT id INTO spid FROM public.products WHERE workspace_id = ws AND normalized_name = ln->>'normalized_name' AND is_active ORDER BY (scope = 'pos') DESC, created_at LIMIT 1;
        IF spid IS NULL THEN RAISE EXCEPTION 'Item is firm mein nahi mila: %', nm; END IF;
      END IF;
      have := NULL;
      SELECT qty INTO have FROM public.pos_store_stock WHERE store_id = o.from_store_id AND product_id = spid FOR UPDATE;
      IF coalesce(have, 0) < q THEN RAISE EXCEPTION 'Stock kam hai: %', nm; END IF;
      UPDATE public.pos_store_stock SET qty = qty - q WHERE store_id = o.from_store_id AND product_id = spid;
      INSERT INTO public.pos_store_stock(workspace_id, store_id, product_id, qty) VALUES (o.workspace_id, o.to_store_id, dpid, q)
      ON CONFLICT (store_id, product_id) DO UPDATE SET qty = pos_store_stock.qty + EXCLUDED.qty;
      IF cross_firm THEN
        UPDATE public.products SET stock = stock - q, updated_at = now() WHERE id = spid;
        UPDATE public.products SET stock = stock + q, updated_at = now() WHERE id = dpid AND workspace_id = o.workspace_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Item receiving firm mein nahi mila: %', nm; END IF;
      END IF;
      INSERT INTO public.stock_movements(workspace_id, product_id, kind, qty, ref_id, note, created_by, store_id) VALUES
        (ws, spid, 'transfer_out', -q, mref, left(o.ref_no || ' → ' || ts || CASE WHEN cross_firm THEN ' (' || public.pos_firm_name(o.workspace_id) || ')' ELSE '' END, 300), uid, o.from_store_id),
        (o.workspace_id, dpid, 'transfer_in', q, mref, left(o.ref_no || ' ← ' || fs || CASE WHEN cross_firm THEN ' (' || public.pos_firm_name(ws) || ')' ELSE '' END, 300), uid, o.to_store_id);
      n := n + 1;
    END IF;
    lines := lines || jsonb_build_array(jsonb_set(ln, '{sent_qty}', to_jsonb(q)));
  END LOOP;
  IF n = 0 THEN RAISE EXCEPTION 'Kam az kam aik item ki qty darj karein'; END IF;
  UPDATE public.pos_transfer_orders SET status = 'completed', items = lines, closed_by = uid, closed_at = now(),
    close_note = nullif(left(trim(coalesce(_note, '')), 200), ''), movement_ref = mref WHERE id = o.id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES
    (ws, 'transfer_order_send', 'stock', o.id, jsonb_build_object('ref', o.ref_no, 'from', fs, 'to', ts, 'items', n), uid);
  IF cross_firm THEN
    INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES
      (o.workspace_id, 'transfer_order_receive', 'stock', o.id, jsonb_build_object('ref', o.ref_no, 'from', fs, 'to', ts, 'items', n), uid);
  END IF;
  RETURN jsonb_build_object('refNo', o.ref_no, 'count', n);
END $function$;

-- >>> FILE: drizzle/migrations/0097_lock_demo_reset_to_backend.sql <<<
-- The daily demo reset runs from the scheduler only; app users and visitors must not trigger it.
REVOKE EXECUTE ON FUNCTION public.pos_reset_demo_workspace() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_reset_demo_workspace() TO service_role;

-- >>> FILE: drizzle/migrations/0098_reopen_estimate_after_invoice_cancel.sql <<<
-- An estimate whose converted invoice was later cancelled can be converted again:
-- the cancelled invoice keeps its history under an "(old N)" number and the estimate reopens.
DO $mig$
DECLARE d text; old_line text := $o$  IF source_doc.status NOT IN ('draft','completed') THEN RAISE EXCEPTION 'Estimate already converted or cancelled'; END IF;$o$;
new_block text := $n$  IF source_doc.status = 'converted' AND dtype = 'sale' THEN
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
$n$;
BEGIN
  d := pg_get_functiondef('public.pos_save_doc_v3(jsonb)'::regprocedure);
  IF strpos(d, old_line) = 0 THEN RAISE EXCEPTION 'pos_save_doc_v3 guard not found'; END IF;
  d := replace(d, old_line, new_block || old_line);
  EXECUTE d;
END
$mig$;

-- >>> FILE: drizzle/migrations/0099_save_bill_customer_details.sql <<<
-- Bill / estimate save: copy the customer details typed on the bill (name, city, address,
-- courier service, goods adda) onto the customer record. Only non-empty values overwrite.
CREATE OR REPLACE FUNCTION public.pos_apply_bill_customer(_ws uuid, _cust uuid, _p jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_name text := left(nullif(trim(coalesce(_p->>'customer_name','')),''), 120);
  v_city text := left(nullif(trim(coalesce(nullif(_p->>'customer_city',''), _p->'ui'->>'customerCityArea', '')),''), 120);
  v_addr text := left(nullif(trim(coalesce(nullif(_p->>'customer_address',''), _p->'ui'->>'customerAddress', '')),''), 500);
  v_courier text := left(nullif(trim(coalesce(nullif(_p->>'courier_service_name',''), _p->'ui'->>'courierServiceName', '')),''), 120);
  v_adda text := left(nullif(trim(coalesce(nullif(_p->>'goods_adda_name',''), _p->'ui'->>'goodsAddaName', '')),''), 120);
BEGIN
  IF _cust IS NULL OR _ws IS NULL THEN RETURN; END IF;
  IF v_name = 'Walk-in' THEN v_name := NULL; END IF;
  IF v_name IS NULL AND v_city IS NULL AND v_addr IS NULL AND v_courier IS NULL AND v_adda IS NULL THEN RETURN; END IF;
  UPDATE public.customers SET
    name = coalesce(v_name, name),
    city = coalesce(v_city, city),
    address = coalesce(v_addr, address),
    courier_service_name = coalesce(v_courier, courier_service_name),
    goods_adda_name = coalesce(v_adda, goods_adda_name)
  WHERE id = _cust AND workspace_id = _ws
    AND (name IS DISTINCT FROM coalesce(v_name, name)
      OR city IS DISTINCT FROM coalesce(v_city, city)
      OR address IS DISTINCT FROM coalesce(v_addr, address)
      OR courier_service_name IS DISTINCT FROM coalesce(v_courier, courier_service_name)
      OR goods_adda_name IS DISTINCT FROM coalesce(v_adda, goods_adda_name));
END;
$function$;
REVOKE ALL ON FUNCTION public.pos_apply_bill_customer(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- Hook the helper into the existing save functions (patch the live bodies in place).
DO $mig$
DECLARE
  d text;
  a1 text := E'  IF cust IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers x WHERE x.id = cust AND x.workspace_id = ws) THEN\n    RAISE EXCEPTION ''Customer not found'';\n  END IF;\n';
  a2 text := E'  IF customer IS NULL AND phone IS NOT NULL AND length(phone) >= 10 THEN customer := public.pos_find_customer(ws,phone); END IF;\n';
BEGIN
  d := pg_get_functiondef('public.pos_save_sale(jsonb)'::regprocedure);
  IF position('pos_apply_bill_customer' in d) = 0 THEN
    IF position(a1 in d) = 0 THEN RAISE EXCEPTION 'pos_save_sale anchor not found'; END IF;
    d := replace(d, a1, a1 || E'  IF cust IS NOT NULL AND dtype IN (''sale'',''quotation'') THEN\n    PERFORM public.pos_apply_bill_customer(ws, cust, _p);\n  END IF;\n');
    EXECUTE d;
  END IF;

  d := pg_get_functiondef('public.pos_save_doc_v3(jsonb)'::regprocedure);
  IF position('pos_apply_bill_customer' in d) = 0 THEN
    IF position(a2 in d) = 0 THEN RAISE EXCEPTION 'pos_save_doc_v3 anchor not found'; END IF;
    d := replace(d, a2, E'  IF customer IS NULL AND phone IS NOT NULL AND length(phone) >= 10 THEN\n    customer := public.pos_find_customer(ws,phone);\n    IF customer IS NULL THEN\n      INSERT INTO public.customers(phone, name, workspace_id, created_by)\n      VALUES (phone, nullif(trim(coalesce(_p->>''customer_name'','''')),''''), ws, uid)\n      ON CONFLICT (workspace_id, phone) DO UPDATE SET updated_at = now()\n      RETURNING id INTO customer;\n    END IF;\n  END IF;\n  IF customer IS NOT NULL THEN PERFORM public.pos_apply_bill_customer(ws, customer, _p); END IF;\n');
    EXECUTE d;
  END IF;
END
$mig$;

-- >>> FILE: drizzle/migrations/0100_fix_estimate_phone_ambiguous.sql <<<
DO $mig$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('public.pos_save_doc_v3(jsonb)'::regprocedure) INTO d;
  IF position('#variable_conflict' in d) = 0 THEN
    d := replace(d, 'AS $function$' || chr(10) || 'DECLARE', 'AS $function$' || chr(10) || '#variable_conflict use_column' || chr(10) || 'DECLARE');
    d := replace(d, 'VALUES (phone, nullif(trim(coalesce(_p->>''customer_name'','''')),''''), ws, uid)', 'VALUES (pos_save_doc_v3.phone, nullif(trim(coalesce(_p->>''customer_name'','''')),''''), ws, uid)');
    d := replace(d, 'customer_phone = phone,', 'customer_phone = pos_save_doc_v3.phone,');
    d := replace(d, 'IF customer IS NULL AND phone IS NOT NULL AND length(phone) >= 10 THEN', 'IF customer IS NULL AND pos_save_doc_v3.phone IS NOT NULL AND length(pos_save_doc_v3.phone) >= 10 THEN');
    d := replace(d, 'customer := public.pos_find_customer(ws,phone);', 'customer := public.pos_find_customer(ws,pos_save_doc_v3.phone);');
    EXECUTE d;
  END IF;
END $mig$;

-- >>> FILE: drizzle/migrations/0101_fix_save_doc_phone_label.sql <<<
DO $mig$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('public.pos_save_doc_v3(jsonb)'::regprocedure) INTO d;
  IF position('pos_save_doc_v3.phone' in d) > 0 THEN
    IF position('<<save_doc>>' in d) = 0 THEN
      d := regexp_replace(d, '(#variable_conflict use_column\s*\n)DECLARE', '\1<<save_doc>>' || chr(10) || 'DECLARE');
    END IF;
    IF position('<<save_doc>>' in d) = 0 THEN
      RAISE EXCEPTION 'could not label pos_save_doc_v3 body';
    END IF;
    d := replace(d, 'pos_save_doc_v3.phone', 'save_doc.phone');
    EXECUTE d;
  END IF;
END $mig$;

-- >>> FILE: drizzle/migrations/0102_pos_manual_doc_numbering.sql <<<
CREATE TABLE IF NOT EXISTS public.pos_doc_counters (
  workspace_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sale','quotation','return','purchase','purchase_return','purchase_order')),
  next_no bigint NOT NULL CHECK (next_no BETWEEN 1 AND 9999999999),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (workspace_id, kind)
);
GRANT ALL ON public.pos_doc_counters TO service_role;
ALTER TABLE public.pos_doc_counters ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.pos_doc_counters IS 'Manual next serial number per POS document type; only read/written through pos_doc_number / pos_set_doc_counter.';

CREATE OR REPLACE FUNCTION public.pos_doc_prefix(_cfg jsonb, _kind text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE _kind
    WHEN 'sale' THEN public.pos_cfg_prefix(_cfg,'salePrefix','INV-')
    WHEN 'quotation' THEN public.pos_cfg_prefix(_cfg,'quotePrefix','QT-')
    WHEN 'return' THEN public.pos_cfg_prefix(_cfg,'returnPrefix','SR-')
    WHEN 'purchase' THEN public.pos_cfg_prefix(_cfg,'purchasePrefix','PUR-')
    WHEN 'purchase_return' THEN public.pos_cfg_prefix(_cfg,'purchaseReturnPrefix','PR-')
    ELSE public.pos_cfg_prefix(_cfg,'purchaseOrderPrefix','PO-') END
$$;

CREATE OR REPLACE FUNCTION public.pos_doc_number(_ws uuid, _kind text, _cfg jsonb, _auto text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n bigint; num text; dig int; pre text; taken boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pos_doc_counters WHERE workspace_id = _ws AND kind = _kind) THEN RETURN _auto; END IF;
  dig := least(greatest(coalesce(nullif(regexp_replace(coalesce(_cfg->'numbering'->>'digits',''),'[^0-9]','','g'),'')::int, 5), 1), 10);
  pre := public.pos_doc_prefix(coalesce(_cfg,'{}'::jsonb), _kind);
  LOOP
    UPDATE public.pos_doc_counters SET next_no = next_no + 1 WHERE workspace_id = _ws AND kind = _kind RETURNING next_no - 1 INTO n;
    num := pre || lpad(n::text, dig, '0');
    IF _kind IN ('sale','quotation','return') THEN
      taken := EXISTS (SELECT 1 FROM public.pos_sales WHERE workspace_id = _ws AND doc_type = _kind AND (doc_number = num OR doc_number LIKE num || ' (old %'));
    ELSE
      taken := EXISTS (SELECT 1 FROM public.purchases WHERE workspace_id = _ws
        AND doc_type = CASE _kind WHEN 'purchase' THEN 'purchase' WHEN 'purchase_return' THEN 'return' ELSE 'order' END
        AND (doc_number = num OR doc_number LIKE num || ' (old %'));
    END IF;
    EXIT WHEN NOT taken;
  END LOOP;
  RETURN num;
END $$;
REVOKE ALL ON FUNCTION public.pos_doc_number(uuid,text,jsonb,text), public.pos_doc_prefix(jsonb,text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_set_doc_counter(_kind text, _next bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF ws IS NULL OR NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Only Admin can change document numbering'; END IF;
  IF _kind NOT IN ('sale','quotation','return','purchase','purchase_return','purchase_order') THEN RAISE EXCEPTION 'Invalid document type'; END IF;
  IF _next IS NULL THEN
    DELETE FROM public.pos_doc_counters WHERE workspace_id = ws AND kind = _kind;
  ELSE
    IF _next < 1 OR _next > 9999999999 THEN RAISE EXCEPTION 'Next number must be between 1 and 9999999999'; END IF;
    INSERT INTO public.pos_doc_counters(workspace_id, kind, next_no, updated_by) VALUES (ws, _kind, _next, auth.uid())
    ON CONFLICT (workspace_id, kind) DO UPDATE SET next_no = excluded.next_no, updated_at = now(), updated_by = auth.uid();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pos_doc_counters_list()
RETURNS TABLE(kind text, next_no bigint, last_number text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT k.kind, c.next_no,
    CASE WHEN k.kind IN ('sale','quotation','return') THEN
      (SELECT s.doc_number FROM public.pos_sales s WHERE s.workspace_id = public.current_workspace() AND s.doc_type = k.kind AND s.doc_number NOT LIKE '% (old %' ORDER BY s.created_at DESC LIMIT 1)
    ELSE (SELECT p.doc_number FROM public.purchases p WHERE p.workspace_id = public.current_workspace()
      AND p.doc_type = CASE k.kind WHEN 'purchase' THEN 'purchase' WHEN 'purchase_return' THEN 'return' ELSE 'order' END
      AND p.doc_number NOT LIKE '% (old %' ORDER BY p.created_at DESC LIMIT 1) END
  FROM unnest(ARRAY['sale','quotation','return','purchase','purchase_return','purchase_order']) AS k(kind)
  LEFT JOIN public.pos_doc_counters c ON c.workspace_id = public.current_workspace() AND c.kind = k.kind
  WHERE public.is_active_team_member(auth.uid())
$$;
REVOKE ALL ON FUNCTION public.pos_set_doc_counter(text,bigint), public.pos_doc_counters_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_set_doc_counter(text,bigint), public.pos_doc_counters_list() TO authenticated;

DO $mig$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'pos_save_sale' AND p.pronamespace = 'public'::regnamespace;
  IF position($q$regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-'))$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_save_sale'; END IF;
  d := replace(d, $q$regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-'))$q$, $q$public.pos_doc_number(ws,'sale',cfg,regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-')))$q$);
  IF position($q$public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_save_sale'; END IF;
  d := replace(d, $q$public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0')$q$, $q$public.pos_doc_number(ws,'return',cfg,public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0'))$q$);
  IF position($q$public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_save_sale'; END IF;
  d := replace(d, $q$public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0')$q$, $q$public.pos_doc_number(ws,'quotation',cfg,public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0'))$q$);
  EXECUTE d;
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'pos_reserve_doc_number' AND p.pronamespace = 'public'::regnamespace;
  IF position($q$regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-'))$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_reserve_doc_number'; END IF;
  d := replace(d, $q$regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-'))$q$, $q$public.pos_doc_number(_ws,'sale',cfg,regexp_replace(public.next_invoice_number(), '^INV-', public.pos_cfg_prefix(cfg,'salePrefix','INV-')))$q$);
  IF position($q$public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_reserve_doc_number'; END IF;
  d := replace(d, $q$public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0')$q$, $q$public.pos_doc_number(_ws,'quotation',cfg,public.pos_cfg_prefix(cfg,'quotePrefix','QT-') || lpad(nextval('public.quote_seq')::text,5,'0'))$q$);
  EXECUTE d;
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'pos_save_unlinked_return' AND p.pronamespace = 'public'::regnamespace;
  IF position($q$public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_save_unlinked_return'; END IF;
  d := replace(d, $q$public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0')$q$, $q$public.pos_doc_number(ws,'return',cfg,public.pos_cfg_prefix(cfg,'returnPrefix','SR-') || lpad(nextval('public.return_seq')::text,5,'0'))$q$);
  EXECUTE d;
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'pos_convert_purchase_order' AND p.pronamespace = 'public'::regnamespace;
  IF position($q$public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || lpad(nextval('public.purchase_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_convert_purchase_order'; END IF;
  d := replace(d, $q$public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || lpad(nextval('public.purchase_seq')::text,5,'0')$q$, $q$public.pos_doc_number(ws,'purchase',cfg,public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || lpad(nextval('public.purchase_seq')::text,5,'0'))$q$);
  EXECUTE d;
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'pos_save_purchase_order' AND p.pronamespace = 'public'::regnamespace;
  IF position($q$public.pos_cfg_prefix(cfg,'purchaseOrderPrefix','PO-') || lpad(nextval('public.purchase_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_save_purchase_order'; END IF;
  d := replace(d, $q$public.pos_cfg_prefix(cfg,'purchaseOrderPrefix','PO-') || lpad(nextval('public.purchase_seq')::text,5,'0')$q$, $q$public.pos_doc_number(ws,'purchase_order',cfg,public.pos_cfg_prefix(cfg,'purchaseOrderPrefix','PO-') || lpad(nextval('public.purchase_seq')::text,5,'0'))$q$);
  EXECUTE d;
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'pos_save_purchase' AND p.pronamespace = 'public'::regnamespace;
  IF position($q$CASE dtype WHEN 'purchase' THEN public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') ELSE public.pos_cfg_prefix(cfg,'purchaseReturnPrefix','PR-') END
         || lpad(nextval('public.purchase_seq')::text,5,'0')$q$ in d) = 0 THEN RAISE EXCEPTION 'pattern missing in pos_save_purchase'; END IF;
  d := replace(d, $q$CASE dtype WHEN 'purchase' THEN public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') ELSE public.pos_cfg_prefix(cfg,'purchaseReturnPrefix','PR-') END
         || lpad(nextval('public.purchase_seq')::text,5,'0')$q$, $q$public.pos_doc_number(ws, CASE dtype WHEN 'purchase' THEN 'purchase' ELSE 'purchase_return' END, cfg, CASE dtype WHEN 'purchase' THEN public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') ELSE public.pos_cfg_prefix(cfg,'purchaseReturnPrefix','PR-') END
         || lpad(nextval('public.purchase_seq')::text,5,'0'))$q$);
  EXECUTE d;
END $mig$;

-- >>> FILE: drizzle/migrations/0103_transfer_order_edit_and_stock.sql <<<
ALTER TABLE public.pos_transfer_orders ADD COLUMN IF NOT EXISTS edited_at timestamptz;

CREATE OR REPLACE FUNCTION public.pos_transfer_stock(_stores uuid[], _products uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); res jsonb := '{}'::jsonb; s record; m jsonb;
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  IF coalesce(array_length(_stores,1),0) > 10 OR coalesce(array_length(_products,1),0) > 500 THEN RAISE EXCEPTION 'Too many'; END IF;
  FOR s IN SELECT st.id, st.workspace_id FROM public.pos_stores st
    WHERE st.id = ANY(_stores) AND st.workspace_id IN (SELECT g.id FROM public.pos_firm_group(ws) g) LOOP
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
END $$;
REVOKE ALL ON FUNCTION public.pos_transfer_stock(uuid[], uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pos_transfer_stock(uuid[], uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_update_transfer_order(_id uuid, _p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE uid uuid := auth.uid(); ws uuid := public.current_workspace(); o record;
  it jsonb; pid uuid; q numeric; p record; lines jsonb := '[]'::jsonb; seen uuid[] := '{}';
BEGIN
  IF uid IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  SELECT * INTO o FROM public.pos_transfer_orders WHERE id = _id AND workspace_id = ws FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer order nahi mila'; END IF;
  IF o.status <> 'open' THEN RAISE EXCEPTION 'Sirf waiting order edit ho sakta hai'; END IF;
  IF NOT public.pos_store_allowed(o.to_store_id) THEN RAISE EXCEPTION 'Is store ki access aap ke paas nahi'; END IF;
  IF jsonb_typeof(_p->'items') <> 'array' OR jsonb_array_length(_p->'items') = 0 THEN RAISE EXCEPTION 'Items add karein'; END IF;
  IF jsonb_array_length(_p->'items') > 500 THEN RAISE EXCEPTION 'Zyada se zyada 500 items'; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(_p->'items') LOOP
    pid := (it->>'product_id')::uuid; q := (it->>'qty')::numeric;
    IF q IS NULL OR q <= 0 OR q > 10000000 THEN RAISE EXCEPTION 'qty ghalat'; END IF;
    IF pid = ANY(seen) THEN RAISE EXCEPTION 'Aik item do dafa add hai'; END IF;
    SELECT id, name, normalized_name, unit INTO p FROM public.products WHERE id = pid AND workspace_id = ws AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'product not found'; END IF;
    seen := seen || pid;
    lines := lines || jsonb_build_array(jsonb_build_object('line', jsonb_array_length(lines) + 1, 'product_id', p.id, 'name', p.name,
      'normalized_name', p.normalized_name, 'unit', p.unit, 'qty', q, 'sent_qty', 0));
  END LOOP;
  UPDATE public.pos_transfer_orders SET items = lines, note = nullif(left(trim(coalesce(_p->>'note', '')), 200), ''), edited_at = now() WHERE id = _id;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'transfer_order_edit', 'stock', _id, jsonb_build_object('ref', o.ref_no, 'items', jsonb_array_length(lines)), uid);
  RETURN jsonb_build_object('id', _id, 'refNo', o.ref_no);
END $$;
REVOKE ALL ON FUNCTION public.pos_update_transfer_order(uuid, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pos_update_transfer_order(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_list_transfer_orders()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF auth.uid() IS NULL OR ws IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.pos_can('edit_stock') THEN RAISE EXCEPTION 'Stock transfer ki ijazat nahi'; END IF;
  RETURN jsonb_build_object(
    'requests', (SELECT coalesce(jsonb_agg(x.j ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT o.created_at, jsonb_build_object('id', o.id, 'refNo', o.ref_no, 'status', o.status, 'createdAt', o.created_at, 'closedAt', o.closed_at,
        'fromFirm', public.pos_firm_name(o.from_workspace), 'fromStore', fs.name, 'toStore', ts.name, 'otherFirm', o.from_workspace <> ws,
        'fromStoreId', o.from_store_id, 'toStoreId', o.to_store_id, 'editedAt', o.edited_at,
        'note', o.note, 'closeNote', o.close_note, 'items', o.items) AS j
      FROM public.pos_transfer_orders o JOIN public.pos_stores fs ON fs.id = o.from_store_id JOIN public.pos_stores ts ON ts.id = o.to_store_id
      WHERE o.workspace_id = ws ORDER BY o.created_at DESC LIMIT 100) x),
    'incoming', (SELECT coalesce(jsonb_agg(x.j ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
      SELECT o.created_at, jsonb_build_object('id', o.id, 'refNo', CASE WHEN o.status = 'open' THEN NULL ELSE o.ref_no END, 'status', o.status,
        'createdAt', o.created_at, 'closedAt', o.closed_at, 'toFirm', public.pos_firm_name(o.workspace_id), 'toStore', ts.name, 'fromStore', fs.name,
        'otherFirm', o.workspace_id <> ws, 'itemCount', jsonb_array_length(o.items), 'editedAt', o.edited_at) AS j
      FROM public.pos_transfer_orders o JOIN public.pos_stores fs ON fs.id = o.from_store_id JOIN public.pos_stores ts ON ts.id = o.to_store_id
      WHERE o.from_workspace = ws ORDER BY (o.status = 'open') DESC, o.created_at DESC LIMIT 100) x));
END $function$;

-- >>> FILE: drizzle/migrations/0104_purchase_order_keep_serial.sql <<<
DO $mig$
DECLARE d text; pat text := $q$num := public.pos_doc_number(ws,'purchase',cfg,public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || lpad(nextval('public.purchase_seq')::text,5,'0'));$q$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname='pos_convert_purchase_order' AND p.pronamespace='public'::regnamespace;
  IF position(pat in d)=0 THEN RAISE EXCEPTION 'pattern missing'; END IF;
  d := replace(d, pat, $q$num := public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || regexp_replace(ord.doc_number, '^' || regexp_replace(public.pos_cfg_prefix(cfg,'purchaseOrderPrefix','PO-'), '([^A-Za-z0-9])', '\\\1', 'g'), '');
  IF num = public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || ord.doc_number OR EXISTS (SELECT 1 FROM public.purchases WHERE workspace_id = ws AND doc_number = num) THEN
    num := public.pos_doc_number(ws,'purchase',cfg,public.pos_cfg_prefix(cfg,'purchasePrefix','PUR-') || lpad(nextval('public.purchase_seq')::text,5,'0'));
  END IF;$q$);
  EXECUTE d;
END $mig$;

DO $fix$
DECLARE r record; newnum text;
BEGIN
  FOR r IN SELECT c.id, c.workspace_id, c.doc_number AS oldnum, o.doc_number AS ordnum
           FROM public.purchases c JOIN public.purchases o ON o.id = c.ref_order_id
           WHERE c.doc_type='purchase' AND o.doc_number ~ '^PO-' AND c.doc_number ~ '^PUR-' LOOP
    newnum := 'PUR-' || substring(r.ordnum from 4);
    CONTINUE WHEN newnum = r.oldnum OR EXISTS (SELECT 1 FROM public.purchases WHERE workspace_id=r.workspace_id AND doc_number=newnum);
    UPDATE public.purchases SET doc_number = newnum WHERE id = r.id;
    UPDATE public.stock_movements SET note = newnum WHERE ref_id = r.id AND note = r.oldnum;
    ALTER TABLE public.acc_journals DISABLE TRIGGER USER;
    UPDATE public.acc_journals SET reference = newnum WHERE workspace_id = r.workspace_id AND reference = r.oldnum;
    ALTER TABLE public.acc_journals ENABLE TRIGGER USER;
  END LOOP;
END $fix$;

-- >>> FILE: drizzle/migrations/0105_online_prices.sql <<<
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS online_sale_price numeric, ADD COLUMN IF NOT EXISTS online_wholesale_price numeric;
CREATE OR REPLACE FUNCTION public.pos_set_online_prices(_rows jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); r jsonb; n int := 0;
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product edit ki ijazat nahi'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(_rows) LOOP
    UPDATE public.products SET
      online_sale_price = CASE WHEN r ? 'online_sale_price' THEN greatest(0, nullif(r->>'online_sale_price','')::numeric) ELSE online_sale_price END,
      online_wholesale_price = CASE WHEN r ? 'online_wholesale_price' THEN greatest(0, nullif(r->>'online_wholesale_price','')::numeric) ELSE online_wholesale_price END
    WHERE id = (r->>'id')::uuid AND workspace_id = ws;
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.pos_set_online_prices(jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pos_set_online_prices(jsonb) TO authenticated;

-- >>> FILE: drizzle/migrations/0106_harden_restore_and_firm_list.sql <<<
CREATE OR REPLACE FUNCTION public.pos_restore_table(_t text, _rows jsonb, _ws uuid, _strip text[], _upsert boolean DEFAULT false)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE n integer := 0; cols text;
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

CREATE OR REPLACE FUNCTION public.pos_restore_selfref(_t text, _col text, _rows jsonb, _ws uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF (_t, _col) NOT IN (('pos_sales','ref_sale_id'),('purchases','ref_purchase_id'),('acc_accounts','parent_id'),('acc_journals','reversal_of'),('acc_journals','reversed_by')) THEN
    RAISE EXCEPTION 'invalid table';
  END IF;
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' THEN RETURN; END IF;
  EXECUTE format('UPDATE public.%I t SET %I = (r->>%L)::uuid FROM jsonb_array_elements($1) r
    WHERE t.id = (r->>''id'')::uuid AND t.workspace_id = $2 AND r->>%L IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.%I x WHERE x.id = (r->>%L)::uuid AND x.workspace_id = $2)', _t, _col, _col, _col, _t, _col)
  USING _rows, _ws;
END $function$;

REVOKE EXECUTE ON FUNCTION public.pos_restore_table(text, jsonb, uuid, text[], boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_restore_selfref(text, text, jsonb, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_list_firms()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT auth.uid() AS uid),
  own AS (
    SELECT me.uid AS id,
      coalesce((SELECT name FROM public.pos_firms WHERE id = me.uid), nullif((SELECT business_name FROM public.workspace_settings WHERE workspace_id = me.uid), ''), 'Main firm') AS name,
      (SELECT min(r.created_at) FROM public.user_roles r WHERE r.user_id = me.uid AND r.workspace_id = me.uid) AS created_at,
      (SELECT pin_hash FROM public.pos_firms WHERE id = me.uid) AS pin_hash
    FROM me WHERE me.uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = me.uid AND r.workspace_id = me.uid AND r.role = 'admin')
    UNION ALL
    SELECT f.id, f.name, f.created_at, f.pin_hash FROM public.pos_firms f, me WHERE me.uid IS NOT NULL AND f.owner_id = me.uid AND f.id <> me.uid
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'current', id = public.current_workspace(), 'has_pin', pin_hash IS NOT NULL) ORDER BY created_at), '[]'::jsonb) FROM own
$function$;
REVOKE EXECUTE ON FUNCTION public.pos_list_firms() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_list_firms() TO authenticated;

-- >>> FILE: drizzle/migrations/0107_promo_prices.sql <<<
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS promo_sale_price numeric, ADD COLUMN IF NOT EXISTS promo_online_sale_price numeric, ADD COLUMN IF NOT EXISTS promo_from date, ADD COLUMN IF NOT EXISTS promo_to date;
CREATE OR REPLACE FUNCTION public.pos_set_online_prices(_rows jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); r jsonb; n int := 0;
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product edit ki ijazat nahi'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(_rows) LOOP
    UPDATE public.products SET
      online_sale_price = CASE WHEN r ? 'online_sale_price' THEN greatest(0, nullif(r->>'online_sale_price','')::numeric) ELSE online_sale_price END,
      online_wholesale_price = CASE WHEN r ? 'online_wholesale_price' THEN greatest(0, nullif(r->>'online_wholesale_price','')::numeric) ELSE online_wholesale_price END,
      promo_sale_price = CASE WHEN r ? 'promo_sale_price' THEN greatest(0, nullif(r->>'promo_sale_price','')::numeric) ELSE promo_sale_price END,
      promo_online_sale_price = CASE WHEN r ? 'promo_online_sale_price' THEN greatest(0, nullif(r->>'promo_online_sale_price','')::numeric) ELSE promo_online_sale_price END,
      promo_from = CASE WHEN r ? 'promo_from' THEN nullif(r->>'promo_from','')::date ELSE promo_from END,
      promo_to = CASE WHEN r ? 'promo_to' THEN nullif(r->>'promo_to','')::date ELSE promo_to END
    WHERE id = (r->>'id')::uuid AND workspace_id = ws;
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.pos_set_online_prices(jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pos_set_online_prices(jsonb) TO authenticated;

-- >>> FILE: drizzle/migrations/0108_lock_restore_firms_shifts.sql <<<
CREATE OR REPLACE FUNCTION public.pos_restore_backup_ws(_ws uuid, _actor uuid, _data jsonb, _mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  ws uuid := _ws;
  t text; res jsonb := '{}'::jsonb; n integer;
  trig_tables text[] := ARRAY['pos_stores','customers','suppliers','products','pos_store_stock','pos_recipes','pos_sales','pos_sale_items','purchases','purchase_items','pos_payments','expenses','stock_movements','acc_accounts','acc_journals','acc_journal_lines','acc_settings','att_labour','att_days','att_payments'];
  up boolean := _mode = 'replace';
BEGIN
  IF ws IS NULL OR _actor IS NULL THEN RAISE EXCEPTION 'permission denied'; END IF;
  IF _mode NOT IN ('merge','replace') THEN RAISE EXCEPTION 'invalid mode'; END IF;
  IF jsonb_typeof(_data) <> 'object' THEN RAISE EXCEPTION 'invalid backup'; END IF;

  FOREACH t IN ARRAY trig_tables LOOP
    IF jsonb_typeof(_data->t) = 'array' THEN
      _data := _data || jsonb_build_object(t, (
        SELECT coalesce(jsonb_agg((
          SELECT coalesce(jsonb_object_agg(e.k, e.v), '{}'::jsonb) FROM jsonb_each(r) e(k, v)
          WHERE e.k <> 'workspace_id' AND EXISTS (SELECT 1 FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.table_name = t AND c.column_name = e.k)
        )), '[]'::jsonb) FROM jsonb_array_elements(_data->t) r WHERE jsonb_typeof(r) = 'object'));
    END IF;
  END LOOP;

  FOREACH t IN ARRAY trig_tables LOOP EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', t); END LOOP;

  IF _mode = 'replace' THEN
    UPDATE acc_journals SET reversal_of = NULL, reversed_by = NULL WHERE workspace_id = ws;
    DELETE FROM acc_journal_lines WHERE workspace_id = ws;
    DELETE FROM acc_journals WHERE workspace_id = ws;
    DELETE FROM pos_payments WHERE workspace_id = ws;
    DELETE FROM pos_sale_items WHERE workspace_id = ws;
    UPDATE pos_sales SET ref_sale_id = NULL WHERE workspace_id = ws;
    DELETE FROM pos_sales WHERE workspace_id = ws;
    DELETE FROM purchase_items WHERE workspace_id = ws;
    UPDATE purchases SET ref_purchase_id = NULL WHERE workspace_id = ws;
    DELETE FROM purchases WHERE workspace_id = ws;
    DELETE FROM expenses WHERE workspace_id = ws;
    DELETE FROM stock_movements WHERE workspace_id = ws;
    DELETE FROM pos_store_stock WHERE workspace_id = ws;
    DELETE FROM pos_recipes WHERE workspace_id = ws;
    DELETE FROM att_payments WHERE workspace_id = ws;
    DELETE FROM att_days WHERE workspace_id = ws;
  END IF;

  res := res || jsonb_build_object('pos_stores', pos_restore_table('pos_stores', _data->'pos_stores', ws, '{}', up));
  res := res || jsonb_build_object('customers', pos_restore_table('customers', _data->'customers', ws, '{}', false));
  res := res || jsonb_build_object('suppliers', pos_restore_table('suppliers', _data->'suppliers', ws, '{}', false));
  res := res || jsonb_build_object('products', pos_restore_table('products', _data->'products', ws, '{}', up));
  res := res || jsonb_build_object('pos_store_stock', pos_restore_table('pos_store_stock', _data->'pos_store_stock', ws, '{}', false));
  res := res || jsonb_build_object('pos_recipes', pos_restore_table('pos_recipes', _data->'pos_recipes', ws, '{}', false));
  res := res || jsonb_build_object('pos_sales', pos_restore_table('pos_sales', _data->'pos_sales', ws, ARRAY['ref_sale_id','invoice_id'], false));
  PERFORM pos_restore_selfref('pos_sales', 'ref_sale_id', _data->'pos_sales', ws);
  res := res || jsonb_build_object('pos_sale_items', pos_restore_table('pos_sale_items', _data->'pos_sale_items', ws, '{}', false));
  res := res || jsonb_build_object('purchases', pos_restore_table('purchases', _data->'purchases', ws, ARRAY['ref_purchase_id'], false));
  PERFORM pos_restore_selfref('purchases', 'ref_purchase_id', _data->'purchases', ws);
  res := res || jsonb_build_object('purchase_items', pos_restore_table('purchase_items', _data->'purchase_items', ws, '{}', false));
  res := res || jsonb_build_object('pos_payments', pos_restore_table('pos_payments', _data->'pos_payments', ws, '{}', false));
  res := res || jsonb_build_object('expenses', pos_restore_table('expenses', _data->'expenses', ws, '{}', false));
  res := res || jsonb_build_object('stock_movements', pos_restore_table('stock_movements', _data->'stock_movements', ws, '{}', false));
  res := res || jsonb_build_object('acc_accounts', pos_restore_table('acc_accounts', _data->'acc_accounts', ws, ARRAY['parent_id'], false));
  PERFORM pos_restore_selfref('acc_accounts', 'parent_id', _data->'acc_accounts', ws);
  res := res || jsonb_build_object('acc_journals', pos_restore_table('acc_journals', _data->'acc_journals', ws, ARRAY['reversal_of','reversed_by'], false));
  PERFORM pos_restore_selfref('acc_journals', 'reversal_of', _data->'acc_journals', ws);
  PERFORM pos_restore_selfref('acc_journals', 'reversed_by', _data->'acc_journals', ws);
  res := res || jsonb_build_object('acc_journal_lines', pos_restore_table('acc_journal_lines', _data->'acc_journal_lines', ws, '{}', false));
  res := res || jsonb_build_object('acc_settings', pos_restore_table('acc_settings', _data->'acc_settings', ws, '{}', false));
  res := res || jsonb_build_object('att_labour', pos_restore_table('att_labour', _data->'att_labour', ws, '{}', up));
  res := res || jsonb_build_object('att_days', pos_restore_table('att_days', _data->'att_days', ws, '{}', false));
  res := res || jsonb_build_object('att_payments', pos_restore_table('att_payments', _data->'att_payments', ws, '{}', false));

  IF _mode = 'replace' AND jsonb_typeof(_data->'pos_settings_config') = 'object' THEN
    UPDATE pos_settings SET config = _data->'pos_settings_config', updated_at = now() WHERE workspace_id = ws;
  END IF;

  FOREACH t IN ARRAY trig_tables LOOP EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', t); END LOOP;

  INSERT INTO audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, 'restore', 'pos', jsonb_build_object('mode', _mode, 'rows', res), _actor);
  RETURN res;
END $function$;
REVOKE ALL ON FUNCTION public.pos_restore_backup_ws(uuid, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_restore_backup_ws(uuid, uuid, jsonb, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.pos_restore_backup(jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.acc_money(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE UPDATE ON public.pos_shifts FROM anon, authenticated;
CREATE OR REPLACE FUNCTION public.pos_list_firms_for(_uid uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
  WITH me AS (SELECT _uid AS uid),
  own AS (
    SELECT me.uid AS id,
      coalesce((SELECT name FROM public.pos_firms WHERE id = me.uid), nullif((SELECT business_name FROM public.workspace_settings WHERE workspace_id = me.uid), ''), 'Main firm') AS name,
      (SELECT min(r.created_at) FROM public.user_roles r WHERE r.user_id = me.uid AND r.workspace_id = me.uid) AS created_at,
      (SELECT pin_hash FROM public.pos_firms WHERE id = me.uid) AS pin_hash
    FROM me WHERE me.uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = me.uid AND r.workspace_id = me.uid AND r.role = 'admin')
    UNION ALL
    SELECT f.id, f.name, f.created_at, f.pin_hash FROM public.pos_firms f, me WHERE me.uid IS NOT NULL AND f.owner_id = me.uid AND f.id <> me.uid
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'has_pin', pin_hash IS NOT NULL) ORDER BY created_at), '[]'::jsonb) FROM own
$f$;
REVOKE ALL ON FUNCTION public.pos_list_firms_for(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_list_firms_for(uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.pos_list_firms() FROM PUBLIC, anon, authenticated;

-- >>> FILE: drizzle/migrations/0109_pos_delete_products_v2.sql <<<
CREATE OR REPLACE FUNCTION public.pos_delete_products_v2(_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); used uuid[]; gone uuid[]; dn text[]; inn text[];
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'You do not have permission to delete products'; END IF;
  IF coalesce(array_length(_ids,1),0) > 2000 THEN RAISE EXCEPTION 'Too many products'; END IF;
  SELECT coalesce(array_agg(p.id),'{}') INTO used FROM products p
   WHERE p.id = ANY(_ids) AND p.workspace_id = ws AND p.scope = 'pos' AND (
     EXISTS (SELECT 1 FROM pos_sale_items s WHERE s.product_id = p.id)
     OR EXISTS (SELECT 1 FROM purchase_items i WHERE i.product_id = p.id)
     OR EXISTS (SELECT 1 FROM pos_recipes r WHERE r.workspace_id = ws AND r.product_id <> p.id AND r.materials::text LIKE '%' || p.id::text || '%')
     OR EXISTS (SELECT 1 FROM stock_movements m WHERE m.product_id = p.id AND m.kind NOT IN ('opening','adjust_in','adjust_out','damage')));
  SELECT coalesce(array_agg(id),'{}'), coalesce(array_agg(name),'{}') INTO gone, dn FROM products
   WHERE id = ANY(_ids) AND workspace_id = ws AND scope = 'pos' AND NOT (id = ANY(used));
  SELECT coalesce(array_agg(name),'{}') INTO inn FROM products WHERE id = ANY(used);
  UPDATE products SET is_active = false, updated_at = now() WHERE id = ANY(used) AND is_active;
  DELETE FROM pos_recipes WHERE product_id = ANY(gone);
  DELETE FROM pos_store_stock WHERE product_id = ANY(gone);
  DELETE FROM stock_movements WHERE product_id = ANY(gone);
  DELETE FROM products WHERE id = ANY(gone);
  INSERT INTO audit_log (workspace_id, action, entity, details, created_by)
   VALUES (ws, 'delete', 'product', jsonb_build_object('deleted', to_jsonb(dn), 'inactivated', to_jsonb(inn)), auth.uid());
  RETURN jsonb_build_object('deleted', to_jsonb(dn), 'inactivated', to_jsonb(inn));
END $$;
REVOKE ALL ON FUNCTION public.pos_delete_products_v2(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_delete_products_v2(uuid[]) TO authenticated;

-- >>> FILE: drizzle/migrations/0110_harden_function_access.sql <<<
DO $$
DECLARE r record; had_auth boolean;
BEGIN
  FOR r IN
    SELECT p.oid, p.oid::regprocedure AS sig, p.proname
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef AND p.prokind = 'f'
  LOOP
    CONTINUE WHEN r.proname = 'is_platform_owner';
    had_auth := has_function_privilege('authenticated', r.oid, 'EXECUTE');
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.sig);
    IF had_auth THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.sig);
    END IF;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END $$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('pos_perms','pos_cfg_prefix','pos_norm_sto_ref')
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', r.sig);
  END LOOP;
END $$;

-- >>> FILE: drizzle/migrations/0111_index_foreign_keys.sql <<<
DO $$
DECLARE r record; cols text; idx text;
BEGIN
  FOR r IN
    SELECT c.conrelid, c.conrelid::regclass AS tbl, c.conname, c.conkey
    FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.contype = 'f' AND n.nspname = 'public'
      AND NOT EXISTS (
        SELECT 1 FROM pg_index i
        WHERE i.indrelid = c.conrelid
          AND (i.indkey::int2[])[0:array_length(c.conkey,1)-1] @> c.conkey
          AND (i.indkey::int2[])[0:array_length(c.conkey,1)-1] <@ c.conkey)
  LOOP
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.ord) INTO cols
    FROM unnest(r.conkey) WITH ORDINALITY k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = r.conrelid AND a.attnum = k.attnum;
    idx := left(r.conname || '_idx', 63);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %s (%s)', idx, r.tbl, cols);
  END LOOP;
END $$;

-- >>> FILE: drizzle/migrations/0112_plan_features_per_firm.sql <<<
ALTER TABLE public.workspace_subscriptions
  ADD COLUMN IF NOT EXISTS features_off jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS business_type text;

CREATE OR REPLACE FUNCTION public.my_subscription()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('active', public.is_platform_owner() OR public.ws_active(public.current_workspace()),
    'expires_at', (SELECT expires_at FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())),
    'pos', public.is_platform_owner() OR coalesce((SELECT pos_enabled FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())), true),
    'workspace', public.is_platform_owner() OR coalesce((SELECT ws_enabled FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())), true),
    'owner', public.is_platform_owner(),
    'features_off', coalesce((SELECT features_off FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())), '[]'::jsonb),
    'business_type', (SELECT business_type FROM public.workspace_subscriptions WHERE workspace_id = public.firm_root(public.current_workspace())))
$function$;

CREATE OR REPLACE FUNCTION public.sub_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_platform_owner() THEN RAISE EXCEPTION 'permission denied'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'workspace_id', w.ws, 'email', w.email, 'name', w.name, 'created_at', w.created_at,
      'business', (SELECT business_name FROM public.workspace_settings ws WHERE ws.workspace_id = w.ws),
      'expires_at', s.expires_at,
      'pos_enabled', coalesce(s.pos_enabled, true), 'ws_enabled', coalesce(s.ws_enabled, true),
      'features_off', coalesce(s.features_off, '[]'::jsonb), 'business_type', s.business_type) ORDER BY w.created_at DESC)
    FROM (SELECT p.workspace_id ws, min(u.email) FILTER (WHERE p.id = p.workspace_id) email,
                 min(p.full_name) FILTER (WHERE p.id = p.workspace_id) name, min(p.created_at) created_at
          FROM public.profiles p LEFT JOIN auth.users u ON u.id = p.id GROUP BY p.workspace_id) w
    LEFT JOIN public.workspace_subscriptions s ON s.workspace_id = w.ws), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.sub_set_features(_ws uuid, _type text, _off jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_platform_owner() THEN RAISE EXCEPTION 'permission denied'; END IF;
  IF _off IS NULL OR jsonb_typeof(_off) <> 'array' OR jsonb_array_length(_off) > 50 THEN RAISE EXCEPTION 'Invalid feature list'; END IF;
  INSERT INTO public.workspace_subscriptions (workspace_id, expires_at, features_off, business_type, updated_at)
  VALUES (_ws, now(), _off, nullif(left(btrim(coalesce(_type, '')), 40), ''), now())
  ON CONFLICT (workspace_id) DO UPDATE SET features_off = EXCLUDED.features_off, business_type = EXCLUDED.business_type, updated_at = now();
END $function$;

REVOKE EXECUTE ON FUNCTION public.sub_set_features(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sub_set_features(uuid, text, jsonb) TO authenticated, service_role;

-- >>> FILE: drizzle/migrations/0113_independent_plan_feature_switches.sql <<<
CREATE OR REPLACE FUNCTION public.sub_set_features(_ws uuid, _type text, _off jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $function$
DECLARE clean_off jsonb;
BEGIN
  IF NOT public.is_platform_owner() THEN RAISE EXCEPTION 'permission denied'; END IF;
  IF _off IS NULL OR jsonb_typeof(_off) <> 'array' THEN RAISE EXCEPTION 'Invalid feature list'; END IF;
  IF jsonb_array_length(_off) > 500 THEN RAISE EXCEPTION 'Invalid feature list'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_off) AS v(value) WHERE jsonb_typeof(value) <> 'string' OR length(value #>> '{}') > 160 OR NOT ((value #>> '{}') = ANY(ARRAY['returns','purchases','credit','expenses','daybook','shifts','reports','labels','courier','stock_transfer','manufacturing','fixed_assets','attendance','accounting']) OR (value #>> '{}') ~ '^detail:(billing|documents|products|parties|settings|access|app|returns|purchases|credit|expenses|daybook|shifts|reports|labels|courier|stock_transfer|manufacturing|fixed_assets|attendance|accounting):[a-z0-9]+(-[a-z0-9]+)*$')) THEN RAISE EXCEPTION 'Invalid feature key'; END IF;
  SELECT coalesce(jsonb_agg(key ORDER BY key), '[]'::jsonb) INTO clean_off FROM (SELECT DISTINCT value AS key FROM jsonb_array_elements_text(_off)) AS keys;
  INSERT INTO public.workspace_subscriptions (workspace_id, expires_at, features_off, business_type, updated_at)
  VALUES (_ws, now(), clean_off, nullif(left(btrim(coalesce(_type, '')), 40), ''), now())
  ON CONFLICT (workspace_id) DO UPDATE SET features_off = EXCLUDED.features_off, business_type = EXCLUDED.business_type, updated_at = now();
END
$function$;
REVOKE EXECUTE ON FUNCTION public.sub_set_features(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sub_set_features(uuid, text, jsonb) TO authenticated, service_role;

-- >>> FILE: drizzle/migrations/0114_security_hardening_batch.sql <<<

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

-- >>> FILE: drizzle/migrations/0115_quick_pos_staff_permission.sql <<<
CREATE OR REPLACE FUNCTION public.pos_perms(_role text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE _role
    WHEN 'admin' THEN ARRAY['view_pos','create_sale','quick_pos','edit_sale','return_sale','edit_price','apply_discount','cancel_invoice','view_reports','view_profit','edit_stock','edit_products','view_balances','manage_customers','manage_suppliers','manage_expenses','manage_purchases','manage_printers','manage_users','settings',
      'view_accounting','create_journal','post_journal','view_ledger','view_trial_balance','view_pnl','view_balance_sheet','view_ar_ap','manage_accounts','close_period','manufacture','mfg_settings']
    WHEN 'manager' THEN ARRAY['view_pos','create_sale','quick_pos','edit_sale','return_sale','edit_price','apply_discount','cancel_invoice','view_reports','view_profit','edit_stock','edit_products','view_balances','manage_customers','manage_suppliers','manage_expenses','manage_purchases','manage_printers',
      'view_accounting','create_journal','view_ledger','view_trial_balance','view_pnl','view_balance_sheet','view_ar_ap']
    WHEN 'salesman' THEN ARRAY['view_pos','create_sale','quick_pos','return_sale','apply_discount','view_balances','manage_customers']
    WHEN 'cashier' THEN ARRAY['view_pos','create_sale','quick_pos','return_sale','view_balances','manage_expenses','manage_customers']
    ELSE ARRAY['view_pos','create_sale','quick_pos'] END
$function$;

-- >>> FILE: drizzle/migrations/0116_mfg_loss_batch_products_tags.sql <<<
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS tags text;
ALTER TABLE public.pos_recipes ADD COLUMN IF NOT EXISTS outputs jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE OR REPLACE FUNCTION public.pos_set_product_tags(_id uuid, _tags text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF ws IS NULL OR NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product edit permission required'; END IF;
  UPDATE public.products SET tags = nullif(left(btrim(coalesce(_tags,'')), 500), '') WHERE id = _id AND workspace_id = ws AND scope = 'pos';
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
END $function$;
REVOKE ALL ON FUNCTION public.pos_set_product_tags(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_set_product_tags(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_save_recipe(_p jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); pid uuid := (_p->>'product_id')::uuid; oq numeric := coalesce((_p->>'output_qty')::numeric,0); rid uuid; m jsonb; outs jsonb; o uuid;
BEGIN
  IF ws IS NULL OR NOT public.pos_can('mfg_settings') THEN RAISE EXCEPTION 'No permission to edit manufacturing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM products WHERE id = pid AND workspace_id = ws) THEN RAISE EXCEPTION 'Product not found'; END IF;
  IF oq <= 0 THEN RAISE EXCEPTION 'Output quantity must be greater than 0'; END IF;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(_p->'materials','[]')) LOOP
    IF (m->>'product_id')::uuid = pid THEN RAISE EXCEPTION 'A product cannot use itself as raw material'; END IF;
    IF NOT EXISTS (SELECT 1 FROM products WHERE id = (m->>'product_id')::uuid AND workspace_id = ws) THEN RAISE EXCEPTION 'Raw material not found'; END IF;
    IF coalesce((m->>'qty')::numeric,0) <= 0 THEN RAISE EXCEPTION 'Raw material quantity must be greater than 0'; END IF;
  END LOOP;
  IF _p ? 'outputs' THEN
    outs := coalesce(_p->'outputs','[]'::jsonb);
    IF jsonb_typeof(outs) <> 'array' OR jsonb_array_length(outs) > 50 THEN RAISE EXCEPTION 'Invalid batch products'; END IF;
    FOR m IN SELECT * FROM jsonb_array_elements(outs) LOOP
      o := (m #>> '{}')::uuid;
      IF o = pid THEN RAISE EXCEPTION 'The main product is already made by this batch'; END IF;
      IF NOT EXISTS (SELECT 1 FROM products WHERE id = o AND workspace_id = ws) THEN RAISE EXCEPTION 'Batch product not found'; END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(_p->'materials','[]')) x WHERE (x->>'product_id')::uuid = o) THEN RAISE EXCEPTION 'A raw material cannot also be a product of the same batch'; END IF;
    END LOOP;
    outs := coalesce((SELECT jsonb_agg(DISTINCT v) FROM jsonb_array_elements(outs) v), '[]'::jsonb);
  ELSE
    outs := coalesce((SELECT outputs FROM pos_recipes WHERE workspace_id = ws AND product_id = pid), '[]'::jsonb);
  END IF;
  INSERT INTO pos_recipes(workspace_id, product_id, output_qty, materials, expenses, outputs, updated_by, updated_at)
  VALUES (ws, pid, oq, coalesce(_p->'materials','[]'), coalesce(_p->'expenses','[]'), outs, auth.uid(), now())
  ON CONFLICT (workspace_id, product_id) DO UPDATE SET output_qty = EXCLUDED.output_qty, materials = EXCLUDED.materials, expenses = EXCLUDED.expenses, outputs = EXCLUDED.outputs, updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING id INTO rid;
  INSERT INTO audit_log(workspace_id, action, entity, entity_id, details, created_by) VALUES (ws, 'update', 'recipe', pid, _p, auth.uid());
  RETURN rid;
END $function$;

CREATE OR REPLACE FUNCTION public.pos_manufacture_v2(_product uuid, _qty numeric, _loss numeric, _outputs jsonb, _note text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); r pos_recipes; f numeric; m jsonb; need numeric;
  mat_cost numeric := 0; exp_cost numeric := 0; ref uuid := gen_random_uuid(); pname text; mname text;
  loss numeric := coalesce(_loss, 0); yld numeric; split numeric := 0; main_qty numeric; unit numeric;
  outs jsonb := coalesce(_outputs, '[]'::jsonb); o jsonb; oid uuid; oq numeric; seen uuid[] := '{}'; nt text;
BEGIN
  IF ws IS NULL OR NOT public.pos_can('manufacture') THEN RAISE EXCEPTION 'No permission to change stock'; END IF;
  IF _qty IS NULL OR _qty <= 0 THEN RAISE EXCEPTION 'Enter a quantity to manufacture'; END IF;
  IF loss < 0 THEN RAISE EXCEPTION 'Loss cannot be negative'; END IF;
  IF loss >= _qty THEN RAISE EXCEPTION 'Loss must be less than the batch quantity'; END IF;
  IF jsonb_typeof(outs) <> 'array' THEN RAISE EXCEPTION 'Invalid batch products'; END IF;
  SELECT * INTO r FROM pos_recipes WHERE workspace_id = ws AND product_id = _product;
  IF NOT FOUND THEN RAISE EXCEPTION 'No manufacturing setup for this product — set it in Item Manufacturing'; END IF;
  IF jsonb_array_length(r.materials) = 0 THEN RAISE EXCEPTION 'Add raw materials in Item Manufacturing first'; END IF;
  SELECT name INTO pname FROM products WHERE id = _product;
  yld := _qty - loss;
  FOR o IN SELECT * FROM jsonb_array_elements(outs) LOOP
    oid := (o->>'product_id')::uuid; oq := coalesce((o->>'qty')::numeric, 0);
    IF oq < 0 THEN RAISE EXCEPTION 'Product quantity cannot be negative'; END IF;
    IF oq = 0 THEN CONTINUE; END IF;
    IF NOT (r.outputs @> to_jsonb(oid::text)) THEN RAISE EXCEPTION 'This product is not set as a batch product in Item Manufacturing'; END IF;
    IF oid = ANY(seen) THEN RAISE EXCEPTION 'A batch product is listed twice'; END IF;
    IF NOT EXISTS (SELECT 1 FROM products WHERE id = oid AND workspace_id = ws) THEN RAISE EXCEPTION 'A batch product no longer exists'; END IF;
    seen := seen || oid; split := split + oq;
  END LOOP;
  IF split > yld THEN RAISE EXCEPTION 'Batch products add up to more than the actual yield'; END IF;
  main_qty := yld - split;
  f := _qty / r.output_qty;
  FOR m IN SELECT * FROM jsonb_array_elements(r.materials) LOOP
    need := round((m->>'qty')::numeric * f, 4);
    SELECT p.name INTO mname FROM products p WHERE p.id = (m->>'product_id')::uuid AND p.workspace_id = ws;
    IF mname IS NULL THEN RAISE EXCEPTION 'A raw material no longer exists'; END IF;
    mat_cost := mat_cost + need * coalesce(nullif(m->>'cost','')::numeric, (SELECT purchase_price FROM products WHERE id = (m->>'product_id')::uuid), 0);
    PERFORM public.pos_move_stock(ws, (m->>'product_id')::uuid, -need, 'manufacture_out', ref, 'Used for ' || pname);
  END LOOP;
  SELECT coalesce(sum(coalesce((e->>'amount')::numeric,0)),0) * f INTO exp_cost FROM jsonb_array_elements(r.expenses) e;
  -- The whole batch cost is carried by what was actually obtained, so a loss raises the unit cost.
  unit := round((mat_cost + exp_cost) / yld, 2);
  nt := coalesce(nullif(_note,''),'Manufactured') || CASE WHEN loss > 0 THEN ' (batch ' || trim_scale(_qty) || ', loss ' || trim_scale(loss) || ')' ELSE '' END;
  IF main_qty > 0 THEN
    PERFORM public.pos_move_stock(ws, _product, main_qty, 'manufacture_in', ref, nt);
    UPDATE products SET purchase_price = unit WHERE id = _product AND workspace_id = ws;
  END IF;
  FOR o IN SELECT * FROM jsonb_array_elements(outs) LOOP
    oid := (o->>'product_id')::uuid; oq := coalesce((o->>'qty')::numeric, 0);
    IF oq > 0 THEN
      PERFORM public.pos_move_stock(ws, oid, oq, 'manufacture_in', ref, 'From ' || pname || ' batch' || CASE WHEN loss > 0 THEN ' (loss ' || trim_scale(loss) || ')' ELSE '' END);
      UPDATE products SET purchase_price = unit WHERE id = oid AND workspace_id = ws;
    END IF;
  END LOOP;
  INSERT INTO audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'manufacture', 'product', _product, jsonb_build_object('qty',yld,'batch',_qty,'loss',loss,'main_qty',main_qty,'outputs',outs,'material_cost',mat_cost,'expenses',exp_cost,'ref',ref), auth.uid());
  RETURN jsonb_build_object('qty',yld,'batch',_qty,'loss',loss,'mainQty',main_qty,'materialCost',round(mat_cost,2),'expenses',round(exp_cost,2),'unitCost',unit);
END $function$;
REVOKE ALL ON FUNCTION public.pos_manufacture_v2(uuid, numeric, numeric, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_manufacture_v2(uuid, numeric, numeric, jsonb, text) TO authenticated;

-- >>> FILE: drizzle/migrations/0117_salesman_commission.sql <<<
CREATE TABLE public.pos_salesman_commission (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (pct >= 0 AND pct <= 100),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (workspace_id, user_id)
);
GRANT ALL ON public.pos_salesman_commission TO service_role;
ALTER TABLE public.pos_salesman_commission ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.pos_salesman_commission IS 'Profit commission % per staff member. No client policies on purpose: read via pos_commission_rates, written via pos_set_salesman_commission.';

ALTER TABLE public.pos_sales
  ADD COLUMN salesman_id uuid,
  ADD COLUMN salesman_name text,
  ADD COLUMN commission_pct numeric(5,2);
COMMENT ON COLUMN public.pos_sales.commission_pct IS 'Salesman commission % saved with the bill; NULL = no percentage was set then (reports use the current one).';

CREATE OR REPLACE FUNCTION public.pos_set_salesman_commission(_user uuid, _pct numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('manage_users') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  IF _pct IS NULL OR _pct < 0 OR _pct > 100 THEN RAISE EXCEPTION 'bad percent'; END IF;
  IF ws IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND workspace_id = ws) THEN RAISE EXCEPTION 'user not in workspace'; END IF;
  INSERT INTO public.pos_salesman_commission(workspace_id, user_id, pct, updated_by) VALUES (ws, _user, round(_pct, 2), auth.uid())
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET pct = EXCLUDED.pct, updated_at = now(), updated_by = EXCLUDED.updated_by;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (ws, 'set_commission', 'pos_member', _user, jsonb_build_object('pct', round(_pct, 2)), auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.pos_commission_rates()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT (public.pos_can('manage_users') OR public.pos_can('view_profit')) THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(trim(p.full_name), ''), 'User'), 'pct', coalesce(c.pct, 0), 'active', p.is_active) ORDER BY p.full_name)
    FROM public.profiles p
    LEFT JOIN public.pos_salesman_commission c ON c.workspace_id = ws AND c.user_id = p.id
    WHERE p.workspace_id = ws
  ), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.pos_list_salesmen()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('view_pos') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  RETURN jsonb_build_object(
    'me', auth.uid(),
    'enabled', EXISTS (SELECT 1 FROM public.pos_salesman_commission c WHERE c.workspace_id = ws AND c.pct > 0),
    'members', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(trim(p.full_name), ''), 'User')) ORDER BY p.full_name)
      FROM public.profiles p
      WHERE p.workspace_id = ws AND p.is_active
        AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.workspace_id = ws)
    ), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.pos_sales_set_salesman()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE sid uuid; raw text; src record;
BEGIN
  -- Restores and other server-side loads keep whatever the row already carries.
  IF auth.uid() IS NULL OR NEW.salesman_id IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.doc_type = 'return' AND NEW.ref_sale_id IS NOT NULL THEN
    SELECT coalesce(s.salesman_id, s.created_by) AS sid, s.salesman_name, s.commission_pct INTO src
    FROM public.pos_sales s WHERE s.id = NEW.ref_sale_id AND s.workspace_id = NEW.workspace_id;
    IF FOUND AND src.sid IS NOT NULL THEN
      NEW.salesman_id := src.sid;
      NEW.salesman_name := coalesce(src.salesman_name, (SELECT nullif(trim(full_name), '') FROM public.profiles WHERE id = src.sid));
      NEW.commission_pct := src.commission_pct;
      RETURN NEW;
    END IF;
  END IF;
  raw := CASE WHEN jsonb_typeof(NEW.payload) = 'object' THEN NEW.payload->>'salesmanId' END;
  IF raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN sid := raw::uuid; END IF;
  IF sid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = sid AND p.workspace_id = NEW.workspace_id AND p.is_active) THEN sid := NULL; END IF;
  sid := coalesce(sid, NEW.created_by, auth.uid());
  NEW.salesman_id := sid;
  NEW.salesman_name := (SELECT nullif(trim(full_name), '') FROM public.profiles WHERE id = sid);
  NEW.commission_pct := (SELECT nullif(c.pct, 0) FROM public.pos_salesman_commission c WHERE c.workspace_id = NEW.workspace_id AND c.user_id = sid);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS pos_sales_salesman ON public.pos_sales;
CREATE TRIGGER pos_sales_salesman BEFORE INSERT ON public.pos_sales FOR EACH ROW EXECUTE FUNCTION public.pos_sales_set_salesman();

REVOKE EXECUTE ON FUNCTION public.pos_set_salesman_commission(uuid, numeric) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pos_commission_rates() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pos_list_salesmen() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pos_sales_set_salesman() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_set_salesman_commission(uuid, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_commission_rates() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_list_salesmen() TO authenticated, service_role;

-- >>> FILE: drizzle/migrations/0118_salesman_commission_private_pct.sql <<<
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

-- >>> FILE: drizzle/migrations/0119_salesman_commission_payouts.sql <<<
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

-- >>> FILE: drizzle/migrations/0120_salesman_commission_switch_custom_pct.sql <<<
ALTER TABLE public.pos_settings ADD COLUMN IF NOT EXISTS salesman_commission boolean;
COMMENT ON COLUMN public.pos_settings.salesman_commission IS 'Salesman commission switch: true = on, false = off, NULL = not chosen yet (on once any percentage is set).';
ALTER TABLE public.pos_sale_commission ADD COLUMN IF NOT EXISTS custom boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.pos_sale_commission.custom IS 'true when an admin/manager typed this percentage for the bill instead of the salesman''s usual one.';

CREATE OR REPLACE FUNCTION public.pos_salesman_commission_on(_ws uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(
    (SELECT s.salesman_commission FROM public.pos_settings s WHERE s.workspace_id = _ws),
    EXISTS (SELECT 1 FROM public.pos_salesman_commission c WHERE c.workspace_id = _ws AND c.pct > 0))
$$;

CREATE OR REPLACE FUNCTION public.pos_set_salesman_commission_on(_on boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('manage_users') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  IF _on IS NULL THEN RAISE EXCEPTION 'bad value'; END IF;
  INSERT INTO public.pos_settings(workspace_id, salesman_commission, updated_by) VALUES (ws, _on, auth.uid())
  ON CONFLICT (workspace_id) DO UPDATE SET salesman_commission = EXCLUDED.salesman_commission;
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, 'salesman_commission_switch', 'pos_settings', jsonb_build_object('on', _on), auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.pos_list_salesmen()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF NOT public.pos_can('view_pos') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  RETURN jsonb_build_object(
    'me', auth.uid(),
    'enabled', public.pos_salesman_commission_on(ws),
    'canCustom', public.pos_role(auth.uid()) IN ('admin', 'manager'),
    'canSwitch', public.pos_can('manage_users'),
    'members', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(trim(p.full_name), ''), 'User')) ORDER BY p.full_name)
      FROM public.profiles p
      WHERE p.workspace_id = ws AND p.is_active
        AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.workspace_id = ws)
    ), '[]'::jsonb));
END $$;

-- The custom percentage typed on a saved bill, for the people allowed to type one.
CREATE OR REPLACE FUNCTION public.pos_sale_custom_commission(_id uuid)
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace();
BEGIN
  IF public.pos_role(auth.uid()) NOT IN ('admin', 'manager') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  RETURN (SELECT c.pct FROM public.pos_sale_commission c WHERE c.sale_id = _id AND c.workspace_id = ws AND c.custom);
END $$;

CREATE OR REPLACE FUNCTION public.pos_sales_set_salesman()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE sid uuid; raw text; src record; has_c boolean := false; craw text; cfrom text; cp numeric; boss boolean;
BEGIN
  -- The custom percentage travels in the bill payload but never stays there: every staff member can read the bill row.
  IF jsonb_typeof(NEW.payload) = 'object' THEN
    has_c := NEW.payload ? 'commissionPct';
    craw := trim(coalesce(NEW.payload->>'commissionPct', ''));
    cfrom := NEW.payload->>'commissionFrom';
    NEW.payload := NEW.payload - 'commissionPct' - 'commissionFrom';
  END IF;
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  boss := public.pos_role(auth.uid()) IN ('admin', 'manager') AND public.pos_salesman_commission_on(NEW.workspace_id);
  IF has_c AND boss AND craw ~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' AND craw::numeric <= 100 THEN cp := craw::numeric; END IF;

  IF TG_OP = 'UPDATE' THEN
    -- An estimate edited in place: only an admin/manager changes or clears its custom percentage.
    IF has_c AND boss THEN
      IF cp IS NOT NULL THEN
        INSERT INTO public.pos_sale_commission(sale_id, workspace_id, pct, custom) VALUES (NEW.id, NEW.workspace_id, cp, true)
        ON CONFLICT (sale_id) DO UPDATE SET pct = EXCLUDED.pct, custom = true;
      ELSE
        DELETE FROM public.pos_sale_commission WHERE sale_id = NEW.id AND custom;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.salesman_id IS NULL THEN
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
  END IF;

  -- A return always follows its bill.
  IF NEW.doc_type = 'return' AND NEW.ref_sale_id IS NOT NULL THEN RETURN NEW; END IF;
  -- Re-saving a bill (edit / estimate to invoice) keeps the custom percentage it had, for the same salesman,
  -- unless an admin/manager decided again on this save.
  IF cp IS NULL AND NOT (has_c AND boss) AND cfrom ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT c.pct INTO cp FROM public.pos_sale_commission c JOIN public.pos_sales s ON s.id = c.sale_id
    WHERE s.id = cfrom::uuid AND s.workspace_id = NEW.workspace_id AND c.custom
      AND coalesce(s.salesman_id, s.created_by) = NEW.salesman_id;
  END IF;
  IF cp IS NOT NULL THEN PERFORM set_config('pos.custom_commission', NEW.id::text || ':' || cp::text, true); END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS pos_sales_salesman_edit ON public.pos_sales;
CREATE TRIGGER pos_sales_salesman_edit BEFORE UPDATE OF payload ON public.pos_sales FOR EACH ROW EXECUTE FUNCTION public.pos_sales_set_salesman();

CREATE OR REPLACE FUNCTION public.pos_sales_keep_commission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE p numeric; own boolean := false; cfg text := coalesce(current_setting('pos.custom_commission', true), '');
BEGIN
  IF auth.uid() IS NULL OR NEW.salesman_id IS NULL THEN RETURN NULL; END IF;
  IF NEW.doc_type = 'return' AND NEW.ref_sale_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.pos_sales s WHERE s.id = NEW.ref_sale_id AND s.workspace_id = NEW.workspace_id) THEN
    -- A return follows its bill, including "no percentage saved".
    SELECT c.pct INTO p FROM public.pos_sale_commission c WHERE c.sale_id = NEW.ref_sale_id AND c.workspace_id = NEW.workspace_id;
  ELSIF cfg LIKE NEW.id::text || ':%' THEN
    p := split_part(cfg, ':', 2)::numeric; own := true;
  ELSIF (SELECT s.salesman_commission FROM public.pos_settings s WHERE s.workspace_id = NEW.workspace_id) IS FALSE THEN
    -- Switched off: this bill earns no commission, even if the switch is turned on again later.
    p := 0;
  ELSE
    SELECT nullif(c.pct, 0) INTO p FROM public.pos_salesman_commission c WHERE c.workspace_id = NEW.workspace_id AND c.user_id = NEW.salesman_id;
  END IF;
  IF p IS NOT NULL THEN
    INSERT INTO public.pos_sale_commission(sale_id, workspace_id, pct, custom) VALUES (NEW.id, NEW.workspace_id, p, own) ON CONFLICT (sale_id) DO NOTHING;
  END IF;
  RETURN NULL;
END $$;

REVOKE EXECUTE ON FUNCTION public.pos_salesman_commission_on(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_sales_set_salesman() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_sales_keep_commission() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pos_set_salesman_commission_on(boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pos_sale_custom_commission(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pos_list_salesmen() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_set_salesman_commission_on(boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_sale_custom_commission(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_list_salesmen() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_salesman_commission_on(uuid) TO service_role;

-- >>> ADDED: bring six access rules in line with the live database <<<
-- The live database limits these to the user's own business; the files above leave an older, wider version.
DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins can update all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Workspace admins can view profiles" ON public.profiles;
DROP POLICY IF EXISTS "Workspace admins can update profiles" ON public.profiles;
CREATE POLICY "Workspace admins can view profiles" ON public.profiles FOR SELECT TO authenticated
  USING ((SELECT public.has_role(auth.uid(), 'admin'::public.app_role)) AND (workspace_id = (SELECT public.current_workspace())));
CREATE POLICY "Workspace admins can update profiles" ON public.profiles FOR UPDATE TO authenticated
  USING ((SELECT public.has_role(auth.uid(), 'admin'::public.app_role)) AND (workspace_id = (SELECT public.current_workspace()))) WITH CHECK ((SELECT public.has_role(auth.uid(), 'admin'::public.app_role)) AND (workspace_id = (SELECT public.current_workspace())));

DROP POLICY IF EXISTS "Users read own label settings" ON public.label_settings;
DROP POLICY IF EXISTS "Users insert own label settings" ON public.label_settings;
DROP POLICY IF EXISTS "Users update own label settings" ON public.label_settings;
DROP POLICY IF EXISTS "Users delete own label settings" ON public.label_settings;
CREATE POLICY "Users read own label settings" ON public.label_settings FOR SELECT TO authenticated
  USING ((auth.uid() = user_id) AND (workspace_id = (SELECT public.current_workspace())));
CREATE POLICY "Users insert own label settings" ON public.label_settings FOR INSERT TO authenticated
  WITH CHECK ((auth.uid() = user_id) AND (workspace_id = (SELECT public.current_workspace())));
CREATE POLICY "Users update own label settings" ON public.label_settings FOR UPDATE TO authenticated
  USING ((auth.uid() = user_id) AND (workspace_id = (SELECT public.current_workspace()))) WITH CHECK ((auth.uid() = user_id) AND (workspace_id = (SELECT public.current_workspace())));
CREATE POLICY "Users delete own label settings" ON public.label_settings FOR DELETE TO authenticated
  USING ((auth.uid() = user_id) AND (workspace_id = (SELECT public.current_workspace())));

-- >>> ADDED: two helper functions signed-in users can run in the live database <<<
GRANT EXECUTE ON FUNCTION public.firm_root(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.next_invoice_number() TO authenticated;

-- >>> ADDED: private storage box for shared invoice PDFs (10 MB per file) <<<
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('shared-docs', 'shared-docs', false, 10485760)
ON CONFLICT (id) DO NOTHING;
$hbpos_schema_file$, chr(13), '');
END $hbpos_run$;
