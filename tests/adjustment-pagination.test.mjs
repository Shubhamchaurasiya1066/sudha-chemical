import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  adjustmentPaginationMetadata,
  adjustmentSearchPattern,
  parseAdjustmentPagination,
} from '../src/lib/adjustment-pagination.mjs';

function params(input = '') {
  return new URLSearchParams(input);
}

test('Adjustment pagination defaults and validates supported page sizes', () => {
  assert.deepEqual(parseAdjustmentPagination(params()), { page: 1, pageSize: 20 });
  assert.deepEqual(parseAdjustmentPagination(params('page=2&pageSize=50')), { page: 2, pageSize: 50 });
  assert.match(parseAdjustmentPagination(params('page=0')).error, /positive integer/);
  assert.match(parseAdjustmentPagination(params('page=1.1')).error, /positive integer/);
  assert.match(parseAdjustmentPagination(params('pageSize=25')).error, /20, 50 or 100/);
});

test('Adjustment metadata handles no results and clamps out-of-range pages', () => {
  assert.deepEqual(adjustmentPaginationMetadata(0, 6, 20), {
    page: 1, pageSize: 20, totalRecords: 0, totalPages: 0,
  });
  assert.deepEqual(adjustmentPaginationMetadata(51, 9, 20), {
    page: 3, pageSize: 20, totalRecords: 51, totalPages: 3,
  });
});

test('Adjustment text search escapes SQL LIKE metacharacters', () => {
  assert.equal(adjustmentSearchPattern('A%_\\B'), '%A\\%\\_\\\\B%');
});

test('Adjustment count and list use identical filters and parameterized pagination', async () => {
  const source = await readFile(new URL('../src/app/api/inventory/adjustments/route.js', import.meta.url), 'utf8');
  assert.match(source, /COUNT\(\*\) AS total_records[\s\S]*?\$\{where\}/);
  assert.equal(source.match(/\$\{where\}/g)?.length, 2);
  assert.match(source, /LIMIT \$\$\{values\.length \+ 1\}/);
  assert.match(source, /OFFSET \$\$\{values\.length \+ 2\}/);
  assert.match(source, /values:\s*\[[\s\S]*?\.\.\.values[\s\S]*?pagination\.pageSize[\s\S]*?offset/);
  assert.match(source, /ORDER BY transaction_date DESC NULLS LAST, id DESC/);
  for (const filter of ["transaction_type IN ('ADJUSTMENT_IN', 'ADJUSTMENT_OUT')", 'company_code = ?', 'unit = ?', 'movement = ?', 'transaction_date >= ?::date', 'transaction_date <= ?::date']) {
    assert.ok(source.includes(filter), `Expected adjustment filter ${filter}`);
  }
});

test('Adjustment history caller requests one filtered page and aborts stale requests', async () => {
  const page = await readFile(new URL('../src/app/inventory/adjustments/page.js', import.meta.url), 'utf8');
  assert.match(page, /new AbortController\(\)/);
  assert.match(page, /signal: controller\.signal/);
  assert.match(page, /page: String\(page\), pageSize: String\(pageSize\)/);
  assert.match(page, /movementFilter/);
  assert.match(page, /dateFrom/);
  assert.match(page, /dateTo/);
});

test('Adjustment IN/OUT transaction and locks remain intact; negative stock is not rejected', async () => {
  const source = await readFile(new URL('../src/app/api/inventory/adjustments/route.js', import.meta.url), 'utf8');
  const postHandler = source.slice(source.indexOf('export async function POST'));
  assert.match(postHandler, /validateAdjustmentPayload\(body\)/);
  assert.match(postHandler, /adjustment_type\s*===\s*'IN'[\s\S]*?'ADJUSTMENT_IN'[\s\S]*?'ADJUSTMENT_OUT'/);
  assert.match(postHandler, /await transaction\(async \(run\) =>/);
  assert.match(postHandler, /lockInventoryCompanies\(run, \[company_code\]\)/);
  assert.match(postHandler, /assertInventoryPeriodsOpen\(run/);
  assert.doesNotMatch(postHandler, /physical stock.{0,80}negative|physical(?:Stock|Qty|_qty)?\s*<\s*0/i);
});
