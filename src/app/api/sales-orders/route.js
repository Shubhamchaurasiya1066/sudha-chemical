
import { query, transaction } from '@/lib/db';
import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/requireAuth';
import { resolveActiveProductIdentity, resolveActiveProductName } from '@/lib/product-master-resolution.mjs';
import {
  normalizeInventoryUnit,
  normalizeInventoryDate,
  remainingReservationQty,
} from '@/lib/inventory-validation.mjs';
import {
  parseSalesOrderPagination,
  salesOrderPaginationMetadata,
  salesOrderSearchPattern,
} from '@/lib/sales-order-pagination.mjs';
import {
  lockInventoryCompanies,
  lockInventoryBuckets,
  assertInventoryPeriodsOpen,
  assertInventoryBucketSnapshot,
} from '@/lib/inventory-period-lock.js';

const COMPANIES = {
  SCC: 'SUDHA CHEMICAL COMPANY',
  SCP: 'SUDHA CORE CHEMICAL PRIVATE LIMITED',
  NAG: 'M/S NIRMAL AGENCIES (GWALIOR)',
  NAB: 'M/S NIRMAL AGENCIES (BILASPUR)',
};

const COMPANY_NAME_MAP = {
  'SUDHA CHEMICAL COMPANY': 'SCC',
  'SUDHA CORE CHEMICAL PVT. LTD.': 'SCP',
  'SUDHA CORE CHEMICAL PRIVATE LIMITED': 'SCP',
  'NIRMAL AGENCIES GWALIOR': 'NAG',
  'M/S NIRMAL AGENCIES (GWALIOR)': 'NAG',
  'NIRMAL AGENCIES BILASPUR': 'NAB',
  'M/S NIRMAL AGENCIES (BILASPUR)': 'NAB',
};

function getCompanyCode(companyName) {
  if (!companyName) return null;

  const normalized = String(companyName)
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');

  return COMPANY_NAME_MAP[normalized] || null;
}

function getCompanyName(companyCode, fallback = '') {
  return COMPANIES[companyCode] || fallback;
}

function validNumber(value, minimum = 0) {
  const number = Number(value);
  return Number.isFinite(number) && number >= minimum;
}

function makeBucket(row) {
  return {
    companyCode: row.company_code,
    productId: row.product_id || null,
    itemName: row.item_name,
    unit: row.qty_unit,
  };
}

function makePeriod(row) {
  return {
    companyCode: row.company_code,
    transactionDate: row.order_date,
  };
}

function validateOrderDate(value) {
  return normalizeInventoryDate(
    value,
    'Please enter a valid order date in YYYY-MM-DD format.'
  );
}

function getProductIdentity(product) {
  return {
    productId: product.productId || null,
    canonicalName: product.canonicalName,
  };
}

// --------------------------------------------------
// GET: Fetch Sales Orders
// --------------------------------------------------
export async function GET(request) {
  try {
    const { user, error } = await requireAuth();
    if (error) return error;

    const { searchParams } = new URL(request.url);
    const paginationInput = parseSalesOrderPagination(searchParams);

    if (paginationInput.error) {
      return NextResponse.json(
        { error: paginationInput.error },
        { status: 400 }
      );
    }

    if (searchParams.get('options') === '1') {
      const rows = await query({
        query: `
          SELECT DISTINCT manufacturer_name, place
          FROM sales_orders
          WHERE manufacturer_name IS NOT NULL
             OR place IS NOT NULL
          ORDER BY manufacturer_name, place
        `,
      });

      return NextResponse.json({
        orders: [],
        options: {
          manufacturers: [
            ...new Set(
              rows.map((row) => row.manufacturer_name).filter(Boolean)
            ),
          ],
          destinationsByManufacturer: rows.reduce((options, row) => {
            if (!row.manufacturer_name || !row.place) return options;

            options[row.manufacturer_name] ||= [];

            if (!options[row.manufacturer_name].includes(row.place)) {
              options[row.manufacturer_name].push(row.place);
            }

            return options;
          }, {}),
        },
        pagination: salesOrderPaginationMetadata(
          0,
          1,
          paginationInput.pageSize
        ),
      });
    }

    if (searchParams.get('dispatchOptions') === '1') {
      const rows = await query({
        query: `
          SELECT
            s.id,
            s.order_number,
            s.company_code,
            s.product_id,
            s.item_name,
            s.customer_name,
            s.qty,
            s.qty_unit,
            COALESCE(d.dispatched_qty, 0) AS dispatched_qty
          FROM sales_orders s
          LEFT JOIN (
            SELECT sales_order_id, SUM(qty) AS dispatched_qty
            FROM dispatch_orders
            WHERE sales_order_id IS NOT NULL
            GROUP BY sales_order_id
          ) d ON d.sales_order_id = s.id
          WHERE COALESCE(s.qty, 0) -
                COALESCE(d.dispatched_qty, 0) > 0
          ORDER BY s.created_at DESC NULLS LAST, s.id DESC
        `,
      });

      return NextResponse.json({
        orders: rows.map((row) => ({
          id: row.id,
          orderNumber: row.order_number,
          companyCode: row.company_code,
          productId: row.product_id || null,
          itemName: row.item_name,
          customerName: row.customer_name,
          qtyUnit: row.qty_unit,
          remainingQty: remainingReservationQty(
            row.qty,
            row.dispatched_qty
          ),
        })),
      });
    }

    const filters = [];
    const values = [];

    const addFilter = (sql, value) => {
      values.push(value);
      filters.push(sql.replace('?', `$${values.length}`));
    };

    const orderId = searchParams.get('id');
    const companyCode = searchParams.get('companyCode');
    const status = searchParams.get('status');
    const dateFrom = searchParams.get('dateFrom');
    const dateTo = searchParams.get('dateTo');
    const search = (searchParams.get('search') || '').trim();

    if (orderId) addFilter('s.id = ?', orderId);
    if (companyCode) addFilter('s.company_code = ?', companyCode);
    if (status) addFilter('s.status = ?', status);
    if (dateFrom) addFilter('s.order_date >= ?::date', dateFrom);
    if (dateTo) addFilter('s.order_date <= ?::date', dateTo);

    if (search) {
      values.push(salesOrderSearchPattern(search));
      const parameter = `$${values.length}`;

      filters.push(`
        concat_ws(
          ' ',
          s.order_number,
          s.order_date::text,
          s.company_name,
          s.manufacturer_name,
          s.customer_name,
          s.customer_number,
          s.customer_email,
          s.purchase_number,
          s.shipping_address,
          s.item_name,
          s.place,
          s.broker_name,
          s.other_person_name,
          s.filled_by,
          s.qty::text,
          s.qty_unit
        ) ILIKE ${parameter} ESCAPE '\\'
      `);
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

    const countRows = await query({
      query: `
        SELECT COUNT(*) AS total_records
        FROM sales_orders s
        ${where}
      `,
      values,
    });

    const pagination = salesOrderPaginationMetadata(
      countRows[0]?.total_records,
      paginationInput.page,
      paginationInput.pageSize
    );

    const offset = (pagination.page - 1) * pagination.pageSize;

    const results = await query({
      query: `
        SELECT
          s.*,
          COALESCE(d.dispatched_qty, 0) AS dispatched_qty,
          COALESCE(d.dispatch_count, 0) AS dispatch_count
        FROM sales_orders s
        LEFT JOIN (
          SELECT
            sales_order_id,
            SUM(qty) AS dispatched_qty,
            COUNT(*) AS dispatch_count
          FROM dispatch_orders
          WHERE sales_order_id IS NOT NULL
          GROUP BY sales_order_id
        ) d ON d.sales_order_id = s.id
        ${where}
        ORDER BY s.created_at DESC NULLS LAST, s.id DESC
        LIMIT $${values.length + 1}
        OFFSET $${values.length + 2}
      `,
      values: [...values, pagination.pageSize, offset],
    });

    const orders = results.map((row) => {
      const orderedQty = Number(row.qty) || 0;
      const dispatchedQty = Number(row.dispatched_qty) || 0;

      const remainingQty = remainingReservationQty(
        orderedQty,
        dispatchedQty
      );

      return {
        id: row.id,
        orderNumber: row.order_number,
        companyCode: row.company_code,
        companyName: getCompanyName(row.company_code, row.company_name),
        productId: row.product_id || null,
        manufacturerName: row.manufacturer_name,
        place: row.place,
        customerName: row.customer_name,
        customerAddress: row.customer_address,
        customerNumber: row.customer_number,
        emailId: row.customer_email,
        purchaseNumber: row.purchase_number || '',
        shippingAddress: row.shipping_address || '',
        itemName: row.item_name,
        qty: orderedQty,
        qtyUnit: row.qty_unit,
        rate: row.rate,
        freight: row.freight,
        exFor: row.ex_for,
        paymentTerms: row.payment_terms,
        gstExtra: Boolean(row.gst_extra),
        gstDetails: row.gst_details || (row.gst_extra ? 'GST Extra' : ''),
        otherPersonName: row.other_person_name,
        brokerName: row.broker_name,
        brokerContactNumber: row.broker_contact,
        brokerEmailId: row.broker_email,
        filledBy: row.filled_by,
        status: row.status,
        orderDate: row.order_date,
        dispatchedQty,
        remainingQty,
        dispatchCount: Number(row.dispatch_count) || 0,
        dispatchStatus:
          dispatchedQty <= 0
            ? 'Pending'
            : remainingQty > 0
              ? 'Partially Dispatched'
              : 'Fully Dispatched',
      };
    });

    return NextResponse.json({ orders, pagination }, { status: 200, headers: { 'X-Current-User-Name': user.name } });
  } catch (error) {
    console.error('Sales Orders GET Error:', error);

    return NextResponse.json(
      { error: 'Failed to fetch Sales Orders.' },
      { status: 500 }
    );
  }
}

// --------------------------------------------------
// POST: Create Sales Order
// --------------------------------------------------
export async function POST(request) {
  try {
    const { user, error } = await requireAuth();
    if (error) return error;

    const body = await request.json();

    const {
      id,
      orderNumber,
      companyName,
      manufacturerName,
      place,
      customerName,
      customerAddress,
      customerNumber,
      emailId,
      purchaseNumber,
      shippingAddress,
      itemName,
      productId,
      qty,
      qtyUnit,
      rate,
      freight,
      exFor,
      paymentTerms,
      gstExtra,
      gstDetails,
      otherPersonName,
      brokerName,
      brokerContactNumber,
      brokerEmailId,
      filledBy,
      orderDate,
    } = body;

    const companyCode = getCompanyCode(companyName);

    if (!id) {
      return NextResponse.json(
        { error: 'Sales Order ID is required.' },
        { status: 400 }
      );
    }

    if (!orderNumber) {
      return NextResponse.json(
        { error: 'Order Number is required.' },
        { status: 400 }
      );
    }

    if (!companyCode) {
      return NextResponse.json(
        { error: 'Please select a valid company.' },
        { status: 400 }
      );
    }

    const normalizedDate = validateOrderDate(orderDate);

    if (!itemName || !String(itemName).trim()) {
      return NextResponse.json(
        { error: 'Item Name is required.' },
        { status: 400 }
      );
    }

    if (!validNumber(qty, 0.000001)) {
      return NextResponse.json(
        { error: 'Quantity must be greater than zero.' },
        { status: 400 }
      );
    }

    if (!validNumber(rate, 0)) {
      return NextResponse.json(
        { error: 'Please enter a valid rate.' },
        { status: 400 }
      );
    }

    if (!validNumber(freight ?? 0, 0)) {
      return NextResponse.json(
        { error: 'Please enter a valid freight amount.' },
        { status: 400 }
      );
    }

    const unit = normalizeInventoryUnit(qtyUnit);

    const result = await transaction(async (run) => {
      const product = getProductIdentity(
        await resolveActiveProductIdentity(run, itemName, productId)
      );

      const bucket = {
        companyCode,
        productId: product.productId,
        itemName: product.canonicalName,
        unit,
      };

      await lockInventoryCompanies(run, [companyCode]);
      await lockInventoryBuckets(run, [bucket]);

      await assertInventoryPeriodsOpen(run, [{
        companyCode,
        transactionDate: normalizedDate,
      }]);

      await run(
        `
          INSERT INTO sales_orders (
            id, order_number, company_code, company_name,
            manufacturer_name, place, customer_name,
            customer_address, customer_number, customer_email,
            purchase_number, shipping_address, item_name, product_id,
            qty, qty_unit, rate, freight, ex_for, payment_terms,
            gst_extra, gst_details, other_person_name, broker_name,
            broker_contact, broker_email, filled_by, order_date, status
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7,
            $8, $9, $10, $11, $12, $13, $14,
            $15, $16, $17, $18, $19, $20,
            $21, $22, $23, $24, $25, $26, $27, $28, $29
          )
        `,
        [
          id,
          orderNumber,
          companyCode,
          getCompanyName(companyCode),
          manufacturerName || null,
          place || null,
          customerName || null,
          customerAddress || null,
          customerNumber || null,
          emailId || null,
          purchaseNumber || null,
          shippingAddress || null,
          product.canonicalName,
          product.productId,
          Number(qty),
          unit,
          Number(rate),
          Number(freight || 0),
          exFor || null,
          paymentTerms || null,
          Boolean(gstExtra || String(gstDetails ?? '').trim()),
          String(gstDetails ?? '').trim() || null,
          otherPersonName || null,
          brokerName || null,
          brokerContactNumber || null,
          brokerEmailId || null,
          user.name,
          normalizedDate,
          'Pending',
        ]
      );

      return product;
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Sales Order saved successfully.',
        companyCode,
        productId: result.productId,
        itemName: result.canonicalName,
        status: 'Pending',
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Sales Orders POST Error:', error);

    return NextResponse.json(
      {
        error: error.status && error.status < 500
          ? error.message
          : 'Failed to save Sales Order.',
      },
      { status: error.status || 500 }
    );
  }
}

// --------------------------------------------------
// PUT: Update Sales Order
// --------------------------------------------------
export async function PUT(request) {
  try {
    const { user, error } = await requireAuth();
    if (error) return error;

    const body = await request.json();

    const {
      id,
      companyName,
      manufacturerName,
      place,
      customerName,
      customerAddress,
      customerNumber,
      emailId,
      purchaseNumber,
      shippingAddress,
      itemName,
      productId,
      qty,
      qtyUnit,
      rate,
      freight,
      exFor,
      paymentTerms,
      gstExtra,
      gstDetails,
      otherPersonName,
      brokerName,
      brokerContactNumber,
      brokerEmailId,
      filledBy,
      orderDate,
    } = body;

    if (!id) {
      return NextResponse.json(
        { error: 'Sales Order ID is required.' },
        { status: 400 }
      );
    }

    const companyCode = getCompanyCode(companyName);

    if (!companyCode) {
      return NextResponse.json(
        { error: 'Please select a valid company.' },
        { status: 400 }
      );
    }

    const normalizedDate = validateOrderDate(orderDate);

    if (!itemName || !String(itemName).trim()) {
      return NextResponse.json(
        { error: 'Item Name is required.' },
        { status: 400 }
      );
    }

    if (!validNumber(qty, 0.000001)) {
      return NextResponse.json(
        { error: 'Quantity must be greater than zero.' },
        { status: 400 }
      );
    }

    if (!validNumber(rate, 0)) {
      return NextResponse.json(
        { error: 'Please enter a valid rate.' },
        { status: 400 }
      );
    }

    if (!validNumber(freight ?? 0, 0)) {
      return NextResponse.json(
        { error: 'Please enter a valid freight amount.' },
        { status: 400 }
      );
    }

    const unit = normalizeInventoryUnit(qtyUnit);

    const result = await transaction(async (run) => {
      const initialRows = await run(
        `
          SELECT
            id, company_code, product_id, item_name,
            qty_unit, order_date
          FROM sales_orders
          WHERE id = $1
        `,
        [id]
      );

      const initial = initialRows[0];

      if (!initial) return { notFound: true };

      const submittedName = String(itemName ?? '');

      let product;

      if (submittedName === initial.item_name && !productId) {
        product = {
          productId: initial.product_id || null,
          canonicalName: initial.item_name,
        };
      } else {
        product = getProductIdentity(
          await resolveActiveProductIdentity(run, submittedName, productId)
        );
      }

      const newBucket = {
        companyCode,
        productId: product.productId,
        itemName: product.canonicalName,
        unit,
      };

      const oldBucket = makeBucket(initial);

      await lockInventoryCompanies(run, [
        initial.company_code,
        companyCode,
      ]);

      await lockInventoryBuckets(run, [
        oldBucket,
        newBucket,
      ]);

      await assertInventoryPeriodsOpen(run, [
        makePeriod(initial),
        {
          companyCode,
          transactionDate: normalizedDate,
        },
      ]);

      const existing = await run(
        `
          SELECT *
          FROM sales_orders
          WHERE id = $1
          FOR UPDATE
        `,
        [id]
      );

      const current = existing[0];

      if (!current) return { notFound: true };

      // FIX: helper expects camelCase bucket objects.
      assertInventoryBucketSnapshot(
        makeBucket(initial),
        makeBucket(current),
        'Sales Order was changed by another request. Please refresh and try again.'
      );

      const dispatchedRows = await run(
        `
          SELECT COALESCE(SUM(qty), 0) AS dispatched_qty
          FROM dispatch_orders
          WHERE sales_order_id = $1
        `,
        [id]
      );

      const dispatchedQty =
        Number(dispatchedRows[0]?.dispatched_qty) || 0;

      if (Number(qty) < dispatchedQty) {
        return {
          quantityConflict: true,
          dispatchedQty,
          currentUnit: current.qty_unit,
        };
      }

      const companyChanged = companyCode !== current.company_code;

      const stockDetailsChanged =
        product.productId !== (current.product_id || null) ||
        product.canonicalName !== current.item_name ||
        unit !== String(current.qty_unit || '').trim().toUpperCase() ||
        (manufacturerName || null) !== current.manufacturer_name ||
        (place || null) !== current.place;

      if (dispatchedQty > 0 && (companyChanged || stockDetailsChanged)) {
        return { stockDetailsConflict: true };
      }

      await run(
        `
          UPDATE sales_orders
          SET
            company_code = $1,
            company_name = $2,
            manufacturer_name = $3,
            place = $4,
            customer_name = $5,
            customer_address = $6,
            customer_number = $7,
            customer_email = $8,
            purchase_number = $9,
            shipping_address = $10,
            item_name = $11,
            product_id = $12,
            qty = $13,
            qty_unit = $14,
            rate = $15,
            freight = $16,
            ex_for = $17,
            payment_terms = $18,
            gst_extra = $19,
            gst_details = CASE WHEN $20::boolean THEN $21 ELSE gst_details END,
            other_person_name = $22,
            broker_name = $23,
            broker_contact = $24,
            broker_email = $25,
            filled_by = $26,
            order_date = $27
          WHERE id = $28
        `,
        [
          companyCode,
          getCompanyName(companyCode),
          manufacturerName || null,
          place || null,
          customerName || null,
          customerAddress || null,
          customerNumber || null,
          emailId || null,
          purchaseNumber || null,
          shippingAddress || null,
          product.canonicalName,
          product.productId,
          Number(qty),
          unit,
          Number(rate),
          Number(freight || 0),
          exFor || null,
          paymentTerms || null,
          Boolean(gstExtra || String(gstDetails ?? '').trim()),
          Object.prototype.hasOwnProperty.call(body, 'gstDetails'),
          String(gstDetails ?? '').trim() || null,
          otherPersonName || null,
          brokerName || null,
          brokerContactNumber || null,
          brokerEmailId || null,
          user.name,
          normalizedDate,
          id,
        ]
      );

      return { updated: true, productId: product.productId };
    });

    if (result.notFound) {
      return NextResponse.json(
        { error: 'Sales Order not found.' },
        { status: 404 }
      );
    }

    if (result.quantityConflict) {
      return NextResponse.json(
        {
          error: `Quantity cannot be less than already dispatched quantity (${result.dispatchedQty} ${result.currentUnit}).`,
        },
        { status: 409 }
      );
    }

    if (result.stockDetailsConflict) {
      return NextResponse.json(
        {
          error: 'Company, item, unit, manufacturer and destination cannot change after dispatch has started.',
        },
        { status: 409 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: 'Sales Order updated successfully.',
        companyCode,
        productId: result.productId,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Sales Orders PUT Error:', error);

    return NextResponse.json(
      {
        error: error.status && error.status < 500
          ? error.message
          : 'Failed to update Sales Order.',
      },
      { status: error.status || 500 }
    );
  }
}

// --------------------------------------------------
// DELETE: Delete Sales Order
// --------------------------------------------------
export async function DELETE(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json(
        { error: 'ID is required.' },
        { status: 400 }
      );
    }

    const result = await transaction(async (run) => {
      const initialRows = await run(
        `
          SELECT
            id, company_code, product_id, item_name,
            qty_unit, order_date
          FROM sales_orders
          WHERE id = $1
        `,
        [id]
      );

      const initial = initialRows[0];

      if (!initial) return { notFound: true };

      await lockInventoryCompanies(run, [initial.company_code]);

      await lockInventoryBuckets(run, [makeBucket(initial)]);

      await assertInventoryPeriodsOpen(run, [makePeriod(initial)]);

      const existing = await run(
        `
          SELECT *
          FROM sales_orders
          WHERE id = $1
          FOR UPDATE
        `,
        [id]
      );

      const current = existing[0];

      if (!current) return { notFound: true };

      // FIX: convert both rows to the helper's expected shape.
      assertInventoryBucketSnapshot(
        makeBucket(initial),
        makeBucket(current),
        'Sales Order was changed by another request. Please refresh and try again.'
      );

      const linkedDispatches = await run(
        `
          SELECT COUNT(*) AS count
          FROM dispatch_orders
          WHERE sales_order_id = $1
        `,
        [id]
      );

      if (Number(linkedDispatches[0]?.count) > 0) {
        return { hasDispatches: true };
      }

      const deletedRows = await run(
        `
          DELETE FROM sales_orders
          WHERE id = $1
          RETURNING id
        `,
        [id]
      );

      return { deleted: deletedRows.length > 0 };
    });

    if (result.hasDispatches) {
      return NextResponse.json(
        {
          error: 'This Sales Order has dispatch records and cannot be deleted.',
        },
        { status: 409 }
      );
    }

    if (result.notFound || !result.deleted) {
      return NextResponse.json(
        { error: 'Sales Order not found.' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: 'Sales Order deleted successfully.',
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Sales Orders DELETE Error:', error);

    return NextResponse.json(
      {
        error: error.status && error.status < 500
          ? error.message
          : 'Failed to delete Sales Order.',
      },
      { status: error.status || 500 }
    );
  }
}
