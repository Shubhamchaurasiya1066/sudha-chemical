import assert from 'node:assert/strict';
import test from 'node:test';
import { ERP_MODULES, visibleErpModules } from '../src/lib/erp-modules.js';

test('ERP module registry contains unique active business routes', () => {
  const ids = ERP_MODULES.map((module) => module.id);
  const hrefs = ERP_MODULES.map((module) => module.href);

  assert.equal(new Set(ids).size, ERP_MODULES.length);
  assert.equal(new Set(hrefs).size, ERP_MODULES.length);
  assert.ok(ERP_MODULES.every((module) => module.active));
  assert.ok(ERP_MODULES.every((module) => module.href.startsWith('/') && !module.href.startsWith('/api')));
});

test('ERP module visibility respects admin and staff roles', () => {
  assert.ok(visibleErpModules('admin').some((module) => module.id === 'users'));
  assert.ok(!visibleErpModules('staff').some((module) => module.id === 'users'));
  assert.ok(visibleErpModules('staff').some((module) => module.id === 'purchase-orders'));
  assert.ok(visibleErpModules('admin').some((module) => module.id === 'product-master'));
});
