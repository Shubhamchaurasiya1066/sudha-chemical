import nextEnv from '@next/env';
import pg from 'pg';

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const { Pool } = pg;
const host = process.env.DB_HOST || process.env.PGHOST || 'localhost';
const local = ['localhost', '127.0.0.1', '::1'].includes(host);
const pool = new Pool({
  ...(process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : {
        host,
        database: process.env.DB_DATABASE || process.env.PGDATABASE,
        user: process.env.DB_USER || process.env.PGUSER,
        password: process.env.DB_PASSWORD || process.env.PGPASSWORD,
        port: Number(process.env.DB_PORT || process.env.PGPORT || 5432),
      }),
  ssl: local ? false : { rejectUnauthorized: false },
});

try {
  await pool.query(`
    ALTER TABLE public.sales_orders
      ADD COLUMN IF NOT EXISTS purchase_number varchar(255),
      ADD COLUMN IF NOT EXISTS shipping_address text;
  `);

  const result = await pool.query(`
    SELECT column_name, data_type, is_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sales_orders'
      AND column_name IN ('purchase_number', 'shipping_address')
    ORDER BY column_name
  `);
  console.log(`Sales order customer fields verified: ${result.rows.map((row) => `${row.column_name}:${row.data_type}:nullable=${row.is_nullable}`).join(', ')}`);
} catch (error) {
  console.error(error.code || error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
