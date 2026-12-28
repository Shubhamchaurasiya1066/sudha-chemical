
import { query } from '@/lib/db';
import { requireAuth } from '@/lib/requireAuth';
import { NextResponse } from 'next/server';
import { unstable_rethrow } from 'next/navigation';

const COMPANIES = {
  SCC: 'SUDHA CHEMICAL COMPANY',
  SCP: 'SUDHA CORE CHEMICAL PRIVATE LIMITED',
  NAG: 'M/S NIRMAL AGENCIES (GWALIOR)',
  NAB: 'M/S NIRMAL AGENCIES (BILASPUR)',
};

export async function GET() {
  try {
    const { error } = await requireAuth();

    if (error) return error;

    const [
      purchases,
      dispatches,
      inventoryRows,
    ] = await Promise.all([
      query({
        query: `
          SELECT *
          FROM purchase_orders
          ORDER BY created_at DESC
        `,
      }),

      query({
        query: `
          SELECT *
          FROM dispatch_orders
          ORDER BY created_at DESC
        `,
      }),

      query({
        query: `
          WITH ledger_totals AS (
            SELECT
              company_code,
              item_name,
              unit,

              COALESCE(
                SUM(quantity) FILTER (
                  WHERE transaction_type = 'OPENING'
                    AND movement = 'IN'
                ), 0
              ) AS opening_qty,

              COALESCE(
                SUM(quantity) FILTER (
                  WHERE transaction_type = 'PURCHASE'
                    AND movement = 'IN'
                ), 0
              ) AS purchase_qty,

              COALESCE(
                SUM(quantity) FILTER (
                  WHERE transaction_type = 'DISPATCH'
                    AND movement = 'OUT'
                ), 0
              ) AS dispatch_qty,

              COALESCE(
                SUM(quantity) FILTER (
                  WHERE transaction_type = 'ADJUSTMENT_IN'
                    AND movement = 'IN'
                ), 0
              ) AS adjustment_in_qty,

              COALESCE(
                SUM(quantity) FILTER (
                  WHERE transaction_type = 'ADJUSTMENT_OUT'
                    AND movement = 'OUT'
                ), 0
              ) AS adjustment_out_qty,

              COALESCE(
                SUM(
                  CASE
                    WHEN movement = 'IN' THEN quantity
                    WHEN movement = 'OUT' THEN -quantity
                    ELSE 0
                  END
                ), 0
              ) AS physical_qty

            FROM inventory_ledger
            WHERE company_code IN ('SCC', 'SCP', 'NAG', 'NAB')
              AND unit IN ('L', 'KG', 'MT', 'BAG')
            GROUP BY company_code, item_name, unit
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
              ) AS reserved_qty,

              COUNT(DISTINCT s.id) FILTER (
                WHERE GREATEST(
                  COALESCE(s.qty, 0) -
                  COALESCE(d.dispatched_qty, 0),
                  0
                ) > 0
              ) AS reserved_order_count

            FROM sales_orders s

            LEFT JOIN dispatched_sales d
              ON d.sales_order_id = s.id::text

            WHERE s.status = 'Pending'
              AND s.company_code IN ('SCC', 'SCP', 'NAG', 'NAB')
              AND s.qty_unit IN ('L', 'KG', 'MT', 'BAG')

            GROUP BY
              s.company_code,
              s.item_name,
              s.qty_unit
          ),

          all_products AS (
            SELECT
              company_code,
              item_name,
              unit
            FROM ledger_totals

            UNION

            SELECT
              company_code,
              item_name,
              unit
            FROM reservation_totals
          )

          SELECT
            p.company_code,
            p.item_name,
            p.unit,

            COALESCE(l.opening_qty, 0) AS opening_qty,
            COALESCE(l.purchase_qty, 0) AS purchase_qty,
            COALESCE(l.dispatch_qty, 0) AS dispatch_qty,

            COALESCE(l.adjustment_in_qty, 0) AS adjustment_in_qty,
            COALESCE(l.adjustment_out_qty, 0) AS adjustment_out_qty,

            COALESCE(l.physical_qty, 0) AS physical_qty,

            COALESCE(r.reserved_qty, 0) AS reserved_qty,

            COALESCE(l.physical_qty, 0) -
            COALESCE(r.reserved_qty, 0) AS available_qty,

            COALESCE(r.reserved_order_count, 0) AS reserved_order_count

          FROM all_products p

          LEFT JOIN ledger_totals l
            ON l.company_code = p.company_code
            AND l.item_name = p.item_name
            AND l.unit = p.unit

          LEFT JOIN reservation_totals r
            ON r.company_code = p.company_code
            AND r.item_name = p.item_name
            AND r.unit = p.unit

          ORDER BY
            p.company_code,
            p.item_name,
            p.unit
        `,
      }),
    ]);

    const inventory = inventoryRows.map((row) => ({
      companyCode: row.company_code,
      companyName: COMPANIES[row.company_code] || row.company_code,

      itemName: row.item_name,
      unit: row.unit,

      openingQty: Number(row.opening_qty || 0),
      purchaseQty: Number(row.purchase_qty || 0),
      dispatchQty: Number(row.dispatch_qty || 0),

      adjustmentInQty: Number(row.adjustment_in_qty || 0),
      adjustmentOutQty: Number(row.adjustment_out_qty || 0),

      physicalQty: Number(row.physical_qty || 0),
      reservedQty: Number(row.reserved_qty || 0),
      availableQty: Number(row.available_qty || 0),

      reservedOrderCount: Number(row.reserved_order_count || 0),
    }));

    const response = NextResponse.json({
      purchases,
      dispatches,

      companies: Object.entries(COMPANIES).map(([code, name]) => ({
        code,
        name,
      })),

      inventory,
      totalProducts: inventory.length,
    });

    response.headers.set('Cache-Control', 'no-store');

    return response;

  } catch (error) {
    unstable_rethrow(error);

    console.error('Inventory API error:', error);

    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
