import nextEnv from '@next/env';
import pg from 'pg';

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const { Pool } = pg;
const local = ['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST);
const pool = new Pool({
  host: process.env.DB_HOST,
  database: process.env.DB_DATABASE,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  port: Number(process.env.DB_PORT || 5432),
  ssl: local ? false : { rejectUnauthorized: false },
});

const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query(`
    ALTER TABLE public.travel_allowances
      ADD COLUMN IF NOT EXISTS remarks varchar(2000) NOT NULL DEFAULT '';

    ALTER TABLE public.travel_allowance_items
      ADD COLUMN IF NOT EXISTS entry_date date,
      ADD COLUMN IF NOT EXISTS entry_time time,
      ADD COLUMN IF NOT EXISTS particulars varchar(2000),
      ADD COLUMN IF NOT EXISTS fare numeric(15,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS local_conveyance numeric(15,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS lodging numeric(15,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS phone numeric(15,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS misc numeric(15,2) NOT NULL DEFAULT 0;

    UPDATE public.travel_allowances
      SET remarks = COALESCE(NULLIF(remarks, ''), department, '')
      WHERE remarks = '';

    UPDATE public.travel_allowance_items
      SET entry_date = COALESCE(entry_date, from_date),
          entry_time = COALESCE(
            entry_time,
            CASE WHEN COALESCE(to_place, '') = '' AND COALESCE(purpose, '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
              THEN purpose::time END
          ),
          particulars = COALESCE(
            particulars,
            CASE WHEN COALESCE(to_place, '') = '' THEN from_place
              ELSE concat_ws(' — ', concat_ws(' to ', from_place, to_place), NULLIF(purpose, '')) END
          ),
          fare = CASE WHEN entry_date IS NULL THEN COALESCE(transport, 0) ELSE fare END,
          local_conveyance = CASE
            WHEN local_conveyance <> 0 THEN local_conveyance
            WHEN COALESCE(to_place, '') = '' AND COALESCE(mode_of_travel, '') ~ '^\d{1,13}(\.\d{1,2})?$'
              THEN mode_of_travel::numeric
            ELSE 0 END,
          lodging = CASE WHEN entry_date IS NULL THEN COALESCE(accommodation, 0) ELSE lodging END,
          phone = CASE WHEN phone <> 0 THEN phone WHEN COALESCE(to_place, '') = '' THEN COALESCE(kms, 0) ELSE 0 END,
          misc = CASE WHEN entry_date IS NULL THEN COALESCE(others, 0) ELSE misc END
      WHERE entry_date IS NULL OR particulars IS NULL;

    ALTER TABLE public.travel_allowance_items
      ALTER COLUMN entry_date SET NOT NULL,
      ALTER COLUMN particulars SET NOT NULL;
  `);
  await client.query('COMMIT');

  const result = await client.query(`
    SELECT
      (SELECT count(*) FROM public.travel_allowances) AS bills,
      (SELECT count(*) FROM public.travel_allowance_items) AS entries,
      (SELECT count(*) FROM public.travel_allowance_items
        WHERE entry_date IS NULL OR particulars IS NULL) AS incomplete_entries
  `);
  console.log(JSON.stringify(result.rows[0]));
} catch (error) {
  await client.query('ROLLBACK');
  console.error(error.code || error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
