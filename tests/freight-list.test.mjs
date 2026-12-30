import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const routeSource = await readFile(
  new URL('../src/app/api/freight-list/route.js', import.meta.url),
  'utf8'
);
const pageSource = await readFile(
  new URL('../src/app/freight-list/page.js', import.meta.url),
  'utf8'
);
const usersRouteSource = await readFile(
  new URL('../src/app/api/users/route.js', import.meta.url),
  'utf8'
);
const authSource = await readFile(
  new URL('../src/lib/requireAuth.js', import.meta.url),
  'utf8'
);
const usersPageSource = await readFile(
  new URL('../src/app/users/page.js', import.meta.url),
  'utf8'
);
const migrationSource = await readFile(
  new URL('../scripts/migrate-freight-list-filled-by.mjs', import.meta.url),
  'utf8'
);

test('Freight Filled By is mapped and persisted on create and update', () => {
  assert.match(routeSource, /filledBy:\s*row\.filled_by/);
  assert.match(routeSource, /alternate_number, filled_by/);
  assert.match(routeSource, /filled_by=\?/);
  assert.match(pageSource, /name="filledBy"/);
  assert.match(pageSource, /item\.filledBy/);
});

test('admins can grant Freight List access and APIs enforce the permission', () => {
  assert.match(usersRouteSource, /export async function PATCH/);
  assert.match(usersRouteSource, /requireAuth\(\['admin'\]\)/);
  assert.match(usersRouteSource, /SET can_manage_freights = \?/);
  assert.match(usersRouteSource, /WHERE id = \? AND role = 'staff'/);
  assert.match(authSource, /isAdmin \|\| user\.can_manage_freights === true/);
  assert.match(routeSource, /requirePermission\('can_manage_freights'\)/);
  assert.match(routeSource, /canManage:\s*user\.permissions\.can_manage_freights/);
  assert.match(usersPageSource, /checked=\{u\.can_manage_freights === true\}/);
  assert.match(pageSource, /canManageFreights &&/);
});

test('Freight List exposes filler identity and verified-by tick workflow', () => {
  assert.match(routeSource, /currentUserName/);
  assert.match(routeSource, /verifiedBy/);
  assert.match(routeSource, /verifiedAt/);
  assert.match(routeSource, /action !== 'verify'/);
  assert.match(routeSource, /verified_by = \?/);
  assert.match(pageSource, /verifiedBy/);
  assert.match(pageSource, /aria-label="Verified"/);
  assert.match(pageSource, /handleVerify/);
});

test('freight migration requires an explicit PostgreSQL URL and only adds the nullable field', () => {
  assert.match(migrationSource, /FREIGHT_LIST_MIGRATION_DATABASE_URL/);
  assert.match(migrationSource, /ADD COLUMN IF NOT EXISTS filled_by varchar\(255\)/);
  assert.doesNotMatch(migrationSource, /DROP TABLE|DELETE FROM|TRUNCATE|INSERT INTO|UPDATE freights/i);
});
