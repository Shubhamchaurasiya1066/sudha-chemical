
import { query, transaction } from '@/lib/db';
import {
  assertInventoryPeriodsOpen,
  lockInventoryCompanies,
  lockInventoryBuckets,
} from '@/lib/inventory-period-lock';
import { requireAuth } from '@/lib/requireAuth';
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import {
  normalizeInventoryDate,
  validateAdjustmentPayload,
} from '@/lib/inventory-validation.mjs';
import {
  adjustmentPaginationMetadata,
  adjustmentSearchPattern,
  parseAdjustmentPagination,
} from '@/lib/adjustment-pagination.mjs';
import { executeIdempotently } from '@/lib/idempotency.mjs';
import { resolveActiveProductIdentity } from '@/lib/product-master-resolution.mjs';

export async function GET(request) {
  try {
    const { error } = await requireAuth(['admin', 'staff']);
    if (error) return error;

    const { searchParams } = new URL(request.url);
    const paginationInput = parseAdjustmentPagination(searchParams);

    if (paginationInput.error) {
      return NextResponse.json(
        { error: paginationInput.error },
        { status: 400 }
      );
    }

    const filters = [
      "transaction_type IN ('ADJUSTMENT_IN', 'ADJUSTMENT_OUT')",
    ];

    const values = [];

    const addFilter = (sql, value) => {
      values.push(value);
      filters.push(sql.replace('?', `$${values.length}`));
    };

    const companyCode = searchParams.get('companyCode');
    const itemSearch = (searchParams.get('search') || '').trim();
    const unit = searchParams.get('unit');
    const movement = (searchParams.get('movement') || '').toUpperCase();
    const dateFrom = searchParams.get('dateFrom');
    const dateTo = searchParams.get('dateTo');

    if (companyCode && companyCode !== 'ALL') {
      addFilter('company_code = ?', companyCode);
    }

    if (unit && unit !== 'ALL') {
      addFilter('unit = ?', unit);
    }

    if (movement && movement !== 'ALL') {
      if (!['IN', 'OUT'].includes(movement)) {
        return NextResponse.json(
          { error: 'Movement must be IN or OUT.' },
          { status: 400 }
        );
      }

      addFilter('movement = ?', movement);
    }

    if (dateFrom) {
      addFilter(
        'transaction_date >= ?::date',
        normalizeInventoryDate(dateFrom)
      );
    }

    if (dateTo) {
      addFilter(
        'transaction_date <= ?::date',
        normalizeInventoryDate(dateTo)
      );
    }

    if (dateFrom && dateTo && dateFrom > dateTo) {
      return NextResponse.json(
        { error: 'Start date must be on or before end date.' },
        { status: 400 }
      );
    }

    if (itemSearch) {
      values.push(adjustmentSearchPattern(itemSearch));

      filters.push(`(
        item_name ILIKE $${values.length} ESCAPE '\\'
        OR company_code ILIKE $${values.length} ESCAPE '\\'
        OR COALESCE(remarks, '') ILIKE $${values.length} ESCAPE '\\'
      )`);
    }

    const where = `WHERE ${filters.join(' AND ')}`;

    const countRows = await query({
      query: `
        SELECT
          COUNT(*) AS total_records,
          COUNT(*) FILTER (WHERE movement = 'IN') AS total_in,
          COUNT(*) FILTER (WHERE movement = 'OUT') AS total_out
        FROM inventory_ledger
        ${where}
      `,
      values,
    });

    const pagination = adjustmentPaginationMetadata(
      countRows[0]?.total_records,
      paginationInput.page,
      paginationInput.pageSize
    );

    const offset = (pagination.page - 1) * pagination.pageSize;

    const rows = await query({
      query: `
        SELECT
          id,
          company_code,
          product_id,
          item_name,
          transaction_type,
          movement,
          quantity,
          unit,
          transaction_date,
          source_type,
          source_id,
          remarks,
          created_at
        FROM inventory_ledger
        ${where}
        ORDER BY transaction_date DESC NULLS LAST, id DESC
        LIMIT $${values.length + 1}
        OFFSET $${values.length + 2}
      `,
      values: [
        ...values,
        pagination.pageSize,
        offset,
      ],
    });

    return NextResponse.json(
      {
        success: true,
        adjustments: rows,
        pagination,
        summary: {
          totalIn: Number(countRows[0]?.total_in) || 0,
          totalOut: Number(countRows[0]?.total_out) || 0,
        },
      },
      {
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch (error) {
    console.error('Adjustment GET Error:', error);

    return NextResponse.json(
      {
        error: error.status
          ? error.message
          : 'Failed to fetch stock adjustments',
      },
      { status: error.status || 500 }
    );
  }
}

export async function POST(request) {
  try {
    const { error } = await requireAuth(['admin', 'staff']);
    if (error) return error;

    const body = await request.json();

    const headerKey = request.headers.get('Idempotency-Key');
    const requestId = headerKey?.trim().toLowerCase() || null;

    if (
      requestId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)
    ) {
      return NextResponse.json(
        { error: 'Idempotency-Key must be a valid UUID.' },
        { status: 400 }
      );
    }

    const result = await transaction(async (run) => {
      const createAdjustment = async () => {
        const validation = validateAdjustmentPayload(body);

        if (validation.error) {
          const validationError = new Error(validation.error);
          validationError.status = 400;
          validationError.isAdjustmentValidationError = true;
          throw validationError;
        }

        const {
          companyCode: company_code,
          itemName: normalizedItemName,
          adjustmentType: adjustment_type,
          quantity: qty,
          unit,
          transactionDate: transaction_date,
          remarks,
        } = validation.value;

        // Resolve Product Master identity exactly once.
        const product = await resolveActiveProductIdentity(
          run,
          normalizedItemName,
          body.productId
        );

        const transaction_type =
          adjustment_type === 'IN'
            ? 'ADJUSTMENT_IN'
            : 'ADJUSTMENT_OUT';

        const source_id = randomUUID();

        await lockInventoryCompanies(run, [company_code]);

        await lockInventoryBuckets(run, [
          {
            companyCode: company_code,
            productId: product.productId,
            itemName: product.canonicalName,
            unit,
          },
        ]);

        await assertInventoryPeriodsOpen(run, [
          {
            companyCode: company_code,
            transactionDate: transaction_date,
          },
        ]);

        const rows = await run(
          `
            INSERT INTO inventory_ledger (
              company_code,
              product_id,
              item_name,
              transaction_type,
              movement,
              quantity,
              unit,
              transaction_date,
              source_type,
              source_id,
              remarks
            )
            VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8,
              'MANUAL_ADJUSTMENT', $9, $10
            )
            RETURNING *
          `,
          [
            company_code,
            product.productId,
            product.canonicalName,
            transaction_type,
            adjustment_type,
            qty,
            unit,
            transaction_date,
            source_id,
            remarks ? String(remarks).trim() : null,
          ]
        );

        return {
          status: 201,
          body: {
            success: true,
            message: 'Stock adjustment saved successfully',
            adjustment: rows[0],
          },
        };
      };

      if (!requestId) {
        return createAdjustment();
      }

      return executeIdempotently(
        run,
        {
          operationScope: 'inventory-adjustment:create:v1',
          requestId,
          payload: body,
        },
        createAdjustment
      );
    });

    return NextResponse.json(result.body, {
      status: result.status,
      ...(result.replayed
        ? { headers: { 'Idempotency-Replayed': 'true' } }
        : {}),
    });
  } catch (error) {
    console.error('Adjustment POST Error:', error);

    if (
      error.isAdjustmentValidationError ||
      error.status === 400 ||
      error.status === 409
    ) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }

    return NextResponse.json(
      {
        error: 'Failed to save stock adjustment',
        details: error.code
          ? 'Database operation failed.'
          : error.message,
      },
      { status: error.status || 500 }
    );
  }
}
