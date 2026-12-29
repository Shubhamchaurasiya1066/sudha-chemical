import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('product identity migration is additive and preserves legacy rows', async () => {
  const migration = await readFile(
    new URL('../migrations/2026-12-29_inventory_product_identity.sql', import.meta.url),
    'utf8'
  );

  for (const table of [
    'purchase_orders',
    'sales_orders',
    'dispatch_orders',
    'inventory_opening_balances',
    'inventory_ledger',
    'inventory_monthly_closings',
  ]) {
    assert.ok(migration.includes(`ALTER TABLE public.${table}`));
    assert.ok(migration.includes('ADD COLUMN IF NOT EXISTS product_id UUID'));
  }

  assert.doesNotMatch(
    migration,
    /DROP TABLE|TRUNCATE|DELETE FROM|UPDATE\s+(purchase_orders|sales_orders|dispatch_orders|inventory_opening_balances|inventory_ledger|inventory_monthly_closings)/i
  );
  assert.match(migration, /ON DELETE RESTRICT/g);
});

test('migration defines mapped and legacy partial unique indexes', async () => {
  const migration = await readFile(
    new URL('../migrations/2026-12-29_inventory_product_identity.sql', import.meta.url),
    'utf8'
  );

  for (const indexName of [
    'inventory_opening_mapped_unique_idx',
    'inventory_opening_legacy_unique_idx',
    'inventory_closing_mapped_unique_idx',
    'inventory_closing_legacy_unique_idx',
  ]) {
    assert.ok(migration.includes(indexName));
  }

  assert.ok((migration.match(/WHERE product_id IS NOT NULL/g) || []).length >= 2);
  assert.ok((migration.match(/WHERE product_id IS NULL/g) || []).length >= 2);
});

test('migration defines all six transactional Product Master foreign keys', async () => {
  const migration = await readFile(
    new URL('../migrations/2026-12-29_inventory_product_identity.sql', import.meta.url),
    'utf8'
  );

  for (const table of [
    'purchase_orders',
    'sales_orders',
    'dispatch_orders',
    'inventory_opening_balances',
    'inventory_ledger',
    'inventory_monthly_closings',
  ]) {
    assert.match(
      migration,
      new RegExp(`${table}_product_id_fkey[\\s\\S]*?REFERENCES public\\.product_master_products\\(id\\)[\\s\\S]*?ON DELETE RESTRICT`)
    );
  }
});

test('pre-migration duplicate check only uses columns guaranteed in the current schema', async () => {
  const precheck = await readFile(
    new URL('../migrations/2026-12-29_inventory_product_identity_duplicate_precheck.sql', import.meta.url),
    'utf8'
  );

  assert.doesNotMatch(precheck, /\bproduct_id\b/i);
  assert.match(precheck, /company_code,\s*item_name,\s*unit,\s*opening_date/);
  assert.match(precheck, /company_code,\s*item_name,\s*unit,\s*closing_year,\s*closing_month/);
});

test('migration validates mapped and legacy duplicates before index creation', async () => {
  const migration = await readFile(
    new URL('../migrations/2026-12-29_inventory_product_identity.sql', import.meta.url),
    'utf8'
  );
  const validation = migration.indexOf('Cannot create opening balance unique indexes');
  const closingValidation = migration.indexOf('Cannot create monthly closing unique indexes');
  const openingIndex = migration.indexOf('CREATE UNIQUE INDEX IF NOT EXISTS inventory_opening_mapped_unique_idx');
  const closingIndex = migration.indexOf('CREATE UNIQUE INDEX IF NOT EXISTS inventory_closing_mapped_unique_idx');

  assert.ok(validation >= 0);
  assert.ok(closingValidation > validation);
  assert.ok(openingIndex > closingValidation);
  assert.ok(closingIndex > openingIndex);
});

test('migration drops only exact legacy conflicting constraints and indexes', async () => {
  const migration = await readFile(
    new URL('../migrations/2026-12-29_inventory_product_identity.sql', import.meta.url),
    'utf8'
  );

  assert.match(
    migration,
    /DROP CONSTRAINT inventory_opening_balances_company_item_unit_date_key/
  );
  assert.match(
    migration,
    /DROP INDEX public\.inventory_opening_balances_company_item_unit_date_key/
  );
  assert.match(
    migration,
    /DROP CONSTRAINT inventory_monthly_company_item_unit_period_key/
  );
  assert.match(
    migration,
    /DROP INDEX public\.inventory_monthly_company_item_unit_period_key/
  );
  assert.doesNotMatch(migration, /DROP (TABLE|SCHEMA)|TRUNCATE|DELETE\s+FROM/i);
  assert.equal((migration.match(/DROP INDEX public\.inventory_/g) || []).length, 2);
});

test('new partial unique indexes retain exact predicates', async () => {
  const migration = await readFile(
    new URL('../migrations/2026-12-29_inventory_product_identity.sql', import.meta.url),
    'utf8'
  );

  assert.match(migration, /inventory_opening_mapped_unique_idx[\s\S]*?WHERE product_id IS NOT NULL/);
  assert.match(migration, /inventory_opening_legacy_unique_idx[\s\S]*?WHERE product_id IS NULL/);
  assert.match(migration, /inventory_closing_mapped_unique_idx[\s\S]*?WHERE product_id IS NOT NULL/);
  assert.match(migration, /inventory_closing_legacy_unique_idx[\s\S]*?WHERE product_id IS NULL/);
});
