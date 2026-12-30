import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('ERP financial and logistics mutation routes require authentication', async () => {
  const paths = [
    '../src/app/api/transporters/route.js',
    '../src/app/api/payment-advices/route.js',
  ];
  const sources = await Promise.all(
    paths.map((path) => readFile(new URL(path, import.meta.url), 'utf8'))
  );

  for (const source of sources) {
    assert.match(source, /requireAuth/);
    assert.match(source, /export async function GET[\s\S]*?requireAuth/);
    assert.match(source, /export async function POST[\s\S]*?requireAuth/);
    assert.match(source, /export async function DELETE[\s\S]*?requireAuth/);
  }
});

test('purchase and sales edit routes consume submitted product UUID', async () => {
  const paths = [
    '../src/app/api/purchase-orders/route.js',
    '../src/app/api/sales-orders/route.js',
  ];
  const sources = await Promise.all(
    paths.map((path) => readFile(new URL(path, import.meta.url), 'utf8'))
  );

  for (const source of sources) {
    assert.match(source, /productId,/);
    assert.match(source, /resolveActiveProductIdentity/);
  }
});

test('travel allowance routes require authenticated ERP access', async () => {
  const source = await readFile(
    new URL('../src/app/api/travel-allowances/route.js', import.meta.url),
    'utf8'
  );

  assert.match(source, /requireAuth/);
  assert.match(source, /authorize\(request,\s*true\)/);
});

test('travel allowance employee lookup requires authenticated ERP access', async () => {
  const source = await readFile(
    new URL('../src/app/api/travel-allowances/employees/route.js', import.meta.url),
    'utf8'
  );

  assert.match(source, /requireAuth/);
});
