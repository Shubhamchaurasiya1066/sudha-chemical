
import process from 'node:process';
import { existsSync } from 'node:fs';
import pg from 'pg';

// Load project environment files.
const envFiles = [
  '.env',
  '.env.development',
  '.env.local',
  '.env.development.local',
];

for (const file of envFiles) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}

const { Pool } = pg;

function sslConfig() {
  const setting = process.env.DB_SSL?.toLowerCase();

  if (['false', 'disable', 'off', '0'].includes(setting)) {
    return false;
  }

  const host = process.env.DB_HOST || process.env.PGHOST || '';

  if (['localhost', '127.0.0.1', '::1'].includes(host)) {
    return false;
  }

  return {
    rejectUnauthorized:
      process.env.DB_SSL_REJECT_UNAUTHORIZED?.toLowerCase() === 'true',
  };
}

const pool = new Pool({
  ...(process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : {
        host: process.env.DB_HOST || process.env.PGHOST || 'localhost',
        port: Number(process.env.DB_PORT || process.env.PGPORT || 5432),
        database:
          process.env.DB_DATABASE ||
          process.env.PGDATABASE ||
          'sudha_chemicals',
        user: process.env.DB_USER || process.env.PGUSER || 'postgres',
        password: process.env.DB_PASSWORD || process.env.PGPASSWORD || '',
      }),
  ssl: sslConfig(),
  max: 2,
  connectionTimeoutMillis: 10000,
});

const sourceTables = [
  'purchase_orders',
  'sales_orders',
  'dispatch_orders',
  'inventory_opening_balances',
  'inventory_ledger',
  'inventory_monthly_closings',
];

const allTables = [
  'api_idempotency_requests',
  'product_master_products',
  'product_master_aliases',
  ...sourceTables,
];

async function main(client) {
  // 1. Database connection.
  const connection = await client.query(`
    SELECT
      current_database() AS database,
      current_user AS connected_user,
      version() AS postgres_version
  `);

  console.log('\n========== DATABASE CONNECTION ==========');
  console.table(connection.rows);

  // 2. Table status.
  const tableStatus = await client.query(
    `
      SELECT
        name AS table_name,
        to_regclass('public.' || name) IS NOT NULL AS exists
      FROM unnest($1::text[]) AS name
      ORDER BY name
    `,
    [allTables]
  );

  console.log('\n========== TABLE STATUS ==========');
  console.table(tableStatus.rows);

  const existingTables = new Set(
    tableStatus.rows
      .filter((row) => row.exists)
      .map((row) => row.table_name)
  );

  // 3. Table columns.
  const columns = await client.query(
    `
      SELECT
        table_name,
        column_name,
        data_type,
        udt_name,
        is_nullable,
        column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = ANY($1::text[])
      ORDER BY table_name, ordinal_position
    `,
    [allTables]
  );

  console.log('\n========== TABLE COLUMNS ==========');
  console.table(columns.rows);

  const columnMap = new Map();

  for (const row of columns.rows) {
    if (!columnMap.has(row.table_name)) {
      columnMap.set(row.table_name, new Set());
    }

    columnMap.get(row.table_name).add(row.column_name);
  }

  // 4. Product ID column status.
  const productIdStatus = sourceTables.map((tableName) => {
    const tableExists = existingTables.has(tableName);
    const hasProductId =
      columnMap.get(tableName)?.has('product_id') || false;

    const column = columns.rows.find(
      (row) =>
        row.table_name === tableName &&
        row.column_name === 'product_id'
    );

    return {
      table_name: tableName,
      table_exists: tableExists,
      product_id_exists: hasProductId,
      data_type: column?.data_type || null,
      udt_name: column?.udt_name || null,
      nullable: column?.is_nullable || null,
    };
  });

  console.log('\n========== PRODUCT ID COLUMN STATUS ==========');
  console.table(productIdStatus);

  // 5. Constraints, including foreign keys.
  const constraints = await client.query(
  `
    SELECT
  c2.relname AS table_name,
      c.conname AS constraint_name,
      CASE c.contype
        WHEN 'p' THEN 'PRIMARY KEY'
        WHEN 'u' THEN 'UNIQUE'
        WHEN 'f' THEN 'FOREIGN KEY'
        WHEN 'c' THEN 'CHECK'
        WHEN 'x' THEN 'EXCLUSION'
        ELSE c.contype::text
      END AS constraint_type,
      pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c
    JOIN pg_class c2 ON c2.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = c2.relnamespace
    WHERE n.nspname = 'public'
      AND c2.relname = ANY($1::text[])
    ORDER BY table_name, constraint_type, constraint_name
  `,
  [allTables]
);

  console.log('\n========== CONSTRAINTS ==========');
  console.table(constraints.rows);

  // 6. Product ID foreign-key verification.
  const productIdForeignKeys = await client.query(`
    SELECT
      c.conrelid::regclass::text AS table_name,
      c.conname AS foreign_key_name,
      pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE n.nspname = 'public'
      AND c.contype = 'f'
      AND pg_get_constraintdef(c.oid) ILIKE '%product_id%'
    ORDER BY table_name, foreign_key_name
  `);

  console.log('\n========== PRODUCT ID FOREIGN KEYS ==========');
  console.table(productIdForeignKeys.rows);

  // 7. Indexes.
  const indexes = await client.query(
    `
      SELECT
        tablename,
        indexname,
        indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = ANY($1::text[])
      ORDER BY tablename, indexname
    `,
    [allTables]
  );

  console.log('\n========== INDEXES ==========');
  console.table(indexes.rows);

  // 8. Existing record counts.
  const countRows = [];

  for (const tableName of sourceTables) {
    if (!existingTables.has(tableName)) {
      countRows.push({
        table_name: tableName,
        records: 'TABLE NOT FOUND',
      });
      continue;
    }

    // Identifiers are taken only from the fixed allowlist above.
    const result = await client.query(
      `SELECT COUNT(*) AS records FROM public.${tableName}`
    );

    countRows.push({
      table_name: tableName,
      records: result.rows[0].records,
    });
  }

  console.log('\n========== EXISTING RECORD COUNTS ==========');
  console.table(countRows);

  // 9. Product ID coverage in source tables.
  const productIdCoverage = [];

  for (const tableName of sourceTables) {
    if (!existingTables.has(tableName)) continue;

    const hasProductId =
      columnMap.get(tableName)?.has('product_id') || false;

    if (!hasProductId) {
      productIdCoverage.push({
        table_name: tableName,
        total_records: 'NOT CHECKED',
        product_id_filled: 'COLUMN MISSING',
        product_id_null: 'COLUMN MISSING',
      });
      continue;
    }

    const result = await client.query(`
      SELECT
        COUNT(*) AS total_records,
        COUNT(product_id) AS product_id_filled,
        COUNT(*) FILTER (WHERE product_id IS NULL) AS product_id_null
      FROM public.${tableName}
    `);

    productIdCoverage.push({
      table_name: tableName,
      ...result.rows[0],
    });
  }

  console.log('\n========== PRODUCT ID DATA COVERAGE ==========');
  console.table(productIdCoverage);

  // 10. Inventory units.
  const unitRows = [];

  for (const tableName of [
    'inventory_ledger',
    'inventory_opening_balances',
    'inventory_monthly_closings',
  ]) {
    if (!existingTables.has(tableName)) continue;

    if (!columnMap.get(tableName)?.has('unit')) continue;

    const result = await client.query(`
      SELECT
        unit,
        COUNT(*) AS records
      FROM public.${tableName}
      GROUP BY unit
      ORDER BY unit
    `);

    for (const row of result.rows) {
      unitRows.push({
        source: tableName,
        unit: row.unit,
        records: row.records,
      });
    }
  }

  console.log('\n========== EXISTING INVENTORY UNITS ==========');
  console.table(unitRows);

  // 11. Product Master counts.
  if (existingTables.has('product_master_products')) {
    const products = await client.query(`
      SELECT
        COUNT(*) AS total_products,
        COUNT(*) FILTER (WHERE is_active = TRUE) AS active_products,
        COUNT(*) FILTER (WHERE is_active = FALSE) AS inactive_products
      FROM public.product_master_products
    `);

    console.log('\n========== PRODUCT MASTER COUNTS ==========');
    console.table(products.rows);
  } else {
    console.log('\nPRODUCT MASTER PRODUCTS TABLE NOT FOUND.');
  }

  if (existingTables.has('product_master_aliases')) {
    const aliases = await client.query(`
      SELECT COUNT(*) AS total_aliases
      FROM public.product_master_aliases
    `);

    console.log('\n========== PRODUCT MASTER ALIAS COUNTS ==========');
    console.table(aliases.rows);
  } else {
    console.log('\nPRODUCT MASTER ALIASES TABLE NOT FOUND.');
  }

  // 12. Duplicate opening balance keys.
  if (
    existingTables.has('inventory_opening_balances') &&
    ['company_code', 'item_name', 'unit', 'opening_date'].every(
      (column) =>
        columnMap.get('inventory_opening_balances')?.has(column)
    )
  ) {
    const duplicates = await client.query(`
      SELECT
        company_code,
        item_name,
        unit,
        opening_date,
        COUNT(*) AS duplicate_count
      FROM public.inventory_opening_balances
      GROUP BY company_code, item_name, unit, opening_date
      HAVING COUNT(*) > 1
      ORDER BY company_code, item_name, unit, opening_date
    `);

    console.log('\n========== DUPLICATE OPENING BALANCE KEYS ==========');
    console.table(duplicates.rows);
  } else {
    console.log('\nOPENING BALANCE DUPLICATE CHECK SKIPPED: REQUIRED COLUMNS MISSING.');
  }

  // 13. Duplicate monthly closing keys.
  if (
    existingTables.has('inventory_monthly_closings') &&
    [
      'company_code',
      'item_name',
      'unit',
      'closing_year',
      'closing_month',
    ].every((column) =>
      columnMap.get('inventory_monthly_closings')?.has(column)
    )
  ) {
    const duplicates = await client.query(`
      SELECT
        company_code,
        item_name,
        unit,
        closing_year,
        closing_month,
        COUNT(*) AS duplicate_count
      FROM public.inventory_monthly_closings
      GROUP BY
        company_code,
        item_name,
        unit,
        closing_year,
        closing_month
      HAVING COUNT(*) > 1
      ORDER BY
        company_code,
        item_name,
        unit,
        closing_year,
        closing_month
    `);

    console.log('\n========== DUPLICATE MONTHLY CLOSING KEYS ==========');
    console.table(duplicates.rows);
  } else {
    console.log('\nMONTHLY CLOSING DUPLICATE CHECK SKIPPED: REQUIRED COLUMNS MISSING.');
  }

  console.log('\n========== INSPECTION COMPLETED ==========');
  console.log('Read-only inspection. No database records or schema were changed.');
}

let client;

try {
  client = await pool.connect();

  // Explicitly prevent writes for this inspection session.
  await client.query('BEGIN READ ONLY');

  await main(client);

  await client.query('COMMIT');
} catch (error) {
  if (client) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve the original inspection error.
    }
  }

  console.error('\n========== DATABASE INSPECTION ERROR ==========');
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (client) client.release();
  await pool.end();
}
