ALTER TABLE public.pos_shipments ADD COLUMN IF NOT EXISTS courier_status text;
ALTER TABLE public.pos_shipments ADD COLUMN IF NOT EXISTS pickup_requested_at timestamptz;
COMMENT ON COLUMN public.pos_shipments.courier_status IS 'Exact status text last reported by the courier (shown as-is to staff).';
COMMENT ON COLUMN public.pos_shipments.pickup_requested_at IS 'When a courier pickup/load sheet was requested for this parcel.';