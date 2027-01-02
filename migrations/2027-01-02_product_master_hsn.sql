BEGIN;

ALTER TABLE public.product_master_products
  ADD COLUMN IF NOT EXISTS hsn_code character varying(20);

CREATE TABLE IF NOT EXISTS public.product_hsn_master (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_name character varying(255) NOT NULL,
  hsn_code character varying(20),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

UPDATE public.product_master_products p
SET hsn_code = btrim(h.hsn_code),
    updated_at = NOW()
FROM public.product_hsn_master h
WHERE p.hsn_code IS NULL
  AND LOWER(TRIM(p.canonical_name)) = LOWER(TRIM(h.product_name))
  AND NULLIF(BTRIM(h.hsn_code), '') IS NOT NULL;

COMMIT;
