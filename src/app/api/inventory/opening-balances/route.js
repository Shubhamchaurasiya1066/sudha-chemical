
import { query, transaction } from '@/lib/db';
import {
  assertInventoryPeriodsOpen,
  lockInventoryCompanies,
  lockInventoryBuckets,
  assertInventoryBucketSnapshot,
} from '@/lib/inventory-period-lock';
import { requireAuth } from '@/lib/requireAuth';
import { NextResponse } from 'next/server';
import {
  normalizeInventoryUnit,
  normalizeInventoryDate,
} from '@/lib/inventory-validation.mjs';

const COMPANIES = {
  SCC: 'SUDHA CHEMICAL COMPANY',
  SCP: 'SUDHA CORE CHEMICAL PRIVATE LIMITED',
  NAG: 'M/S NIRMAL AGENCIES (GWALIOR)',
  NAB: 'M/S NIRMAL AGENCIES (BILASPUR)',
};

function normalizeOpeningDate(value) {
  return normalizeInventoryDate(value, 'Please provide a valid opening date.');
}

function errorResponse(message, status = 400) {
  return NextResponse.json({ success: false, error: message }, { status });
}

function validatePayload(body) {
  const companyCode = String(body.companyCode || '').trim().toUpperCase();
  const itemName = String(body.itemName || '').trim();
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
    unit,
    quantity,
    openingDate,
  };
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
      await lockInventoryBuckets(run, [opening]);
      await assertInventoryPeriodsOpen(run, [{
        companyCode: opening.companyCode,
        transactionDate: opening.openingDate,
      }]);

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

    if (error.status) {
      return errorResponse(error.message, error.status);
    }

    if (error.code) {
      return errorResponse('Unable to add opening balance.', 500);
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

    const snapshotRows = await query({
      query: `SELECT id, company_code, item_name, unit
              FROM inventory_opening_balances
              WHERE id = $1`,
      values: [id],
    });

    if (!snapshotRows.length) {
      throw new Error('Opening balance not found.');
    }

    const snapshot = snapshotRows[0];

    await transaction(async (run) => {
      const oldBucketSnapshot = {
        companyCode: snapshot.company_code,
        itemName: snapshot.item_name,
        unit: snapshot.unit,
      };

      await lockInventoryCompanies(run, [
        snapshot.company_code,
        opening.companyCode,
      ]);
      await lockInventoryBuckets(run, [oldBucketSnapshot, opening]);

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
          itemName: old.item_name,
          unit: old.unit,
        },
        'Opening balance changed while this request was being processed. Reload and try again.'
      );

      await run(
        `SELECT id
         FROM inventory_ledger
         WHERE source_type = 'OPENING'
           AND source_id = $1
           AND transaction_type = 'OPENING'
         FOR UPDATE`,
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

    if (error.message === 'Opening balance not found.') {
      return errorResponse(error.message, 409);
    }

    if (error.status) {
      return errorResponse(error.message, error.status);
    }

    if (error.code) {
      return errorResponse('Unable to update opening balance.', 500);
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

    const snapshotRows = await query({
      query: `SELECT id, company_code, item_name, unit
              FROM inventory_opening_balances
              WHERE id = $1`,
      values: [id],
    });

    if (!snapshotRows.length) {
      throw new Error('Opening balance not found.');
    }

    const snapshot = snapshotRows[0];

    await transaction(async (run) => {
      const bucketSnapshot = {
        companyCode: snapshot.company_code,
        itemName: snapshot.item_name,
        unit: snapshot.unit,
      };

      await lockInventoryCompanies(run, [snapshot.company_code]);
      await lockInventoryBuckets(run, [bucketSnapshot]);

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
          itemName: opening.item_name,
          unit: opening.unit,
        },
        'Opening balance changed while this request was being processed. Reload and try again.'
      );

      await run(
        `SELECT id
         FROM inventory_ledger
         WHERE source_type = 'OPENING'
           AND source_id = $1
           AND transaction_type = 'OPENING'
         FOR UPDATE`,
        [id]
      );

      await assertInventoryPeriodsOpen(run, [{
        companyCode: opening.company_code,
        transactionDate: opening.opening_date,
      }]);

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
      return errorResponse('Unable to delete opening balance.', 500);
    }

    return errorResponse(
      error.message || 'Unable to delete opening balance.',
      400
    );
  }
}
