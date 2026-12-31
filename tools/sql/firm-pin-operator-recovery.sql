-- Operator-assisted Firm PIN recovery (for owners who cannot self-recover, e.g. Google-only accounts).
-- Run ONLY by the platform operator (service role / SQL editor), ONLY after the identity check in
-- tools/staging/FIRM-PIN-RECOVERY-RUNBOOK.md. Fill the three values below. Never run against a firm you were not asked about.
--   psql -v firm_id="'<firm uuid>'" -v ticket_ref="'<support ticket / verification reference>'" -v operator="'<operator name>'" -f this-file
-- It CLEARS the Firm PIN (the owner then sets a new one from Settings; no PIN is ever chosen or seen by the operator),
-- lifts the firm's PIN lock, voids any open recovery tickets, and writes an audit row.
BEGIN;
  UPDATE public.pos_firms SET pin_hash = NULL WHERE id = :firm_id::uuid;
  UPDATE public.pos_secret_guard SET fails = 0, locked_until = NULL, lock_logged = false, window_start = NULL WHERE scope = 'firm' AND subject_id = :firm_id::uuid;
  UPDATE public.pos_owner_reauth SET used_at = now() WHERE subject_id = :firm_id::uuid AND used_at IS NULL;
  INSERT INTO public.audit_log(workspace_id, action, entity, entity_id, details, created_by)
  VALUES (:firm_id::uuid, 'firm_pin_operator_reset', 'firm', :firm_id::uuid,
          jsonb_build_object('operator', :operator::text, 'ticket_ref', :ticket_ref::text, 'method', 'operator_assisted'), NULL);
COMMIT;
