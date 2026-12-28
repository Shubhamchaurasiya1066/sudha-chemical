import { query, transaction } from '@/lib/db';
import {
  assertInventoryPeriodsOpen,
  lockInventoryCompanies,
  lockInventoryBuckets,
  assertInventoryBucketSnapshot,
} from '@/lib/inventory-period-lock';
import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/requireAuth';
import {
  INVENTORY_UNITS,
  normalizeInventoryUnit,
  normalizeInventoryDate,
} from '@/lib/inventory-validation.mjs';
import {
  dispatchOrderPaginationMetadata,
  parseDispatchOrderPagination,
} from '@/lib/dispatch-order-pagination.mjs';

const VALID_COMPANIES = ['SCC', 'SCP', 'NAG', 'NAB'];

function formatDate(dateString) {
  if (!dateString) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(dateString))) return dateString;

  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return null;

  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function normalizeTransactionDate(value) {
  return normalizeInventoryDate(
    value,
    'Please provide a valid transaction date in YYYY-MM-DD format.'
  );
}

function text(value) {
  return String(value ?? '').trim();
}

function validateNumbers(body) {
  const qty = Number(body.qty);
  const rate = Number(body.rate);
  const gst = Number(body.gst || 0);
  const freight = Number(body.freight || 0);

  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('Dispatch quantity must be greater than zero.');
  }
  if (!Number.isFinite(rate) || rate < 0) {
    throw new Error('Rate must be a non-negative number.');
  }
  if (!Number.isFinite(gst) || gst < 0) {
    throw new Error('GST must be a non-negative number.');
  }
  if (!Number.isFinite(freight) || freight < 0) {
    throw new Error('Freight must be a non-negative number.');
  }

  return { qty, rate, gst, freight };
}

function mapOrder(row) {
  return {
    id: row.id,
    companyCode: row.company_code || '',
    salesOrderId: row.sales_order_id || '',
    salesOrderNumber: row.sales_order_number || '',
    date: formatDate(row.date),
    godownLocation: row.godown_location,
    customerName: row.customer_name,
    place: row.place,
    itemName: row.item_name,
    rate: Number(row.rate),
    gst: row.gst,
    qty: Number(row.qty),
    qtyUnit: row.qty_unit,
    transportName: row.transport_name,
    freight: Number(row.freight || 0),
    paymentTerms: row.payment_terms || '',
    invoiceNumber: row.invoice_number || '',
    totalAmount: Number(row.total_amount),
    createdAt: row.created_at,
  };
}

function validateCompany(companyCode) {
  const code = text(companyCode).toUpperCase();

  if (!VALID_COMPANIES.includes(code)) {
    throw new Error('Please select a valid company for this Dispatch.');
  }

  return code;
}

function isInventoryUnit(unit) {
  return INVENTORY_UNITS.includes(text(unit).toUpperCase());
}

export async function GET(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const { searchParams } = new URL(request.url);
    const paginationInput = parseDispatchOrderPagination(searchParams);
    if (paginationInput.error) {
      return NextResponse.json(
        { success: false, message: paginationInput.error },
        { status: 400 }
      );
    }

    const countRows = await query({
      query: 'SELECT COUNT(*) AS total_records FROM dispatch_orders',
    });
    const pagination = dispatchOrderPaginationMetadata(
      countRows[0]?.total_records,
      paginationInput.page,
      paginationInput.pageSize
    );
    const offset = (pagination.page - 1) * pagination.pageSize;

    const results = await query({
      query: `
        SELECT
          d.*,
          s.order_number AS sales_order_number
        FROM dispatch_orders d
        LEFT JOIN sales_orders s ON s.id = d.sales_order_id
        ORDER BY d.created_at DESC NULLS LAST, d.id DESC
        LIMIT $1 OFFSET $2
      `,
      values: [pagination.pageSize, offset],
    });

    return NextResponse.json({
      success: true,
      orders: results.map(mapOrder),
      pagination,
    });
  } catch (error) {
    console.error('Dispatch GET error:', error);

    return NextResponse.json(
      { success: false, message: 'Failed to fetch Dispatch Orders.' },
      { status: 500 }
    );
  }
}

// Get linked Sales Order and calculate its remaining quantity.
async function linkedSale(run, salesOrderId, dispatchId = null) {
  if (!salesOrderId) return null;

  const sales = await run(
    `SELECT *
     FROM sales_orders
     WHERE id = $1
     FOR UPDATE`,
    [salesOrderId]
  );

  if (!sales.length) {
    throw new Error('Linked sales order was not found.');
  }

  const totals = await run(
    `SELECT COALESCE(SUM(qty), 0) AS dispatched_qty
     FROM dispatch_orders
     WHERE sales_order_id = $1
       AND ($2::bigint IS NULL OR id <> $2::bigint)`,
    [salesOrderId, dispatchId]
  );

  return {
    ...sales[0],
    dispatchedQty: Number(totals[0].dispatched_qty) || 0,
  };
}

function dispatchValues(body, sale) {
  const numbers = validateNumbers(body);

  if (
    !text(body.customerName) ||
    !text(body.itemName) ||
    !text(body.transportName)
  ) {
    throw new Error('Customer, item and transport are required.');
  }

  if (!text(body.godownLocation)) {
    throw new Error('Godown location is required.');
  }

  if (sale) {
    const remaining = Number(sale.qty) - sale.dispatchedQty;

    if (numbers.qty > remaining) {
      throw new Error(
        `Only ${Math.max(remaining, 0)} ${sale.qty_unit} is remaining in Sales Order ${sale.order_number}.`
      );
    }
  }

  const itemName = sale
    ? sale.item_name
    : text(body.itemName);

  const requestedUnit = normalizeInventoryUnit(body.qtyUnit);
  const salesOrderUnit = sale
    ? normalizeInventoryUnit(sale.qty_unit)
    : null;

  if (salesOrderUnit && requestedUnit !== salesOrderUnit) {
    throw new Error('Dispatch unit must match the linked Sales Order unit.');
  }

  const qtyUnit = salesOrderUnit || requestedUnit;

  const rate = sale
    ? Number(sale.rate)
    : numbers.rate;

  const customerName = sale
    ? sale.customer_name
    : text(body.customerName);

  const place = sale
    ? sale.place
    : text(body.place);

  const companyCode = sale
    ? validateCompany(sale.company_code)
    : validateCompany(body.companyCode);

  if (!itemName) {
    throw new Error('Item name is required.');
  }

  const baseAmount = numbers.qty * rate;
  const totalAmount =
    baseAmount +
    (baseAmount * numbers.gst) / 100 +
    numbers.freight;

  return {
    companyCode,
    values: [
      body.date,
      text(body.godownLocation),
      customerName,
      place,
      itemName,
      rate,
      numbers.gst,
      numbers.qty,
      qtyUnit,
      text(body.transportName),
      numbers.freight,
      text(body.paymentTerms),
      text(body.invoiceNumber),
      totalAmount,
      sale?.id || null,
      companyCode,
    ],
    itemName,
    qty: numbers.qty,
    qtyUnit,
    date: body.date,
  };
}

// Create or update the Stock OUT ledger row.
// Non-inventory units (CAN/CARBO etc.) are deliberately excluded.
async function saveDispatchLedger(run, dispatchId, dispatch) {
  // Remove the old linked ledger row first.
  // This also handles a change in company/item/unit during edit.
  await run(
    `DELETE FROM inventory_ledger
     WHERE source_type = 'DISPATCH'
       AND source_id = $1
       AND transaction_type = 'DISPATCH'`,
    [String(dispatchId)]
  );

  if (!isInventoryUnit(dispatch.qtyUnit)) {
    return;
  }

  await run(
    `INSERT INTO inventory_ledger (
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
    VALUES ($1, $2, 'DISPATCH', 'OUT', $3, $4, $5, 'DISPATCH', $6, $7)`,
    [
      dispatch.companyCode,
      dispatch.itemName,
      dispatch.qty,
      dispatch.qtyUnit,
      dispatch.date,
      String(dispatchId),
      `Dispatch ID: ${dispatchId}`,
    ]
  );
}

// --------------------------------------------------
// POST: Create Dispatch + Stock OUT
// --------------------------------------------------
export async function POST(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const body = await request.json();
    const transactionDate = normalizeTransactionDate(body.date);
    const salesOrderId = text(body.salesOrderId) || null;
    const saleSnapshotRows = salesOrderId
      ? await query({
          query: `SELECT company_code, item_name, qty_unit
                  FROM sales_orders WHERE id = $1`,
          values: [salesOrderId],
        })
      : [];
    const saleSnapshot = saleSnapshotRows[0] || null;

    const result = await transaction(async (run) => {
      const snapshotCompany = saleSnapshot
        ? validateCompany(saleSnapshot.company_code)
        : validateCompany(body.companyCode);
      const snapshotItem = saleSnapshot
        ? saleSnapshot.item_name
        : text(body.itemName);
      const snapshotUnit = saleSnapshot
        ? normalizeInventoryUnit(saleSnapshot.qty_unit)
        : normalizeInventoryUnit(body.qtyUnit);

      await lockInventoryCompanies(run, [snapshotCompany]);
      await lockInventoryBuckets(run, [{
        companyCode: snapshotCompany,
        itemName: snapshotItem,
        unit: snapshotUnit,
      }]);

      const sale = await linkedSale(run, salesOrderId);
      if (sale) {
        assertInventoryBucketSnapshot(
          {
            companyCode: saleSnapshot.company_code,
            itemName: saleSnapshot.item_name,
            unit: saleSnapshot.qty_unit,
          },
          {
            companyCode: sale.company_code,
            itemName: sale.item_name,
            unit: sale.qty_unit,
          },
          'Linked Sales Order stock bucket changed while this request was being processed. Reload and try again.'
        );
      }
      const dispatch = dispatchValues(
        { ...body, date: transactionDate },
        sale
      );

      if (isInventoryUnit(dispatch.qtyUnit)) {
        await assertInventoryPeriodsOpen(run, [{
          companyCode: dispatch.companyCode,
          transactionDate: dispatch.date,
        }]);
      }

      const inserted = await run(
        `INSERT INTO dispatch_orders (
          date,
          godown_location,
          customer_name,
          place,
          item_name,
          rate,
          gst,
          qty,
          qty_unit,
          transport_name,
          freight,
          payment_terms,
          invoice_number,
          total_amount,
          sales_order_id,
          company_code
        )
        VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16
        )
        RETURNING id`,
        dispatch.values
      );

      const dispatchId = inserted[0].id;

      await saveDispatchLedger(run, dispatchId, dispatch);

      return { id: dispatchId };
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Dispatch Order saved successfully.',
        id: result.id,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Dispatch POST error:', error);

    return NextResponse.json(
      {
        success: false,
        message: !error.code && (!error.status || error.status < 500)
          ? error.message
          : 'Failed to save Dispatch Order.',
      },
      { status: error.status || (error.code ? 500 : 400) }
    );
  }
}

// --------------------------------------------------
// PUT: Update Dispatch + same Stock OUT entry
// --------------------------------------------------
export async function PUT(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const body = await request.json();
    const transactionDate = normalizeTransactionDate(body.date);
    const id = Number(body.id);

    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json(
        { success: false, message: 'Valid dispatch ID is required.' },
        { status: 400 }
      );
    }

    const dispatchSnapshotRows = await query({
      query: `SELECT id, company_code, item_name, qty_unit, sales_order_id
              FROM dispatch_orders WHERE id = $1`,
      values: [id],
    });
    if (!dispatchSnapshotRows.length) {
      throw new Error('Dispatch record was not found.');
    }
    const dispatchSnapshot = dispatchSnapshotRows[0];
    const requestedSalesOrderId =
      text(body.salesOrderId) || dispatchSnapshot.sales_order_id || null;
    const saleSnapshotRows = requestedSalesOrderId
      ? await query({
          query: `SELECT company_code, item_name, qty_unit
                  FROM sales_orders WHERE id = $1`,
          values: [requestedSalesOrderId],
        })
      : [];
    const saleSnapshot = saleSnapshotRows[0] || null;
    const ledgerSnapshotRows = await query({
      query: `SELECT company_code, item_name, unit
              FROM inventory_ledger
              WHERE source_type = 'DISPATCH'
                AND source_id = $1
                AND transaction_type = 'DISPATCH'`,
      values: [String(id)],
    });
    const ledgerSnapshot = ledgerSnapshotRows[0] || null;

    await transaction(async (run) => {
      const targetBucket = saleSnapshot
        ? {
            companyCode: saleSnapshot.company_code,
            itemName: saleSnapshot.item_name,
            unit: saleSnapshot.qty_unit,
          }
        : {
            companyCode: body.companyCode,
            itemName: body.itemName,
            unit: body.qtyUnit,
          };
      await lockInventoryCompanies(run, [
        dispatchSnapshot.company_code,
        ledgerSnapshot?.company_code,
        targetBucket.companyCode,
      ]);
      await lockInventoryBuckets(run, [
        {
          companyCode: dispatchSnapshot.company_code,
          itemName: dispatchSnapshot.item_name,
          unit: dispatchSnapshot.qty_unit,
        },
        ...(ledgerSnapshot ? [{
          companyCode: ledgerSnapshot.company_code,
          itemName: ledgerSnapshot.item_name,
          unit: ledgerSnapshot.unit,
        }] : []),
        targetBucket,
      ]);

      const existing = await run(
        `SELECT *
         FROM dispatch_orders
         WHERE id = $1
         FOR UPDATE`,
        [id]
      );

      if (!existing.length) {
        throw new Error('Dispatch record was not found.');
      }

      const previous = existing[0];

      if (String(previous.sales_order_id || '') !== String(dispatchSnapshot.sales_order_id || '')) {
        const error = new Error(
          'Dispatch changed while this request was being processed. Reload and try again.'
        );
        error.status = 409;
        throw error;
      }
      assertInventoryBucketSnapshot(
        {
          companyCode: dispatchSnapshot.company_code,
          itemName: dispatchSnapshot.item_name,
          unit: dispatchSnapshot.qty_unit,
        },
        {
          companyCode: previous.company_code,
          itemName: previous.item_name,
          unit: previous.qty_unit,
        },
        'Dispatch changed while this request was being processed. Reload and try again.'
      );

      const salesOrderId =
        text(body.salesOrderId) ||
        previous.sales_order_id ||
        null;

      const sale = await linkedSale(run, salesOrderId, id);
      if (saleSnapshot) {
        assertInventoryBucketSnapshot(
          {
            companyCode: saleSnapshot.company_code,
            itemName: saleSnapshot.item_name,
            unit: saleSnapshot.qty_unit,
          },
          {
            companyCode: sale.company_code,
            itemName: sale.item_name,
            unit: sale.qty_unit,
          },
          'Linked Sales Order stock bucket changed while this request was being processed. Reload and try again.'
        );
      }
      const dispatch = dispatchValues(
        { ...body, date: transactionDate },
        sale
      );

      const previousLedgerRows = await run(
        `SELECT *
         FROM inventory_ledger
         WHERE source_type = 'DISPATCH'
           AND source_id = $1
           AND transaction_type = 'DISPATCH'
         FOR UPDATE`,
        [String(id)]
      );
      const previousLedger = previousLedgerRows[0] || null;
      if (Boolean(previousLedger) !== Boolean(ledgerSnapshot)) {
        const error = new Error(
          'Dispatch inventory changed while this request was being processed. Reload and try again.'
        );
        error.status = 409;
        throw error;
      }
      if (previousLedger) {
        assertInventoryBucketSnapshot(
          {
            companyCode: ledgerSnapshot.company_code,
            itemName: ledgerSnapshot.item_name,
            unit: ledgerSnapshot.unit,
          },
          {
            companyCode: previousLedger.company_code,
            itemName: previousLedger.item_name,
            unit: previousLedger.unit,
          },
          'Dispatch inventory changed while this request was being processed. Reload and try again.'
        );
      }
      const affectedPeriods = [];

      if (previousLedger && isInventoryUnit(previousLedger.unit)) {
        affectedPeriods.push({
          companyCode: previousLedger.company_code,
          transactionDate: previousLedger.transaction_date,
        });
      }

      if (isInventoryUnit(dispatch.qtyUnit)) {
        affectedPeriods.push({
          companyCode: dispatch.companyCode,
          transactionDate: dispatch.date,
        });
      }

      await assertInventoryPeriodsOpen(run, affectedPeriods);

      await run(
        `UPDATE dispatch_orders SET
          date = $1,
          godown_location = $2,
          customer_name = $3,
          place = $4,
          item_name = $5,
          rate = $6,
          gst = $7,
          qty = $8,
          qty_unit = $9,
          transport_name = $10,
          freight = $11,
          payment_terms = $12,
          invoice_number = $13,
          total_amount = $14,
          sales_order_id = $15,
          company_code = $16
        WHERE id = $17`,
        [...dispatch.values, id]
      );

      await saveDispatchLedger(run, id, dispatch);
    });

    return NextResponse.json({
      success: true,
      message: 'Dispatch Order updated successfully.',
    });
  } catch (error) {
    console.error('Dispatch PUT error:', error);

    return NextResponse.json(
      {
        success: false,
        message: !error.code && (!error.status || error.status < 500)
          ? error.message
          : 'Failed to update Dispatch Order.',
      },
      { status: error.status || (error.code ? 500 : 400) }
    );
  }
}

// --------------------------------------------------
// DELETE: Delete Dispatch + reverse Stock OUT
// --------------------------------------------------
export async function DELETE(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const id = new URL(request.url).searchParams.get('id');

    if (!id || !/^\d+$/.test(id)) {
      return NextResponse.json(
        { success: false, message: 'Valid Dispatch ID is required.' },
        { status: 400 }
      );
    }

    const snapshotRows = await query({
      query: `SELECT id, company_code, item_name, qty_unit
              FROM dispatch_orders WHERE id = $1`,
      values: [id],
    });
    if (!snapshotRows.length) {
      return NextResponse.json(
        { success: false, message: 'Dispatch record was not found.' },
        { status: 404 }
      );
    }
    const snapshot = snapshotRows[0];
    const ledgerSnapshotRows = await query({
      query: `SELECT company_code, item_name, unit
              FROM inventory_ledger
              WHERE source_type = 'DISPATCH'
                AND source_id = $1
                AND transaction_type = 'DISPATCH'`,
      values: [String(id)],
    });
    const ledgerSnapshot = ledgerSnapshotRows[0] || null;

    const deleted = await transaction(async (run) => {
      await lockInventoryCompanies(run, [
        snapshot.company_code,
        ledgerSnapshot?.company_code,
      ]);
      await lockInventoryBuckets(run, [
        {
          companyCode: snapshot.company_code,
          itemName: snapshot.item_name,
          unit: snapshot.qty_unit,
        },
        ...(ledgerSnapshot ? [{
          companyCode: ledgerSnapshot.company_code,
          itemName: ledgerSnapshot.item_name,
          unit: ledgerSnapshot.unit,
        }] : []),
      ]);

      const existing = await run(
        `SELECT *
         FROM dispatch_orders
         WHERE id = $1
         FOR UPDATE`,
        [id]
      );

      if (!existing.length) {
        return false;
      }

      assertInventoryBucketSnapshot(
        {
          companyCode: snapshot.company_code,
          itemName: snapshot.item_name,
          unit: snapshot.qty_unit,
        },
        {
          companyCode: existing[0].company_code,
          itemName: existing[0].item_name,
          unit: existing[0].qty_unit,
        },
        'Dispatch changed while this request was being processed. Reload and try again.'
      );

      const ledgerRows = await run(
        `SELECT *
         FROM inventory_ledger
         WHERE source_type = 'DISPATCH'
           AND source_id = $1
           AND transaction_type = 'DISPATCH'
         FOR UPDATE`,
        [String(id)]
      );
      const ledger = ledgerRows[0] || null;

      if (Boolean(ledger) !== Boolean(ledgerSnapshot)) {
        const error = new Error(
          'Dispatch inventory changed while this request was being processed. Reload and try again.'
        );
        error.status = 409;
        throw error;
      }
      if (ledger) {
        assertInventoryBucketSnapshot(
          {
            companyCode: ledgerSnapshot.company_code,
            itemName: ledgerSnapshot.item_name,
            unit: ledgerSnapshot.unit,
          },
          {
            companyCode: ledger.company_code,
            itemName: ledger.item_name,
            unit: ledger.unit,
          },
          'Dispatch inventory changed while this request was being processed. Reload and try again.'
        );
      }

      if (ledger && isInventoryUnit(ledger.unit)) {
        await assertInventoryPeriodsOpen(run, [{
          companyCode: ledger.company_code,
          transactionDate: ledger.transaction_date,
        }]);
      }

      await run(
        `DELETE FROM inventory_ledger
         WHERE source_type = 'DISPATCH'
           AND source_id = $1
           AND transaction_type = 'DISPATCH'`,
        [String(id)]
      );

      await run(
        `DELETE FROM dispatch_orders
         WHERE id = $1`,
        [id]
      );

      return true;
    });

    if (!deleted) {
      return NextResponse.json(
        { success: false, message: 'Dispatch record was not found.' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Dispatch Order deleted and Stock OUT reversed successfully.',
    });
  } catch (error) {
    console.error('Dispatch DELETE error:', error);

    return NextResponse.json(
      {
        success: false,
        message: error.code
          ? 'Failed to delete Dispatch Order.'
          : error.message,
      },
      { status: error.status || 500 }
    );
  }
}
