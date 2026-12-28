import pg from 'pg';

const connectionString = process.env.FREIGHT_LIST_MIGRATION_DATABASE_URL;
if (!connectionString) {
  throw new Error('Set FREIGHT_LIST_MIGRATION_DATABASE_URL to the intended isolated database before running this migration.');
}

const databaseUrl = new URL(connectionString);
const databaseName = decodeURIComponent(databaseUrl.pathname.slice(1));
if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol) || !databaseName) {
  throw new Error('FREIGHT_LIST_MIGRATION_DATABASE_URL must target a named PostgreSQL database.');
}

const pool = new pg.Pool({ connectionString });
try {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'ALTER TABLE public.freights ADD COLUMN IF NOT EXISTS filled_by varchar(255)'
    );

    const result = await client.query(
      "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'freights' AND column_name = 'filled_by'"
    );
    if (result.rowCount !== 1) {
      throw new Error('Freight Filled By column verification failed.');
    }

    await client.query('COMMIT');
    console.log(`Freight Filled By column verified in database "${databaseName}".`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
} catch (error) {
  console.error(error.code || error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
