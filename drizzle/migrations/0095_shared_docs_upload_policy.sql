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