BEGIN;

-- Execution order:
-- 1. migrations/2026-12-28_smart_product_master.sql
-- 2. migrations/2026-12-28_dispatch_post_idempotency.sql
-- 3. migrations/2026-12-29_inventory_product_identity_duplicate_precheck.sql
--    (read-only, against the current schema)
-- 4. this file
--
-- Run the pre-check before this migration. It must return no rows.
-- This migration never deletes, merges, updates, or backfills historical rows.

-- Add nullable Product Master identity to transactional and inventory rows.
-- Existing rows remain unchanged and retain NULL product_id for legacy identity.

ALTER TABLE public.purchase_orders
  ADD COLUMN IF NOT EXISTS product_id UUID;

ALTER TABLE public.sales_orders
  ADD COLUMN IF NOT EXISTS product_id UUID;

ALTER TABLE public.dispatch_orders
  ADD COLUMN IF NOT EXISTS product_id UUID;

ALTER TABLE public.inventory_opening_balances
  ADD COLUMN IF NOT EXISTS product_id UUID;

ALTER TABLE public.inventory_ledger
  ADD COLUMN IF NOT EXISTS product_id UUID;

ALTER TABLE public.inventory_monthly_closings
  ADD COLUMN IF NOT EXISTS product_id UUID;

-- Remove only the exact legacy uniqueness rules that conflict with
-- mapped/legacy product identity. Constraint-backed indexes are removed
-- with their constraints; standalone indexes are removed as indexes.
-- A same-named object with a conflicting definition causes an exception.
DO $$
DECLARE
  constraint_definition text;
  index_definition text;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'inventory_opening_balances_company_item_unit_date_key'
      AND conrelid = 'public.inventory_opening_balances'::regclass
  ) THEN
    SELECT pg_get_constraintdef(oid)
    INTO constraint_definition
    FROM pg_constraint
    WHERE conname = 'inventory_opening_balances_company_item_unit_date_key'
      AND conrelid = 'public.inventory_opening_balances'::regclass;

    IF btrim(constraint_definition) <> 'UNIQUE (company_code, item_name, unit, opening_date)' THEN
      RAISE EXCEPTION
        'Refusing to drop conflicting constraint inventory_opening_balances_company_item_unit_date_key: %',
        constraint_definition;
    END IF;

    ALTER TABLE public.inventory_opening_balances
      DROP CONSTRAINT inventory_opening_balances_company_item_unit_date_key;
  END IF;

  IF to_regclass('public.inventory_opening_balances_company_item_unit_date_key') IS NOT NULL THEN
    SELECT pg_get_indexdef(indexrelid)
    INTO index_definition
    FROM pg_index
    WHERE indexrelid =
      'public.inventory_opening_balances_company_item_unit_date_key'::regclass;

    IF index_definition !~* 'CREATE UNIQUE INDEX .* ON public\.inventory_opening_balances USING btree \(company_code, item_name, unit, opening_date\)$'
    THEN
      RAISE EXCEPTION
        'Refusing to drop conflicting index inventory_opening_balances_company_item_unit_date_key: %',
        index_definition;
    END IF;

    DROP INDEX public.inventory_opening_balances_company_item_unit_date_key;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'inventory_monthly_company_item_unit_period_key'
      AND conrelid = 'public.inventory_monthly_closings'::regclass
  ) THEN
    SELECT pg_get_constraintdef(oid)
    INTO constraint_definition
    FROM pg_constraint
    WHERE conname = 'inventory_monthly_company_item_unit_period_key'
      AND conrelid = 'public.inventory_monthly_closings'::regclass;

    IF btrim(constraint_definition) <> 'UNIQUE (company_code, item_name, unit, closing_year, closing_month)' THEN
      RAISE EXCEPTION
        'Refusing to drop conflicting constraint inventory_monthly_company_item_unit_period_key: %',
        constraint_definition;
    END IF;

    ALTER TABLE public.inventory_monthly_closings
      DROP CONSTRAINT inventory_monthly_company_item_unit_period_key;
  END IF;

  IF to_regclass('public.inventory_monthly_company_item_unit_period_key') IS NOT NULL THEN
    SELECT pg_get_indexdef(indexrelid)
    INTO index_definition
    FROM pg_index
    WHERE indexrelid =
      'public.inventory_monthly_company_item_unit_period_key'::regclass;

    IF index_definition !~* 'CREATE UNIQUE INDEX .* ON public\.inventory_monthly_closings USING btree \(company_code, item_name, unit, closing_year, closing_month\)$'
    THEN
      RAISE EXCEPTION
        'Refusing to drop conflicting index inventory_monthly_company_item_unit_period_key: %',
        index_definition;
    END IF;

    DROP INDEX public.inventory_monthly_company_item_unit_period_key;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'purchase_orders_product_id_fkey'
      AND conrelid = 'public.purchase_orders'::regclass
  ) THEN
    ALTER TABLE public.purchase_orders
      ADD CONSTRAINT purchase_orders_product_id_fkey
      FOREIGN KEY (product_id)
      REFERENCES public.product_master_products(id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sales_orders_product_id_fkey'
      AND conrelid = 'public.sales_orders'::regclass
  ) THEN
    ALTER TABLE public.sales_orders
      ADD CONSTRAINT sales_orders_product_id_fkey
      FOREIGN KEY (product_id)
      REFERENCES public.product_master_products(id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'dispatch_orders_product_id_fkey'
      AND conrelid = 'public.dispatch_orders'::regclass
  ) THEN
    ALTER TABLE public.dispatch_orders
      ADD CONSTRAINT dispatch_orders_product_id_fkey
      FOREIGN KEY (product_id)
      REFERENCES public.product_master_products(id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'inventory_opening_balances_product_id_fkey'
      AND conrelid = 'public.inventory_opening_balances'::regclass
  ) THEN
    ALTER TABLE public.inventory_opening_balances
      ADD CONSTRAINT inventory_opening_balances_product_id_fkey
      FOREIGN KEY (product_id)
      REFERENCES public.product_master_products(id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'inventory_ledger_product_id_fkey'
      AND conrelid = 'public.inventory_ledger'::regclass
  ) THEN
    ALTER TABLE public.inventory_ledger
      ADD CONSTRAINT inventory_ledger_product_id_fkey
      FOREIGN KEY (product_id)
      REFERENCES public.product_master_products(id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'inventory_monthly_closings_product_id_fkey'
      AND conrelid = 'public.inventory_monthly_closings'::regclass
  ) THEN
    ALTER TABLE public.inventory_monthly_closings
      ADD CONSTRAINT inventory_monthly_closings_product_id_fkey
      FOREIGN KEY (product_id)
      REFERENCES public.product_master_products(id)
      ON DELETE RESTRICT;
  END IF;
END $$;

-- Reject existing duplicate identities before creating partial unique indexes.
-- Any exception aborts the transaction and preserves all historical rows.
DO $$
DECLARE
  duplicate_openings integer;
  duplicate_closings integer;
BEGIN
  SELECT COUNT(*)
  INTO duplicate_openings
  FROM (
    SELECT 1
    FROM public.inventory_opening_balances
    GROUP BY
      company_code,
      CASE WHEN product_id IS NULL THEN item_name ELSE NULL END,
      CASE WHEN product_id IS NOT NULL THEN product_id ELSE NULL END,
      unit,
      opening_date
    HAVING COUNT(*) > 1
  ) duplicates;

  IF duplicate_openings > 0 THEN
    RAISE EXCEPTION
      'Cannot create opening balance unique indexes: % duplicate mapped or legacy identities exist.',
      duplicate_openings;
  END IF;

  SELECT COUNT(*)
  INTO duplicate_closings
  FROM (
    SELECT 1
    FROM public.inventory_monthly_closings
    GROUP BY
      company_code,
      CASE WHEN product_id IS NULL THEN item_name ELSE NULL END,
      CASE WHEN product_id IS NOT NULL THEN product_id ELSE NULL END,
      unit,
      closing_year,
      closing_month
    HAVING COUNT(*) > 1
  ) duplicates;

  IF duplicate_closings > 0 THEN
    RAISE EXCEPTION
      'Cannot create monthly closing unique indexes: % duplicate mapped or legacy identities exist.',
      duplicate_closings;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS inventory_opening_mapped_unique_idx
  ON public.inventory_opening_balances (
    company_code,
    product_id,
    unit,
    opening_date
  )
  WHERE product_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS inventory_opening_legacy_unique_idx
  ON public.inventory_opening_balances (
    company_code,
    item_name,
    unit,
    opening_date
  )
  WHERE product_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS inventory_closing_mapped_unique_idx
  ON public.inventory_monthly_closings (
    company_code,
    product_id,
    unit,
    closing_year,
    closing_month
  )
  WHERE product_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS inventory_closing_legacy_unique_idx
  ON public.inventory_monthly_closings (
    company_code,
    item_name,
    unit,
    closing_year,
    closing_month
  )
  WHERE product_id IS NULL;

COMMIT;
