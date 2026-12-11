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
    ALTER TABLE public.dispatch_orders
      ADD COLUMN IF NOT EXISTS freight numeric(15,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS payment_terms varchar(500) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS invoice_number varchar(100) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS sales_order_id varchar(255);

    CREATE INDEX IF NOT EXISTS dispatch_orders_sales_order_id_idx
      ON public.dispatch_orders (sales_order_id);

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'dispatch_orders_sales_order_id_fkey'
      ) THEN
        ALTER TABLE public.dispatch_orders
          ADD CONSTRAINT dispatch_orders_sales_order_id_fkey
          FOREIGN KEY (sales_order_id) REFERENCES public.sales_orders(id) ON DELETE RESTRICT;
      END IF;
    END $$;
  `);
  const verification = await pool.query(`
    SELECT column_name, data_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'dispatch_orders'
      AND column_name IN ('sales_order_id', 'freight', 'payment_terms', 'invoice_number')
    ORDER BY column_name
  `);
  const relation = await pool.query(`
    SELECT
      EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dispatch_orders_sales_order_id_fkey') AS foreign_key,
      (SELECT COUNT(*) FROM sales_orders) AS sales_orders,
      (SELECT COUNT(*) FROM dispatch_orders) AS dispatch_orders,
      (SELECT COUNT(*) FROM dispatch_orders WHERE sales_order_id IS NOT NULL) AS linked_dispatches
  `);
  const status = relation.rows[0];
  console.log(`Dispatch migration verified: ${verification.rows.map((row) => `${row.column_name}:${row.data_type}`).join(', ')}; foreign_key=${status.foreign_key}; sales_orders=${status.sales_orders}; dispatch_orders=${status.dispatch_orders}; linked_dispatches=${status.linked_dispatches}`);
} catch (error) {
  console.error(error.code || error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
