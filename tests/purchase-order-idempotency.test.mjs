import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  executeIdempotently,
  IdempotencyConflictError,
} from '../src/lib/idempotency.mjs';

function createMockRun() {
  const records = new Map();
  return {
    records,
    async run(sql, values = []) {
      const [scope, requestId] = values;
      const key = `${scope}:${requestId}`;
      if (sql.startsWith('INSERT INTO public.api_idempotency_requests')) {
        if (records.has(key)) return [];
        records.set(key, { hash: values[2], status: null, body: null });
        return [{ request_id: requestId }];
      }
      if (sql.startsWith('SELECT request_hash')) {
        const record = records.get(key);
        return record ? [{
          request_hash: record.hash,
          response_status: record.status,
          response_body: record.body,
        }] : [];
      }
      if (sql.startsWith('UPDATE public.api_idempotency_requests')) {
        const record = records.get(key);
        if (!record || record.status) return [];
        record.status = values[2];
        record.body = JSON.parse(values[3]);
        return [{ request_id: requestId }];
      }
      throw new Error(`Unexpected mock SQL: ${sql}`);
    },
  };
}

const input = (requestId, payload) => ({
  operationScope: 'purchase-order:create:v1',
  requestId,
  payload,
});

test('same Purchase key and payload replay the original response without another sequence or stock-in effect', async () => {
  const mock = createMockRun();
  let sequence = 73;
  const purchases = [];
  const ledgerStockIns = [];
  const createPurchase = async () => {
    sequence += 1;
    const result = { id: `purchase-${sequence}`, purchaseOrderNumber: `SCC-PO-2026-${sequence}` };
    purchases.push(result);
    ledgerStockIns.push(result.id);
    return { status: 201, body: result };
  };

  const original = await executeIdempotently(mock.run, input('po-key-1', { qty: 12 }), createPurchase);
  const replay = await executeIdempotently(mock.run, input('po-key-1', { qty: 12 }), createPurchase);
  assert.deepEqual(replay.body, original.body);
  assert.equal(sequence, 74);
  assert.equal(purchases.length, 1);
  assert.equal(ledgerStockIns.length, 1);
});

test('same Purchase key with changed payload returns 409', async () => {
  const mock = createMockRun();
  await executeIdempotently(mock.run, input('po-key-2', { qty: 12 }), async () => ({ status: 201, body: { id: 1 } }));
  await assert.rejects(
    executeIdempotently(mock.run, input('po-key-2', { qty: 13 }), async () => ({ status: 201, body: { id: 2 } })),
    (error) => error instanceof IdempotencyConflictError && error.status === 409,
  );
});

test('different Purchase keys allow identical intentional purchases', async () => {
  const mock = createMockRun();
  let created = 0;
  const action = async () => ({ status: 201, body: { id: ++created } });
  await executeIdempotently(mock.run, input('po-key-3', { qty: 12 }), action);
  await executeIdempotently(mock.run, input('po-key-4', { qty: 12 }), action);
  assert.equal(created, 2);
});

test('Purchase POST places key claim and sequence/order/ledger work in one transaction', async () => {
  const route = await readFile(new URL('../src/app/api/purchase-orders/route.js', import.meta.url), 'utf8');
  const post = route.slice(route.indexOf('export async function POST'), route.indexOf('// PUT - UPDATE PURCHASE ORDER + LEDGER'));
  assert.match(post, /await transaction\(async \(run\) =>/);
  assert.match(post, /return executeIdempotently[\s\S]*?createPurchase/);
  assert.match(post, /INSERT INTO purchase_order_sequences[\s\S]*?ON CONFLICT \(company_code, financial_year\)[\s\S]*?last_number \+ 1/);
  assert.match(post, /INSERT INTO purchase_orders/);
  assert.match(post, /savePurchaseLedger\(run,[\s\S]*?purchaseId: orderId/);
  assert.match(post, /if \(!requestId\)[\s\S]*?return createPurchase\(\)/);
  assert.match(post, /operationScope: 'purchase-order:create:v1'/);
});

test('Purchase business lock and purchase ledger upsert behavior remain present', async () => {
  const route = await readFile(new URL('../src/app/api/purchase-orders/route.js', import.meta.url), 'utf8');
  const post = route.slice(route.indexOf('export async function POST'), route.indexOf('// PUT - UPDATE PURCHASE ORDER + LEDGER'));
  assert.match(post, /lockInventoryCompanies\(run, \[companyCode\]\)[\s\S]*?assertInventoryPeriodsOpen\(run/);
  assert.match(route, /ON CONFLICT \([\s\S]*?company_code,[\s\S]*?source_type,[\s\S]*?source_id,[\s\S]*?transaction_type/);
  assert.match(post, /purchase_order_sequences/);
});

test('Purchase PUT and DELETE do not use create idempotency', async () => {
  const route = await readFile(new URL('../src/app/api/purchase-orders/route.js', import.meta.url), 'utf8');
  const put = route.slice(route.indexOf('export async function PUT'), route.indexOf('export async function PATCH'));
  const deleteRoute = route.slice(route.indexOf('export async function DELETE'));
  assert.doesNotMatch(put, /executeIdempotently|Idempotency-Key/);
  assert.doesNotMatch(deleteRoute, /executeIdempotently|Idempotency-Key/);
});

test('Purchase create form retains only key and payload hash and guards rapid submit synchronously', async () => {
  const page = await readFile(new URL('../src/app/purchase-order/page.js', import.meta.url), 'utf8');
  assert.match(page, /submitInFlightRef\.current/);
  assert.match(page, /Idempotency-Key/);
  assert.match(page, /sessionStorage\.setItem\([\s\S]*?JSON\.stringify\(pending\)/);
  assert.match(page, /pending = \{ requestId: createPurchaseRequestId\(\), payloadHash \}/);
  assert.match(page, /sessionStorage\.removeItem\(PENDING_PURCHASE_REQUEST_STORAGE_KEY\)/);
  assert.doesNotMatch(page, /sessionStorage\.setItem\([^,]+,[\s\S]{0,300}JSON\.stringify\(newOrder\)/);
});
