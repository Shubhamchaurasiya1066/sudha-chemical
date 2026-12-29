import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  executeIdempotently,
  hashRequestPayload,
  IdempotencyConflictError,
} from '../src/lib/idempotency.mjs';

function createMockIdempotencyRun() {
  const rows = new Map();
  const waiters = new Map();
  return {
    rows,
    async run(sql, values = []) {
      const [scope, requestId] = values;
      const key = `${scope}:${requestId}`;
      if (sql.startsWith('INSERT INTO public.api_idempotency_requests')) {
        if (rows.has(key)) {
          if (!rows.get(key).responseStatus) await waiters.get(key);
          return [];
        }
        let resolve;
        const waiting = new Promise((done) => { resolve = done; });
        waiters.set(key, waiting);
        rows.set(key, { requestHash: values[2], responseStatus: null, responseBody: null });
        rows.get(key).resolve = resolve;
        return [{ request_id: requestId }];
      }
      if (sql.startsWith('SELECT request_hash')) {
        const row = rows.get(key);
        return row ? [{
          request_hash: row.requestHash,
          response_status: row.responseStatus,
          response_body: row.responseBody,
        }] : [];
      }
      if (sql.startsWith('UPDATE public.api_idempotency_requests')) {
        const row = rows.get(key);
        if (!row || row.responseStatus) return [];
        row.responseStatus = values[2];
        row.responseBody = JSON.parse(values[3]);
        row.resolve?.();
        return [{ request_id: requestId }];
      }
      throw new Error(`Unexpected SQL in mock: ${sql}`);
    },
  };
}

const idempotencyInput = (requestId, payload) => ({
  operationScope: 'dispatch-order:create:v1',
  requestId,
  payload,
});

async function runMockTransaction(db, work) {
  const snapshot = new Map(db.rows);
  try {
    return await work(db.run);
  } catch (error) {
    db.rows.clear();
    for (const [key, value] of snapshot) db.rows.set(key, value);
    throw error;
  }
}

test('canonical request hash ignores object key order', () => {
  assert.equal(hashRequestPayload({ a: 1, b: { d: 4, c: 3 } }), hashRequestPayload({ b: { c: 3, d: 4 }, a: 1 }));
});

test('same key and same payload replays the original successful response', async () => {
  const db = createMockIdempotencyRun();
  let actions = 0;
  const action = async () => {
    actions += 1;
    return { status: 201, body: { success: true, id: 88 } };
  };
  const first = await executeIdempotently(db.run, idempotencyInput('request-a', { qty: 10 }), action);
  const replay = await executeIdempotently(db.run, idempotencyInput('request-a', { qty: 10 }), action);
  assert.deepEqual(first, { status: 201, body: { success: true, id: 88 }, replayed: false });
  assert.deepEqual(replay, { status: 201, body: { success: true, id: 88 }, replayed: true });
  assert.equal(actions, 1);
});

test('same key with a different payload returns 409 and does not run the action', async () => {
  const db = createMockIdempotencyRun();
  await executeIdempotently(db.run, idempotencyInput('request-b', { qty: 10 }), async () => ({ status: 201, body: { id: 1 } }));
  let actions = 0;
  await assert.rejects(
    executeIdempotently(db.run, idempotencyInput('request-b', { qty: 11 }), async () => { actions += 1; }),
    (error) => error instanceof IdempotencyConflictError && error.status === 409,
  );
  assert.equal(actions, 0);
});

test('different keys allow intentionally identical payloads', async () => {
  const db = createMockIdempotencyRun();
  let actions = 0;
  const action = async () => ({ status: 201, body: { id: ++actions } });
  const first = await executeIdempotently(db.run, idempotencyInput('request-c1', { qty: 4 }), action);
  const second = await executeIdempotently(db.run, idempotencyInput('request-c2', { qty: 4 }), action);
  assert.equal(first.body.id, 1);
  assert.equal(second.body.id, 2);
  assert.equal(actions, 2);
});

test('a mock concurrent same-key race runs the action once and replays its response', async () => {
  const db = createMockIdempotencyRun();
  let actions = 0;
  const action = async () => {
    actions += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { status: 201, body: { success: true, id: 101 } };
  };
  const results = await Promise.all([
    executeIdempotently(db.run, idempotencyInput('request-race', { qty: 3 }), action),
    executeIdempotently(db.run, idempotencyInput('request-race', { qty: 3 }), action),
  ]);
  assert.equal(actions, 1);
  assert.deepEqual(results.map((result) => result.body.id), [101, 101]);
  assert.equal(results.filter((result) => result.replayed).length, 1);
});

test('failed action leaves no completed record when the caller rolls its transaction back', async () => {
  const db = createMockIdempotencyRun();
  await assert.rejects(
    runMockTransaction(db, (run) => executeIdempotently(
      run,
      idempotencyInput('request-fail', { qty: 8 }),
      async () => { throw new Error('period is closed'); },
    )),
    /period is closed/,
  );
  assert.equal(db.rows.size, 0);
});

test('dispatch POST uses idempotency inside the existing transaction and preserves lock order', async () => {
  const source = await readFile(new URL('../src/app/api/dispatch-order/route.js', import.meta.url), 'utf8');
  const post = source.slice(source.indexOf('export async function POST'), source.indexOf('// POST: Create Dispatch + Stock OUT') < 0 ? undefined : source.indexOf('// PUT: Update Dispatch + same Stock OUT entry'));
  assert.match(post, /await transaction\(async \(run\) =>/);
  assert.match(post, /return executeIdempotently[\s\S]*?createDispatch/);
  assert.match(post, /if \(!requestId\)[\s\S]*?return createDispatch\(\)/);
  assert.match(post, /lockInventoryCompanies\(run, \[snapshotCompany\]\)[\s\S]*?lockInventoryBuckets\(run,[\s\S]*?linkedSale\(run, salesOrderId\)[\s\S]*?assertInventoryPeriodsOpen\(run/);
  assert.match(post, /await saveDispatchLedger[\s\S]*?dispatchId[\s\S]*?dispatch/);
  assert.match(post, /Idempotency-Replayed/);
});

test('the known create form sends a retained key only for POST; PUT remains untouched', async () => {
  const page = await readFile(new URL('../src/app/dispatch-order/page.js', import.meta.url), 'utf8');
  assert.match(page, /createSubmissionInFlightRef\.current/);
  assert.match(page, /Idempotency-Key/);
  assert.match(page, /sessionStorage/);
  assert.match(page, /pending\.payloadHash !== payloadHash/);
  assert.match(page, /method: "PUT"[\s\S]*?method: "POST"/);
});

test('migration defines scoped unique request keys and stored successful responses', async () => {
  const sql = await readFile(new URL('../migrations/2026-12-28_dispatch_post_idempotency.sql', import.meta.url), 'utf8');
  assert.match(sql, /PRIMARY KEY \(operation_scope, request_id\)/);
  assert.match(sql, /request_hash char\(64\)/);
  assert.match(sql, /response_status smallint/);
  assert.match(sql, /response_body jsonb/);
  assert.match(sql, /created_at timestamptz/);
  assert.match(sql, /expires_at timestamptz/);
});
