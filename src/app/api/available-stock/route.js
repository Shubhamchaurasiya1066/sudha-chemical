import { query } from '@/lib/db';
import { NextResponse } from 'next/server';
import { unstable_rethrow } from 'next/navigation';
import { requireAuth } from '@/lib/requireAuth';

export async function GET() {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const sql = `
      WITH physical_stock AS (
        SELECT
          company_code,
          item_name,
          unit,
          SUM(
            CASE
              WHEN movement = 'IN' THEN quantity
              WHEN movement = 'OUT' THEN -quantity
              ELSE 0
            END
          ) AS physical_qty
        FROM inventory_ledger
        WHERE company_code IN ('SCC', 'SCP', 'NAG', 'NAB')
          AND unit IN ('L', 'KG', 'MT', 'BAG')
        GROUP BY company_code, item_name, unit
      ),

      dispatched AS (
        SELECT
          sales_order_id,
          SUM(qty) AS dispatched_qty
        FROM dispatch_orders
        WHERE sales_order_id IS NOT NULL
        GROUP BY sales_order_id
      ),

      reservations AS (
        SELECT
          s.company_code,
          s.item_name,
          s.qty_unit AS unit,
          SUM(
            GREATEST(
              COALESCE(s.qty, 0) - COALESCE(d.dispatched_qty, 0),
              0
            )
          ) AS reserved_qty
        FROM sales_orders s
        LEFT JOIN dispatched d ON d.sales_order_id = s.id
        WHERE
          s.status = 'Pending'
          AND s.company_code IN ('SCC', 'SCP', 'NAG', 'NAB')
          AND s.qty_unit IN ('L', 'KG', 'MT', 'BAG')
        GROUP BY s.company_code, s.item_name, s.qty_unit
      ),

      product_metadata AS (
        SELECT DISTINCT
          company_code,
          item_name,
          qty_unit AS unit,
          COALESCE(manufacturer_name, 'Unknown') AS manufacturer,
          COALESCE(place, '') AS place
        FROM purchase_orders
        WHERE company_code IN ('SCC', 'SCP', 'NAG', 'NAB')
          AND qty_unit IN ('L', 'KG', 'MT', 'BAG')

        UNION

        SELECT DISTINCT
          company_code,
          item_name,
          qty_unit AS unit,
          COALESCE(manufacturer_name, 'Unknown') AS manufacturer,
          COALESCE(place, '') AS place
        FROM sales_orders
        WHERE company_code IN ('SCC', 'SCP', 'NAG', 'NAB')
          AND qty_unit IN ('L', 'KG', 'MT', 'BAG')
      ),

      all_products AS (
        SELECT company_code, item_name, unit FROM physical_stock
        UNION
        SELECT company_code, item_name, unit FROM reservations
      )

      SELECT
        p.company_code AS "companyCode",
        CASE p.company_code
          WHEN 'SCC' THEN 'SUDHA CHEMICAL COMPANY'
          WHEN 'SCP' THEN 'SUDHA CORE CHEMICAL PRIVATE LIMITED'
          WHEN 'NAG' THEN 'M/S NIRMAL AGENCIES (GWALIOR)'
          WHEN 'NAB' THEN 'M/S NIRMAL AGENCIES (BILASPUR)'
          ELSE p.company_code
        END AS "companyName",
        p.item_name AS "itemName",
        p.unit,
        COALESCE(m.manufacturer, 'Unknown') AS manufacturer,
        COALESCE(m.place, '') AS place,
        COALESCE(ps.physical_qty, 0) AS "physicalQty",
        COALESCE(r.reserved_qty, 0) AS "reservedQty",
        COALESCE(ps.physical_qty, 0)
          - COALESCE(r.reserved_qty, 0) AS "availableQty"
      FROM all_products p
      LEFT JOIN physical_stock ps
        ON ps.company_code = p.company_code
        AND ps.item_name = p.item_name
        AND ps.unit = p.unit
      LEFT JOIN reservations r
        ON r.company_code = p.company_code
        AND r.item_name = p.item_name
        AND r.unit = p.unit
      LEFT JOIN product_metadata m
        ON m.company_code = p.company_code
        AND m.item_name = p.item_name
        AND m.unit = p.unit
      ORDER BY p.company_code, p.item_name, p.unit, m.manufacturer, m.place
    `;

    const stock = await query({ query: sql });

    return NextResponse.json({
      success: true,
      stock: stock.map((row) => ({
        ...row,
        physicalQty: Number(row.physicalQty) || 0,
        reservedQty: Number(row.reservedQty) || 0,
        availableQty: Number(row.availableQty) || 0,
        purchasedQty: 0,
        soldQty: 0,
      })),
    });
  } catch (error) {
    unstable_rethrow(error);
    console.error('Available Stock API Error:', error);

    return NextResponse.json(
      {
        success: false,
        error: 'Failed to load available stock.',
      },
      { status: 500 }
    );
  }
}
