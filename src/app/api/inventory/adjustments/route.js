
import { query, transaction } from '@/lib/db';
import {
  assertInventoryPeriodsOpen,
  lockInventoryCompanies,
} from '@/lib/inventory-period-lock';
import { requireAuth } from '@/lib/requireAuth';
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';

const COMPANIES = ['SCC', 'SCP', 'NAG', 'NAB'];
const UNITS = ['L', 'KG', 'MT', 'BAG'];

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

    const {
      company_code,
      item_name,
      adjustment_type,
      quantity,
      unit,
      transaction_date,
      remarks
    } = body;

    const qty = Number(quantity);

    if (!COMPANIES.includes(company_code)) {
      return NextResponse.json(
        { error: 'Invalid company' },
        { status: 400 }
      );
    }

    if (!item_name || !String(item_name).trim()) {
      return NextResponse.json(
        { error: 'Product name is required' },
        { status: 400 }
      );
    }

    if (!['IN', 'OUT'].includes(adjustment_type)) {
      return NextResponse.json(
        { error: 'Adjustment type must be IN or OUT' },
        { status: 400 }
      );
    }

    if (!Number.isFinite(qty) || qty <= 0) {
      return NextResponse.json(
        { error: 'Quantity must be greater than zero' },
        { status: 400 }
      );
    }

    if (!UNITS.includes(unit)) {
      return NextResponse.json(
        { error: 'Invalid unit' },
        { status: 400 }
      );
    }

    if (
      !transaction_date ||
      !/^\d{4}-\d{2}-\d{2}$/.test(transaction_date) ||
      Number.isNaN(Date.parse(`${transaction_date}T00:00:00`))
    ) {
      return NextResponse.json(
        { error: 'Valid transaction date is required' },
        { status: 400 }
      );
    }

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
          String(item_name).trim(),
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
      { error: 'Failed to save stock adjustment', details: error.message },
      { status: error.status || 500 }
    );
  }
}
