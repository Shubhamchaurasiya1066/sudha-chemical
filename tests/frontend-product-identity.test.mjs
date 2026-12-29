import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const forms = [
  '../src/app/purchase-order/page.js',
  '../src/app/purchase-orders/page.js',
  '../src/app/sales-order/page.js',
  '../src/app/sales-orders/page.js',
  '../src/app/dispatch-order/page.js',
  '../src/app/inventory/opening-balances/page.js',
  '../src/app/inventory/adjustments/page.js',
];

test('all product selector create and edit forms retain product UUID', async () => {
  const sources = await Promise.all(
    forms.map((path) => readFile(new URL(path, import.meta.url), 'utf8'))
  );

  for (const source of sources) {
    assert.match(source, /SmartProductSelector/);
    assert.match(source, /onChange=\{\([^)]*product[^)]*\)/);
    assert.match(source, /product(?:Id|_id)?\s*:/);
  }
});

test('sales stock selection does not merge mapped and legacy identities', async () => {
  const source = await readFile(
    new URL('../src/app/sales-order/page.js', import.meta.url),
    'utf8'
  );
  assert.match(source, /stock\.productId\s*\|\|\s*["']legacy["']/);
  assert.match(source, /form\.productId\s*\?\s*i\.productId\s*===\s*form\.productId\s*:\s*!i\.productId/);
});
