BEGIN;

ALTER TABLE public.freights
  ADD COLUMN IF NOT EXISTS verified_by varchar(100);

ALTER TABLE public.freights
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;

COMMIT;
