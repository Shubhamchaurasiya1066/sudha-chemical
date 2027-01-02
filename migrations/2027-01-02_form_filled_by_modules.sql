BEGIN;

ALTER TABLE public.purchase_orders
  ADD COLUMN IF NOT EXISTS form_filled_by character varying(150);

ALTER TABLE public.sales_orders
  ADD COLUMN IF NOT EXISTS form_filled_by character varying(150);

ALTER TABLE public.transporters
  ADD COLUMN IF NOT EXISTS form_filled_by character varying(150);

UPDATE public.purchase_orders
SET form_filled_by = NULLIF(BTRIM(prepared_by), '')
WHERE form_filled_by IS NULL;

UPDATE public.sales_orders
SET form_filled_by = NULLIF(BTRIM(filled_by), '')
WHERE form_filled_by IS NULL;

COMMIT;
