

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
