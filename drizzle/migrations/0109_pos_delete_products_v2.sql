CREATE OR REPLACE FUNCTION public.pos_delete_products_v2(_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); used uuid[]; gone uuid[]; dn text[]; inn text[];
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'You do not have permission to delete products'; END IF;
  IF coalesce(array_length(_ids,1),0) > 2000 THEN RAISE EXCEPTION 'Too many products'; END IF;
  SELECT coalesce(array_agg(p.id),'{}') INTO used FROM products p
   WHERE p.id = ANY(_ids) AND p.workspace_id = ws AND p.scope = 'pos' AND (
     EXISTS (SELECT 1 FROM pos_sale_items s WHERE s.product_id = p.id)
     OR EXISTS (SELECT 1 FROM purchase_items i WHERE i.product_id = p.id)
     OR EXISTS (SELECT 1 FROM pos_recipes r WHERE r.workspace_id = ws AND r.product_id <> p.id AND r.materials::text LIKE '%' || p.id::text || '%')
     OR EXISTS (SELECT 1 FROM stock_movements m WHERE m.product_id = p.id AND m.kind NOT IN ('opening','adjust_in','adjust_out','damage')));
  SELECT coalesce(array_agg(id),'{}'), coalesce(array_agg(name),'{}') INTO gone, dn FROM products
   WHERE id = ANY(_ids) AND workspace_id = ws AND scope = 'pos' AND NOT (id = ANY(used));
  SELECT coalesce(array_agg(name),'{}') INTO inn FROM products WHERE id = ANY(used);
  UPDATE products SET is_active = false, updated_at = now() WHERE id = ANY(used) AND is_active;
  DELETE FROM pos_recipes WHERE product_id = ANY(gone);
  DELETE FROM pos_store_stock WHERE product_id = ANY(gone);
  DELETE FROM stock_movements WHERE product_id = ANY(gone);
  DELETE FROM products WHERE id = ANY(gone);
  INSERT INTO audit_log (workspace_id, action, entity, details, created_by)
   VALUES (ws, 'delete', 'product', jsonb_build_object('deleted', to_jsonb(dn), 'inactivated', to_jsonb(inn)), auth.uid());
  RETURN jsonb_build_object('deleted', to_jsonb(dn), 'inactivated', to_jsonb(inn));
END $$;
REVOKE ALL ON FUNCTION public.pos_delete_products_v2(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_delete_products_v2(uuid[]) TO authenticated;