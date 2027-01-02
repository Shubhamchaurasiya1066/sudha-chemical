ALTER TABLE public.dispatch_orders
  ADD COLUMN IF NOT EXISTS form_filled_by character varying(150);

