import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  canManageProducts,
  canSelectProduct,
  canonicalProductName,
  normalizeProductName,
  resolveProductIdentity,
  validateProductName,
} from '../src/lib/product-master.mjs';

test('matching is case-insensitive and collapses repeated whitespace', () => {
  const values = [
    'Sulphuric Acid',
    'sulphuric acid',
    'SULPHURIC ACID',
    ' Sulphuric   Acid  ',
  ];
  assert.equal(new Set(values.map(normalizeProductName)).size, 1);
  assert.equal(canonicalProductName(values[3]), 'Sulphuric Acid');
});

test('canonical matching preserves formulas, punctuation, grades, and concentration', () => {
  assert.notEqual(normalizeProductName('Sulphuric Acid 98%'), normalizeProductName('Sulphuric Acid 50%'));
  assert.notEqual(normalizeProductName('Hydrogen Peroxide (50%)'), normalizeProductName('Hydrogen Peroxide 50%'));
  assert.notEqual(normalizeProductName('Caustic Soda'), normalizeProductName('Caustic Soda Flakes'));
});

test('name validation keeps canonical display casing and rejects blank or oversized input', () => {
  assert.deepEqual(validateProductName('  Sulphuric   Acid  ').value, {
    name: 'Sulphuric Acid',
    normalizedName: 'sulphuric acid',
  });
  assert.ok(validateProductName('  ').error);
  assert.ok(validateProductName('x'.repeat(201)).error);
});

test('approved aliases resolve to their associated canonical product and conflicting mappings are rejected', () => {
  const product = { id: 'product-1', canonical_name: 'Sulphuric Acid' };
  assert.deepEqual(resolveProductIdentity([], [product]), { conflict: false, product });
  assert.deepEqual(resolveProductIdentity([product], [{ id: 'product-2' }]), { conflict: true, product: null });
});

test('only Admin can manage products; Staff can select active products only', () => {
  assert.equal(canManageProducts('admin'), true);
  assert.equal(canManageProducts('staff'), false);
  assert.equal(canSelectProduct('admin', false), true);
  assert.equal(canSelectProduct('staff', true), true);
  assert.equal(canSelectProduct('staff', false), false);
});

test('database and API source enforce uniqueness and serialize matching-name creation', async () => {
  const migration = await readFile(new URL('../migrations/2026-12-28_smart_product_master.sql', import.meta.url), 'utf8');
  const route = await readFile(new URL('../src/app/api/products/route.js', import.meta.url), 'utf8');
  assert.match(migration, /products_normalized_name_unique UNIQUE \(normalized_name\)/);
  assert.match(migration, /product_aliases_normalized_key_unique UNIQUE \(normalized_alias_key\)/);
  assert.match(route, /pg_advisory_xact_lock\(hashtextextended\('product-master:' \|\| \$1, 0\)\)/);
  assert.ok(route.indexOf('await lockName(run, normalizedName)') < route.indexOf('WHERE normalized_name = $1'));
});

test('Product Master search uses PostgreSQL-compatible LIKE escaping', async () => {
  const route = await readFile(
    new URL('../src/app/api/products/route.js', import.meta.url),
    'utf8'
  );
  assert.doesNotMatch(route, /ESCAPE E'/);
  assert.match(route, /ESCAPE '\\\\'/);
});

test('aliases are resolved before canonical product creation and conflicting aliases return 409', async () => {
  const route = await readFile(new URL('../src/app/api/products/route.js', import.meta.url), 'utf8');
  const aliasRoute = await readFile(new URL('../src/app/api/products/[id]/aliases/route.js', import.meta.url), 'utf8');
  assert.match(route, /FROM public\.product_master_aliases a JOIN public\.product_master_products p/);
  assert.match(aliasRoute, /alias belongs to another product/);
  assert.match(aliasRoute, /canonical name of another product/);
});

test('inventory identity remains name-based in this phase; no historical backfill is introduced', async () => {
  const migration = await readFile(new URL('../migrations/2026-12-28_smart_product_master.sql', import.meta.url), 'utf8');
  assert.doesNotMatch(migration, /ALTER TABLE\s+(purchase_orders|sales_orders|dispatch_orders|inventory_ledger|inventory_monthly_closings)/i);
  assert.doesNotMatch(migration, /UPDATE\s+(purchase_orders|sales_orders|dispatch_orders|inventory_ledger|inventory_monthly_closings)/i);
});
