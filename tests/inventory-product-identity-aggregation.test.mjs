import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const inventorySource = await readFile(
  new URL('../src/app/api/inventory/route.js', import.meta.url),
  'utf8'
);
const availableStockSource = await readFile(
  new URL('../src/app/api/available-stock/route.js', import.meta.url),
  'utf8'
);

test('mapped physical and reservation rows aggregate without item_name', () => {
  assert.match(inventorySource, /WITH ledger_totals AS[\s\S]*?MIN\(item_name\)[\s\S]*?FROM inventory_ledger[\s\S]*?AND product_id IS NOT NULL[\s\S]*?GROUP BY company_code,\s*product_id,\s*unit/);
  assert.match(inventorySource, /reservation_totals AS[\s\S]*?MIN\(s\.item_name\)[\s\S]*?AND s\.product_id IS NOT NULL[\s\S]*?GROUP BY\s*s\.company_code,\s*s\.product_id,\s*s\.qty_unit/);

  assert.match(availableStockSource, /WITH physical_stock AS[\s\S]*?MIN\(item_name\)[\s\S]*?AND product_id IS NOT NULL[\s\S]*?GROUP BY company_code,\s*product_id,\s*unit/);
  assert.match(availableStockSource, /reservations AS[\s\S]*?MIN\(s\.item_name\)[\s\S]*?AND s\.product_id IS NOT NULL[\s\S]*?GROUP BY s\.company_code,\s*s\.product_id,\s*s\.qty_unit/);
});

test('mapped and legacy identities are joined separately and legacy uses exact item_name', () => {
  assert.match(inventorySource, /l\.product_id\s*=\s*p\.product_id/);
  assert.match(inventorySource, /ll\.item_name\s*=\s*p\.item_name/);

  assert.match(availableStockSource, /ps\.product_id\s*=\s*p\.product_id/);
  assert.match(availableStockSource, /r\.product_id\s*=\s*p\.product_id/);
  assert.match(availableStockSource, /lps\.item_name\s*=\s*p\.item_name/);
  assert.match(availableStockSource, /lr\.item_name\s*=\s*p\.item_name/);
});

test('legacy physical and reservation rows aggregate by exact item_name', () => {
  assert.match(inventorySource, /legacy_ledger_totals AS[\s\S]*?FROM inventory_ledger[\s\S]*?AND product_id IS NULL[\s\S]*?GROUP BY company_code,\s*item_name,\s*unit/);
  assert.match(inventorySource, /legacy_reservation_totals AS[\s\S]*?AND s\.product_id IS NULL[\s\S]*?GROUP BY\s*s\.company_code,\s*s\.item_name,\s*s\.qty_unit/);

  assert.match(availableStockSource, /legacy_physical_stock AS[\s\S]*?FROM inventory_ledger[\s\S]*?AND product_id IS NULL[\s\S]*?GROUP BY company_code,\s*item_name,\s*unit/);
  assert.match(availableStockSource, /legacy_reservations AS[\s\S]*?AND s\.product_id IS NULL[\s\S]*?GROUP BY s\.company_code,\s*s\.item_name,\s*s\.qty_unit/);
});

test('reservation aggregation subtracts partial linked dispatch quantity', () => {
  for (const source of [inventorySource, availableStockSource]) {
    assert.match(source, /COALESCE\(s\.qty,\s*0\)[\s\S]*?COALESCE\(d\.dispatched_qty,\s*0\)/);
    assert.match(source, /GREATEST\([\s\S]*?,\s*0\s*\)/);
  }
});

test('company, product and unit remain separate in stock identity', () => {
  for (const source of [inventorySource, availableStockSource]) {
    assert.match(source, /WHERE company_code IN \('SCC', 'SCP', 'NAG', 'NAB'\)/);
    assert.match(source, /AND unit IN \('L', 'KG', 'MT', 'BAG'\)/);
    assert.match(source, /GROUP BY company_code,\s*product_id,\s*unit/);
  }
});

test('multiple mapped historical item_name snapshots still produce one mapped bucket', () => {
  assert.match(inventorySource, /ledger_totals AS[\s\S]*?MIN\(item_name\)[\s\S]*?GROUP BY company_code,\s*product_id,\s*unit/);
  assert.match(availableStockSource, /physical_stock AS[\s\S]*?MIN\(item_name\)[\s\S]*?GROUP BY company_code,\s*product_id,\s*unit/);
  assert.match(inventorySource, /all_products AS[\s\S]*?MIN\(item_name\)[\s\S]*?GROUP BY company_code,\s*product_id,\s*unit/);
});

test('available-stock metadata cannot multiply a mapped or legacy bucket', () => {
  assert.match(availableStockSource, /COUNT\(\*\) OVER[\s\S]*?metadata_count/);
  assert.match(availableStockSource, /m\.metadata_count\s*=\s*1/);
  assert.match(availableStockSource, /p\.product_id\s+IS\s+NULL[\s\S]*?m\.item_name\s*=\s*p\.item_name/);
});

test('mapped metadata ignores historical item_name snapshots', () => {
  assert.match(
    availableStockSource,
    /product_metadata_pairs AS \([\s\S]*?SELECT DISTINCT[\s\S]*?product_id,\s*NULL AS item_name,[\s\S]*?FROM purchase_orders[\s\S]*?AND product_id IS NOT NULL/
  );
  assert.match(
    availableStockSource,
    /COUNT\(\*\) OVER[\s\S]*?PARTITION BY[\s\S]*?CASE[\s\S]*?WHEN product_id IS NOT NULL THEN 'mapped:' \|\| product_id::text[\s\S]*?ELSE 'legacy:' \|\| item_name/
  );
});

test('mapped metadata is available only when one manufacturer/place pair exists', () => {
  assert.match(
    availableStockSource,
    /COUNT\(\*\) OVER[\s\S]*?PARTITION BY[\s\S]*?company_code,\s*unit,\s*CASE[\s\S]*?WHEN product_id IS NOT NULL THEN 'mapped:' \|\| product_id::text[\s\S]*?m\.metadata_count\s*=\s*1/
  );
  assert.match(
    availableStockSource,
    /m\.product_id\s+IS\s+NOT\s+NULL\s+AND\s+m\.product_id\s*=\s*p\.product_id/
  );
});

test('legacy metadata remains keyed by exact item_name', () => {
  assert.match(
    availableStockSource,
    /SELECT DISTINCT[\s\S]*?NULL::uuid AS product_id,\s*item_name,[\s\S]*?FROM purchase_orders[\s\S]*?AND product_id IS NULL/
  );
  assert.match(
    availableStockSource,
    /COUNT\(\*\) OVER[\s\S]*?PARTITION BY[\s\S]*?CASE[\s\S]*?WHEN product_id IS NOT NULL THEN 'mapped:' \|\| product_id::text[\s\S]*?ELSE 'legacy:' \|\| item_name/
  );
  assert.match(
    availableStockSource,
    /m\.product_id\s+IS\s+NULL\s+AND\s+p\.product_id\s+IS\s+NULL\s+AND\s+m\.item_name\s*=\s*p\.item_name/
  );
});

test('metadata join remains one-to-one for mapped and legacy stock buckets', () => {
  assert.match(
    availableStockSource,
    /LEFT JOIN product_metadata m[\s\S]*?ON m\.company_code\s*=\s*p\.company_code[\s\S]*?AND m\.unit\s*=\s*p\.unit[\s\S]*?AND m\.metadata_count\s*=\s*1[\s\S]*?AND\s*\([\s\S]*?\(m\.product_id\s+IS\s+NOT\s+NULL\s+AND\s+m\.product_id\s*=\s*p\.product_id\)[\s\S]*?\(m\.product_id\s+IS\s+NULL\s+AND\s+p\.product_id\s+IS\s+NULL\s+AND\s+m\.item_name\s*=\s*p\.item_name\)/
  );
});

test('metadata and stock UNION branches use explicit UUID product_id types', () => {
  assert.match(
    availableStockSource,
    /SELECT DISTINCT[\s\S]*?NULL::uuid AS product_id,\s*item_name[\s\S]*?FROM purchase_orders[\s\S]*?AND product_id IS NULL/
  );
  assert.match(
    availableStockSource,
    /SELECT DISTINCT[\s\S]*?NULL::uuid AS product_id,\s*item_name[\s\S]*?FROM sales_orders[\s\S]*?AND product_id IS NULL/
  );
  assert.match(
    availableStockSource,
    /all_buckets AS[\s\S]*?SELECT company_code,\s*NULL::uuid AS product_id,\s*item_name,\s*unit FROM legacy_physical_stock[\s\S]*?SELECT company_code,\s*NULL::uuid AS product_id,\s*item_name,\s*unit FROM legacy_reservations/
  );
});
