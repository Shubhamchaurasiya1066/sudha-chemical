import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  openingBalancePaginationMetadata,
  openingBalanceSearchPattern,
  parseOpeningBalancePagination,
} from '../src/lib/opening-balance-pagination.mjs';

function params(input = '') {
  return new URLSearchParams(input);
}

test('Opening Balance pagination defaults and validates supported values', () => {
  assert.deepEqual(parseOpeningBalancePagination(params()), { page: 1, pageSize: 20 });
  assert.deepEqual(parseOpeningBalancePagination(params('page=4&pageSize=100')), { page: 4, pageSize: 100 });
  assert.match(parseOpeningBalancePagination(params('page=0')).error, /positive integer/);
  assert.match(parseOpeningBalancePagination(params('page=nope')).error, /positive integer/);
  assert.match(parseOpeningBalancePagination(params('pageSize=25')).error, /20, 50 or 100/);
});

test('Opening Balance metadata handles empty results and clamps out-of-range pages', () => {
  assert.deepEqual(openingBalancePaginationMetadata(0, 5, 20), {
    page: 1, pageSize: 20, totalRecords: 0, totalPages: 0,
  });
  assert.deepEqual(openingBalancePaginationMetadata(43, 8, 20), {
    page: 3, pageSize: 20, totalRecords: 43, totalPages: 3,
  });
});

test('Opening Balance search escapes SQL LIKE metacharacters', () => {
  assert.equal(openingBalanceSearchPattern('A%_\\B'), '%A\\%\\_\\\\B%');
});

test('Opening Balance count and list share filters and use parameterized LIMIT/OFFSET', async () => {
  const source = await readFile(new URL('../src/app/api/inventory/opening-balances/route.js', import.meta.url), 'utf8');
  assert.match(source, /SELECT COUNT\(\*\) AS total_records[\s\S]*?\$\{where\}/);
  assert.equal(source.match(/\$\{where\}/g)?.length, 2);
  assert.match(source, /LIMIT \$\$\{values\.length \+ 1\}/);
  assert.match(source, /OFFSET \$\$\{values\.length \+ 2\}/);
  assert.match(source, /values:\s*\[[\s\S]*?\.\.\.values[\s\S]*?pagination\.pageSize[\s\S]*?offset/);
  assert.match(source, /ORDER BY opening_date DESC NULLS LAST, id DESC/);
  for (const filter of ['company_code = ?', 'unit = ?', 'opening_date >= ?::date', 'opening_date <= ?::date']) {
    assert.ok(source.includes(filter), `Expected filter ${filter}`);
  }
});

test('Opening Balance UI requests only the active server-side page and aborts stale requests', async () => {
  const source = await readFile(new URL('../src/app/inventory/opening-balances/page.js', import.meta.url), 'utf8');
  assert.match(source, /new AbortController\(\)/);
  assert.match(source, /signal: controller\.signal/);
  assert.match(source, /page: String\(page\), pageSize: String\(pageSize\)/);
  assert.match(source, /setUnitFilter/);
  assert.match(source, /setDateFrom/);
  assert.match(source, /setDateTo/);
});

test('Opening Balance pagination leaves transaction locking and ledger behavior present', async () => {
  const source = await readFile(new URL('../src/app/api/inventory/opening-balances/route.js', import.meta.url), 'utf8');
  assert.match(source, /lockInventoryCompanies\(run/);
  assert.match(source, /lockInventoryBuckets\(run/);
  assert.match(source, /assertInventoryPeriodsOpen\(run/);
  assert.match(source, /assertInventoryBucketSnapshot\(/);
  assert.match(source, /saveOpeningLedger\(run/);
});
