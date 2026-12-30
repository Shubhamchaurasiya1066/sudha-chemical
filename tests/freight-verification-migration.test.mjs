import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('Freight verification migration is additive and preserves records', async () => {
  const migration = await readFile(
    new URL('../migrations/2026-12-30_freight_list_verification.sql', import.meta.url),
    'utf8'
  );

  assert.match(migration, /ADD COLUMN IF NOT EXISTS verified_by varchar\(100\)/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS verified_at timestamptz/);
  assert.doesNotMatch(migration, /DROP TABLE|TRUNCATE|DELETE FROM|UPDATE freights/i);
});
