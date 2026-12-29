-- Read-only duplicate-key pre-check for 2026-12-29_inventory_product_identity.sql.
-- Run before applying the migration against the CURRENT schema.
-- This file intentionally checks only columns that exist in the current
-- opening-balance and monthly-closing schemas.

SELECT
  company_code,
  item_name,
  unit,
  opening_date,
  COUNT(*) AS duplicate_count
FROM public.inventory_opening_balances
GROUP BY company_code, item_name, unit, opening_date
HAVING COUNT(*) > 1;

SELECT
  company_code,
  item_name,
  unit,
  closing_year,
  closing_month,
  COUNT(*) AS duplicate_count
FROM public.inventory_monthly_closings
GROUP BY company_code, item_name, unit, closing_year, closing_month
HAVING COUNT(*) > 1;
