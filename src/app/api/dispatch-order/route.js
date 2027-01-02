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
import { executeIdempotently } from '@/lib/idempotency.mjs';
import { resolveActiveProductIdentity, resolveActiveProductName } from '@/lib/product-master-resolution.mjs';

const VALID_COMPANIES = ['SCC', 'SCP', 'NAG', 'NAB'];
const NON_INVENTORY_UNITS = ['CAN', 'CARBO'];

function text(value) {
  return String(value ?? '').trim();
}

function formatDate(value) {
  if (!value) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
    return String(value);
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return null;

  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function normalizeTransactionDate(value) {
  return normalizeInventoryDate(
    value,
    'Please provide a valid transaction date in YYYY-MM-DD format.'
  );
}

function validateCompany(companyCode) {
  const code = text(companyCode).toUpperCase();

  if (!VALID_COMPANIES.includes(code)) {
    const error = new Error(
      'Please select a valid company for this Dispatch.'
    );
    error.status = 400;
    throw error;
  }

  return code;
}

function normalizeDispatchUnit(value) {
  const unit = text(value).toUpperCase();

  if (INVENTORY_UNITS.includes(unit)) {
    return normalizeInventoryUnit(unit);
  }

  if (NON_INVENTORY_UNITS.includes(unit)) {
    return unit;
  }

  const error = new Error(
    'Dispatch unit must be L, KG, MT, BAG, CAN or CARBO.'
  );
  error.status = 400;
  throw error;
}

function isInventoryUnit(unit) {
  return INVENTORY_UNITS.includes(text(unit).toUpperCase());
}

function validateNumbers(body) {
  const qty = Number(body.qty);
  const rate = Number(body.rate);
  const gst = Number(body.gst ?? 0);
  const freight = Number(body.freight ?? 0);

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

function getProductIdentity(product) {
  return {
    productId: product.productId || null,
    canonicalName: product.canonicalName,
  };
}

function makeDispatchBucket(row) {
  return {
    companyCode: row.company_code,
    productId: row.product_id || null,
    itemName: row.item_name,
    unit: row.qty_unit,
  };
}

function makeLedgerBucket(row) {
  return {
    companyCode: row.company_code,
    productId: row.product_id || null,
    itemName: row.item_name,
    unit: row.unit,
  };
}

function mapOrder(row) {
  return {
    id: row.id,
    companyCode: row.company_code || '',
    productId: row.product_id || null,
    salesOrderId: row.sales_order_id || '',
    salesOrderNumber: row.sales_order_number || '',
    date: formatDate(row.date),
    godownLocation: row.godown_location || '',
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
    formFilledBy: row.form_filled_by || '',
    createdAt: row.created_at,
  };
}

// --------------------------------------------------
// GET: Fetch Dispatch Orders
// --------------------------------------------------
export async function GET(request) {
  try {
    const { user, error } = await requireAuth();
    if (error) return error;

    const { searchParams } = new URL(request.url);
    const paginationInput = parseDispatchOrderPagination(searchParams);

    if (paginationInput.error) {
      return NextResponse.json(
        {
          success: false,
          message: paginationInput.error,
        },
        { status: 400 }
      );
    }

    const countRows = await query({
      query: `
        SELECT COUNT(*) AS total_records
        FROM dispatch_orders
      `,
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
        LEFT JOIN sales_orders s
          ON s.id = d.sales_order_id
        ORDER BY
          d.created_at DESC NULLS LAST,
          d.id DESC
        LIMIT $1 OFFSET $2
      `,
      values: [pagination.pageSize, offset],
    });

    return NextResponse.json({
      success: true,
      orders: results.map(mapOrder),
      pagination,
      currentUserName: user.name,
    });
  } catch (error) {
    console.error('Dispatch GET error:', error);

    return NextResponse.json(
      {
        success: false,
        message: 'Failed to fetch Dispatch Orders.',
      },
      { status: 500 }
    );
  }
}

// --------------------------------------------------
// Linked Sales Order
// --------------------------------------------------
async function linkedSale(run, salesOrderId, dispatchId = null) {
  if (!salesOrderId) return null;

  const sales = await run(
    `
      SELECT *
      FROM sales_orders
      WHERE id = $1
      FOR UPDATE
    `,
    [salesOrderId]
  );

  if (!sales.length) {
    const error = new Error(
      'Linked Sales Order was not found.'
    );
    error.status = 404;
    throw error;
  }

  const totals = await run(
    `
      SELECT COALESCE(SUM(qty), 0) AS dispatched_qty
      FROM dispatch_orders
      WHERE sales_order_id = $1
        AND ($2::bigint IS NULL OR id <> $2::bigint)
    `,
    [salesOrderId, dispatchId]
  );

  return {
    ...sales[0],
    dispatchedQty: Number(totals[0]?.dispatched_qty) || 0,
  };
}

// --------------------------------------------------
// Build Dispatch Values
// --------------------------------------------------
function dispatchValues(body, sale, standaloneProduct = null, formFilledBy = '') {
  const numbers = validateNumbers(body);

  if (
    !text(body.customerName) ||
    !text(body.itemName) ||
    !text(body.transportName)
  ) {
    throw new Error(
      'Customer, item and transport are required.'
    );
  }

  // Location optional hai: khali hone par empty string save hogi.

  const requestedUnit = normalizeDispatchUnit(body.qtyUnit);

  let itemName;
  let productId;
  let qtyUnit;
  let companyCode;
  let customerName;
  let place;
  let rate;

  if (sale) {
    const remaining =
      Number(sale.qty) - Number(sale.dispatchedQty || 0);

    if (numbers.qty > remaining) {
      throw new Error(
        `Only ${Math.max(remaining, 0)} ${sale.qty_unit} is remaining in Sales Order ${sale.order_number}.`
      );
    }

    qtyUnit = normalizeDispatchUnit(sale.qty_unit);

    if (requestedUnit !== qtyUnit) {
      throw new Error(
        'Dispatch unit must match the linked Sales Order unit.'
      );
    }

    companyCode = validateCompany(sale.company_code);
    itemName = sale.item_name;
    productId = sale.product_id || null;
    customerName = sale.customer_name;
    place = sale.place;
    rate = Number(sale.rate);
  } else {
    if (!standaloneProduct) {
      throw new Error('Product identity is required for Dispatch.');
    }

    companyCode = validateCompany(body.companyCode);
    itemName = standaloneProduct.canonicalName;
    productId = standaloneProduct.productId || null;
    qtyUnit = requestedUnit;
    customerName = text(body.customerName);
    place = text(body.place);
    rate = numbers.rate;
  }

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
    productId,
    itemName,
    qty: numbers.qty,
    qtyUnit,
    date: body.date,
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
      productId,
      formFilledBy,
    ],
  };
}

// --------------------------------------------------
// Save Dispatch Stock OUT Ledger
// --------------------------------------------------
async function saveDispatchLedger(run, dispatchId, dispatch) {
  await run(
    `
      DELETE FROM inventory_ledger
      WHERE source_type = 'DISPATCH'
        AND source_id = $1
        AND transaction_type = 'DISPATCH'
    `,
    [String(dispatchId)]
  );

  // CAN / CARBO and other non-inventory units
  // do not create Inventory Ledger entries.
  if (!isInventoryUnit(dispatch.qtyUnit)) {
    return;
  }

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
        $1,
        $2,
        $3,
        'DISPATCH',
        'OUT',
        $4,
        $5,
        $6,
        'DISPATCH',
        $7,
        $8
      )
    `,
    [
      dispatch.companyCode,
      dispatch.productId,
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
    const { user, error } = await requireAuth();
    if (error) return error;

    const body = await request.json();

    const headerKey = request.headers.get('Idempotency-Key');
    const requestId = headerKey?.trim().toLowerCase() || null;

    if (
      requestId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        requestId
      )
    ) {
      return NextResponse.json(
        {
          success: false,
          message: 'Idempotency-Key must be a valid UUID.',
        },
        { status: 400 }
      );
    }

    const result = await transaction(async (run) => {
      const createDispatch = async () => {
        const transactionDate = normalizeTransactionDate(body.date);
        const salesOrderId = text(body.salesOrderId) || null;

        let saleSnapshot = null;
        let standaloneProduct = null;

        if (salesOrderId) {
          const rows = await run(
            `
              SELECT
                id,
                company_code,
                product_id,
                item_name,
                qty_unit
              FROM sales_orders
              WHERE id = $1
            `,
            [salesOrderId]
          );

          saleSnapshot = rows[0] || null;

          if (!saleSnapshot) {
            const error = new Error(
              'Linked Sales Order was not found.'
            );
            error.status = 404;
            throw error;
          }
        } else {
          standaloneProduct = getProductIdentity(
            await resolveActiveProductIdentity(
              run,
              text(body.itemName),
              body.productId
            )
          );
        }

        const snapshotCompany = saleSnapshot
          ? validateCompany(saleSnapshot.company_code)
          : validateCompany(body.companyCode);

        const snapshotBucket = saleSnapshot
          ? {
              companyCode: snapshotCompany,
              productId: saleSnapshot.product_id || null,
              itemName: saleSnapshot.item_name,
              unit: saleSnapshot.qty_unit,
            }
          : {
              companyCode: snapshotCompany,
              productId: standaloneProduct.productId,
              itemName: standaloneProduct.canonicalName,
              unit: body.qtyUnit,
            };

        // Lock order: company -> bucket -> source row.
        await lockInventoryCompanies(run, [snapshotCompany]);

        await lockInventoryBuckets(run, [snapshotBucket]);

        const sale = await linkedSale(run, salesOrderId);

        if (saleSnapshot && sale) {
          assertInventoryBucketSnapshot(
            {
              companyCode: saleSnapshot.company_code,
              productId: saleSnapshot.product_id || null,
              itemName: saleSnapshot.item_name,
              unit: saleSnapshot.qty_unit,
            },
            {
              companyCode: sale.company_code,
              productId: sale.product_id || null,
              itemName: sale.item_name,
              unit: sale.qty_unit,
            },
            'Linked Sales Order stock bucket changed while this request was being processed. Reload and try again.'
          );
        }

        const dispatch = dispatchValues(
          {
            ...body,
            date: transactionDate,
          },
          sale,
          standaloneProduct,
          user.name
        );

        if (isInventoryUnit(dispatch.qtyUnit)) {
          await assertInventoryPeriodsOpen(run, [
            {
              companyCode: dispatch.companyCode,
              transactionDate: dispatch.date,
            },
          ]);
        }

        const inserted = await run(
          `
            INSERT INTO dispatch_orders (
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
              company_code,
              product_id,
              form_filled_by
            )
            VALUES (
              $1, $2, $3, $4, $5, $6, $7,
              $8, $9, $10, $11, $12, $13, $14,
              $15, $16, $17, $18
            )
            RETURNING id
          `,
          dispatch.values
        );

        const dispatchId = inserted[0].id;

        await saveDispatchLedger(
          run,
          dispatchId,
          dispatch
        );

        return {
          status: 201,
          body: {
            success: true,
            message: 'Dispatch Order saved successfully.',
            id: dispatchId,
            companyCode: dispatch.companyCode,
            productId: dispatch.productId,
          },
        };
      };

      if (!requestId) {
        return createDispatch();
      }

      return executeIdempotently(run, {
        operationScope: 'dispatch-order:create:v1',
        requestId,
        payload: body,
      }, createDispatch);
    });

    return NextResponse.json(result.body, {
      status: result.status,
      ...(result.replayed
        ? { headers: { 'Idempotency-Replayed': 'true' } }
        : {}),
    });
  } catch (error) {
    console.error('Dispatch POST error:', error);

    return NextResponse.json(
      {
        success: false,
        message:
          error.status && error.status < 500
            ? error.message
            : error.code
              ? 'Failed to save Dispatch Order.'
              : error.message || 'Failed to save Dispatch Order.',
      },
      {
        status: error.status || (error.code ? 500 : 400),
      }
    );
  }
}

// --------------------------------------------------
// PUT: Update Dispatch + Stock OUT
// --------------------------------------------------
export async function PUT(request) {
  try {
    const { user, error } = await requireAuth();
    if (error) return error;

    const body = await request.json();
    const transactionDate = normalizeTransactionDate(body.date);
    const id = Number(body.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return NextResponse.json(
        {
          success: false,
          message: 'Valid dispatch ID is required.',
        },
        { status: 400 }
      );
    }

    const dispatchSnapshotRows = await query({
      query: `
        SELECT
          id,
          company_code,
          product_id,
          item_name,
          qty_unit,
          sales_order_id
        FROM dispatch_orders
        WHERE id = $1
      `,
      values: [id],
    });

    if (!dispatchSnapshotRows.length) {
      return NextResponse.json(
        {
          success: false,
          message: 'Dispatch record was not found.',
        },
        { status: 404 }
      );
    }

    const dispatchSnapshot = dispatchSnapshotRows[0];

    const requestedSalesOrderId =
      text(body.salesOrderId) ||
      dispatchSnapshot.sales_order_id ||
      null;

    const saleSnapshotRows = requestedSalesOrderId
      ? await query({
          query: `
            SELECT
              id,
              company_code,
              product_id,
              item_name,
              qty_unit
            FROM sales_orders
            WHERE id = $1
          `,
          values: [requestedSalesOrderId],
        })
      : [];

    const saleSnapshot = saleSnapshotRows[0] || null;

    if (requestedSalesOrderId && !saleSnapshot) {
      return NextResponse.json(
        {
          success: false,
          message: 'Linked Sales Order was not found.',
        },
        { status: 404 }
      );
    }

    const ledgerSnapshotRows = await query({
      query: `
        SELECT
          company_code,
          product_id,
          item_name,
          unit,
          transaction_date
        FROM inventory_ledger
        WHERE source_type = 'DISPATCH'
          AND source_id = $1
          AND transaction_type = 'DISPATCH'
      `,
      values: [String(id)],
    });

    const ledgerSnapshot = ledgerSnapshotRows[0] || null;

    await transaction(async (run) => {
      let standaloneProduct = null;

      if (!saleSnapshot) {
        const requestedItem = String(body.itemName ?? '');

        // Preserve the existing identity when the item snapshot
        // has not changed. Do not auto-map legacy NULL product IDs.
        if (requestedItem === dispatchSnapshot.item_name) {
          standaloneProduct = {
            productId: dispatchSnapshot.product_id || null,
            canonicalName: dispatchSnapshot.item_name,
          };
        } else {
          standaloneProduct = getProductIdentity(
            await resolveActiveProductName(run, requestedItem)
          );
        }
      }

      const targetBucket = saleSnapshot
        ? {
            companyCode: saleSnapshot.company_code,
            productId: saleSnapshot.product_id || null,
            itemName: saleSnapshot.item_name,
            unit: saleSnapshot.qty_unit,
          }
        : {
            companyCode: validateCompany(body.companyCode),
            productId: standaloneProduct.productId,
            itemName: standaloneProduct.canonicalName,
            unit: body.qtyUnit,
          };

      const companies = [
        dispatchSnapshot.company_code,
        ledgerSnapshot?.company_code,
        targetBucket.companyCode,
      ];

      if (saleSnapshot) {
        companies.push(saleSnapshot.company_code);
      }

      await lockInventoryCompanies(run, companies);

      const buckets = [
        makeDispatchBucket(dispatchSnapshot),
        ...(ledgerSnapshot
          ? [makeLedgerBucket(ledgerSnapshot)]
          : []),
        targetBucket,
      ];

      if (saleSnapshot) {
        buckets.push({
          companyCode: saleSnapshot.company_code,
          productId: saleSnapshot.product_id || null,
          itemName: saleSnapshot.item_name,
          unit: saleSnapshot.qty_unit,
        });
      }

      await lockInventoryBuckets(run, buckets);

      // Re-read dispatch after acquiring company and bucket locks.
      const existingRows = await run(
        `
          SELECT *
          FROM dispatch_orders
          WHERE id = $1
          FOR UPDATE
        `,
        [id]
      );

      if (!existingRows.length) {
        const error = new Error(
          'Dispatch record was not found.'
        );
        error.status = 404;
        throw error;
      }

      const previous = existingRows[0];

      assertInventoryBucketSnapshot(
        makeDispatchBucket(dispatchSnapshot),
        makeDispatchBucket(previous),
        'Dispatch stock identity changed while this request was being processed. Reload and try again.'
      );

      if (
        String(previous.sales_order_id || '') !==
        String(dispatchSnapshot.sales_order_id || '')
      ) {
        const error = new Error(
          'Dispatch Sales Order link changed while this request was being processed. Reload and try again.'
        );
        error.status = 409;
        throw error;
      }

      const salesOrderId = requestedSalesOrderId;

      const sale = await linkedSale(run, salesOrderId, id);

      if (saleSnapshot && sale) {
        assertInventoryBucketSnapshot(
          {
            companyCode: saleSnapshot.company_code,
            productId: saleSnapshot.product_id || null,
            itemName: saleSnapshot.item_name,
            unit: saleSnapshot.qty_unit,
          },
          {
            companyCode: sale.company_code,
            productId: sale.product_id || null,
            itemName: sale.item_name,
            unit: sale.qty_unit,
          },
          'Linked Sales Order stock bucket changed while this request was being processed. Reload and try again.'
        );
      }

      const dispatch = dispatchValues(
        {
          ...body,
          date: transactionDate,
        },
        sale,
        standaloneProduct,
        user.name
      );

      const previousLedgerRows = await run(
        `
          SELECT *
          FROM inventory_ledger
          WHERE source_type = 'DISPATCH'
            AND source_id = $1
            AND transaction_type = 'DISPATCH'
          FOR UPDATE
        `,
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
          makeLedgerBucket(ledgerSnapshot),
          makeLedgerBucket(previousLedger),
          'Dispatch inventory bucket changed while this request was being processed. Reload and try again.'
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

      await assertInventoryPeriodsOpen(
        run,
        affectedPeriods
      );

      await run(
        `
          UPDATE dispatch_orders
          SET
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
            company_code = $16,
            product_id = $17,
            form_filled_by = $18
          WHERE id = $19
        `,
        [...dispatch.values, id]
      );

      await saveDispatchLedger(
        run,
        id,
        dispatch
      );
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
        message:
          error.status && error.status < 500
            ? error.message
            : error.code
              ? 'Failed to update Dispatch Order.'
              : error.message || 'Failed to update Dispatch Order.',
      },
      {
        status: error.status || (error.code ? 500 : 400),
      }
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
        {
          success: false,
          message: 'Valid Dispatch ID is required.',
        },
        { status: 400 }
      );
    }

    const snapshotRows = await query({
      query: `
        SELECT
          id,
          company_code,
          product_id,
          item_name,
          qty_unit
        FROM dispatch_orders
        WHERE id = $1
      `,
      values: [id],
    });

    if (!snapshotRows.length) {
      return NextResponse.json(
        {
          success: false,
          message: 'Dispatch record was not found.',
        },
        { status: 404 }
      );
    }

    const snapshot = snapshotRows[0];

    const ledgerSnapshotRows = await query({
      query: `
        SELECT
          company_code,
          product_id,
          item_name,
          unit,
          transaction_date
        FROM inventory_ledger
        WHERE source_type = 'DISPATCH'
          AND source_id = $1
          AND transaction_type = 'DISPATCH'
      `,
      values: [String(id)],
    });

    const ledgerSnapshot = ledgerSnapshotRows[0] || null;

    const deleted = await transaction(async (run) => {
      await lockInventoryCompanies(run, [
        snapshot.company_code,
        ledgerSnapshot?.company_code,
      ]);

      const buckets = [
        makeDispatchBucket(snapshot),
      ];

      if (ledgerSnapshot) {
        buckets.push(makeLedgerBucket(ledgerSnapshot));
      }

      await lockInventoryBuckets(run, buckets);

      const existingRows = await run(
        `
          SELECT *
          FROM dispatch_orders
          WHERE id = $1
          FOR UPDATE
        `,
        [id]
      );

      if (!existingRows.length) {
        return false;
      }

      const current = existingRows[0];

      assertInventoryBucketSnapshot(
        makeDispatchBucket(snapshot),
        makeDispatchBucket(current),
        'Dispatch stock identity changed while this request was being processed. Reload and try again.'
      );

      const ledgerRows = await run(
        `
          SELECT *
          FROM inventory_ledger
          WHERE source_type = 'DISPATCH'
            AND source_id = $1
            AND transaction_type = 'DISPATCH'
          FOR UPDATE
        `,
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
          makeLedgerBucket(ledgerSnapshot),
          makeLedgerBucket(ledger),
          'Dispatch inventory bucket changed while this request was being processed. Reload and try again.'
        );
      }

      if (ledger && isInventoryUnit(ledger.unit)) {
        await assertInventoryPeriodsOpen(run, [
          {
            companyCode: ledger.company_code,
            transactionDate: ledger.transaction_date,
          },
        ]);
      }

      await run(
        `
          DELETE FROM inventory_ledger
          WHERE source_type = 'DISPATCH'
            AND source_id = $1
            AND transaction_type = 'DISPATCH'
        `,
        [String(id)]
      );

      await run(
        `
          DELETE FROM dispatch_orders
          WHERE id = $1
        `,
        [id]
      );

      return true;
    });

    if (!deleted) {
      return NextResponse.json(
        {
          success: false,
          message: 'Dispatch record was not found.',
        },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message:
        'Dispatch Order deleted and Stock OUT reversed successfully.',
    });
  } catch (error) {
    console.error('Dispatch DELETE error:', error);

    return NextResponse.json(
      {
        success: false,
        message:
          error.status && error.status < 500
            ? error.message
            : error.code
              ? 'Failed to delete Dispatch Order.'
              : error.message || 'Failed to delete Dispatch Order.',
      },
      {
        status: error.status || (error.code ? 500 : 400),
      }
    );
  }
}