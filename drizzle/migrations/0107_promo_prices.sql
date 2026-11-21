ALTER TABLE public.products ADD COLUMN IF NOT EXISTS promo_sale_price numeric, ADD COLUMN IF NOT EXISTS promo_online_sale_price numeric, ADD COLUMN IF NOT EXISTS promo_from date, ADD COLUMN IF NOT EXISTS promo_to date;
CREATE OR REPLACE FUNCTION public.pos_set_online_prices(_rows jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE ws uuid := public.current_workspace(); r jsonb; n int := 0;
BEGIN
  IF NOT public.pos_can('edit_products') THEN RAISE EXCEPTION 'Product edit ki ijazat nahi'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(_rows) LOOP
    UPDATE public.products SET
      online_sale_price = CASE WHEN r ? 'online_sale_price' THEN greatest(0, nullif(r->>'online_sale_price','')::numeric) ELSE online_sale_price END,
      online_wholesale_price = CASE WHEN r ? 'online_wholesale_price' THEN greatest(0, nullif(r->>'online_wholesale_price','')::numeric) ELSE online_wholesale_price END,
      promo_sale_price = CASE WHEN r ? 'promo_sale_price' THEN greatest(0, nullif(r->>'promo_sale_price','')::numeric) ELSE promo_sale_price END,
      promo_online_sale_price = CASE WHEN r ? 'promo_online_sale_price' THEN greatest(0, nullif(r->>'promo_online_sale_price','')::numeric) ELSE promo_online_sale_price END,
      promo_from = CASE WHEN r ? 'promo_from' THEN nullif(r->>'promo_from','')::date ELSE promo_from END,
      promo_to = CASE WHEN r ? 'promo_to' THEN nullif(r->>'promo_to','')::date ELSE promo_to END
    WHERE id = (r->>'id')::uuid AND workspace_id = ws;
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.pos_set_online_prices(jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.pos_set_online_prices(jsonb) TO authenticated;