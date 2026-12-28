
import { query, transaction } from '@/lib/db';
import {
  assertInventoryPeriodsOpen,
  lockInventoryCompanies,
} from '@/lib/inventory-period-lock';
import { requireAuth } from '@/lib/requireAuth';
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { validateAdjustmentPayload } from '@/lib/inventory-validation.mjs';

export async function GET() {
  try {
    const { error } = await requireAuth(['admin', 'staff']);
    if (error) return error;

    const rows = await query({
      query: `
        SELECT
          id,
          company_code,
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
        WHERE transaction_type IN ('ADJUSTMENT_IN', 'ADJUSTMENT_OUT')
        ORDER BY transaction_date DESC, id DESC
      `,
      values: []
    });

    return NextResponse.json(
      { success: true, adjustments: rows },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('Adjustment GET Error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch stock adjustments' },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  try {
    const { error } = await requireAuth(['admin', 'staff']);
    if (error) return error;

    const body = await request.json();

    const validation = validateAdjustmentPayload(body);
    if (validation.error) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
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

    const transaction_type =
      adjustment_type === 'IN' ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT';

    const source_id = randomUUID();

    const result = await transaction(async (run) => {
      await lockInventoryCompanies(run, [company_code]);
      await assertInventoryPeriodsOpen(run, [{
        companyCode: company_code,
        transactionDate: transaction_date,
      }]);

      return run(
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
          VALUES (
            $1, $2, $3, $4, $5, $6, $7,
            'MANUAL_ADJUSTMENT', $8, $9
          )
          RETURNING *
        `,
        [
          company_code,
          normalizedItemName,
          transaction_type,
          adjustment_type,
          qty,
          unit,
          transaction_date,
          source_id,
          remarks ? String(remarks).trim() : null,
        ]
      );
    });

    return NextResponse.json({
      success: true,
      message: 'Stock adjustment saved successfully',
      adjustment: result[0]
    }, { status: 201 });

  } catch (error) {
    console.error('Adjustment POST Error:', error);

    return NextResponse.json(
      {
        error: 'Failed to save stock adjustment',
        details: error.code ? 'Database operation failed.' : error.message,
      },
      { status: error.status || 500 }
    );
  }
}
