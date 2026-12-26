
import { query, transaction } from '@/lib/db';
import {
  assertInventoryPeriodsOpen,
  lockInventoryCompanies,
} from '@/lib/inventory-period-lock';
import { requireAuth } from '@/lib/requireAuth';
import { NextResponse } from 'next/server';

const COMPANIES = {
  SCC: 'SUDHA CHEMICAL COMPANY',
  SCP: 'SUDHA CORE CHEMICAL PRIVATE LIMITED',
  NAG: 'M/S NIRMAL AGENCIES (GWALIOR)',
  NAB: 'M/S NIRMAL AGENCIES (BILASPUR)',
};

const VALID_UNITS = ['L', 'KG', 'MT', 'BAG'];

function errorResponse(message, status = 400) {
  return NextResponse.json({ success: false, error: message }, { status });
}

function validatePayload(body) {
  const companyCode = String(body.companyCode || '').trim().toUpperCase();
  const itemName = String(body.itemName || '').trim();
  const unit = String(body.unit || '').trim().toUpperCase();
  const quantity = Number(body.quantity);
  const openingDate = String(body.openingDate || '').trim();

  if (!COMPANIES[companyCode]) {
    throw new Error('Please select a valid company.');
  }

  if (!itemName) {
    throw new Error('Product name is required.');
  }

  if (!VALID_UNITS.includes(unit)) {
    throw new Error('Unit must be L, KG, MT or BAG.');
  }

  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error('Opening quantity must be zero or greater.');
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(openingDate)) {
    throw new Error('Please provide a valid opening date.');
  }

  return {
    companyCode,
    itemName,
    unit,
    quantity,
    openingDate,
  };
}

async function lockBucket(run, companyCode, itemName, unit) {
  const lockKey = `${companyCode}|${itemName}|${unit}`;

  await run(
    `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
    [lockKey]
  );
}

async function lockBuckets(run, buckets) {
  const uniqueBuckets = [
    ...new Map(
      buckets.map((b) => [
        `${b.companyCode}|${b.itemName}|${b.unit}`,
        b,
      ])
    ).values(),
  ].sort((a, b) =>
    `${a.companyCode}|${a.itemName}|${a.unit}`.localeCompare(
      `${b.companyCode}|${b.itemName}|${b.unit}`
    )
  );

  for (const bucket of uniqueBuckets) {
    await lockBucket(
      run,
      bucket.companyCode,
      bucket.itemName,
      bucket.unit
    );
  }
}

async function getPhysicalStock(run, companyCode, itemName, unit) {
  const rows = await run(
    `
      SELECT COALESCE(
        SUM(
          CASE
            WHEN movement = 'IN' THEN quantity
            WHEN movement = 'OUT' THEN -quantity
            ELSE 0
          END
        ), 0
      ) AS physical_qty
      FROM inventory_ledger
      WHERE company_code = $1
        AND item_name = $2
        AND unit = $3
    `,
    [companyCode, itemName, unit]
  );

  return Number(rows[0]?.physical_qty || 0);
}

async function saveOpeningLedger(run, opening) {
  const {
    id,
    companyCode,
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
        item_name = $3,
        unit = $4,
        quantity = $5,
        transaction_date = $6,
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
        VALUES ($1, $2, 'OPENING', 'IN', $3, $4, $5, 'OPENING', $6, 'Opening Balance')
      `,
      [
        companyCode,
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
export async function GET() {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const rows = await query({
      query: `
        SELECT
          id,
          company_code,
          item_name,
          unit,
          quantity,
          opening_date,
          created_at
        FROM inventory_opening_balances
        ORDER BY opening_date DESC, id DESC
      `,
    });

    const openingBalances = rows.map((row) => ({
      id: row.id,
      companyCode: row.company_code,
      companyName: COMPANIES[row.company_code] || row.company_code,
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
      companies: Object.entries(COMPANIES).map(([code, name]) => ({
        code,
        name,
      })),
    });
  } catch (error) {
    console.error('Opening Balance GET error:', error);
    return errorResponse('Unable to fetch opening balances.', 500);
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
      await lockInventoryCompanies(run, [opening.companyCode]);
      await assertInventoryPeriodsOpen(run, [{
        companyCode: opening.companyCode,
        transactionDate: opening.openingDate,
      }]);

      await lockBucket(
        run,
        opening.companyCode,
        opening.itemName,
        opening.unit
      );

      const currentPhysical = await getPhysicalStock(
        run,
        opening.companyCode,
        opening.itemName,
        opening.unit
      );

      if (currentPhysical < 0) {
        throw new Error(
          'Current physical stock is already negative. Please correct it before adding opening balance.'
        );
      }

      const rows = await run(
        `
          INSERT INTO inventory_opening_balances (
            company_code,
            item_name,
            opening_date,
            quantity,
            unit
          )
          VALUES ($1, $2, $3, $4, $5)
          RETURNING id
        `,
        [
          opening.companyCode,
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

    if (error.message?.includes('Current physical stock')) {
      return errorResponse(error.message, 409);
    }

    if (error.status) {
      return errorResponse(error.message, error.status);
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
      return errorResponse('Valid opening balance ID is required.');
    }

    const opening = validatePayload(body);

    await transaction(async (run) => {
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

      await lockInventoryCompanies(run, [
        old.company_code,
        opening.companyCode,
      ]);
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

      await lockBuckets(run, [
        {
          companyCode: old.company_code,
          itemName: old.item_name,
          unit: old.unit,
        },
        {
          companyCode: opening.companyCode,
          itemName: opening.itemName,
          unit: opening.unit,
        },
      ]);

      const oldBucket = {
        companyCode: old.company_code,
        itemName: old.item_name,
        unit: old.unit,
      };

      const sameBucket =
        old.company_code === opening.companyCode &&
        old.item_name === opening.itemName &&
        old.unit === opening.unit;

      const oldPhysical = await getPhysicalStock(
        run,
        oldBucket.companyCode,
        oldBucket.itemName,
        oldBucket.unit
      );

      const oldQuantity = Number(old.quantity || 0);

      if (sameBucket) {
        const resultingPhysical =
          oldPhysical - oldQuantity + opening.quantity;

        if (resultingPhysical < 0) {
          throw new Error(
            'This change would make physical stock negative. Reduce dispatches or correct stock first.'
          );
        }
      } else {
        if (oldPhysical - oldQuantity < 0) {
          throw new Error(
            'This change would make the old product stock negative. Correct stock first.'
          );
        }

        const newPhysical = await getPhysicalStock(
          run,
          opening.companyCode,
          opening.itemName,
          opening.unit
        );

        if (newPhysical < 0) {
          throw new Error(
            'The selected product already has negative physical stock.'
          );
        }
      }

      await run(
        `
          UPDATE inventory_opening_balances
          SET
            company_code = $2,
            item_name = $3,
            opening_date = $4,
            quantity = $5,
            unit = $6
          WHERE id = $1
        `,
        [
          id,
          opening.companyCode,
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

    if (
      error.message?.includes('negative') ||
      error.message === 'Opening balance not found.'
    ) {
      return errorResponse(error.message, 409);
    }

    if (error.status) {
      return errorResponse(error.message, error.status);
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
      return errorResponse('Valid opening balance ID is required.');
    }

    await transaction(async (run) => {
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

      await lockInventoryCompanies(run, [opening.company_code]);
      await assertInventoryPeriodsOpen(run, [{
        companyCode: opening.company_code,
        transactionDate: opening.opening_date,
      }]);

      await lockBucket(
        run,
        opening.company_code,
        opening.item_name,
        opening.unit
      );

      const physical = await getPhysicalStock(
        run,
        opening.company_code,
        opening.item_name,
        opening.unit
      );

      const resultingPhysical =
        physical - Number(opening.quantity || 0);

      if (resultingPhysical < 0) {
        throw new Error(
          'Cannot delete this opening balance because stock has already been dispatched. Correct the dispatch or stock first.'
        );
      }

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

    if (
      error.message?.includes('negative') ||
      error.message === 'Opening balance not found.'
    ) {
      return errorResponse(error.message, 409);
    }

    if (error.status) {
      return errorResponse(error.message, error.status);
    }

    return errorResponse(
      error.message || 'Unable to delete opening balance.',
      400
    );
  }
}
