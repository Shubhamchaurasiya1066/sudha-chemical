import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseSalesOrderPagination,
  salesOrderPaginationMetadata,
  salesOrderSearchPattern,
} from '../src/lib/sales-order-pagination.mjs';

function params(input = '') {
  return new URLSearchParams(input);
}

test('Sales Orders pagination defaults and accepts only supported page sizes', () => {
  assert.deepEqual(parseSalesOrderPagination(params()), { page: 1, pageSize: 20 });
  assert.deepEqual(parseSalesOrderPagination(params('page=3&pageSize=50')), { page: 3, pageSize: 50 });
  assert.match(parseSalesOrderPagination(params('page=0')).error, /Page must be a positive integer/);
  assert.match(parseSalesOrderPagination(params('page=1.5')).error, /Page must be a positive integer/);
  assert.match(parseSalesOrderPagination(params('pageSize=25')).error, /20, 50 or 100/);
});

test('Sales Orders pagination metadata handles empty results and out-of-range pages', () => {
  assert.deepEqual(salesOrderPaginationMetadata(0, 8, 20), {
    page: 1, pageSize: 20, totalRecords: 0, totalPages: 0,
  });
  assert.deepEqual(salesOrderPaginationMetadata(41, 8, 20), {
    page: 3, pageSize: 20, totalRecords: 41, totalPages: 3,
  });
});

test('Sales Orders search escapes SQL LIKE metacharacters', () => {
  assert.equal(salesOrderSearchPattern('A%_\\B'), '%A\\%\\_\\\\B%');
});

test('Sales Orders count and list share the same filters and use parameterized pagination', async () => {
  const source = await readFile(new URL('../src/app/api/sales-orders/route.js', import.meta.url), 'utf8');
  assert.match(source, /SELECT COUNT\(\*\) AS total_records[\s\S]*?FROM sales_orders s\s+\$\{where\}/);
  assert.equal(source.match(/\$\{where\}/g)?.length, 2, 'count and list each apply the shared filter clause');
  assert.match(source, /LIMIT\s+\$\$\{values\.length \+ 1\}/);
  assert.match(source, /OFFSET\s+\$\$\{values\.length \+ 2\}/);
  assert.match(source, /values:\s*\[[\s\S]*?\.\.\.values[\s\S]*?pagination\.pageSize[\s\S]*?offset/);
  assert.match(source, /ORDER BY s\.created_at DESC NULLS LAST, s\.id DESC/);
  for (const filter of ['s.company_code = ?', 's.status = ?', 's.order_date >= ?::date', 's.order_date <= ?::date']) {
    assert.ok(source.includes(filter), `Expected supported filter ${filter}`);
  }
});

test('Sales Orders pagination preserves dispatch totals and response fields', async () => {
  const source = await readFile(new URL('../src/app/api/sales-orders/route.js', import.meta.url), 'utf8');
  assert.match(source, /SUM\(qty\) AS dispatched_qty/);
  assert.match(source, /remainingReservationQty[\s\S]*?row\.qty[\s\S]*?row\.dispatched_qty/);
  assert.match(source, /dispatchCount:/);
  assert.match(source, /dispatchStatus:/);
  assert.match(source, /NextResponse\.json\(\{ orders, pagination \}/);
});

test('all Sales Orders GET callers use paginated data or a purpose-built lookup', async () => {
  const listing = await readFile(new URL('../src/app/sales-orders/page.js', import.meta.url), 'utf8');
  const form = await readFile(new URL('../src/app/sales-order/page.js', import.meta.url), 'utf8');
  const dispatch = await readFile(new URL('../src/app/dispatch-order/page.js', import.meta.url), 'utf8');
  assert.match(listing, /page: String\(page\), pageSize: String\(pageSize\)/);
  assert.match(form, /api\/sales-orders\?options=1/);
  assert.match(dispatch, /api\/sales-orders\$\{salesOrderQuery\}/);
  assert.match(dispatch, /dispatchOptions=1/);
});
