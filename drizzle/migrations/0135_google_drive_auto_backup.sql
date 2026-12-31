-- Automatic Google Drive backups, one connection per firm (additive; touches no existing table, function or row).
--
--   pos_drive_backup            the firm's Drive connection and schedule. RLS on, no client policy: only the server (service_role) reads it,
--                               because it holds the encrypted Google token.
--   pos_drive_next_run          next run time for a schedule, in Pakistan time.
--   pos_drive_may_backup        is this user still an active admin of the firm? Checked again before every run, so a removed admin's Drive
--                               stops receiving the firm's data.
--   pos_drive_claim             takes one due firm. The next attempt is booked BEFORE the work starts, so a run that dies is retried and two
--                               ticks never run the same firm. Three failed tries, then it waits for the next normal time.
--   pos_drive_finish            records the result (also in pos_backup_runs, and in the audit log when it worked).
--   pos_backup_json             the whole firm as one restore-ready JSON document from ONE database snapshot: no 1000-row pages, so no lost or
--                               repeated rows. Same format as the Download backup button; restore ignores the extra tables.
-- Needs 0046 (pos_backup_runs), 0071 (pos_firms). Does not need 0121-0134. Safe to run again. Not applied automatically.

DO $pre$
BEGIN
  IF to_regclass('public.pos_backup_runs') IS NULL THEN RAISE EXCEPTION 'pos_backup_runs is missing (0046)'; END IF;
  IF to_regclass('public.pos_firms') IS NULL THEN RAISE EXCEPTION 'pos_firms is missing'; END IF;
END
$pre$;

CREATE TABLE IF NOT EXISTS public.pos_drive_backup (
  workspace_id uuid PRIMARY KEY,
  connected_by uuid NOT NULL,
  google_email text NOT NULL DEFAULT '',
  token_ciphertext text NOT NULL,
  folder_id text,
  frequency text NOT NULL DEFAULT 'daily' CHECK (frequency IN ('off','daily','weekly','monthly')),
  run_hour int NOT NULL DEFAULT 2 CHECK (run_hour BETWEEN 0 AND 23),
  weekday int NOT NULL DEFAULT 5 CHECK (weekday BETWEEN 0 AND 6),
  month_day int NOT NULL DEFAULT 1 CHECK (month_day BETWEEN 1 AND 28),
  keep_count int NOT NULL DEFAULT 30 CHECK (keep_count BETWEEN 0 AND 1000),
  next_run_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  last_run_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  needs_reconnect boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.pos_drive_backup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_drive_backup FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.pos_drive_backup TO service_role;
CREATE INDEX IF NOT EXISTS pos_drive_backup_due ON public.pos_drive_backup (next_run_at) WHERE next_run_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.pos_drive_next_run(_freq text, _hour int, _weekday int, _month_day int, _after timestamptz)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = public
AS $$
DECLARE l timestamp := _after AT TIME ZONE 'Asia/Karachi'; c timestamp;
BEGIN
  IF _freq = 'daily' THEN
    c := date_trunc('day', l) + make_interval(hours => _hour);
    IF c <= l THEN c := c + interval '1 day'; END IF;
  ELSIF _freq = 'weekly' THEN
    c := date_trunc('day', l) + make_interval(days => (_weekday - extract(dow FROM l)::int + 7) % 7, hours => _hour);
    IF c <= l THEN c := c + interval '7 days'; END IF;
  ELSIF _freq = 'monthly' THEN
    c := date_trunc('month', l) + make_interval(days => _month_day - 1, hours => _hour);
    IF c <= l THEN c := date_trunc('month', l) + interval '1 month' + make_interval(days => _month_day - 1, hours => _hour); END IF;
  ELSE RETURN NULL;
  END IF;
  RETURN c AT TIME ZONE 'Asia/Karachi';
END
$$;
REVOKE ALL ON FUNCTION public.pos_drive_next_run(text, int, int, int, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_drive_next_run(text, int, int, int, timestamptz) TO service_role;

-- Connecting or changing the schedule books the next run; a lost connection clears it.
CREATE OR REPLACE FUNCTION public.pos_drive_book_next()
RETURNS trigger LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  NEW.next_run_at := CASE WHEN NEW.needs_reconnect THEN NULL
    ELSE public.pos_drive_next_run(NEW.frequency, NEW.run_hour, NEW.weekday, NEW.month_day, now()) END;
  NEW.attempts := 0;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.pos_drive_book_next() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS pos_drive_book_next ON public.pos_drive_backup;
CREATE TRIGGER pos_drive_book_next BEFORE INSERT OR UPDATE OF frequency, run_hour, weekday, month_day, needs_reconnect
  ON public.pos_drive_backup FOR EACH ROW EXECUTE FUNCTION public.pos_drive_book_next();

CREATE OR REPLACE FUNCTION public.pos_drive_may_backup(_uid uuid, _ws uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _uid AND p.is_active)
    AND (EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.workspace_id = _ws AND r.role = 'admin')
      OR EXISTS (SELECT 1 FROM public.pos_firms f WHERE f.id = _ws AND f.owner_id = _uid))
$$;
REVOKE ALL ON FUNCTION public.pos_drive_may_backup(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_drive_may_backup(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.pos_drive_claim()
RETURNS SETOF public.pos_drive_backup LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  UPDATE public.pos_drive_backup b SET needs_reconnect = true, last_error = 'The person who connected this Google Drive is no longer an admin of this firm. Connect a Drive again.'
  WHERE b.next_run_at <= now() AND NOT public.pos_drive_may_backup(b.connected_by, b.workspace_id);
  RETURN QUERY
    UPDATE public.pos_drive_backup b SET
      attempts = CASE WHEN b.attempts >= 2 THEN 0 ELSE b.attempts + 1 END,
      next_run_at = CASE WHEN b.attempts >= 2 THEN public.pos_drive_next_run(b.frequency, b.run_hour, b.weekday, b.month_day, now()) ELSE now() + interval '1 hour' END,
      last_run_at = now(),
      last_error = 'The last backup did not finish. It will be tried again.'
    WHERE b.workspace_id = (SELECT d.workspace_id FROM public.pos_drive_backup d WHERE d.next_run_at <= now() ORDER BY d.next_run_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING b.*;
END
$$;
REVOKE ALL ON FUNCTION public.pos_drive_claim() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_drive_claim() TO service_role;

CREATE OR REPLACE FUNCTION public.pos_drive_finish(_ws uuid, _ok boolean, _file text, _error text, _reconnect boolean, _actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF _ok THEN
    UPDATE public.pos_drive_backup b SET last_run_at = now(), last_ok_at = now(), last_error = NULL, attempts = 0,
      next_run_at = public.pos_drive_next_run(b.frequency, b.run_hour, b.weekday, b.month_day, now()) WHERE b.workspace_id = _ws;
    INSERT INTO public.audit_log(workspace_id, action, entity, details, created_by)
    VALUES (_ws, 'backup', 'pos', jsonb_build_object('target', 'google_drive', 'file', _file), _actor);
  ELSE
    UPDATE public.pos_drive_backup SET last_run_at = now(), last_error = left(coalesce(_error, 'Backup failed'), 300) WHERE workspace_id = _ws;
    IF _reconnect THEN UPDATE public.pos_drive_backup SET needs_reconnect = true WHERE workspace_id = _ws; END IF;
  END IF;
  INSERT INTO public.pos_backup_runs(workspace_id, target, status, file_name, error)
  VALUES (_ws, 'google_drive', CASE WHEN _ok THEN 'ok' ELSE 'failed' END, _file, CASE WHEN _ok THEN NULL ELSE left(_error, 300) END);
END
$$;
REVOKE ALL ON FUNCTION public.pos_drive_finish(uuid, boolean, text, text, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_drive_finish(uuid, boolean, text, text, boolean, uuid) TO service_role;

-- STABLE: every query inside sees the same snapshot, so a bill saved meanwhile is in the file completely or not at all.
CREATE OR REPLACE FUNCTION public.pos_backup_json(_ws uuid)
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET statement_timeout = '55s'
AS $$
DECLARE
  t text; part text; body text := ''; hide text[]; cfg json;
  needed constant text[] := ARRAY['pos_stores','customers','suppliers','products','pos_store_stock','pos_recipes','pos_sales','pos_sale_items','purchases','purchase_items',
    'pos_payments','expenses','stock_movements','acc_accounts','acc_journals','acc_journal_lines','acc_settings','att_labour','att_days','att_payments'];
  -- Kept for safety; the restore button does not read these yet.
  extra constant text[] := ARRAY['pos_shifts','pos_shift_moves','pos_cash_entries','pos_cash_counts','pos_units','pos_categories','pos_fixed_assets','pos_shipments',
    'pos_shipment_events','pos_doc_counters','pos_salesman_commission','pos_sale_commission','pos_commission_payouts','pos_member_roles','workspace_settings'];
BEGIN
  IF _ws IS NULL THEN RAISE EXCEPTION 'no firm'; END IF;
  FOREACH t IN ARRAY needed || extra LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      IF t = ANY(extra) THEN CONTINUE; END IF;
      RAISE EXCEPTION 'table % is missing', t;
    END IF;
    hide := CASE t WHEN 'pos_shipments' THEN ARRAY['confirm_token'] ELSE NULL END;
    EXECUTE format('SELECT coalesce(json_agg(%s), ''[]''::json)::text FROM public.%I x WHERE x.workspace_id = $1%s',
      CASE WHEN hide IS NULL THEN 'row_to_json(x)' ELSE 'to_jsonb(x) - $2' END, t, CASE WHEN t = 'customers' THEN ' AND x.pos_scoped' ELSE '' END)
      INTO part USING _ws, hide;
    body := body || CASE WHEN body = '' THEN '' ELSE ',' END || to_json(t)::text || ':' || part;
  END LOOP;
  SELECT s.config::json INTO cfg FROM public.pos_settings s WHERE s.workspace_id = _ws;
  RETURN ('{"app":"hb-pos","version":2,"exportedAt":' || to_json(now())::text || ',"firm":' || to_json(_ws)::text
    || ',"tables":{' || body || '},"pos_settings_config":' || coalesce(cfg::text, 'null') || '}')::json;
END
$$;
REVOKE ALL ON FUNCTION public.pos_backup_json(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_backup_json(uuid) TO service_role;
