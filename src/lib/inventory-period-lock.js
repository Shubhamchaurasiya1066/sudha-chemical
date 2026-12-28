import { normalizeInventoryDate } from './inventory-validation.mjs';

const COMPANIES = ['SCC', 'SCP', 'NAG', 'NAB'];

function dateOnly(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    value = value.toISOString().slice(0, 10);
  }

  return normalizeInventoryDate(
    value,
    'A valid transaction date in YYYY-MM-DD format is required.'
  );
}

export async function lockInventoryCompanies(run, companyCodes) {
  const companies = [...new Set(
    companyCodes
      .filter(Boolean)
      .map((companyCode) => String(companyCode).trim().toUpperCase())
  )].sort();

  for (const companyCode of companies) {
    if (!COMPANIES.includes(companyCode)) {
      throw new Error('Invalid company for Inventory period lock.');
    }

    await run(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`inventory-period:${companyCode}`]
    );
  }
}

function normalizeBucketPart(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function inventoryBucketKey(bucket) {
  return [
    String(bucket.companyCode ?? '').trim().toUpperCase(),
    normalizeBucketPart(bucket.itemName),
    String(bucket.unit ?? '').trim().toUpperCase(),
  ].join('|');
}

export function assertInventoryBucketSnapshot(snapshot, current, message) {
  if (inventoryBucketKey(snapshot) === inventoryBucketKey(current)) return;

  const error = new Error(message);
  error.status = 409;
  throw error;
}

export async function lockInventoryBuckets(run, buckets) {
  const keys = [...new Set(buckets.map(inventoryBucketKey))].sort();

  for (const key of keys) {
    await run(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`inventory-bucket:${key}`]
    );
  }
}

export async function assertInventoryPeriodsOpen(run, periods) {
  const uniquePeriods = [
    ...new Map(
      periods
        .filter((period) => period?.companyCode)
        .map((period) => [
          `${period.companyCode}|${dateOnly(period.transactionDate) || ''}`,
          { ...period, transactionDate: dateOnly(period.transactionDate) },
        ])
    ).values(),
  ];

  for (const period of uniquePeriods) {
    if (!COMPANIES.includes(period.companyCode)) {
      throw new Error('Invalid company for Inventory period validation.');
    }

    const rows = await run(
      `
        SELECT closing_year, closing_month
        FROM inventory_monthly_closings
        WHERE company_code = $1
          AND is_locked = TRUE
          AND make_date(closing_year, closing_month, 1) >=
            date_trunc('month', $2::date)::date
        ORDER BY closing_year, closing_month
        LIMIT 1
      `,
      [period.companyCode, period.transactionDate]
    );

    if (rows.length) {
      const { closing_year: year, closing_month: month } = rows[0];
      const error = new Error(
        `Inventory period ${String(month).padStart(2, '0')}/${year} is locked for ${period.companyCode}. Entries dated in or before this period cannot be created, edited or deleted.`
      );
      error.status = 409;
      throw error;
    }
  }
}
