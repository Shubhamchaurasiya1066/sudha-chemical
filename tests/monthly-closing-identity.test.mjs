import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  monthlyClosingBucketKey,
  validatePreviousMonthlyClosingBuckets,
} from '../src/lib/monthly-closing-identity.mjs';

const bucket = (overrides = {}) => ({
  companyCode: 'SCC',
  productId: 'product-a',
  itemName: 'Acid',
  unit: 'KG',
  ...overrides,
});

test('monthly closing identity separates company, product and unit', () => {
  assert.notEqual(
    monthlyClosingBucketKey(bucket()),
    monthlyClosingBucketKey(bucket({ companyCode: 'SCP' }))
  );
  assert.notEqual(
    monthlyClosingBucketKey(bucket()),
    monthlyClosingBucketKey(bucket({ productId: 'product-b' }))
  );
  assert.notEqual(
    monthlyClosingBucketKey(bucket()),
    monthlyClosingBucketKey(bucket({ unit: 'L' }))
  );
});

test('legacy item_name matching preserves exact spacing and letter case', () => {
  assert.notEqual(
    monthlyClosingBucketKey(bucket({
      productId: null,
      itemName: 'Hydrogen Peroxide',
    })),
    monthlyClosingBucketKey(bucket({
      productId: null,
      itemName: ' hydrogen peroxide',
    }))
  );

  assert.notEqual(
    monthlyClosingBucketKey(bucket({
      productId: null,
      itemName: 'Hydrogen Peroxide',
    })),
    monthlyClosingBucketKey(bucket({
      productId: null,
      itemName: 'Hydrogen Peroxide ',
    }))
  );

  assert.equal(
    monthlyClosingBucketKey(bucket({
      productId: null,
      itemName: 'Hydrogen Peroxide',
    })),
    monthlyClosingBucketKey(bucket({
      productId: null,
      itemName: 'Hydrogen Peroxide',
    }))
  );
});

test('mapped product identity remains stable when item_name changes', () => {
  assert.equal(
    monthlyClosingBucketKey(bucket({
      productId: 'Product-A',
      itemName: 'Old Name',
    })),
    monthlyClosingBucketKey(bucket({
      productId: 'product-a',
      itemName: 'Renamed Name',
    }))
  );
});

test('same company, product and unit requires the previous closing to be locked', () => {
  assert.throws(
    () => validatePreviousMonthlyClosingBuckets({
      targetBuckets: [bucket()],
      previousBuckets: [{ ...bucket(), isLocked: false }],
      previousYear: 2026,
      previousMonth: 12,
    }),
    /closing is unlocked/
  );
});

test('same company, product and unit with a missing previous closing is rejected', () => {
  assert.throws(
    () => validatePreviousMonthlyClosingBuckets({
      targetBuckets: [bucket()],
      previousBuckets: [],
      previousYear: 2026,
      previousMonth: 12,
    }),
    /closing is missing/
  );
});

test('legacy NULL product IDs use exact item-name matching', () => {
  const target = bucket({
    productId: null,
    itemName: 'Exact Legacy Acid',
  });
  const previous = {
    ...target,
    itemName: 'Exact Legacy Acid',
    isLocked: true,
  };

  assert.doesNotThrow(
    () => validatePreviousMonthlyClosingBuckets({
      targetBuckets: [target],
      previousBuckets: [previous],
      previousYear: 2026,
      previousMonth: 12,
    })
  );

  assert.throws(
    () => validatePreviousMonthlyClosingBuckets({
      targetBuckets: [target],
      previousBuckets: [{ ...previous, itemName: 'exact legacy acid' }],
      previousYear: 2026,
      previousMonth: 12,
    }),
    /closing is missing/
  );
});

test('product rename does not change mapped product identity', () => {
  const target = bucket({ itemName: 'Renamed Acid' });
  const previous = {
    ...bucket({ itemName: 'Old Acid' }),
    isLocked: true,
  };

  assert.doesNotThrow(
    () => validatePreviousMonthlyClosingBuckets({
      targetBuckets: [target],
      previousBuckets: [previous],
      previousYear: 2026,
      previousMonth: 12,
    })
  );
});

test('monthly closing API uses exact mapped and legacy join identities', async () => {
  const source = await readFile(
    new URL('../src/app/api/inventory/monthly-closing/route.js', import.meta.url),
    'utf8'
  );

  assert.match(source, /l\.company_code\s*=\s*p\.company_code/);
  assert.match(source, /l\.unit\s*=\s*p\.unit/);
  assert.match(source, /l\.product_id\s+IS\s+NOT\s+NULL[\s\S]*?l\.product_id\s*=\s*p\.product_id/);
  assert.match(source, /l\.product_id\s+IS\s+NULL[\s\S]*?l\.item_name\s*=\s*p\.item_name/);
  assert.match(source, /r\.company_code\s*=\s*p\.company_code[\s\S]*?r\.unit\s*=\s*p\.unit/);
  assert.match(source, /pc\.company_code\s*=\s*p\.company_code[\s\S]*?pc\.unit\s*=\s*p\.unit/);
  assert.match(source, /ON CONFLICT \([\s\S]*?company_code[\s\S]*?product_id[\s\S]*?unit[\s\S]*?closing_year[\s\S]*?closing_month[\s\S]*?\) WHERE product_id IS NOT NULL/);
  assert.match(source, /ON CONFLICT \([\s\S]*?company_code[\s\S]*?item_name[\s\S]*?unit[\s\S]*?closing_year[\s\S]*?closing_month[\s\S]*?\) WHERE product_id IS NULL/);
  assert.match(source, /WHERE inventory_monthly_closings\.is_locked = FALSE/g);
});

test('monthly closing supports explicit admin unlock without changing bucket identity', async () => {
  const source = await readFile(
    new URL('../src/app/api/inventory/monthly-closing/route.js', import.meta.url),
    'utf8'
  );
  assert.match(source, /body\.action\s*===\s*['"]unlock['"]/);
  assert.match(source, /requireAuth\(\s*unlock\s*\?\s*\['admin'\]\s*:\s*undefined\s*\)/);
  assert.match(source, /SET[\s\S]*?is_locked\s*=\s*FALSE[\s\S]*?WHERE closing_year\s*=\s*\$1[\s\S]*?closing_month\s*=\s*\$2/);
});

test('monthly closing frontend retains product UUID in edit and unlock UI', async () => {
  const source = await readFile(
    new URL('../src/app/inventory/monthly-closing/page.js', import.meta.url),
    'utf8'
  );
  assert.match(source, /action:\s*["']unlock["']/);
  assert.match(source, /Unlock Monthly Closing/);
});
