-- H2 final decisions (additive; applies after 0126):
--   1. Firm PIN change / removal needs the CURRENT Firm PIN (guarded like every PIN check). The old client-callable
--      pos_set_firm_pin stays as an internal helper only.
--   2. Forgotten Firm PIN: recovery needs a fresh owner re-authentication ticket. Tickets can ONLY be written by the
--      server (service_role) after it re-checked the owner's password (+ MFA code when a factor is enrolled).
--      A ticket is single-use, 5 minutes, bound to one user and one firm.
--      The old "owner clears a firm lock without any PIN" route is closed (a stolen session could brute-force with it).
--   3. Manufacturing PIN stays admin-only (pos_set_mfg_pin, unchanged - covered by tests).
--   4/5. Manager PIN rules stay as 0126 made them (unchanged - covered by tests).
--   6. Audit integrity: clients can no longer write 'pin_override' (or any trusted approval event) through pos_log_event.
--      Trusted events are written only inside the server-side function that accepted the PIN.
-- Needs 0126. Not applied automatically.

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_secret_attempt(text,uuid,text,text)') IS NULL OR to_regclass('public.pos_secret_guard') IS NULL
     OR to_regprocedure('public.pos_set_manager_pin(text,text)') IS NULL THEN
    RAISE EXCEPTION '0126 must be applied before 0127';
  END IF;
  IF to_regprocedure('public.pos_set_firm_pin(uuid,text)') IS NULL OR to_regprocedure('public.pos_log_event(text,text,uuid,jsonb)') IS NULL
     OR to_regprocedure('public.pos_check_sale_payload(jsonb)') IS NULL OR to_regprocedure('public.pos_cancel_sale_with_pin(uuid,text,text)') IS NULL THEN
    RAISE EXCEPTION 'firm PIN / audit functions are missing - check the database before applying 0127';
  END IF;
END
$pre$;

-- ===== A) Audit integrity =====
-- Trusted events are written by this internal helper only (not callable by clients).
CREATE OR REPLACE FUNCTION public.pos_audit_trusted(_action text, _entity text, _entity_id uuid, _details jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (public.current_workspace(), _action, _entity, _entity_id, coalesce(_details, '{}'::jsonb) - 'pin' - 'password', auth.uid());
END
$function$;
REVOKE ALL ON FUNCTION public.pos_audit_trusted(text, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- Client-callable logger: ordinary app events only.
CREATE OR REPLACE FUNCTION public.pos_log_event(_action text, _entity text, _entity_id uuid, _details jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_team_member(auth.uid()) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF _action NOT IN ('reprint','print','backup','export','print_error') THEN RAISE EXCEPTION 'Invalid event'; END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (public.current_workspace(), _action, left(coalesce(_entity,'app'),40), _entity_id, coalesce(_details,'{}'::jsonb) - 'password' - 'pin', auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.pos_log_event(text,text,uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_log_event(text,text,uuid,jsonb) TO authenticated;

-- Unlock box: the approval is recorded only when the server accepted the PIN.
CREATE OR REPLACE FUNCTION public.pos_pin_check(_pin text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE st text := public.pos_pin_attempt(_pin);
BEGIN
  IF st = 'ok' THEN PERFORM public.pos_audit_trusted('pin_override', 'pos', NULL, jsonb_build_object('via', 'unlock')); END IF;
  RETURN CASE WHEN st = 'ok' THEN jsonb_build_object('ok', true)
              WHEN st LIKE 'locked:%' THEN jsonb_build_object('ok', false, 'locked', true, 'retry_after', split_part(st, ':', 2)::int)
              ELSE jsonb_build_object('ok', false) END;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_pin_check(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_pin_check(text) TO authenticated;

-- Cancel with PIN.
CREATE OR REPLACE FUNCTION public.pos_cancel_sale_with_pin(_id uuid, _reason text, _pin text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE st text := public.pos_pin_attempt(_pin);
BEGIN
  IF st <> 'ok' THEN RETURN jsonb_build_object('ok', false, 'error', public.pos_pin_message(st), 'pin_rejected', true); END IF;
  PERFORM public.pos_cancel_sale_core(_id, coalesce(_reason, '') || ' (PIN override)');
  PERFORM public.pos_audit_trusted('pin_override', 'pos_sale', _id, jsonb_build_object('via', 'cancel_sale'));
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.pos_cancel_sale_with_pin(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_cancel_sale_with_pin(uuid, text, text) TO authenticated;

-- Sale / invoice approvals: the check function that accepts the PIN is wrapped; one trusted row per transaction.
DO $mig$
BEGIN
  IF to_regprocedure('public.pos_check_sale_payload_core(jsonb)') IS NULL THEN
    ALTER FUNCTION public.pos_check_sale_payload(jsonb) RENAME TO pos_check_sale_payload_core;
  END IF;
END
$mig$;
REVOKE ALL ON FUNCTION public.pos_check_sale_payload_core(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_check_sale_payload(_p jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.pos_check_sale_payload_core(_p);
  IF nullif(btrim(coalesce(_p->>'manager_pin','')), '') IS NOT NULL
     AND current_setting('pos.pin_override', true) = auth.uid()::text
     AND coalesce(current_setting('pos.pin_audited', true), '') <> auth.uid()::text THEN
    PERFORM set_config('pos.pin_audited', auth.uid()::text, true);
    PERFORM public.pos_audit_trusted('pin_override', 'pos_sale', NULL, jsonb_build_object('via', 'sale_approval', 'doc_type', coalesce(_p->>'doc_type', 'sale')));
  END IF;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_check_sale_payload(jsonb) FROM PUBLIC, anon, authenticated;

-- ===== B) Firm PIN change needs the current Firm PIN =====
REVOKE ALL ON FUNCTION public.pos_set_firm_pin(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_set_firm_pin_guarded(_firm uuid, _new text, _current text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE uid uuid := auth.uid(); h text; st text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT (_firm = uid AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND workspace_id = uid AND role = 'admin'))
     AND NOT EXISTS (SELECT 1 FROM public.pos_firms WHERE id = _firm AND owner_id = uid) THEN
    RAISE EXCEPTION 'Firm not found';
  END IF;
  IF coalesce(_new, '') <> '' AND _new !~ '^[0-9]{4,8}$' THEN RAISE EXCEPTION 'PIN must be 4 to 8 digits'; END IF;
  SELECT pin_hash INTO h FROM public.pos_firms WHERE id = _firm;
  IF h IS NOT NULL THEN
    IF coalesce(_current, '') = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'Current Firm PIN required', 'pin_rejected', true); END IF;
    st := public.pos_secret_attempt('firm', _firm, h, _current);
    IF st <> 'ok' THEN RETURN jsonb_build_object('ok', false, 'error', public.pos_secret_message('firm', st), 'pin_rejected', true); END IF;
  END IF;
  PERFORM public.pos_set_firm_pin(_firm, _new);
  RETURN jsonb_build_object('ok', true);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_set_firm_pin_guarded(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_set_firm_pin_guarded(uuid, text, text) TO authenticated;

-- ===== C) Owner re-authentication tickets + forgotten Firm PIN recovery =====
CREATE TABLE IF NOT EXISTS public.pos_owner_reauth (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('firm_pin_reset')),
  subject_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.pos_owner_reauth ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_owner_reauth FROM PUBLIC, anon, authenticated;

-- Password-guess throttle kept by the server function (service_role only).
CREATE TABLE IF NOT EXISTS public.pos_owner_reauth_guard (
  user_id uuid PRIMARY KEY,
  fails integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_fail_at timestamptz
);
ALTER TABLE public.pos_owner_reauth_guard ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_owner_reauth_guard FROM PUBLIC, anon, authenticated;

-- _event 'check' -> seconds still locked (0 = free); 'fail' -> count a failure; 'ok' -> reset.
CREATE OR REPLACE FUNCTION public.pos_reauth_throttle(_user uuid, _event text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE g public.pos_owner_reauth_guard%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('reauth:' || _user::text, 0));
  INSERT INTO public.pos_owner_reauth_guard(user_id) VALUES (_user) ON CONFLICT DO NOTHING;
  SELECT * INTO g FROM public.pos_owner_reauth_guard WHERE user_id = _user FOR UPDATE;
  IF _event = 'ok' THEN
    UPDATE public.pos_owner_reauth_guard SET fails = 0, locked_until = NULL WHERE user_id = _user; RETURN 0;
  END IF;
  IF g.locked_until IS NOT NULL AND g.locked_until > now() THEN RETURN ceil(extract(epoch FROM g.locked_until - now()))::int; END IF;
  IF _event = 'fail' THEN
    IF g.last_fail_at IS NOT NULL AND g.last_fail_at < now() - interval '1 hour' THEN g.fails := 0; END IF;
    g.fails := g.fails + 1;
    IF g.fails >= 5 THEN
      UPDATE public.pos_owner_reauth_guard SET fails = 0, last_fail_at = now(), locked_until = now() + interval '15 minutes' WHERE user_id = _user;
      RETURN 900;
    END IF;
    UPDATE public.pos_owner_reauth_guard SET fails = g.fails, last_fail_at = now(), locked_until = NULL WHERE user_id = _user;
  END IF;
  RETURN 0;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_reauth_throttle(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_reauth_throttle(uuid, text) TO service_role;

-- Written by the server only, after password (+MFA) were verified. Replaces any older open ticket.
CREATE OR REPLACE FUNCTION public.pos_reauth_issue(_user uuid, _purpose text, _subject uuid)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE exp timestamptz := now() + interval '5 minutes';
BEGIN
  IF NOT (_subject = _user AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user AND workspace_id = _user AND role = 'admin'))
     AND NOT EXISTS (SELECT 1 FROM public.pos_firms WHERE id = _subject AND owner_id = _user) THEN
    RAISE EXCEPTION 'Firm not found';
  END IF;
  UPDATE public.pos_owner_reauth SET used_at = now() WHERE user_id = _user AND purpose = _purpose AND used_at IS NULL;
  INSERT INTO public.pos_owner_reauth(user_id, purpose, subject_id, expires_at) VALUES (_user, _purpose, _subject, exp);
  RETURN exp;
END
$function$;
REVOKE ALL ON FUNCTION public.pos_reauth_issue(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_reauth_issue(uuid, text, uuid) TO service_role;

-- Owner sets a NEW Firm PIN after recovery. Consumes the ticket atomically; no ticket = refused.
CREATE OR REPLACE FUNCTION public.pos_reset_firm_pin(_firm uuid, _new text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF coalesce(_new, '') !~ '^[0-9]{4,8}$' THEN RAISE EXCEPTION 'PIN must be 4 to 8 digits'; END IF;
  UPDATE public.pos_owner_reauth SET used_at = now()
   WHERE id = (SELECT id FROM public.pos_owner_reauth
                WHERE user_id = uid AND purpose = 'firm_pin_reset' AND subject_id = _firm AND used_at IS NULL AND expires_at > now()
                ORDER BY created_at DESC LIMIT 1 FOR UPDATE);
  IF NOT FOUND THEN RAISE EXCEPTION 'Owner re-authentication required'; END IF;
  PERFORM public.pos_set_firm_pin(_firm, _new);   -- owner check + audit 'firm_pin_change'
  UPDATE public.pos_secret_guard SET fails = 0, locked_until = NULL, lock_logged = false, window_start = NULL WHERE scope = 'firm' AND subject_id = _firm;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (_firm, 'firm_pin_reset', 'firm', _firm, jsonb_build_object('reauth', true), uid);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_reset_firm_pin(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_reset_firm_pin(uuid, text) TO authenticated;

-- A firm lock can no longer be cleared with a button: it times out, or the owner recovers the PIN with re-authentication.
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
    RAISE EXCEPTION 'A Firm PIN lock clears itself; if the PIN is forgotten use Firm PIN recovery (needs your password)';
  ELSE
    RAISE EXCEPTION 'Unknown scope';
  END IF;
  INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
  VALUES (ws, _scope || '_pin_lock_cleared', 'pos_pin', jsonb_build_object('scope', CASE WHEN _user IS NULL THEN 'all' ELSE 'user' END), uid);
END
$function$;
REVOKE ALL ON FUNCTION public.pos_secret_clear_lockout(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_secret_clear_lockout(text, uuid) TO authenticated;
