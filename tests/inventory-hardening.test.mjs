import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  INVENTORY_UNITS,
  isCalendarDate,
  normalizeInventoryUnit,
  remainingReservationQty,
  validateAdjustmentPayload,
} from '../src/lib/inventory-validation.mjs';

const lockSource = await readFile(
  new URL('../src/lib/inventory-period-lock.js', import.meta.url),
  'utf8'
);
const lockStart = lockSource.indexOf('function normalizeCompanyCode');
const lockEnd = lockSource.indexOf('export async function assertInventoryPeriodsOpen', lockStart);
const locking = new Function(
  "const COMPANIES = ['SCC', 'SCP', 'NAG', 'NAB'];\n" +
    lockSource.slice(lockStart, lockEnd).replace(/export /g, '') +
    '\nreturn { assertInventoryBucketSnapshot, inventoryBucketKey, lockInventoryBuckets, lockInventoryCompanies };'
)();
const {
  assertInventoryBucketSnapshot,
  inventoryBucketKey,
  lockInventoryBuckets,
  lockInventoryCompanies,
} = locking;
const dbSource = await readFile(new URL('../src/lib/db.js', import.meta.url), 'utf8');
const transactionStart = dbSource.indexOf('export async function runTransaction');
const transactionEnd = dbSource.indexOf('export async function transaction', transactionStart);
const runTransaction = new Function(
  dbSource.slice(transactionStart, transactionEnd).replace('export ', '') +
    '\nreturn runTransaction;'
)();

test('calendar date validation accepts valid dates and rejects invalid calendar days', () => {
  assert.equal(isCalendarDate('2026-02-28'), true);
  assert.equal(isCalendarDate('2024-02-29'), true);

  for (const value of [
    '2026-02-31',
    '2026-13-01',
    '2026-00-10',
    '2026-04-31',
    '',
    null,
    undefined,
    '2026-2-01',
  ]) {
    assert.equal(isCalendarDate(value), false, String(value));
  }
});

test('unit normalization accepts four supported units and rejects empty or unsupported values', () => {
  assert.deepEqual(INVENTORY_UNITS, ['L', 'KG', 'MT', 'BAG']);

  for (const unit of INVENTORY_UNITS) {
    assert.equal(normalizeInventoryUnit(` ${unit.toLowerCase()} `), unit);
  }

  for (const unit of [null, undefined, '', 'CAN', 'CARBO', 'TON']) {
    assert.throws(() => normalizeInventoryUnit(unit), { status: 400 });
  }
});

test('Adjustment OUT accepts a positive quantity that produces negative Physical Stock', () => {
  const currentPhysical = 100;
  const validated = validateAdjustmentPayload({
    company_code: 'scc',
    item_name: 'Caustic Soda',
    adjustment_type: 'OUT',
    quantity: 120,
    unit: 'kg',
    transaction_date: '2026-02-28',
  });

  assert.equal(validated.error, undefined);
  assert.equal(validated.value.quantity, 120);
  assert.equal(validated.value.adjustmentType, 'OUT');
  assert.equal(currentPhysical - validated.value.quantity, -20);
});

test('Adjustment POST inserts OUT entries inside a transaction without a Physical Stock guard', async () => {
  const source = await readFile(
    new URL('../src/app/api/inventory/adjustments/route.js', import.meta.url),
    'utf8'
  );
  const start = source.indexOf('export async function POST');
  const end = source.indexOf('\n}', start) + 2;
  const handler = source.slice(start, end);

  assert.match(handler, /await transaction\(async \(run\)/);
  assert.match(handler, /INSERT INTO inventory_ledger/);
  assert.match(handler, /adjustment_type\s*===\s*'IN'[\s\S]*?'ADJUSTMENT_IN'[\s\S]*?'ADJUSTMENT_OUT'/);
  assert.doesNotMatch(handler, /getPhysicalStock|physical_qty|negative Physical Stock/i);
});

test('Adjustment still rejects zero, negative, nonnumeric quantities, unsupported units and invalid dates', () => {
  const valid = {
    company_code: 'SCC',
    item_name: 'Caustic Soda',
    adjustment_type: 'OUT',
    quantity: 1,
    unit: 'KG',
    transaction_date: '2026-02-28',
  };

  for (const quantity of [0, -1, 'invalid', null]) {
    assert.equal(
      validateAdjustmentPayload({ ...valid, quantity }).error,
      'Quantity must be greater than zero'
    );
  }
  assert.equal(validateAdjustmentPayload({ ...valid, unit: 'CAN' }).error, 'Invalid unit');
  assert.equal(validateAdjustmentPayload({ ...valid, transaction_date: '2026-02-31' }).error, 'Valid transaction date is required');
});

test('reservation formula clamps at zero and handles partial and complete dispatch', () => {
  assert.equal(remainingReservationQty(100, 0), 100);
  assert.equal(remainingReservationQty(100, 40), 60);
  assert.equal(remainingReservationQty(100, 100), 0);
  assert.equal(remainingReservationQty(100, 120), 0);
});

test('reservation SQL excludes every status except Pending', async () => {
  for (const path of [
    '../src/app/api/available-stock/route.js',
    '../src/app/api/inventory/route.js',
    '../src/app/api/inventory/monthly-closing/route.js',
  ]) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.match(source, /s\.status\s*=\s*'Pending'/, path);
  }
});

test('canonical bucket keys normalize company, item spacing/case and unit', () => {
  assert.equal(
    inventoryBucketKey({ companyCode: ' scc ', productId: '11111111-1111-1111-1111-111111111111', itemName: ' Sulphuric   Acid ', unit: 'kg' }),
    'SCC|P:11111111-1111-1111-1111-111111111111|KG'
  );
});

test('company and bucket advisory locks are deduplicated and acquired in sorted order', async () => {
  const acquired = [];
  const run = async (_sql, values) => {
    acquired.push(values[0]);
    return [];
  };

  await lockInventoryCompanies(run, ['SCP', 'NAG', 'NAB', 'SCC', 'SCC']);
  await lockInventoryBuckets(run, [
    { companyCode: 'scc', itemName: ' Caustic  Soda ', unit: 'kg' },
    { companyCode: 'SCC', itemName: 'caustic soda', unit: 'KG' },
    { companyCode: 'NAG', itemName: 'Urea', unit: 'MT' },
  ]);

  assert.deepEqual(acquired, [
    'inventory-period:NAB',
    'inventory-period:NAG',
    'inventory-period:SCC',
    'inventory-period:SCP',
    'inventory-bucket:NAG|L:Urea|MT',
    'inventory-bucket:NAG|urea|MT',
    'inventory-bucket:SCC|L: Caustic  Soda |KG',
    'inventory-bucket:SCC|L:caustic soda|KG',
    'inventory-bucket:SCC|caustic soda|KG',
  ]);
});

test('snapshot mismatch returns 409 and does not acquire additional locks', async () => {
  const acquired = [];
  const run = async (_sql, values) => {
    acquired.push(values[0]);
    return [];
  };
  await lockInventoryCompanies(run, ['SCC']);
  await lockInventoryBuckets(run, [
    { companyCode: 'SCC', itemName: 'Sulphuric Acid', unit: 'KG' },
  ]);
  const locksBeforeMismatch = [...acquired];

  assert.throws(
    () => assertInventoryBucketSnapshot(
      { companyCode: 'SCC', itemName: 'Sulphuric Acid', unit: 'KG' },
      { companyCode: 'SCP', itemName: 'Sulphuric Acid', unit: 'KG' },
      'Inventory source changed.'
    ),
    { status: 409, message: 'Inventory source changed.' }
  );
  assert.deepEqual(acquired, locksBeforeMismatch);
});

test('Opening, Purchase and Dispatch edits acquire advisory locks before source row locks', async () => {
  const cases = [
    ['../src/app/api/inventory/opening-balances/route.js', 'PUT'],
    ['../src/app/api/inventory/opening-balances/route.js', 'DELETE'],
    ['../src/app/api/purchase-orders/route.js', 'PUT'],
    ['../src/app/api/purchase-orders/route.js', 'DELETE'],
    ['../src/app/api/dispatch-order/route.js', 'PUT'],
    ['../src/app/api/dispatch-order/route.js', 'DELETE'],
  ];

  for (const [path, method] of cases) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    const start = source.indexOf(`export async function ${method}`);
    const nextHandler = source.indexOf('export async function ', start + 1);
    const handler = source.slice(start, nextHandler < 0 ? source.length : nextHandler);
    const companyLock = handler.indexOf('lockInventoryCompanies(');
    const bucketLock = handler.indexOf('lockInventoryBuckets(');
    const rowLock = handler.indexOf('FOR UPDATE');
    const snapshotCheck = handler.indexOf('assertInventoryBucketSnapshot(');

    assert.ok(companyLock >= 0 && bucketLock > companyLock && rowLock > bucketLock, `${path} ${method}`);
    assert.ok(snapshotCheck > rowLock, `${path} ${method} snapshot check`);
    assert.equal(handler.slice(rowLock).includes('lockInventoryCompanies('), false, `${path} ${method} late company lock`);
    assert.equal(handler.slice(rowLock).includes('lockInventoryBuckets('), false, `${path} ${method} late bucket lock`);
  }
});

test('inventory APIs contain no negative Physical Stock rejection guard', async () => {
  for (const path of [
    '../src/app/api/inventory/opening-balances/route.js',
    '../src/app/api/purchase-orders/route.js',
    '../src/app/api/dispatch-order/route.js',
    '../src/app/api/inventory/adjustments/route.js',
    '../src/app/api/inventory/route.js',
    '../src/app/api/inventory/monthly-closing/route.js',
    '../src/app/api/available-stock/route.js',
    '../src/app/api/sales-orders/route.js',
  ]) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /physical(?:Stock|Qty|_qty)?\s*<\s*0|physical stock.{0,80}negative|would make physical stock negative/i, path);
  }
});

test('mock transaction rolls back after a failed operation', async () => {
  const statements = [];
  const client = {
    async query(sql) {
      statements.push(sql);
      return { rows: [] };
    },
  };
  const failure = new Error('mock failure');

  await assert.rejects(
    runTransaction(client, async (run) => {
      await run('MOCK MUTATION');
      throw failure;
    }),
    failure
  );
  assert.deepEqual(statements, ['BEGIN', 'MOCK MUTATION', 'ROLLBACK']);
});

test('reservation API SQL stays Pending-only and uses the remaining-quantity clamp', async () => {
  for (const path of [
    '../src/app/api/available-stock/route.js',
    '../src/app/api/inventory/route.js',
    '../src/app/api/inventory/monthly-closing/route.js',
  ]) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.match(source, /s\.status\s*=\s*'Pending'/, path);
    assert.match(source, /GREATEST\([\s\S]{0,160}COALESCE\(s\.qty, 0\)[\s\S]{0,160}COALESCE\(d\.dispatched_qty, 0\)[\s\S]{0,120},\s*0\s*\)/, path);
  }
});

test('all exported inventory API handlers have source-level auth guards', async () => {
  const paths = [
    '../src/app/api/available-stock/route.js',
    '../src/app/api/dispatch-order/route.js',
    '../src/app/api/inventory/adjustments/route.js',
    '../src/app/api/inventory/monthly-closing/route.js',
    '../src/app/api/inventory/opening-balances/route.js',
    '../src/app/api/inventory/route.js',
    '../src/app/api/purchase-orders/route.js',
    '../src/app/api/sales-orders/route.js',
  ];

  for (const path of paths) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    const handlers = [...source.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\b/g)];
    assert.ok(handlers.length > 0, path);
    for (let index = 0; index < handlers.length; index += 1) {
      const start = handlers[index].index;
      const end = handlers[index + 1]?.index ?? source.length;
      assert.match(source.slice(start, end), /requireAuth\(/, `${path} ${handlers[index][1]}`);
    }
  }
});

test('edit routes preserve exact legacy item_name instead of trimming it', async () => {
  const cases = [
    ['../src/app/api/purchase-orders/route.js', /submittedItemName\s*=\s*String\(itemName\s*\?\?\s*''\)/],
    ['../src/app/api/sales-orders/route.js', /submittedName\s*=\s*String\(itemName\s*\?\?\s*''\)/],
    ['../src/app/api/inventory/opening-balances/route.js', /const itemName = String\(body\.itemName \?\? ''\)/],
    ['../src/app/api/dispatch-order/route.js', /const requestedItem = String\(body\.itemName \?\? ''\)/],
  ];

  for (const [path, pattern] of cases) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.match(source, pattern, path);
  }
});
