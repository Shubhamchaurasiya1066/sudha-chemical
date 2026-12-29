
import { normalizeInventoryDate } from './inventory-validation.mjs';

const COMPANIES = ['SCC', 'SCP', 'NAG', 'NAB'];

function normalizeCompanyCode(value) {
  return String(value ?? '').trim().toUpperCase();
}

function normalizeUnit(value) {
  return String(value ?? '').trim().toUpperCase();
}

function normalizeBucketPart(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function dateOnly(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    value = value.toISOString().slice(0, 10);
  }

  return normalizeInventoryDate(
    value,
    'A valid transaction date in YYYY-MM-DD format is required.'
  );
}

/**
 * Acquire company-level locks in deterministic order.
 */
export async function lockInventoryCompanies(run, companyCodes) {
  const companies = [
    ...new Set(
      companyCodes
        .filter(Boolean)
        .map(normalizeCompanyCode)
    ),
  ].sort();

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

/**
 * New tagged bucket identity:
 * Product Master row -> P:<UUID>
 * Legacy record       -> L:<exact item name>
 */
export function inventoryBucketKey(bucket) {
  const productId = bucket.productId
    ? String(bucket.productId).toLowerCase()
    : null;

  const productIdentity = productId
    ? `P:${productId}`
    : `L:${String(bucket.itemName ?? '')}`;

  return [
    normalizeCompanyCode(bucket.companyCode),
    productIdentity,
    normalizeUnit(bucket.unit),
  ].join('|');
}

/**
 * Previous application lock identity.
 * Kept during rollout so old and new application instances
 * using the same item name can coordinate their locks.
 */
function legacyInventoryBucketKey(bucket) {
  return [
    normalizeCompanyCode(bucket.companyCode),
    normalizeBucketPart(bucket.itemName),
    normalizeUnit(bucket.unit),
  ].join('|');
}

/**
 * Verify that an existing source row still belongs
 * to the expected inventory bucket.
 *
 * Same Product ID = same identity, even if canonical name changed.
 * Legacy rows = exact item-name identity.
 */
export function assertInventoryBucketSnapshot(
  snapshot,
  current,
  message
) {
  const snapshotProductId = snapshot.productId
    ? String(snapshot.productId).toLowerCase()
    : null;

  const currentProductId = current.productId
    ? String(current.productId).toLowerCase()
    : null;

  const sameProductIdentity =
    snapshotProductId && currentProductId
      ? snapshotProductId === currentProductId
      : !snapshotProductId &&
        !currentProductId &&
        String(snapshot.itemName ?? '') ===
          String(current.itemName ?? '');

  const sameBucket =
    sameProductIdentity &&
    normalizeCompanyCode(snapshot.companyCode) ===
      normalizeCompanyCode(current.companyCode) &&
    normalizeUnit(snapshot.unit) === normalizeUnit(current.unit);

  if (sameBucket) {
    return;
  }

  const error = new Error(message);
  error.status = 409;
  throw error;
}

/**
 * Acquire inventory bucket locks in deterministic order.
 *
 * Each new bucket locks:
 * 1. Its tagged Product ID / legacy identity.
 * 2. Its previous name-based identity for rollout compatibility.
 */
export async function lockInventoryBuckets(run, buckets) {
  const keys = [
    ...new Set(
      buckets.flatMap((bucket) => {
        const companyCode = normalizeCompanyCode(
          bucket.companyCode
        );

        const unit = normalizeUnit(bucket.unit);

        if (!COMPANIES.includes(companyCode)) {
          throw new Error(
            'Invalid company for Inventory bucket lock.'
          );
        }

        if (!unit) {
          throw new Error(
            'Unit is required for Inventory bucket lock.'
          );
        }

        return [
          `inventory-bucket:${inventoryBucketKey(bucket)}`,
          `inventory-bucket:${legacyInventoryBucketKey(bucket)}`,
        ];
      })
    ),
  ].sort();

  for (const key of keys) {
    await run(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [key]
    );
  }
}

/**
 * Reject writes dated in or before an already locked month.
 */
export async function assertInventoryPeriodsOpen(run, periods) {
  const uniquePeriods = [
    ...new Map(
      periods
        .filter((period) => period?.companyCode)
        .map((period) => {
          const companyCode = normalizeCompanyCode(
            period.companyCode
          );

          const transactionDate = dateOnly(
            period.transactionDate
          );

          return [
            `${companyCode}|${transactionDate}`,
            {
              ...period,
              companyCode,
              transactionDate,
            },
          ];
        })
    ).values(),
  ];

  for (const period of uniquePeriods) {
    if (!COMPANIES.includes(period.companyCode)) {
      throw new Error(
        'Invalid company for Inventory period validation.'
      );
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
      [
        period.companyCode,
        period.transactionDate,
      ]
    );

    if (rows.length) {
      const {
        closing_year: year,
        closing_month: month,
      } = rows[0];

      const error = new Error(
        `Inventory period ${String(month).padStart(2, '0')}/${year} is locked for ${period.companyCode}. Entries dated in or before this period cannot be created, edited or deleted.`
      );

      error.status = 409;
      throw error;
    }
  }
}
