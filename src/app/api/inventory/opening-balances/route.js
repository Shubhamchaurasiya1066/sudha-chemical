
import { query, transaction } from '@/lib/db';
import { requireAuth } from '@/lib/requireAuth';
import { NextResponse } from 'next/server';
import { resolveActiveProductIdentity, resolveActiveProductName } from '@/lib/product-master-resolution.mjs';
import {
  normalizeInventoryUnit,
  normalizeInventoryDate,
} from '@/lib/inventory-validation.mjs';
import {
  assertInventoryPeriodsOpen,
  lockInventoryCompanies,
  lockInventoryBuckets,
  assertInventoryBucketSnapshot,
} from '@/lib/inventory-period-lock';
import {
  openingBalancePaginationMetadata,
  openingBalanceSearchPattern,
  parseOpeningBalancePagination,
} from '@/lib/opening-balance-pagination.mjs';

const COMPANIES = {
  SCC: 'SUDHA CHEMICAL COMPANY',
  SCP: 'SUDHA CORE CHEMICAL PRIVATE LIMITED',
  NAG: 'M/S NIRMAL AGENCIES (GWALIOR)',
  NAB: 'M/S NIRMAL AGENCIES (BILASPUR)',
};

function normalizeOpeningDate(value) {
  return normalizeInventoryDate(
    value,
    'Please provide a valid opening date.'
  );
}

function errorResponse(message, status = 400) {
  return NextResponse.json(
    { success: false, error: message },
    { status }
  );
}

function validatePayload(body) {
  const companyCode = String(body.companyCode || '')
    .trim()
    .toUpperCase();

  const itemName = String(body.itemName || '').trim();
  const productId = body.productId ? String(body.productId).trim() : null;
  const unit = normalizeInventoryUnit(body.unit);
  const quantity = Number(body.quantity);
  const openingDate = normalizeOpeningDate(body.openingDate);

  if (!COMPANIES[companyCode]) {
    throw new Error('Please select a valid company.');
  }

  if (!itemName) {
    throw new Error('Product name is required.');
  }

  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error('Opening quantity must be zero or greater.');
  }

  return {
    companyCode,
    itemName,
    productId,
    unit,
    quantity,
    openingDate,
  };
}

async function saveOpeningLedger(run, opening) {
  const {
    id,
    companyCode,
    productId,
    itemName,
    unit,
    quantity,
    openingDate,
  } = opening;

  if (quantity === 0) {
    await run(
      `
        DELETE FROM inventory_ledger
        WHERE source_type = 'OPENING'
          AND source_id = $1
          AND transaction_type = 'OPENING'
      `,
      [String(id)]
    );

    return;
  }

  const updated = await run(
    `
      UPDATE inventory_ledger
      SET
        company_code = $2,
        product_id = $3,
        item_name = $4,
        unit = $5,
        quantity = $6,
        transaction_date = $7,
        movement = 'IN',
        transaction_type = 'OPENING',
        remarks = 'Opening Balance'
      WHERE source_type = 'OPENING'
        AND source_id = $1
        AND transaction_type = 'OPENING'
      RETURNING id
    `,
    [
      String(id),
      companyCode,
      productId || null,
      itemName,
      unit,
      quantity,
      openingDate,
    ]
  );

  if (updated.length === 0) {
    await run(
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
          $1, $2, $3, 'OPENING', 'IN',
          $4, $5, $6, 'OPENING', $7, 'Opening Balance'
        )
      `,
      [
        companyCode,
        productId || null,
        itemName,
        quantity,
        unit,
        openingDate,
        String(id),
      ]
    );
  }
}

// GET: List Opening Balances
export async function GET(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const { searchParams } = new URL(request.url);

    const paginationInput =
      parseOpeningBalancePagination(searchParams);

    if (paginationInput.error) {
      return errorResponse(paginationInput.error);
    }

    const filters = [];
    const values = [];

    const addFilter = (sql, value) => {
      values.push(value);
      filters.push(sql.replace('?', `$${values.length}`));
    };

    const companyCode = searchParams.get('companyCode');
    const unit = searchParams.get('unit');
    const dateFrom = searchParams.get('dateFrom');
    const dateTo = searchParams.get('dateTo');
    const search = (searchParams.get('search') || '').trim();

    if (companyCode && companyCode !== 'ALL') {
      addFilter('company_code = ?', companyCode);
    }

    if (unit) {
      addFilter('unit = ?', normalizeInventoryUnit(unit));
    }

    if (dateFrom) {
      addFilter(
        'opening_date >= ?::date',
        normalizeOpeningDate(dateFrom)
      );
    }

    if (dateTo) {
      addFilter(
        'opening_date <= ?::date',
        normalizeOpeningDate(dateTo)
      );
    }

    if (dateFrom && dateTo && dateFrom > dateTo) {
      return errorResponse(
        'Start date must be on or before end date.'
      );
    }

    if (search) {
      values.push(openingBalanceSearchPattern(search));

      filters.push(`(
        item_name ILIKE $${values.length} ESCAPE '\\'
        OR company_code ILIKE $${values.length} ESCAPE '\\'
        OR CASE company_code
          WHEN 'SCC' THEN '${COMPANIES.SCC}'
          WHEN 'SCP' THEN '${COMPANIES.SCP}'
          WHEN 'NAG' THEN '${COMPANIES.NAG}'
          WHEN 'NAB' THEN '${COMPANIES.NAB}'
          ELSE company_code
        END ILIKE $${values.length} ESCAPE '\\'
      )`);
    }

    const where = filters.length
      ? `WHERE ${filters.join(' AND ')}`
      : '';

    const countRows = await query({
      query: `
        SELECT COUNT(*) AS total_records
        FROM inventory_opening_balances
        ${where}
      `,
      values,
    });

    const pagination = openingBalancePaginationMetadata(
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
          unit,
          quantity,
          opening_date,
          created_at
        FROM inventory_opening_balances
        ${where}
        ORDER BY opening_date DESC NULLS LAST, id DESC
        LIMIT $${values.length + 1}
        OFFSET $${values.length + 2}
      `,
      values: [
        ...values,
        pagination.pageSize,
        offset,
      ],
    });

    const productRows = await query({
      query: `
        SELECT DISTINCT item_name
        FROM inventory_opening_balances
        WHERE item_name IS NOT NULL
        ORDER BY item_name
      `,
    });

    const openingBalances = rows.map((row) => ({
      id: row.id,
      companyCode: row.company_code,
      companyName:
        COMPANIES[row.company_code] || row.company_code,
      productId: row.product_id,
      itemName: row.item_name,
      unit: row.unit,
      quantity: Number(row.quantity || 0),
      openingDate:
        row.opening_date instanceof Date
          ? row.opening_date.toISOString().slice(0, 10)
          : String(row.opening_date).slice(0, 10),
      createdAt: row.created_at,
    }));

    return NextResponse.json({
      success: true,
      openingBalances,
      pagination,
      products: productRows.map((row) => row.item_name),
      companies: Object.entries(COMPANIES).map(
        ([code, name]) => ({
          code,
          name,
        })
      ),
    });
  } catch (error) {
    console.error('Opening Balance GET error:', error);

    if (error.status) {
      return errorResponse(error.message, error.status);
    }

    return errorResponse(
      'Unable to fetch opening balances.',
      500
    );
  }
}

// POST: Create Opening Balance
export async function POST(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const body = await request.json();
    const opening = validatePayload(body);

    const result = await transaction(async (run) => {
      const product = await resolveActiveProductIdentity(
        run,
        opening.itemName,
        opening.productId
      );

      opening.productId = product.productId;
      opening.itemName = product.canonicalName;

      await lockInventoryCompanies(run, [
        opening.companyCode,
      ]);

      await lockInventoryBuckets(run, [opening]);

      await assertInventoryPeriodsOpen(run, [
        {
          companyCode: opening.companyCode,
          transactionDate: opening.openingDate,
        },
      ]);

      const rows = await run(
        `
          INSERT INTO inventory_opening_balances (
            company_code,
            product_id,
            item_name,
            opening_date,
            quantity,
            unit
          )
          VALUES ($1, $2, $3, $4, $5, $6)
          RETURNING id
        `,
        [
          opening.companyCode,
          opening.productId,
          opening.itemName,
          opening.openingDate,
          opening.quantity,
          opening.unit,
        ]
      );

      const id = rows[0].id;

      await saveOpeningLedger(run, {
        ...opening,
        id,
      });

      return { id };
    });

    return NextResponse.json({
      success: true,
      message: 'Opening balance added successfully.',
      id: result.id,
    });
  } catch (error) {
    console.error('Opening Balance POST error:', error);

    if (error.message?.includes('duplicate key')) {
      return errorResponse(
        'Opening balance already exists for this company, product, unit and date.',
        409
      );
    }

    if (error.status) {
      return errorResponse(error.message, error.status);
    }

    if (error.code) {
      return errorResponse(
        'Unable to add opening balance.',
        500
      );
    }

    return errorResponse(
      error.message || 'Unable to add opening balance.',
      400
    );
  }
}

// PUT: Update Opening Balance
export async function PUT(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const body = await request.json();
    const id = String(body.id || '').trim();

    if (!/^\d+$/.test(id)) {
      return errorResponse(
        'Valid opening balance ID is required.'
      );
    }

    const opening = validatePayload(body);

    const snapshotRows = await query({
      query: `
        SELECT
          id,
          company_code,
          product_id,
          item_name,
          unit
        FROM inventory_opening_balances
        WHERE id = $1
      `,
      values: [id],
    });

    if (!snapshotRows.length) {
      throw new Error('Opening balance not found.');
    }

    const snapshot = snapshotRows[0];

    await transaction(async (run) => {
      if (opening.itemName === snapshot.item_name) {
        opening.productId = snapshot.product_id;
        opening.itemName = snapshot.item_name;
      } else {
        const product = await resolveActiveProductName(
          run,
          opening.itemName
        );

        opening.productId = product.productId;

        opening.itemName =
          String(product.productId).toLowerCase() ===
          String(snapshot.product_id || '').toLowerCase()
            ? snapshot.item_name
            : product.canonicalName;
      }

      const oldBucketSnapshot = {
        companyCode: snapshot.company_code,
        productId: snapshot.product_id,
        itemName: snapshot.item_name,
        unit: snapshot.unit,
      };

      await lockInventoryCompanies(run, [
        snapshot.company_code,
        opening.companyCode,
      ]);

      await lockInventoryBuckets(run, [
        oldBucketSnapshot,
        opening,
      ]);

      const existingRows = await run(
        `
          SELECT *
          FROM inventory_opening_balances
          WHERE id = $1
          FOR UPDATE
        `,
        [id]
      );

      if (!existingRows.length) {
        throw new Error('Opening balance not found.');
      }

      const old = existingRows[0];

      assertInventoryBucketSnapshot(
        oldBucketSnapshot,
        {
          companyCode: old.company_code,
          productId: old.product_id,
          itemName: old.item_name,
          unit: old.unit,
        },
        'Opening balance changed while this request was being processed. Reload and try again.'
      );

      await run(
        `
          SELECT id
          FROM inventory_ledger
          WHERE source_type = 'OPENING'
            AND source_id = $1
            AND transaction_type = 'OPENING'
          FOR UPDATE
        `,
        [id]
      );

      await assertInventoryPeriodsOpen(run, [
        {
          companyCode: old.company_code,
          transactionDate: old.opening_date,
        },
        {
          companyCode: opening.companyCode,
          transactionDate: opening.openingDate,
        },
      ]);

      await run(
        `
          UPDATE inventory_opening_balances
          SET
            company_code = $2,
            product_id = $3,
            item_name = $4,
            opening_date = $5,
            quantity = $6,
            unit = $7
          WHERE id = $1
        `,
        [
          id,
          opening.companyCode,
          opening.productId || null,
          opening.itemName,
          opening.openingDate,
          opening.quantity,
          opening.unit,
        ]
      );

      await saveOpeningLedger(run, {
        ...opening,
        id,
      });
    });

    return NextResponse.json({
      success: true,
      message: 'Opening balance updated successfully.',
    });
  } catch (error) {
    console.error('Opening Balance PUT error:', error);

    if (error.message?.includes('duplicate key')) {
      return errorResponse(
        'Opening balance already exists for this company, product, unit and date.',
        409
      );
    }

    if (error.message === 'Opening balance not found.') {
      return errorResponse(error.message, 409);
    }

    if (error.status) {
      return errorResponse(error.message, error.status);
    }

    if (error.code) {
      return errorResponse(
        'Unable to update opening balance.',
        500
      );
    }

    return errorResponse(
      error.message || 'Unable to update opening balance.',
      400
    );
  }
}

// DELETE: Remove Opening Balance
export async function DELETE(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const { searchParams } = new URL(request.url);
    const id = String(searchParams.get('id') || '').trim();

    if (!/^\d+$/.test(id)) {
      return errorResponse(
        'Valid opening balance ID is required.'
      );
    }

    const snapshotRows = await query({
      query: `
        SELECT
          id,
          company_code,
          product_id,
          item_name,
          unit
        FROM inventory_opening_balances
        WHERE id = $1
      `,
      values: [id],
    });

    if (!snapshotRows.length) {
      throw new Error('Opening balance not found.');
    }

    const snapshot = snapshotRows[0];

    await transaction(async (run) => {
      const bucketSnapshot = {
        companyCode: snapshot.company_code,
        productId: snapshot.product_id,
        itemName: snapshot.item_name,
        unit: snapshot.unit,
      };

      await lockInventoryCompanies(run, [
        snapshot.company_code,
      ]);

      await lockInventoryBuckets(run, [
        bucketSnapshot,
      ]);

      const rows = await run(
        `
          SELECT *
          FROM inventory_opening_balances
          WHERE id = $1
          FOR UPDATE
        `,
        [id]
      );

      if (!rows.length) {
        throw new Error('Opening balance not found.');
      }

      const opening = rows[0];

      assertInventoryBucketSnapshot(
        bucketSnapshot,
        {
          companyCode: opening.company_code,
          productId: opening.product_id,
          itemName: opening.item_name,
          unit: opening.unit,
        },
        'Opening balance changed while this request was being processed. Reload and try again.'
      );

      await run(
        `
          SELECT id
          FROM inventory_ledger
          WHERE source_type = 'OPENING'
            AND source_id = $1
            AND transaction_type = 'OPENING'
          FOR UPDATE
        `,
        [id]
      );

      await assertInventoryPeriodsOpen(run, [
        {
          companyCode: opening.company_code,
          transactionDate: opening.opening_date,
        },
      ]);

      await run(
        `
          DELETE FROM inventory_ledger
          WHERE source_type = 'OPENING'
            AND source_id = $1
            AND transaction_type = 'OPENING'
        `,
        [id]
      );

      await run(
        `
          DELETE FROM inventory_opening_balances
          WHERE id = $1
        `,
        [id]
      );
    });

    return NextResponse.json({
      success: true,
      message: 'Opening balance deleted successfully.',
    });
  } catch (error) {
    console.error('Opening Balance DELETE error:', error);

    if (error.message === 'Opening balance not found.') {
      return errorResponse(error.message, 409);
    }

    if (error.status) {
      return errorResponse(error.message, error.status);
    }

    if (error.code) {
      return errorResponse(
        'Unable to delete opening balance.',
        500
      );
    }

    return errorResponse(
      error.message || 'Unable to delete opening balance.',
      400
    );
  }
}
