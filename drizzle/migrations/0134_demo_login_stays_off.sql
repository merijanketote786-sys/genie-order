-- H7 follow-up: keep the demo login off, and make its switch work on Supabase (additive; applies after 0133).
--
-- Found by applying 0121-0133 to a copy of the 0120 schema with pgcrypto in the "extensions" schema, as Supabase installs it:
--   1. public.demo_account_set_enabled() (0133) ran with search_path = public only, so crypt() / gen_salt() were not found and BOTH
--      "enable" and "disable" failed. Same function here, with "extensions" in its search_path.
--   2. public.pos_reset_demo_workspace() (0082, run daily by the scheduler) still wrote the publicly known password back to the demo login.
--      The 0133 ban kept the login closed, but a later "enable" with a private password would have been undone by the next reset.
--      The reset no longer touches the password; it restores the sample data only. Every other line of the function is unchanged.
-- No table or business data is changed. Needs 0133. Not applied automatically.

DO $pre$
BEGIN
  IF to_regprocedure('public.demo_account_set_enabled(boolean,text)') IS NULL THEN RAISE EXCEPTION '0133 must be applied before 0134'; END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.demo_account_set_enabled(_enabled boolean, _password text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions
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

-- Patch the live definition instead of restating 120 lines of sample data. Absent function (never seeded): nothing to do.
DO $patch$
DECLARE def text; fixed text;
BEGIN
  IF to_regprocedure('public.pos_reset_demo_workspace()') IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef('public.pos_reset_demo_workspace()'::regprocedure);
  fixed := regexp_replace(def, 'encrypted_password\s*=\s*crypt\(''[^'']*'',\s*gen_salt\(''bf''\)\),\s*', '');
  IF fixed <> def THEN EXECUTE fixed; END IF;
  IF position('encrypted_password' IN pg_get_functiondef('public.pos_reset_demo_workspace()'::regprocedure)) > 0 THEN
    RAISE EXCEPTION '0134: pos_reset_demo_workspace still sets the demo password; review it before applying';
  END IF;
END
$patch$;

-- The daily reset may have restored the known password since 0133 ran. Randomise it again; the ban (if any) is left as it is.
UPDATE auth.users
SET encrypted_password = extensions.crypt(gen_random_uuid()::text, extensions.gen_salt('bf'))
WHERE id = '11111111-1111-4111-8111-111111111111' AND email = 'demo@hbpos.demo' AND banned_until > now();
