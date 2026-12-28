import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  parsePurchaseOrderPagination,
  purchaseOrderPaginationMetadata,
  purchaseOrderSearchPattern,
} from '../src/lib/purchase-order-pagination.mjs';

const routeSource = await readFile(
  new URL('../src/app/api/purchase-orders/route.js', import.meta.url),
  'utf8'
);

test('purchase order pagination defaults to page 1 and page size 20', () => {
  assert.deepEqual(parsePurchaseOrderPagination(new URLSearchParams()), {
    page: 1,
    pageSize: 20,
  });
});

test('purchase order pagination accepts only supported page sizes', () => {
  for (const pageSize of [20, 50, 100]) {
    assert.deepEqual(
      parsePurchaseOrderPagination(new URLSearchParams({ page: '3', pageSize: String(pageSize) })),
      { page: 3, pageSize }
    );
  }

  for (const pageSize of ['0', '25', '20.5', '-20', 'abc']) {
    assert.match(
      parsePurchaseOrderPagination(new URLSearchParams({ pageSize })).error,
      /page size/i
    );
  }
});

test('purchase order pagination rejects invalid page values', () => {
  for (const page of ['0', '-1', '1.5', 'abc', '9007199254740992']) {
    assert.match(
      parsePurchaseOrderPagination(new URLSearchParams({ page })).error,
      /page must be a positive integer/i
    );
  }
});

test('purchase order pagination metadata reports totals and clamps past-end pages', () => {
  assert.deepEqual(purchaseOrderPaginationMetadata(47, 2, 20), {
    page: 2,
    pageSize: 20,
    totalRecords: 47,
    totalPages: 3,
  });
  assert.deepEqual(purchaseOrderPaginationMetadata(41, 9, 20), {
    page: 3,
    pageSize: 20,
    totalRecords: 41,
    totalPages: 3,
  });
  assert.deepEqual(purchaseOrderPaginationMetadata(0, 1, 20), {
    page: 1,
    pageSize: 20,
    totalRecords: 0,
    totalPages: 0,
  });
});

test('purchase order search treats LIKE wildcards as literal text', () => {
  assert.equal(purchaseOrderSearchPattern('A%_B\\C'), '%A\\%\\_B\\\\C%');
});

test('purchase order list and count share filters and use parameterized deterministic pagination', () => {
  assert.match(routeSource, /SELECT COUNT\(\*\) AS total_records FROM purchase_orders \$\{whereClause\}/);
  assert.match(routeSource, /FROM purchase_orders\s+\$\{whereClause\}\s+ORDER BY created_at DESC NULLS LAST, id DESC/);
  assert.match(routeSource, /LIMIT \$\$\{limitParameter\} OFFSET \$\$\{offsetParameter\}/);
  assert.match(routeSource, /pagination,\s*totalOrders:/);
});
