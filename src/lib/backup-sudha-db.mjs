
import process from 'node:process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const envFiles = [
  '.env',
  '.env.development',
  '.env.local',
  '.env.development.local',
];

for (const file of envFiles) {
  if (existsSync(file)) process.loadEnvFile(file);
}

const pgDump = 'C:\\Program Files\\PostgreSQL\\19\\bin\\pg_dump.exe';

if (!existsSync(pgDump)) {
  throw new Error('PostgreSQL 19 pg_dump.exe नहीं मिला।');
}

let host, port, user, password, database;
let sslMode = 'prefer';
let sslRootCert;

if (process.env.DATABASE_URL) {
  const url = new URL(process.env.DATABASE_URL);

  host = url.hostname;
  port = url.port || '5432';
  user = decodeURIComponent(url.username);
  password = decodeURIComponent(url.password);
  database = decodeURIComponent(url.pathname.replace(/^\//, ''));

  sslMode = url.searchParams.get('sslmode') || sslMode;
  sslRootCert = url.searchParams.get('sslrootcert') || undefined;
} else {
  host = process.env.DB_HOST || process.env.PGHOST;
  port = process.env.DB_PORT || process.env.PGPORT || '5432';
  user = process.env.DB_USER || process.env.DB_USERNAME || process.env.PGUSER;
  password = process.env.DB_PASSWORD || process.env.PGPASSWORD;
  database = process.env.DB_DATABASE || process.env.DB_NAME || process.env.PGDATABASE;
}

const dbSsl = (process.env.DB_SSL || '').toLowerCase();

if (['false', 'disable', 'off', '0'].includes(dbSsl)) {
  sslMode = 'disable';
} else if (['true', 'require', 'on', '1'].includes(dbSsl)) {
  sslMode = 'require';
}

if (!host || !user || !password || !database) {
  throw new Error(
    'Database connection settings अधूरी हैं। .env में DATABASE_URL या DB_HOST/DB_USER/DB_PASSWORD/DB_NAME जाँचें।'
  );
}

if (database !== 'sudha_chemicals') {
  throw new Error(
    `गलत database target मिला: ${database}. Backup रोक दिया गया।`
  );
}

const backupDir = path.join(process.cwd(), 'backups');
mkdirSync(backupDir, { recursive: true });

const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const outputFile = path.join(
  backupDir,
  `sudha_chemicals_${timestamp}.dump`
);

const args = [
  '--format=custom',
  '--no-owner',
  '--no-privileges',
  '--no-password',
  '--host', host,
  '--port', String(port),
  '--username', user,
  '--dbname', database,
  '--file', outputFile,
];

console.log('Database backup शुरू हो रहा है...');
console.log(`Database: ${database}`);
console.log(`Host: ${host}`);
console.log(`Backup file: ${outputFile}`);

const child = spawn(pgDump, args, {
  env: {
    ...process.env,
    PGPASSWORD: password,
    PGSSLMODE: sslMode,
    ...(sslRootCert ? { PGSSLROOTCERT: sslRootCert } : {}),
  },
  stdio: 'inherit',
});

child.on('error', (error) => {
  console.error('Backup process शुरू नहीं हो पाया:', error.message);
  process.exitCode = 1;
});

child.on('close', (code) => {
  if (code === 0 && existsSync(outputFile)) {
    console.log('\nBACKUP SUCCESSFUL');
    console.log(`File: ${outputFile}`);
  } else {
    console.error(`\nBACKUP FAILED. Exit code: ${code}`);
    process.exitCode = 1;
  }
});
