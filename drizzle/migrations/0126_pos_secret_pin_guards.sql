-- H2 hardening, part 2 (additive; applies after 0125):
--   1. Manufacturing PIN  (pos_settings.mfg_pin_hash)  : failed attempts counted and locked out on the server
--   2. Firm-switch PIN    (pos_firms.pin_hash)         : same, per target firm and user
--   3. Manager-PIN changes: only the admin (owner) can set/clear it freely; anyone else with the 'settings' permission
--      must prove the CURRENT manager PIN (itself guarded), and cannot create the first PIN
--
-- These PINs are different secrets with different meaning from the POS manager PIN, so they get their OWN counters
-- (a locked manager PIN never locks manufacturing or firm switching, and the other way round):
--   manufacturing : only an admin or a 'mfg_settings' user may even try; a correct PIN opens an 8-hour unlock for that user
--   firm switch   : only the firm's owner may try; a correct PIN moves the signed-in owner into that firm
-- Same lock ladder as 0125 (5 free wrong PINs, then 1,2,4,8,16,32,60 minutes; correct PIN refused while locked; 12 h idle reset;
-- 40 wrong PINs by all users in 15 minutes pause that one secret for 5 minutes).
-- A wrong PIN is RETURNED, never raised, so the failure counter commits.
-- Needs 0125. Not applied automatically.

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_pin_attempt(text)') IS NULL OR to_regclass('public.pos_pin_guard') IS NULL THEN
    RAISE EXCEPTION '0125 must be applied before 0126';
  END IF;
  IF to_regprocedure('public.pos_verify_mfg_pin(text)') IS NULL OR to_regclass('public.pos_mfg_unlocks') IS NULL
     OR to_regprocedure('public.pos_switch_firm(uuid,text)') IS NULL OR to_regclass('public.pos_firms') IS NULL
     OR to_regprocedure('public.pos_save_settings(jsonb,text)') IS NULL OR to_regprocedure('public.pos_is_admin()') IS NULL THEN
    RAISE EXCEPTION 'manufacturing / firm / settings PIN functions are missing - check the database before applying 0126';
  END IF;
END
$pre$;

-- 1) Counters for the two secrets. Never holds a PIN or hash.
CREATE TABLE IF NOT EXISTS public.pos_secret_guard (
  scope text NOT NULL CHECK (scope IN ('mfg', 'firm')),
  subject_id uuid NOT NULL,              -- the business (mfg) or the target firm (firm)
  user_id uuid NOT NULL,                 -- all zeros = backstop row for the whole subject
  fails integer NOT NULL DEFAULT 0,
  last_fail_at timestamptz,
  window_start timestamptz,
  locked_until timestamptz,
  lock_logged boolean NOT NULL DEFAULT false,
  lockouts integer NOT NULL DEFAULT 0,
  PRIMARY KEY (scope, subject_id, user_id)
);
ALTER TABLE public.pos_secret_guard ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_secret_guard FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_secret_message(_scope text, _status text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN _status LIKE 'locked:%'
    THEN (CASE _scope WHEN 'mfg' THEN 'Manufacturing PIN' ELSE 'Firm PIN' END) || ' is locked for '
         || greatest(1, ceil(split_part(_status, ':', 2)::numeric / 60))::int || ' minute(s) after too many wrong attempts'
    ELSE (CASE _scope WHEN 'mfg' THEN 'Incorrect manufacturing PIN' ELSE 'Incorrect firm PIN' END) END
$$;
REVOKE ALL ON FUNCTION public.pos_secret_message(text, text) FROM PUBLIC, anon, authenticated;

-- The caller has ALREADY decided that this user may try this secret; this only counts and compares.
-- Returns 'ok' | 'wrong' | 'locked:<seconds>' | 'nopin' | 'denied'. Never raises on a wrong PIN.
CREATE OR REPLACE FUNCTION public.pos_secret_attempt(_scope text, _subject uuid, _hash text, _pin text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  uid uuid := auth.uid();
  nil constant uuid := '00000000-0000-0000-0000-000000000000';
  t timestamptz := clock_timestamp();
  g public.pos_secret_guard%rowtype;
  nf integer; secs integer; lock_to timestamptz; agg_fails integer; agg_lock timestamptz;
BEGIN
  IF uid IS NULL OR _subject IS NULL OR _scope NOT IN ('mfg', 'firm') THEN RETURN 'denied'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pos_secret:' || _scope || ':' || _subject::text || ':' || uid::text, 0));
  INSERT INTO public.pos_secret_guard(scope, subject_id, user_id) VALUES (_scope, _subject, uid) ON CONFLICT DO NOTHING;
  SELECT * INTO g FROM public.pos_secret_guard WHERE scope = _scope AND subject_id = _subject AND user_id = uid FOR UPDATE;

  IF g.fails > 0 AND g.last_fail_at IS NOT NULL AND g.last_fail_at < t - interval '12 hours' THEN
    UPDATE public.pos_secret_guard SET fails = 0, locked_until = NULL, lock_logged = false WHERE scope = _scope AND subject_id = _subject AND user_id = uid;
    g.fails := 0; g.locked_until := NULL;
  END IF;
  IF g.locked_until IS NOT NULL AND g.locked_until > t THEN
    IF NOT g.lock_logged THEN
      UPDATE public.pos_secret_guard SET lock_logged = true WHERE scope = _scope AND subject_id = _subject AND user_id = uid;
      INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
      VALUES (_subject, _scope || '_pin_blocked', 'pos_pin', jsonb_build_object('locked_until', g.locked_until), uid);
    END IF;
    RETURN 'locked:' || ceil(extract(epoch FROM g.locked_until - t))::int;
  END IF;
  SELECT locked_until INTO agg_lock FROM public.pos_secret_guard WHERE scope = _scope AND subject_id = _subject AND user_id = nil;
  IF agg_lock IS NOT NULL AND agg_lock > t THEN RETURN 'locked:' || ceil(extract(epoch FROM agg_lock - t))::int; END IF;

  IF _hash IS NULL THEN RETURN 'nopin'; END IF;
  IF coalesce(_pin, '') <> '' AND extensions.crypt(_pin, _hash) = _hash THEN
    IF g.fails > 0 OR g.locked_until IS NOT NULL THEN
      UPDATE public.pos_secret_guard SET fails = 0, locked_until = NULL, lock_logged = false WHERE scope = _scope AND subject_id = _subject AND user_id = uid;
    END IF;
    RETURN 'ok';
  END IF;

  nf := g.fails + 1;
  secs := CASE WHEN nf >= 6 THEN least(3600, 60 * (1 << least(nf - 6, 6))) ELSE 0 END;
  lock_to := CASE WHEN secs > 0 THEN t + make_interval(secs => secs) ELSE NULL END;
  UPDATE public.pos_secret_guard SET fails = nf, last_fail_at = t, locked_until = lock_to, lock_logged = false,
         lockouts = lockouts + CASE WHEN secs > 0 THEN 1 ELSE 0 END
   WHERE scope = _scope AND subject_id = _subject AND user_id = uid;
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
  VALUES (_subject, _scope || '_pin_failed', 'pos_pin', jsonb_build_object('attempt', nf, 'locked_seconds', secs), uid);

  INSERT INTO public.pos_secret_guard(scope, subject_id, user_id, fails, window_start, last_fail_at) VALUES (_scope, _subject, nil, 1, t, t)
  ON CONFLICT (scope, subject_id, user_id) DO UPDATE SET
    fails = CASE WHEN public.pos_secret_guard.window_start IS NULL OR public.pos_secret_guard.window_start < t - interval '15 minutes' THEN 1 ELSE public.pos_secret_guard.fails + 1 END,
    window_start = CASE WHEN public.pos_secret_guard.window_start IS NULL OR public.pos_secret_guard.window_start < t - interval '15 minutes' THEN t ELSE public.pos_secret_guard.window_start END,
    last_fail_at = t
  RETURNING fails INTO agg_fails;
  IF agg_fails >= 40 THEN
    UPDATE public.pos_secret_guard SET locked_until = t + interval '5 minutes', fails = 0, window_start = NULL WHERE scope = _scope AND subject_id = _subject AND user_id = nil;
    INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
    VALUES (_subject, _scope || '_pin_business_cooldown', 'pos_pin', jsonb_build_object('minutes', 5), uid);
  END IF;
  RETURN 'wrong';
END
$function$;
REVOKE ALL ON FUNCTION public.pos_secret_attempt(text, uuid, text, text) FROM PUBLIC, anon, authenticated;

-- 2) Manufacturing PIN. Same name and boolean answer as before (so every caller keeps working); the 0114 rules are kept:
--    only an admin or a mfg_settings user may try; no PIN set = open; a correct PIN opens an 8 hour unlock for that user.
CREATE OR REPLACE FUNCTION public.pos_mfg_try(_pin text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE ws uuid := public.current_workspace(); h text; st text;
BEGIN
  IF ws IS NULL OR NOT (public.pos_is_admin() OR public.pos_can('mfg_settings')) THEN RETURN 'denied'; END IF;
  SELECT mfg_pin_hash INTO h FROM public.pos_settings WHERE workspace_id = ws;
  IF h IS NULL THEN RETURN 'ok'; END IF;
  st := public.pos_secret_attempt('mfg', ws, h, _pin);
  IF st = 'ok' THEN
    INSERT INTO public.pos_mfg_unlocks(user_id, workspace_id, expires_at) VALUES (auth.uid(), ws, now() + interval '8 hours')
    ON CONFLICT (user_id, workspace_id) DO UPDATE SET expires_at = EXCLUDED.expires_at;
  END IF;
  RETURN st;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_mfg_try(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_verify_mfg_pin(_pin text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
BEGIN
  RETURN public.pos_mfg_try(_pin) = 'ok';
END
$function$;

CREATE OR REPLACE FUNCTION public.pos_mfg_pin_check(_pin text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE st text := public.pos_mfg_try(_pin);
BEGIN
  RETURN CASE WHEN st = 'ok' THEN jsonb_build_object('ok', true)
              WHEN st LIKE 'locked:%' THEN jsonb_build_object('ok', false, 'locked', true, 'retry_after', split_part(st, ':', 2)::int)
              ELSE jsonb_build_object('ok', false) END;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_mfg_pin_check(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_mfg_pin_check(text) TO authenticated;

-- 3) Firm switch. The old function raised on a wrong PIN (which would undo the count), so it is closed to clients and
--    replaced by one that returns the refusal. Same authorisation as 0073: the firm's owner only.
REVOKE EXECUTE ON FUNCTION public.pos_switch_firm(uuid, text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.pos_switch_firm_guarded(_id uuid, _pin text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE uid uuid := auth.uid(); h text; st text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT (_id = uid AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND workspace_id = uid AND role = 'admin'))
     AND NOT EXISTS (SELECT 1 FROM public.pos_firms WHERE id = _id AND owner_id = uid) THEN
    RAISE EXCEPTION 'Firm not found';
  END IF;
  SELECT pin_hash INTO h FROM public.pos_firms WHERE id = _id;
  IF h IS NOT NULL THEN
    IF coalesce(_pin, '') = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'Firm PIN required', 'pin_rejected', true); END IF;
    st := public.pos_secret_attempt('firm', _id, h, _pin);
    IF st <> 'ok' THEN RETURN jsonb_build_object('ok', false, 'error', public.pos_secret_message('firm', st), 'pin_rejected', true); END IF;
  END IF;
  UPDATE public.profiles SET workspace_id = _id WHERE id = uid;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, created_by) VALUES (_id, 'switch', 'firm', _id, uid);
  RETURN jsonb_build_object('ok', true);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_switch_firm_guarded(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_switch_firm_guarded(uuid, text) TO authenticated;

-- 4) Manager-PIN changes.
--    pos_save_settings keeps working for everything except the PIN: a PIN passed through it needs the admin (owner).
DO $mig$
BEGIN
  IF to_regprocedure('public.pos_save_settings_unchecked(jsonb,text)') IS NULL THEN
    ALTER FUNCTION public.pos_save_settings(jsonb, text) RENAME TO pos_save_settings_unchecked;
  END IF;
END
$mig$;
REVOKE ALL ON FUNCTION public.pos_save_settings_unchecked(jsonb, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_save_settings(_config jsonb, _pin text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
BEGIN
  IF _pin IS NOT NULL AND NOT public.pos_is_admin() THEN
    RAISE EXCEPTION 'Only the owner/admin can change the manager PIN here; use the PIN change that asks for the current PIN';
  END IF;
  PERFORM public.pos_save_settings_unchecked(_config, _pin);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_save_settings(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_save_settings(jsonb, text) TO authenticated;

--    Set / change / clear the manager PIN. Admin (owner): as before, no current PIN needed (so a forgotten PIN can be reset).
--    Anyone else with 'settings': must give the current PIN (guarded like every manager-PIN check), and cannot create the first one.
CREATE OR REPLACE FUNCTION public.pos_set_manager_pin(_new text, _current text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid(); h text; st text; adm boolean := public.pos_is_admin(); clearing boolean := coalesce(_new, '') = '';
BEGIN
  IF ws IS NULL OR NOT public.pos_can('settings') THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
  IF NOT clearing AND _new !~ '^\d{4,8}$' THEN RAISE EXCEPTION 'PIN 4-8 digits'; END IF;
  SELECT pin_hash INTO h FROM public.pos_settings WHERE workspace_id = ws;
  IF NOT adm THEN
    IF h IS NULL THEN RAISE EXCEPTION 'Only the owner/admin can set the first manager PIN'; END IF;
    st := public.pos_pin_attempt(_current);
    IF st <> 'ok' THEN RETURN jsonb_build_object('ok', false, 'error', public.pos_pin_message(st), 'pin_rejected', true); END IF;
  END IF;
  INSERT INTO public.pos_settings(workspace_id, config, updated_by) VALUES (ws, '{}'::jsonb, uid) ON CONFLICT (workspace_id) DO NOTHING;
  UPDATE public.pos_settings
     SET pin_hash = CASE WHEN clearing THEN NULL ELSE extensions.crypt(_new, extensions.gen_salt('bf')) END, updated_at = now(), updated_by = uid
   WHERE workspace_id = ws;
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, 'manager_pin_change', 'pos_settings', jsonb_build_object('cleared', clearing, 'by_admin', adm, 'verified_current', NOT adm), uid);
  RETURN jsonb_build_object('ok', true);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_set_manager_pin(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_set_manager_pin(text, text) TO authenticated;

-- 5) Lock clearing for the two new secrets (admin / owner). Manufacturing: admin of the business. Firm: the firm's owner.
CREATE OR REPLACE FUNCTION public.pos_secret_clear_lockout(_scope text, _user uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ws uuid := public.current_workspace(); uid uuid := auth.uid();
BEGIN
  IF _scope = 'mfg' THEN
    IF NOT public.pos_is_admin() THEN RAISE EXCEPTION 'Ijazat nahi'; END IF;
    UPDATE public.pos_secret_guard SET fails = 0, locked_until = NULL, lock_logged = false, window_start = NULL
     WHERE scope = 'mfg' AND subject_id = ws AND (_user IS NULL OR user_id = _user);
  ELSIF _scope = 'firm' THEN
    -- the firm owner clears his own locks on the firms he owns
    UPDATE public.pos_secret_guard SET fails = 0, locked_until = NULL, lock_logged = false, window_start = NULL
     WHERE scope = 'firm' AND user_id IN (uid, '00000000-0000-0000-0000-000000000000')
       AND (subject_id = uid OR subject_id IN (SELECT id FROM public.pos_firms WHERE owner_id = uid));
  ELSE
    RAISE EXCEPTION 'Unknown scope';
  END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, _scope || '_pin_lock_cleared', 'pos_pin', jsonb_build_object('scope', CASE WHEN _user IS NULL THEN 'all' ELSE 'user' END), uid);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_secret_clear_lockout(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_secret_clear_lockout(text, uuid) TO authenticated;
