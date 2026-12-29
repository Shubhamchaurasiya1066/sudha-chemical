import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  dispatchOrderPaginationMetadata,
  parseDispatchOrderPagination,
} from '../src/lib/dispatch-order-pagination.mjs';

const routeSource = await readFile(
  new URL('../src/app/api/dispatch-order/route.js', import.meta.url),
  'utf8'
);

test('dispatch pagination defaults to page 1 and page size 20', () => {
  assert.deepEqual(parseDispatchOrderPagination(new URLSearchParams()), {
    page: 1,
    pageSize: 20,
  });
});

test('dispatch pagination allows only page sizes 20, 50 and 100', () => {
  for (const pageSize of [20, 50, 100]) {
    assert.deepEqual(
      parseDispatchOrderPagination(new URLSearchParams({ page: '2', pageSize: String(pageSize) })),
      { page: 2, pageSize }
    );
  }

  for (const pageSize of ['0', '10', '20.5', '-50', 'abc']) {
    assert.match(
      parseDispatchOrderPagination(new URLSearchParams({ pageSize })).error,
      /page size/i
    );
  }
});

test('dispatch pagination rejects invalid page values', () => {
  for (const page of ['0', '-1', '1.25', 'abc', '9007199254740992']) {
    assert.match(
      parseDispatchOrderPagination(new URLSearchParams({ page })).error,
      /page must be a positive integer/i
    );
  }
});

test('dispatch pagination metadata returns totals and clamps past-end pages', () => {
  assert.deepEqual(dispatchOrderPaginationMetadata(51, 2, 20), {
    page: 2,
    pageSize: 20,
    totalRecords: 51,
    totalPages: 3,
  });
  assert.deepEqual(dispatchOrderPaginationMetadata(41, 8, 20), {
    page: 3,
    pageSize: 20,
    totalRecords: 41,
    totalPages: 3,
  });
  assert.deepEqual(dispatchOrderPaginationMetadata(0, 1, 20), {
    page: 1,
    pageSize: 20,
    totalRecords: 0,
    totalPages: 0,
  });
});

test('dispatch list query uses parameterized pagination and deterministic ID tie-breaker', () => {
  assert.match(routeSource, /COUNT\(\*\) AS total_records[\s\S]*?FROM dispatch_orders/);
  assert.match(routeSource, /ORDER BY\s+d\.created_at DESC NULLS LAST,\s+d\.id DESC/);
  assert.match(routeSource, /LIMIT \$1 OFFSET \$2/);
  assert.match(routeSource, /success: true,\s*orders: results\.map\(mapOrder\),\s*pagination/);
  assert.match(routeSource, /const \{ error \} = await requireAuth\(\)/);
});
