import pg from 'pg';

const { Pool, types } = pg;

// PostgreSQL returns BIGINT values (including COUNT(*)) as strings by default.
types.setTypeParser(20, (value) => Number(value));

function sslConfig() {
  const setting = process.env.DB_SSL?.toLowerCase();

  if (['false', 'disable', 'off', '0'].includes(setting)) return false;

  const host = process.env.DB_HOST || process.env.PGHOST || '';
  if (['localhost', '127.0.0.1', '::1'].includes(host)) return false;

  return {
    rejectUnauthorized:
      process.env.DB_SSL_REJECT_UNAUTHORIZED?.toLowerCase() === 'true',
  };
}

let pool = global.postgresPool;

if (!pool) {
  const connectionString = process.env.DATABASE_URL;
  const configuredMax = Number(process.env.DB_POOL_MAX);

  pool = new Pool({
    ...(connectionString
      ? { connectionString }
      : {
          host: process.env.DB_HOST || process.env.PGHOST || 'localhost',
          database: process.env.DB_DATABASE || process.env.PGDATABASE || 'sudha_chemicals',
          user: process.env.DB_USER || process.env.PGUSER || 'postgres',
          password: process.env.DB_PASSWORD || process.env.PGPASSWORD || '',
          port: Number(process.env.DB_PORT || process.env.PGPORT || 5432),
        }),
    ssl: sslConfig(),
    max: Number.isInteger(configuredMax) && configuredMax > 0 ? configuredMax : 5,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 30_000,
    query_timeout: 30_000,
    statement_timeout: 30_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });

  pool.on('error', (error) => {
    console.error('Unexpected PostgreSQL pool error:', error);
  });

  global.postgresPool = pool;
}

function postgresPlaceholders(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

// Preserve the existing query({ query, values }) interface used by every API.
export async function query({ query: sql, values = [] }) {
  const statement = postgresPlaceholders(sql);
  const retryableCodes = new Set([
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'ENETUNREACH',
    '57P01',
    '57P02',
    '57P03',
  ]);
  let lastError;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const result = await pool.query(statement, values);
      return result.rows;
    } catch (error) {
      lastError = error;
      const message = String(error?.message || '');
      const retryable =
        retryableCodes.has(error?.code) ||
        /connection (terminated|timeout)|terminating connection|too many clients/i.test(message);

      if (!retryable || attempt === 3) break;

      await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    }
  }

  console.error('Database Error:', lastError);
  throw lastError;
}

// Append to existing lib/db.js (do not replace existing code).
export async function runTransaction(client, work) {
  try {
    await client.query('BEGIN');
    const run = async (sql, values = []) => (await client.query(sql, values)).rows;
    const result = await work(run);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

export async function transaction(work) {
  const client = await pool.connect();
  try {
    return await runTransaction(client, work);
  } finally {
    client.release();
  }
}
