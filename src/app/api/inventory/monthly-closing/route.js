
import { query, transaction } from '@/lib/db';
import { lockInventoryCompanies } from '@/lib/inventory-period-lock';
import { requireAuth } from '@/lib/requireAuth';
import { NextResponse } from 'next/server';
import { validatePreviousMonthlyClosingBuckets } from '@/lib/monthly-closing-identity.mjs';

const COMPANIES = {
  SCC: 'SUDHA CHEMICAL COMPANY',
  SCP: 'SUDHA CORE CHEMICAL PRIVATE LIMITED',
  NAG: 'M/S NIRMAL AGENCIES (GWALIOR)',
  NAB: 'M/S NIRMAL AGENCIES (BILASPUR)',
};

const VALID_UNITS = ['L', 'KG', 'MT', 'BAG'];

function errorResponse(message, status = 400) {
  return NextResponse.json(
    { success: false, error: message },
    { status }
  );
}

function getMonthDetails(yearValue, monthValue) {
  const year = Number(yearValue);
  const month = Number(monthValue);

  if (
    !Number.isInteger(year) ||
    year < 2000 ||
    year > 2100 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    throw new Error('Please provide a valid year and month.');
  }

  const monthStart =
    `${year}-${String(month).padStart(2, '0')}-01`;

  const monthEnd = new Date(
    Date.UTC(year, month, 0)
  ).toISOString().slice(0, 10);

  let previousYear = year;
  let previousMonth = month - 1;

  if (previousMonth === 0) {
    previousMonth = 12;
    previousYear -= 1;
  }

  return {
    year,
    month,
    monthStart,
    monthEnd,
    previousYear,
    previousMonth,
  };
}

async function validatePreviousMonth(run, details, targetBuckets) {
  const { previousYear, previousMonth } = details;
  const previousRows = await run(
    `
      SELECT
        company_code,
        product_id,
        item_name,
        unit,
        is_locked
      FROM inventory_monthly_closings
      WHERE closing_year = $1
        AND closing_month = $2
    `,
    [previousYear, previousMonth]
  );

  validatePreviousMonthlyClosingBuckets({
    targetBuckets,
    previousBuckets: previousRows,
    previousYear,
    previousMonth,
  });
}

function formatRows(rows) {
  return rows.map((row) => ({
    id: row.id,
    companyCode: row.company_code,
    companyName: COMPANIES[row.company_code] || row.company_code,
    productId: row.product_id || null,
    itemName: row.item_name,
    unit: row.unit,

    year: Number(row.closing_year),
    month: Number(row.closing_month),

    openingQty: Number(row.opening_qty || 0),
    purchaseQty: Number(row.purchase_qty || 0),
    adjustmentInQty: Number(row.adjustment_in_qty || 0),
    dispatchQty: Number(row.dispatch_qty || 0),
    adjustmentOutQty: Number(row.adjustment_out_qty || 0),

    physicalClosingQty: Number(row.physical_closing_qty || 0),
    reservedClosingQty: Number(row.reserved_closing_qty || 0),
    availableClosingQty: Number(row.available_closing_qty || 0),

    isLocked: Boolean(row.is_locked),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

// GET: Monthly Closing Records
export async function GET(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const { searchParams } = new URL(request.url);

    const yearValue = searchParams.get('year');
    const monthValue = searchParams.get('month');

    let year = null;
    let month = null;

    if (yearValue || monthValue) {
      if (!yearValue || !monthValue) {
        return errorResponse(
          'Year and month must be provided together.'
        );
      }

      const details = getMonthDetails(yearValue, monthValue);
      year = details.year;
      month = details.month;
    }

    const rows = await query({
      query: `
        SELECT
          id,
          company_code,
          product_id,
          item_name,
          unit,
          closing_year,
          closing_month,
          opening_qty,
          purchase_qty,
          adjustment_in_qty,
          dispatch_qty,
          adjustment_out_qty,
          physical_closing_qty,
          reserved_closing_qty,
          available_closing_qty,
          is_locked,
          created_at,
          updated_at
        FROM inventory_monthly_closings
        WHERE
          ($1::integer IS NULL OR closing_year = $1)
          AND
          ($2::integer IS NULL OR closing_month = $2)
        ORDER BY
          closing_year DESC,
          closing_month DESC,
          company_code,
          item_name,
          unit
      `,
      values: [year, month],
    });

    return NextResponse.json({
      success: true,
      monthlyClosings: formatRows(rows),
      totalRecords: rows.length,
    });
  } catch (error) {
    console.error('Monthly Closing GET error:', error);

    return errorResponse(
      'Unable to fetch monthly closing.',
      500
    );
  }
}

// POST: Generate Monthly Closing
export async function POST(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const body = await request.json();

    const {
      year,
      month,
      monthStart,
      monthEnd,
      previousYear,
      previousMonth,
    } = getMonthDetails(body.year, body.month);

    const result = await transaction(async (run) => {
      await lockInventoryCompanies(run, Object.keys(COMPANIES));

      // Current month must not be locked.
      const currentStatus = await run(
        `
          SELECT COUNT(*) AS total
          FROM inventory_monthly_closings
          WHERE closing_year = $1
            AND closing_month = $2
            AND is_locked = TRUE
        `,
        [year, month]
      );

      if (Number(currentStatus[0]?.total || 0) > 0) {
        throw new Error(
          'This month is locked and cannot be regenerated.'
        );
      }

      const targetBucketRows = await run(
        `
          SELECT company_code, product_id, item_name, unit
          FROM inventory_ledger
          WHERE unit = ANY($1::text[])
            AND company_code = ANY($2::text[])
            AND transaction_date <= $3::date

          UNION

          SELECT company_code, product_id, item_name, qty_unit AS unit
          FROM sales_orders
          WHERE status = 'Pending'
            AND qty_unit = ANY($1::text[])
            AND company_code = ANY($2::text[])

          UNION

          SELECT company_code, product_id, item_name, unit
          FROM inventory_monthly_closings
          WHERE closing_year = $4
            AND closing_month = $5
        `,
        [
          VALID_UNITS,
          Object.keys(COMPANIES),
          monthEnd,
          previousYear,
          previousMonth,
        ]
      );

      await validatePreviousMonth(run, {
        year,
        month,
        previousYear,
        previousMonth,
      }, targetBucketRows);

      const rows = await run(
        `
          WITH ledger_summary AS (
            SELECT
              company_code,
              product_id,
              item_name,
              unit,

              -- Historical opening balance.
              -- Includes opening and all historical movements.
              COALESCE(
                SUM(
                  CASE
                    WHEN transaction_date < $1::date
                      OR (
                        transaction_type = 'OPENING'
                        AND transaction_date BETWEEN $1::date AND $2::date
                      )
                    THEN
                      CASE
                        WHEN movement = 'IN' THEN quantity
                        WHEN movement = 'OUT' THEN -quantity
                        ELSE 0
                      END
                    ELSE 0
                  END
                ), 0
              ) AS ledger_opening_qty,

              -- Current month purchases.
              COALESCE(
                SUM(quantity) FILTER (
                  WHERE transaction_type = 'PURCHASE'
                    AND movement = 'IN'
                    AND transaction_date BETWEEN $1::date AND $2::date
                ), 0
              ) AS purchase_qty,

              -- Current month Adjustment IN.
              COALESCE(
                SUM(quantity) FILTER (
                  WHERE transaction_type = 'ADJUSTMENT_IN'
                    AND movement = 'IN'
                    AND transaction_date BETWEEN $1::date AND $2::date
                ), 0
              ) AS adjustment_in_qty,

              -- Current month dispatches.
              COALESCE(
                SUM(quantity) FILTER (
                  WHERE transaction_type = 'DISPATCH'
                    AND movement = 'OUT'
                    AND transaction_date BETWEEN $1::date AND $2::date
                ), 0
              ) AS dispatch_qty,

              -- Current month Adjustment OUT.
              COALESCE(
                SUM(quantity) FILTER (
                  WHERE transaction_type = 'ADJUSTMENT_OUT'
                    AND movement = 'OUT'
                    AND transaction_date BETWEEN $1::date AND $2::date
                ), 0
              ) AS adjustment_out_qty

            FROM inventory_ledger

            WHERE unit = ANY($3::text[])
              AND company_code = ANY($4::text[])
              AND transaction_date <= $2::date

            GROUP BY
              company_code,
              product_id,
              item_name,
              unit
          ),

          dispatched_sales AS (
            SELECT
              sales_order_id::text AS sales_order_id,
              COALESCE(SUM(qty), 0) AS dispatched_qty
            FROM dispatch_orders
            WHERE sales_order_id IS NOT NULL
            GROUP BY sales_order_id::text
          ),

          reservation_totals AS (
            SELECT
              s.company_code,
              s.product_id,
              s.item_name,
              s.qty_unit AS unit,

              COALESCE(
                SUM(
                  GREATEST(
                    COALESCE(s.qty, 0) -
                    COALESCE(d.dispatched_qty, 0),
                    0
                  )
                ), 0
              ) AS reserved_qty

            FROM sales_orders s

            LEFT JOIN dispatched_sales d
              ON d.sales_order_id = s.id::text

            WHERE s.status = 'Pending'
              AND s.company_code = ANY($4::text[])
              AND s.qty_unit = ANY($3::text[])

            GROUP BY
              s.company_code,
              s.product_id,
              s.item_name,
              s.qty_unit
          ),

          previous_closing AS (
            SELECT
              company_code,
              product_id,
              item_name,
              unit,
              physical_closing_qty
            FROM inventory_monthly_closings
            WHERE closing_year = $7
              AND closing_month = $8
              AND is_locked = TRUE
          ),

          all_buckets AS (
            SELECT
              company_code,
              product_id,
              item_name,
              unit
            FROM ledger_summary

            UNION

            SELECT
              company_code,
              product_id,
              item_name,
              unit
            FROM reservation_totals

            UNION

            SELECT
              company_code,
              product_id,
              item_name,
              unit
            FROM previous_closing
          ),

          all_products AS (
            SELECT
              company_code,
              product_id,
              MIN(item_name) AS item_name,
              unit
            FROM all_buckets
            WHERE product_id IS NOT NULL
            GROUP BY
              company_code,
              product_id,
              unit

            UNION ALL

            SELECT
              company_code,
              NULL AS product_id,
              item_name,
              unit
            FROM all_buckets
            WHERE product_id IS NULL
            GROUP BY
              company_code,
              item_name,
              unit
          ),

          closing_data AS (
            SELECT
              p.company_code,
              p.product_id,
              p.item_name,
              p.unit,

              -- Previous locked closing becomes opening.
              -- First available month uses ledger opening.
              CASE
                WHEN $9::boolean = TRUE
                  THEN COALESCE(pc.physical_closing_qty, 0)
                ELSE COALESCE(l.ledger_opening_qty, 0)
              END AS opening_qty,

              COALESCE(l.purchase_qty, 0) AS purchase_qty,

              COALESCE(l.adjustment_in_qty, 0) AS adjustment_in_qty,

              COALESCE(l.dispatch_qty, 0) AS dispatch_qty,

              COALESCE(l.adjustment_out_qty, 0) AS adjustment_out_qty,

              -- Physical Closing =
              -- Opening + Purchase + Adjustment IN
              -- - Dispatch - Adjustment OUT
              (
                CASE
                  WHEN $9::boolean = TRUE
                    THEN COALESCE(pc.physical_closing_qty, 0)
                  ELSE COALESCE(l.ledger_opening_qty, 0)
                END
                + COALESCE(l.purchase_qty, 0)
                + COALESCE(l.adjustment_in_qty, 0)
                - COALESCE(l.dispatch_qty, 0)
                - COALESCE(l.adjustment_out_qty, 0)
              ) AS physical_closing_qty,

              COALESCE(r.reserved_qty, 0) AS reserved_closing_qty,

              -- Available = Physical Closing - Reserved
              (
                CASE
                  WHEN $9::boolean = TRUE
                    THEN COALESCE(pc.physical_closing_qty, 0)
                  ELSE COALESCE(l.ledger_opening_qty, 0)
                END
                + COALESCE(l.purchase_qty, 0)
                + COALESCE(l.adjustment_in_qty, 0)
                - COALESCE(l.dispatch_qty, 0)
                - COALESCE(l.adjustment_out_qty, 0)
                - COALESCE(r.reserved_qty, 0)
              ) AS available_closing_qty

            FROM all_products p

            LEFT JOIN ledger_summary l
              ON l.company_code = p.company_code
              AND l.unit = p.unit
              AND (
                (l.product_id IS NOT NULL AND l.product_id = p.product_id)
                OR
                (l.product_id IS NULL AND p.product_id IS NULL AND l.item_name = p.item_name)
              )

            LEFT JOIN reservation_totals r
              ON r.company_code = p.company_code
              AND r.unit = p.unit
              AND (
                (r.product_id IS NOT NULL AND r.product_id = p.product_id)
                OR
                (r.product_id IS NULL AND p.product_id IS NULL AND r.item_name = p.item_name)
              )

            LEFT JOIN previous_closing pc
              ON pc.company_code = p.company_code
              AND pc.unit = p.unit
              AND (
                (pc.product_id IS NOT NULL AND pc.product_id = p.product_id)
                OR
                (pc.product_id IS NULL AND p.product_id IS NULL AND pc.item_name = p.item_name)
              )
          ),

          mapped_insert AS (
            INSERT INTO inventory_monthly_closings (
            company_code,
            product_id,
            item_name,
            unit,
            closing_year,
            closing_month,
            opening_qty,
            purchase_qty,
            adjustment_in_qty,
            dispatch_qty,
            adjustment_out_qty,
            physical_closing_qty,
            reserved_closing_qty,
            available_closing_qty,
            is_locked
          )

            SELECT
            company_code,
            product_id,
            item_name,
            unit,
            $5,
            $6,
            opening_qty,
            purchase_qty,
            adjustment_in_qty,
            dispatch_qty,
            adjustment_out_qty,
            physical_closing_qty,
            reserved_closing_qty,
            available_closing_qty,
            FALSE
            FROM closing_data
            WHERE product_id IS NOT NULL

            ON CONFLICT (
              company_code,
              product_id,
              unit,
              closing_year,
              closing_month
            ) WHERE product_id IS NOT NULL

            DO UPDATE SET
              item_name = EXCLUDED.item_name,
              opening_qty = EXCLUDED.opening_qty,
              purchase_qty = EXCLUDED.purchase_qty,
              adjustment_in_qty = EXCLUDED.adjustment_in_qty,
              dispatch_qty = EXCLUDED.dispatch_qty,
              adjustment_out_qty = EXCLUDED.adjustment_out_qty,
              physical_closing_qty = EXCLUDED.physical_closing_qty,
              reserved_closing_qty = EXCLUDED.reserved_closing_qty,
              available_closing_qty = EXCLUDED.available_closing_qty,
              updated_at = CURRENT_TIMESTAMP

            WHERE inventory_monthly_closings.is_locked = FALSE

            RETURNING *
          ),

          legacy_insert AS (
            INSERT INTO inventory_monthly_closings (
              company_code,
              product_id,
              item_name,
              unit,
              closing_year,
              closing_month,
              opening_qty,
              purchase_qty,
              adjustment_in_qty,
              dispatch_qty,
              adjustment_out_qty,
              physical_closing_qty,
              reserved_closing_qty,
              available_closing_qty,
              is_locked
            )
            SELECT
              company_code,
              product_id,
              item_name,
              unit,
              $5,
              $6,
              opening_qty,
              purchase_qty,
              adjustment_in_qty,
              dispatch_qty,
              adjustment_out_qty,
              physical_closing_qty,
              reserved_closing_qty,
              available_closing_qty,
              FALSE
            FROM closing_data
            WHERE product_id IS NULL

            ON CONFLICT (
              company_code,
              item_name,
              unit,
              closing_year,
              closing_month
            ) WHERE product_id IS NULL

            DO UPDATE SET
              opening_qty = EXCLUDED.opening_qty,
              purchase_qty = EXCLUDED.purchase_qty,
              adjustment_in_qty = EXCLUDED.adjustment_in_qty,
              dispatch_qty = EXCLUDED.dispatch_qty,
              adjustment_out_qty = EXCLUDED.adjustment_out_qty,
              physical_closing_qty = EXCLUDED.physical_closing_qty,
              reserved_closing_qty = EXCLUDED.reserved_closing_qty,
              available_closing_qty = EXCLUDED.available_closing_qty,
              updated_at = CURRENT_TIMESTAMP

            WHERE inventory_monthly_closings.is_locked = FALSE

            RETURNING *
          )

          SELECT * FROM mapped_insert
          UNION ALL
          SELECT * FROM legacy_insert
        `,
        [
          monthStart,
          monthEnd,
          VALID_UNITS,
          Object.keys(COMPANIES),
          year,
          month,
          previousYear,
          previousMonth,
          true,
        ]
      );

      return rows;
    });

    return NextResponse.json({
      success: true,
      message: 'Monthly closing generated successfully.',
      year,
      month,
      totalRecords: result.length,
      monthlyClosings: formatRows(result),
    });
  } catch (error) {
    console.error('Monthly Closing POST error:', error);

    if (
      error.message?.toLowerCase().includes('locked')
    ) {
      return errorResponse(error.message, 409);
    }

    const status = error.status || (error.code ? 500 : 400);
    return errorResponse(
      error.code && status >= 500
        ? 'Unable to generate monthly closing.'
        : error.message || 'Unable to generate monthly closing.',
      status
    );
  }
}

// PATCH: Lock complete month
export async function PATCH(request) {
  try {
    const body = await request.json();
    const unlock = body.action === 'unlock';
    const { error } = await requireAuth(unlock ? ['admin'] : undefined);
    if (error) return error;

    const details = getMonthDetails(
      body.year,
      body.month
    );
    const { year, month } = details;

    const result = await transaction(async (run) => {
      await lockInventoryCompanies(run, Object.keys(COMPANIES));

      const records = await run(
        `
          SELECT
            COUNT(*) AS total,
            COUNT(*) FILTER (
              WHERE is_locked = TRUE
            ) AS locked_total
          FROM inventory_monthly_closings
          WHERE closing_year = $1
            AND closing_month = $2
        `,
        [year, month]
      );

      const total = Number(records[0]?.total || 0);
      const lockedTotal = Number(
        records[0]?.locked_total || 0
      );

      if (total === 0) {
        throw new Error(
          'No closing records found. Generate monthly closing first.'
        );
      }

      const targetBuckets = await run(
        `
          SELECT
            company_code,
            product_id,
            item_name,
            unit
          FROM inventory_monthly_closings
          WHERE closing_year = $1
            AND closing_month = $2
        `,
        [year, month]
      );

      if (unlock) {
        return await run(
          `
            UPDATE inventory_monthly_closings
            SET
              is_locked = FALSE,
              updated_at = CURRENT_TIMESTAMP
            WHERE closing_year = $1
              AND closing_month = $2
              AND is_locked = TRUE
            RETURNING id
          `,
          [year, month]
        );
      }

      await validatePreviousMonth(run, details, targetBuckets);

      if (lockedTotal === total) {
        return [];
      }

      return await run(
        `
          UPDATE inventory_monthly_closings
          SET
            is_locked = TRUE,
            updated_at = CURRENT_TIMESTAMP
          WHERE closing_year = $1
            AND closing_month = $2
            AND is_locked = FALSE
          RETURNING id
        `,
        [year, month]
      );
    });

    return NextResponse.json({
      success: true,
      message: 'Monthly closing locked successfully.',
      year,
      month,
      lockedRecords: result.length,
    });
  } catch (error) {
    console.error('Monthly Closing PATCH error:', error);

    const status = error.status || (error.code ? 500 : 400);
    return errorResponse(
      error.code && status >= 500
        ? 'Unable to lock monthly closing.'
        : error.message || 'Unable to lock monthly closing.',
      status
    );
  }
}
