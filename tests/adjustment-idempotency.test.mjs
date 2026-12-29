import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  executeIdempotently,
  IdempotencyConflictError,
} from '../src/lib/idempotency.mjs';

function createMockRun() {
  const requests = new Map();
  return {
    requests,
    async run(sql, values = []) {
      const [scope, requestId] = values;
      const key = `${scope}:${requestId}`;
      if (sql.startsWith('INSERT INTO public.api_idempotency_requests')) {
        if (requests.has(key)) return [];
        requests.set(key, { hash: values[2], status: null, body: null });
        return [{ request_id: requestId }];
      }
      if (sql.startsWith('SELECT request_hash')) {
        const row = requests.get(key);
        return row ? [{ request_hash: row.hash, response_status: row.status, response_body: row.body }] : [];
      }
      if (sql.startsWith('UPDATE public.api_idempotency_requests')) {
        const row = requests.get(key);
        if (!row || row.status) return [];
        row.status = values[2];
        row.body = JSON.parse(values[3]);
        return [{ request_id: requestId }];
      }
      throw new Error(`Unexpected mock SQL: ${sql}`);
    },
  };
}

const input = (requestId, payload) => ({
  operationScope: 'inventory-adjustment:create:v1',
  requestId,
  payload,
});

test('same adjustment key and payload replay without applying movement twice, including negative stock', async () => {
  const mock = createMockRun();
  let physicalStock = 5;
  let ledgerRows = 0;
  const payload = { company_code: 'SCC', item_name: 'TEST ITEM', adjustment_type: 'OUT', quantity: 8, unit: 'KG' };
  const createAdjustment = async () => {
    physicalStock -= payload.quantity;
    ledgerRows += 1;
    return { status: 201, body: { success: true, adjustment: { movement: 'OUT', quantity: 8 } } };
  };
  const first = await executeIdempotently(mock.run, input('adjustment-key-1', payload), createAdjustment);
  const replay = await executeIdempotently(mock.run, input('adjustment-key-1', payload), createAdjustment);
  assert.deepEqual(replay.body, first.body);
  assert.equal(physicalStock, -3);
  assert.equal(ledgerRows, 1);
});

test('same adjustment key with changed payload returns 409', async () => {
  const mock = createMockRun();
  await executeIdempotently(mock.run, input('adjustment-key-2', { qty: 2 }), async () => ({ status: 201, body: { id: 1 } }));
  await assert.rejects(
    executeIdempotently(mock.run, input('adjustment-key-2', { qty: 3 }), async () => ({ status: 201, body: { id: 2 } })),
    (error) => error instanceof IdempotencyConflictError && error.status === 409,
  );
});

test('different adjustment keys allow identical separate adjustments', async () => {
  const mock = createMockRun();
  let movementCount = 0;
  const action = async () => {
    movementCount += 1;
    return { status: 201, body: { id: movementCount } };
  };
  await executeIdempotently(mock.run, input('adjustment-key-3', { qty: 2 }), action);
  await executeIdempotently(mock.run, input('adjustment-key-4', { qty: 2 }), action);
  assert.equal(movementCount, 2);
});

test('failed adjustment action rolls back its idempotency claim in the transaction mock', async () => {
  const mock = createMockRun();
  async function transaction(work) {
    const before = new Map(mock.requests);
    try {
      return await work(mock.run);
    } catch (error) {
      mock.requests.clear();
      for (const [key, value] of before) mock.requests.set(key, value);
      throw error;
    }
  }
  await assert.rejects(
    transaction((run) => executeIdempotently(run, input('adjustment-key-fail', { qty: 4 }), async () => {
      throw new Error('period is closed');
    })),
    /period is closed/,
  );
  assert.equal(mock.requests.size, 0);
});

test('Adjustment POST wraps the existing insert and locks in the shared idempotency transaction', async () => {
  const route = await readFile(new URL('../src/app/api/inventory/adjustments/route.js', import.meta.url), 'utf8');
  const post = route.slice(route.indexOf('export async function POST'), route.length);
  assert.match(post, /await transaction\(async \(run\) =>/);
  assert.match(post, /return executeIdempotently[\s\S]*?createAdjustment/);
  assert.match(post, /if \(!requestId\)[\s\S]*?return createAdjustment\(\)/);
  assert.match(post, /lockInventoryCompanies\(run, \[company_code\]\)[\s\S]*?assertInventoryPeriodsOpen\(run/);
  assert.match(post, /movement,\s*quantity/);
  assert.match(post, /adjustment_type\s*===\s*'IN'[\s\S]*?'ADJUSTMENT_IN'[\s\S]*?'ADJUSTMENT_OUT'/);
  assert.match(post, /operationScope: 'inventory-adjustment:create:v1'/);
  assert.doesNotMatch(post, /physical stock.{0,80}negative|physical(?:Stock|Qty|_qty)?\s*<\s*0/i);
});

test('Adjustment client uses one retained key and a synchronous submit guard', async () => {
  const page = await readFile(new URL('../src/app/inventory/adjustments/page.js', import.meta.url), 'utf8');
  assert.match(page, /savingRef\.current/);
  assert.match(page, /Idempotency-Key/);
  assert.match(page, /pendingAdjustmentRequestRef/);
  assert.match(page, /pending\.payloadHash !== payloadHash/);
  assert.match(page, /sessionStorage\.setItem\([\s\S]*?JSON\.stringify\(pending\)/);
  assert.match(page, /sessionStorage\.removeItem\(PENDING_ADJUSTMENT_REQUEST_STORAGE_KEY\)/);
  assert.doesNotMatch(page, /sessionStorage\.setItem\([^,]+,[\s\S]{0,300}JSON\.stringify\(requestBody\)/);
});
