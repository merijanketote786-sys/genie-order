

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
