CREATE OR REPLACE FUNCTION public.products_sync_codes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.sku := nullif(btrim(NEW.sku), '');
  NEW.barcode := nullif(btrim(NEW.barcode), '');
  IF TG_OP = 'UPDATE' THEN
    IF NEW.sku IS DISTINCT FROM OLD.sku AND NEW.barcode IS NOT DISTINCT FROM OLD.barcode THEN
      NEW.barcode := NEW.sku;
    ELSIF NEW.barcode IS DISTINCT FROM OLD.barcode AND NEW.sku IS NOT DISTINCT FROM OLD.sku THEN
      NEW.sku := NEW.barcode;
    END IF;
  END IF;
  -- Item code and barcode are always the same value; the item code wins a conflict.
  IF NEW.sku IS NULL THEN
    NEW.sku := NEW.barcode;
  ELSIF NEW.barcode IS DISTINCT FROM NEW.sku THEN
    NEW.barcode := NEW.sku;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS products_sync_codes ON public.products;
CREATE TRIGGER products_sync_codes
BEFORE INSERT OR UPDATE OF sku, barcode ON public.products
FOR EACH ROW EXECUTE FUNCTION public.products_sync_codes();

UPDATE public.products
SET barcode = sku
WHERE sku IS NOT NULL AND barcode IS DISTINCT FROM sku;

UPDATE public.products
SET sku = barcode
WHERE sku IS NULL AND barcode IS NOT NULL;