-- H6/H7: platform owner, signup and demo account hardening (additive; applies after 0132).
--
-- H6  The platform owner was whoever held one hardcoded e-mail address. On any fresh or self-hosted database the first person to
--     register (and confirm) that address became platform owner with no trusted setup step, and handle_new_user / the
--     grant_admin_for_owner_email trigger gave two hardcoded addresses special treatment.
--       * public.platform_owners is the only source of platform-owner identity. RLS is on and there is no client policy: only
--         service_role (or an operator running SQL) can read or change it.
--       * is_platform_owner() = signed-in AND listed in platform_owners AND workspace admin. No e-mail comparison any more.
--       * The existing owner is carried over once by a backfill (continuity), so nothing changes for the current deployment.
--       * public.bootstrap_platform_owner(uuid) is the explicit trusted setup: service_role only, only while the table is empty, only for
--         an existing, confirmed workspace admin.
--       * handle_new_user no longer treats any e-mail specially: every public signup gets its OWN workspace (workspace-scoped admin, as
--         before) and can never become platform owner. grant_admin_for_owner_email becomes a no-op.
-- H6  Mobile (phone) signups wait for owner approval, but that was only checked in the browser. current_workspace() now returns NULL for a
--     signup that is still pending, so RLS and the SECURITY DEFINER RPCs refuse the session even when called directly.
-- H7  0079 created a public demo admin login (known password) in every database. This migration locks it: random password + banned until 2999.
--     (A finite date on purpose: Supabase Auth cannot read banned_until = infinity and then fails to list or load ANY user.)
--     public.demo_account_set_enabled(boolean, text) (service_role only) re-enables it explicitly, with an operator-chosen password, on a
--     demo / staging database only.
-- Needs 0132. Not applied automatically.

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_check_line_products(jsonb,text)') IS NULL THEN RAISE EXCEPTION '0132 must be applied before 0133'; END IF;
  IF to_regclass('public.signup_requests') IS NULL THEN RAISE EXCEPTION '0055 (signup_requests) must be applied before 0133'; END IF;
  IF to_regprocedure('public.has_role(uuid,app_role)') IS NULL THEN RAISE EXCEPTION 'has_role(uuid,app_role) is missing'; END IF;
END
$pre$;

-- ---------------------------------------------------------------- H6: trusted platform-owner list
CREATE TABLE IF NOT EXISTS public.platform_owners (
  user_id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.platform_owners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_owners FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.platform_owners TO service_role;

-- One-time continuity: the account that was platform owner by e-mail stays platform owner. Nothing here runs again.
INSERT INTO public.platform_owners (user_id)
SELECT u.id FROM auth.users u
WHERE lower(u.email) = 'hhtraders008@gmail.com' AND u.email_confirmed_at IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.is_platform_owner()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.platform_owners po WHERE po.user_id = auth.uid())
    AND public.has_role(auth.uid(), 'admin');
$$;
REVOKE ALL ON FUNCTION public.is_platform_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_owner() TO authenticated, service_role;

-- Server-side helper (service_role only): is this user a platform owner? Used to protect the owner account from other admins.
CREATE OR REPLACE FUNCTION public.is_platform_owner_user(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.platform_owners WHERE user_id = _user_id) $$;
REVOKE ALL ON FUNCTION public.is_platform_owner_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_platform_owner_user(uuid) TO service_role;

-- Explicit trusted setup. service_role / operator only; only while there is no platform owner yet.
CREATE OR REPLACE FUNCTION public.bootstrap_platform_owner(_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.platform_owners) THEN
    RAISE EXCEPTION 'A platform owner already exists; add further owners with SQL by the database operator';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = _user_id AND email_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'User not found or e-mail not confirmed';
  END IF;
  IF NOT public.has_role(_user_id, 'admin') THEN
    RAISE EXCEPTION 'The user must already be a workspace admin';
  END IF;
  INSERT INTO public.platform_owners (user_id) VALUES (_user_id);
END
$$;
REVOKE ALL ON FUNCTION public.bootstrap_platform_owner(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bootstrap_platform_owner(uuid) TO service_role;

-- ---------------------------------------------------------------- H6: no e-mail based privilege at signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  -- Every public signup gets its own tenant (workspace = its own id); admin there is workspace-scoped, never platform-wide.
  INSERT INTO public.profiles (id, full_name, workspace_id, role)
  VALUES (NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', ''),
    NEW.id, 'admin')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role, workspace_id)
  VALUES (NEW.id, 'admin'::app_role, (SELECT workspace_id FROM public.profiles WHERE id = NEW.id))
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.grant_admin_for_owner_email()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  RETURN NEW; -- retired: no e-mail address grants a role any more
END;
$function$;

-- ---------------------------------------------------------------- H6: pending signups are refused by the database
-- Same definition as the newest earlier one (supabase baseline 20260916081713: SECURITY DEFINER, search_path public, caller's own profile) plus: a phone signup that the owner has not approved yet has no
-- workspace. It mirrors flag_phone_signup (0055), which only creates a request for a user in their own workspace.
CREATE OR REPLACE FUNCTION public.current_workspace()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.workspace_id FROM public.profiles p
  WHERE p.id = auth.uid()
    AND NOT (p.workspace_id = p.id AND EXISTS (SELECT 1 FROM public.signup_requests s WHERE s.user_id = p.id AND s.approved_at IS NULL))
$$;
REVOKE ALL ON FUNCTION public.current_workspace() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_workspace() TO authenticated, service_role;

-- ---------------------------------------------------------------- H7: demo account is off unless an operator turns it on
UPDATE auth.users
SET encrypted_password = crypt(gen_random_uuid()::text, gen_salt('bf')), banned_until = '2999-01-01 00:00:00+00'
WHERE id = '11111111-1111-4111-8111-111111111111' AND email = 'demo@hbpos.demo';

CREATE OR REPLACE FUNCTION public.demo_account_set_enabled(_enabled boolean, _password text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF _enabled THEN
    IF _password IS NULL OR length(_password) < 12 THEN RAISE EXCEPTION 'Choose a demo password of at least 12 characters'; END IF;
    UPDATE auth.users SET encrypted_password = crypt(_password, gen_salt('bf')), banned_until = NULL
    WHERE id = '11111111-1111-4111-8111-111111111111' AND email = 'demo@hbpos.demo';
  ELSE
    UPDATE auth.users SET encrypted_password = crypt(gen_random_uuid()::text, gen_salt('bf')), banned_until = '2999-01-01 00:00:00+00'
    WHERE id = '11111111-1111-4111-8111-111111111111' AND email = 'demo@hbpos.demo';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION public.demo_account_set_enabled(boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_account_set_enabled(boolean, text) TO service_role;
