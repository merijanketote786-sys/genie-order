-- The daily demo reset runs from the scheduler only; app users and visitors must not trigger it.
REVOKE EXECUTE ON FUNCTION public.pos_reset_demo_workspace() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_reset_demo_workspace() TO service_role;