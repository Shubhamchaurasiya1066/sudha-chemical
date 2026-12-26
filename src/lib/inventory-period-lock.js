const COMPANIES = ['SCC', 'SCP', 'NAG', 'NAB'];

function dateOnly(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }

  const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] || null;
}

export async function lockInventoryCompanies(run, companyCodes) {
  const companies = [...new Set(companyCodes.filter(Boolean))].sort();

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
            date_trunc(
              'month',
              COALESCE($2::date, CURRENT_DATE)
            )::date
        ORDER BY closing_year, closing_month
        LIMIT 1
      `,
      [period.companyCode, period.transactionDate || null]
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
