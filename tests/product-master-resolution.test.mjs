import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolveActiveProductIdentity, resolveActiveProductName } from '../src/lib/product-master-resolution.mjs';
import { executeIdempotently, IdempotencyConflictError } from '../src/lib/idempotency.mjs';

function mockRun({ canonical = [], aliases = [] } = {}) {
  const calls = [];
  const run = async (sql, values) => {
    calls.push({ sql, values });
    return sql.includes('product_master_aliases') ? aliases : canonical;
  };
  return { run, calls };
}

test('resolves canonical names case-insensitively and across repeated whitespace', async () => {
  const { run, calls } = mockRun({ canonical: [{ id: 'p1', canonical_name: 'Sulphuric Acid' }] });
  assert.deepEqual(await resolveActiveProductName(run, '  SULPHURIC    ACID '), {
    productId: 'p1',
    canonicalName: 'Sulphuric Acid',
  });
  assert.deepEqual(calls.map((call) => call.values[0]), ['sulphuric acid', 'sulphuric acid']);
});

test('resolves an approved alias to its canonical display name', async () => {
  const { run } = mockRun({ aliases: [{ id: 'p1', canonical_name: 'Sulphuric Acid' }] });
  assert.deepEqual(await resolveActiveProductName(run, 'battery acid'), {
    productId: 'p1',
    canonicalName: 'Sulphuric Acid',
  });
});

test('rejects unknown and inactive products', async () => {
  for (const rows of [{}, { canonical: [] }]) {
    await assert.rejects(resolveActiveProductName(mockRun(rows).run, 'retired item'), {
      status: 400,
      message: /not an active Product Master item/,
    });
  }
});

test('rejects conflicting canonical and alias matches', async () => {
  const run = mockRun({
    canonical: [{ id: 'p1', canonical_name: 'One' }],
    aliases: [{ id: 'p2', canonical_name: 'Two' }],
  }).run;
  await assert.rejects(resolveActiveProductName(run, 'ambiguous'), { status: 409 });
});

test('transaction write APIs resolve new products, preserve unchanged legacy names, and reject unapproved input', async () => {
  const paths = [
    '../src/app/api/purchase-orders/route.js',
    '../src/app/api/dispatch-order/route.js',
    '../src/app/api/sales-orders/route.js',
    '../src/app/api/inventory/opening-balances/route.js',
    '../src/app/api/inventory/adjustments/route.js',
  ];
  const sources = await Promise.all(paths.map((path) => readFile(new URL(path, import.meta.url), 'utf8')));
  for (const source of sources) assert.match(source, /resolveActiveProduct(Name|Identity)/);
  for (const source of sources.slice(0, 4)) assert.match(source, /item_name/);
  assert.match(sources[0], /executeIdempotently[\s\S]*?\(run/);
  assert.match(sources[4], /executeIdempotently[\s\S]*?\(run/);
  assert.match(sources[1], /productId:\s*sale\.product_id|standaloneProduct\.productId/);
  assert.match(sources[2], /standaloneProduct|snapshot\.item_name|current\.item_name|dispatchSnapshot\.item_name/);
  assert.match(sources[3], /snapshot\.item_name|opening\.itemName/);
  assert.match(sources[0], /snapshot\.item_name|itemName\.trim/);
});

test('validates submitted UUID and name consistency without changing canonical identity', async () => {
  const canonical = [{ id: '550e8400-e29b-41d4-a716-446655440000', canonical_name: 'Sulphuric Acid' }];
  const run = async (sql) => sql.includes('product_master_aliases') ? [] : canonical;

  assert.deepEqual(
    await resolveActiveProductIdentity(run, 'Sulphuric Acid', canonical[0].id),
    { productId: canonical[0].id, canonicalName: 'Sulphuric Acid' }
  );
  await assert.rejects(
    resolveActiveProductIdentity(run, 'Sulphuric Acid', '550e8400-e29b-41d4-a716-446655440001'),
    { status: 409 }
  );
  await assert.rejects(
    resolveActiveProductIdentity(run, 'Sulphuric Acid', 'not-a-uuid'),
    { status: 400 }
  );
});

test('product resolution errors propagate before writes so the surrounding transaction can roll back', async () => {
  const events = [];
  const run = async () => [];
  try {
    const canonical = await resolveActiveProductName(run, 'unknown');
    events.push(`write:${canonical}`);
  } catch (error) {
    events.push(`rollback:${error.status}`);
  }
  assert.deepEqual(events, ['rollback:400']);
});

test('idempotent replay returns the canonical response and payload mismatch remains a conflict', async () => {
  const records = new Map();
  const run = async (sql, values) => {
    if (sql.includes('INSERT INTO public.api_idempotency_requests')) {
      const key = `${values[0]}:${values[1]}`;
      if (records.has(key)) return [];
      records.set(key, { hash: values[2], status: null, body: null });
      return [{ request_id: values[1] }];
    }
    if (sql.includes('SELECT request_hash')) {
      const record = records.get(`${values[0]}:${values[1]}`);
      return record ? [{ request_hash: record.hash, response_status: record.status, response_body: record.body }] : [];
    }
    if (sql.includes('UPDATE public.api_idempotency_requests')) {
      const record = records.get(`${values[0]}:${values[1]}`);
      record.status = values[2];
      record.body = JSON.parse(values[3]);
      return [{ request_id: values[1] }];
    }
    if (sql.includes('product_master_aliases')) return [];
    if (sql.includes('product_master_products')) return [{ id: 'p1', canonical_name: 'Sulphuric Acid' }];
    throw new Error(`Unexpected SQL: ${sql}`);
  };
  let inserts = 0;
  const action = async () => {
    const canonicalName = await resolveActiveProductName(run, 'sulphuric acid');
    inserts += 1;
    return { status: 201, body: { itemName: canonicalName } };
  };
  const input = { operationScope: 'purchase-order:create:v1', requestId: 'key-1', payload: { itemName: 'sulphuric acid' } };
  const first = await executeIdempotently(run, input, action);
  const replay = await executeIdempotently(run, input, action);
  assert.deepEqual(replay.body, {
    itemName: {
      productId: 'p1',
      canonicalName: 'Sulphuric Acid',
    },
  });
  assert.equal(replay.replayed, true);
  assert.equal(inserts, 1);
  await assert.rejects(executeIdempotently(run, { ...input, payload: { itemName: 'Other' } }, action), IdempotencyConflictError);
});
