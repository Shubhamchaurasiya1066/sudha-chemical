
import { query, transaction } from '@/lib/db';
import {
  assertInventoryPeriodsOpen,
  lockInventoryCompanies,
  lockInventoryBuckets,
  assertInventoryBucketSnapshot,
} from '@/lib/inventory-period-lock';
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { requireAuth } from '@/lib/requireAuth';
import {
  INVENTORY_UNITS,
  normalizeInventoryUnit,
  normalizeInventoryDate,
} from '@/lib/inventory-validation.mjs';
import {
  parsePurchaseOrderPagination,
  purchaseOrderSearchPattern,
  purchaseOrderPaginationMetadata,
} from '@/lib/purchase-order-pagination.mjs';
import { executeIdempotently } from '@/lib/idempotency.mjs';
import { resolveActiveProductIdentity } from '@/lib/product-master-resolution.mjs';

const COMPANIES = {
  SCC: 'SUDHA CHEMICAL COMPANY',
  SCP: 'SUDHA CORE CHEMICAL PRIVATE LIMITED',
  NAG: 'M/S NIRMAL AGENCIES (GWALIOR)',
  NAB: 'NIRMAL AGENCIES (BILASPUR)',
};

function normalizeTransactionDate(value) {
  return normalizeInventoryDate(
    value,
    'Please provide a valid transaction date in YYYY-MM-DD format.'
  );
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function mapOrder(row) {
  return {
    id: row.id,
    purchaseOrderNumber: row.po_number,
    companyCode: row.company_code || '',
    companyName: row.company_name || '',
    productId: row.product_id || null,

    manufacturerName: row.manufacturer_name,
    itemName: row.item_name,
    hsnCode: row.hsn_code || '',
    packaging: row.packaging,

    qty: Number(row.qty),
    qtyUnit: row.qty_unit,

    actualPrice: Number(row.actual_price),
    discount: Number(row.discount || 0),
    discountType: row.discount_type,
    billingPrice: Number(row.billing_price),

    place: row.place || '',
    supplierEmail: row.supplier_email || '',

    brokerName: row.broker_name || '',
    brokerContactNumber: row.broker_contact || '',
    brokerEmail: row.broker_email || '',

    exFor: row.ex_for || '',
    orderDate: row.order_date,
    createdAt: row.created_at,

    gstRate: row.gst_rate == null ? null : Number(row.gst_rate),
    gstAmount: row.gst_amount == null ? null : Number(row.gst_amount),
    subtotal: row.subtotal == null ? null : Number(row.subtotal),
    grandTotal: row.grand_total == null ? null : Number(row.grand_total),

    preparedBy: row.prepared_by || '',
    formFilledBy: row.form_filled_by || '',
    paymentTerms: row.payment_terms || '',
    validity: row.validity || '',

    printUpdatedAt: row.print_updated_at || null,
  };
}

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function validatePurchase(body = {}) {
  const quantity = Number(body.qty);
  const price = Number(body.billingPrice);

  if (
    !body.manufacturerName?.trim() ||
    !body.itemName?.trim() ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    !Number.isFinite(price) ||
    price < 0
  ) {
    throw httpError('Please enter valid required fields.');
  }

  return { quantity, price };
}

function isInventoryUnit(unit) {
  return INVENTORY_UNITS.includes(
    String(unit || '').trim().toUpperCase()
  );
}

// ==========================================
// HSN CODE HELPER
// Priority:
// 1. Purchase Form / Existing PO HSN
// 2. Product HSN Master
// ==========================================

async function getHsnCode(run, itemName, fallback = '') {
  const enteredHsn = String(fallback || '').trim();

  if (enteredHsn) {
    return enteredHsn;
  }

  if (!itemName) {
    return null;
  }

  const rows = await run(
    `
      SELECT hsn_code
      FROM product_master_products
      WHERE LOWER(TRIM(canonical_name)) = LOWER(TRIM($1))
        AND NULLIF(TRIM(hsn_code), '') IS NOT NULL
      UNION ALL
      SELECT hsn_code
      FROM product_hsn_master
      WHERE LOWER(TRIM(product_name)) = LOWER(TRIM($1))
        AND NULLIF(TRIM(hsn_code), '') IS NOT NULL
      LIMIT 1
    `,
    [itemName]
  );

  return rows[0]?.hsn_code || null;
}

// ==========================================
// INVENTORY HELPERS
// ==========================================

async function savePurchaseLedger(
  run,
  {
    purchaseId,
    purchaseOrderNumber,
    companyCode,
    productId,
    itemName,
    quantity,
    unit,
    orderDate,
  }
) {
  if (!isInventoryUnit(unit)) {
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
        rate_per_kg,
        remarks
      )
      VALUES (
        $1, $2, $3, 'PURCHASE', 'IN', $4, $5,
        $6::date,
        'PURCHASE', $7, NULL, $8
      )
      ON CONFLICT (
        company_code,
        source_type,
        source_id,
        transaction_type
      )
      WHERE source_id IS NOT NULL
      DO UPDATE SET
        product_id = EXCLUDED.product_id,
        item_name = EXCLUDED.item_name,
        movement = EXCLUDED.movement,
        quantity = EXCLUDED.quantity,
        unit = EXCLUDED.unit,
        transaction_date = EXCLUDED.transaction_date,
        remarks = EXCLUDED.remarks
    `,
    [
      companyCode,
      productId || null,
      itemName,
      quantity,
      String(unit).trim().toUpperCase(),
      orderDate,
      String(purchaseId),
      purchaseOrderNumber || 'Purchase Order',
    ]
  );
}

function purchaseBucket(row) {
  return {
    companyCode: row.company_code,
    productId: row.product_id || null,
    itemName: row.item_name,
    unit: row.qty_unit || row.unit,
  };
}

function ledgerBucket(row) {
  return {
    companyCode: row.company_code,
    productId: row.product_id || null,
    itemName: row.item_name,
    unit: row.unit,
  };
}

// ==========================================
// GET
// ==========================================

export async function GET(request) {
  try {
    const { user, error } = await requireAuth();
    if (error) return error;

    const { searchParams } = new URL(request.url);
    const hsnForItem = searchParams.get('hsnForItem');

    if (hsnForItem) {
      const rows = await query({
        query: `
          SELECT hsn_code
          FROM product_master_products
          WHERE LOWER(TRIM(canonical_name)) = LOWER(TRIM(?))
            AND NULLIF(TRIM(hsn_code), '') IS NOT NULL
          UNION ALL
          SELECT hsn_code
          FROM product_hsn_master
          WHERE LOWER(TRIM(product_name)) = LOWER(TRIM(?))
            AND NULLIF(TRIM(hsn_code), '') IS NOT NULL
          LIMIT 1
        `,
        values: [hsnForItem, hsnForItem],
      });

      return NextResponse.json(
        { hsnCode: rows[0]?.hsn_code || '' },
        { status: 200 }
      );
    }

    const paginationInput = parsePurchaseOrderPagination(searchParams);

    if (paginationInput.error) {
      return NextResponse.json(
        { error: paginationInput.error },
        { status: 400 }
      );
    }

    const search = String(searchParams.get('search') || '').trim();

    if (search.length > 200) {
      return NextResponse.json(
        { error: 'Search must be 200 characters or fewer.' },
        { status: 400 }
      );
    }

    const filterValues = search
      ? [purchaseOrderSearchPattern(search)]
      : [];

    const whereClause = search
      ? `WHERE (
          po_number ILIKE $1 ESCAPE E'\\\\' OR
          company_name ILIKE $1 ESCAPE E'\\\\' OR
          company_code ILIKE $1 ESCAPE E'\\\\' OR
          manufacturer_name ILIKE $1 ESCAPE E'\\\\' OR
          item_name ILIKE $1 ESCAPE E'\\\\' OR
          hsn_code ILIKE $1 ESCAPE E'\\\\' OR
          packaging ILIKE $1 ESCAPE E'\\\\' OR
          place ILIKE $1 ESCAPE E'\\\\' OR
          supplier_email ILIKE $1 ESCAPE E'\\\\' OR
          broker_name ILIKE $1 ESCAPE E'\\\\' OR
          ex_for ILIKE $1 ESCAPE E'\\\\'
        )`
      : '';

    const [countRows, summaryRows] = await Promise.all([
      query({
        query: `
          SELECT COUNT(*) AS total_records
          FROM purchase_orders
          ${whereClause}
        `,
        values: filterValues,
      }),
      query({
        query: `
          SELECT
            COUNT(*) AS total_orders,
            COALESCE(SUM(billing_price), 0) AS total_billing
          FROM purchase_orders
        `,
      }),
    ]);

    const pagination = purchaseOrderPaginationMetadata(
      countRows[0]?.total_records,
      paginationInput.page,
      paginationInput.pageSize
    );

    const limitParameter = filterValues.length + 1;
    const offsetParameter = filterValues.length + 2;
    const offset = (pagination.page - 1) * pagination.pageSize;

    const results = await query({
      query: `
        SELECT *
        FROM purchase_orders
        ${whereClause}
        ORDER BY created_at DESC NULLS LAST, id DESC
        LIMIT $${limitParameter}
        OFFSET $${offsetParameter}
      `,
      values: [...filterValues, pagination.pageSize, offset],
    });

    return NextResponse.json(
      {
        orders: results.map(mapOrder),
        pagination,
        totalOrders: Number(summaryRows[0]?.total_orders) || 0,
        totalBilling: Number(summaryRows[0]?.total_billing) || 0,
        currentUserName: user.name,
      },
      { status: 200 }
    );

  } catch (error) {
    console.error('GET Purchase Orders Error:', error);

    return NextResponse.json(
      { error: 'Unable to fetch Purchase Orders.' },
      { status: 500 }
    );
  }
}

// ==========================================
// POST - CREATE PURCHASE ORDER + STOCK IN
// ==========================================

export async function POST(request) {
  try {
    const { user, error } = await requireAuth();
    if (error) return error;

    const body = await request.json();

    const headerKey = request.headers.get('Idempotency-Key');
    const requestId = headerKey?.trim().toLowerCase() || null;

    if (
      requestId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)
    ) {
      return NextResponse.json(
        { error: 'Idempotency-Key must be a valid UUID.' },
        { status: 400 }
      );
    }

    const result = await transaction(async (run) => {
      const createPurchase = async () => {
        const {
          id,
          companyCode,
          manufacturerName,
          itemName,
          productId,
          hsnCode,
          packaging,
          qtyUnit,
          actualPrice,
          discount,
          discountType,
          billingPrice,
          place,
          supplierEmail,
          brokerName,
          brokerContactNumber,
          brokerEmail,
          exFor,
          orderDate,
        } = body;

        if (!companyCode || !COMPANIES[companyCode]) {
          throw httpError('Please select a valid company.');
        }

        const { quantity, price } = validatePurchase(body);
        const product = await resolveActiveProductIdentity(run, itemName, productId);
        const transactionDate = normalizeTransactionDate(orderDate);
        const companyName = COMPANIES[companyCode];
        const orderId = id || randomUUID();
        const unit = normalizeInventoryUnit(qtyUnit);

        if (isInventoryUnit(unit)) {
          await lockInventoryCompanies(run, [companyCode]);

          await lockInventoryBuckets(run, [{
            companyCode,
            productId: product.productId,
            itemName: product.canonicalName,
            unit,
          }]);

          await assertInventoryPeriodsOpen(run, [{
            companyCode,
            transactionDate,
          }]);
        }

        const resolvedHsn = await getHsnCode(
          run,
          product.canonicalName,
          hsnCode
        );

        // Sequence year follows the actual transaction date.
        const year = Number(transactionDate.slice(0, 4));

        const sequenceRows = await run(
          `
            INSERT INTO purchase_order_sequences (
              company_code,
              financial_year,
              last_number
            )
            VALUES ($1, $2, 1)
            ON CONFLICT (company_code, financial_year)
            DO UPDATE SET
              last_number =
                purchase_order_sequences.last_number + 1
            RETURNING last_number
          `,
          [companyCode, year]
        );

        const serialNumber = Number(sequenceRows[0].last_number);

        const purchaseOrderNumber =
          `${companyCode}-PO-${year}-${String(serialNumber).padStart(4, '0')}`;

        await run(
          `
            INSERT INTO purchase_orders (
              id,
              po_number,
              company_code,
              company_name,
              manufacturer_name,
              product_id,
              item_name,
              hsn_code,
              packaging,
              qty,
              qty_unit,
              actual_price,
              discount,
              discount_type,
              billing_price,
              place,
              supplier_email,
              broker_name,
              broker_contact,
              broker_email,
              ex_for,
              order_date,
              form_filled_by
            )
            VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
              $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23
            )
          `,
          [
            orderId,
            purchaseOrderNumber,
            companyCode,
            companyName,
            manufacturerName.trim(),
            product.productId,
            product.canonicalName,
            resolvedHsn,
            packaging || null,
            quantity,
            unit,
            Number(actualPrice) || 0,
            Number(discount) || 0,
            discountType || 'amount',
            price,
            place || null,
            supplierEmail || null,
            brokerName || null,
            brokerContactNumber || null,
            brokerEmail || null,
            exFor || null,
            transactionDate,
            user.name,
          ]
        );

        await savePurchaseLedger(run, {
          purchaseId: orderId,
          purchaseOrderNumber,
          companyCode,
          productId: product.productId,
          itemName: product.canonicalName,
          quantity,
          unit,
          orderDate: transactionDate,
        });

        return {
          status: 201,
          body: {
            message: 'Purchase Order saved successfully',
            id: orderId,
            purchaseOrderNumber,
          },
        };
      };

      if (!requestId) {
        return createPurchase();
      }

      return executeIdempotently(
        run,
        {
          operationScope: 'purchase-order:create:v1',
          requestId,
          payload: body,
        },
        createPurchase
      );
    });

    return NextResponse.json(result.body, {
      status: result.status,
      ...(result.replayed
        ? { headers: { 'Idempotency-Replayed': 'true' } }
        : {}),
    });

  } catch (error) {
    console.error('POST Purchase Order Error:', error);

    return NextResponse.json(
      {
        error: error.status && error.status < 500
          ? error.message
          : 'Failed to save Purchase Order.',
      },
      { status: error.status || 500 }
    );
  }
}

// ==========================================
// PUT - UPDATE PURCHASE ORDER + LEDGER
// ==========================================

export async function PUT(request) {
  try {
    const { user, error } = await requireAuth();
    if (error) return error;

    const body = await request.json();

    const {
      id,
      manufacturerName,
      itemName,
      productId,
      hsnCode,
      packaging,
      qtyUnit,
      actualPrice,
      discount,
      discountType,
      billingPrice,
      place,
      supplierEmail,
      brokerName,
      brokerContactNumber,
      brokerEmail,
      exFor,
      orderDate,
    } = body;

    if (!id) {
      throw httpError('ID is required.');
    }

    const { quantity, price } = validatePurchase(body);
    const transactionDate = normalizeTransactionDate(orderDate);
    const unit = normalizeInventoryUnit(qtyUnit);

    // Read initial snapshots before acquiring transaction locks.
    const snapshotRows = await query({
      query: `
        SELECT
          company_code,
          product_id,
          item_name,
          qty_unit
        FROM purchase_orders
        WHERE id = $1
      `,
      values: [id],
    });

    if (!snapshotRows.length) {
      return NextResponse.json(
        { error: 'Purchase Order not found.' },
        { status: 404 }
      );
    }

    const snapshot = snapshotRows[0];

    const snapshotLedgerRows = await query({
      query: `
        SELECT
          company_code,
          product_id,
          item_name,
          unit,
          transaction_date
        FROM inventory_ledger
        WHERE source_type = 'PURCHASE'
          AND source_id = $1
          AND transaction_type = 'PURCHASE'
      `,
      values: [String(id)],
    });

    const ledgerSnapshot = snapshotLedgerRows[0] || null;

    const result = await transaction(async (run) => {
      let effectiveProductId = snapshot.product_id || null;
      let effectiveItemName = snapshot.item_name;

      const submittedItemName = String(itemName ?? '');
      const submittedIdentityIsMapped =
        Boolean(productId) ||
        submittedItemName !== snapshot.item_name;

      if (submittedIdentityIsMapped) {
        const product = await resolveActiveProductIdentity(run, submittedItemName, productId);
        effectiveProductId = product.productId;
        effectiveItemName = product.canonicalName;
      }

      const buckets = [
        purchaseBucket(snapshot),
        {
          companyCode: snapshot.company_code,
          productId: effectiveProductId,
          itemName: effectiveItemName,
          unit,
        },
      ];

      if (ledgerSnapshot) {
        buckets.push(ledgerBucket(ledgerSnapshot));
      }

      await lockInventoryCompanies(run, [
        snapshot.company_code,
        ledgerSnapshot?.company_code,
      ]);

      await lockInventoryBuckets(run, buckets);

      // Lock Purchase Order row.
      const existingRows = await run(
        `
          SELECT *
          FROM purchase_orders
          WHERE id = $1
          FOR UPDATE
        `,
        [id]
      );

      if (!existingRows.length) {
        return { notFound: true };
      }

      const existing = existingRows[0];

      assertInventoryBucketSnapshot(
        {
          companyCode: snapshot.company_code,
          productId: snapshot.product_id,
          itemName: snapshot.item_name,
          unit: snapshot.qty_unit,
        },
        {
          companyCode: existing.company_code,
          productId: existing.product_id,
          itemName: existing.item_name,
          unit: existing.qty_unit,
        },
        'Purchase Order changed while this request was being processed. Reload and try again.'
      );

      const ledgerRows = await run(
        `
          SELECT *
          FROM inventory_ledger
          WHERE source_type = 'PURCHASE'
            AND source_id = $1
            AND transaction_type = 'PURCHASE'
          FOR UPDATE
        `,
        [String(id)]
      );

      const oldLedger = ledgerRows[0] || null;

      if (Boolean(oldLedger) !== Boolean(ledgerSnapshot)) {
        throw httpError(
          'Purchase inventory changed while this request was being processed. Reload and try again.',
          409
        );
      }

      if (oldLedger) {
        assertInventoryBucketSnapshot(
          {
            companyCode: ledgerSnapshot.company_code,
            productId: ledgerSnapshot.product_id,
            itemName: ledgerSnapshot.item_name,
            unit: ledgerSnapshot.unit,
          },
          {
            companyCode: oldLedger.company_code,
            productId: oldLedger.product_id,
            itemName: oldLedger.item_name,
            unit: oldLedger.unit,
          },
          'Purchase inventory changed while this request was being processed. Reload and try again.'
        );
      }

      const affectedPeriods = [];

      if (oldLedger && isInventoryUnit(oldLedger.unit)) {
        affectedPeriods.push({
          companyCode: oldLedger.company_code,
          transactionDate: oldLedger.transaction_date,
        });
      }

      if (isInventoryUnit(unit)) {
        affectedPeriods.push({
          companyCode: existing.company_code,
          transactionDate,
        });
      }

      await assertInventoryPeriodsOpen(run, affectedPeriods);

      const resolvedHsn = await getHsnCode(
        run,
        effectiveItemName,
        hsnCode
      );

      const updatedRows = await run(
        `
          UPDATE purchase_orders SET
            manufacturer_name = $1,
            product_id = $2,
            item_name = $3,
            hsn_code = $4,
            packaging = $5,
            qty = $6,
            qty_unit = $7,
            actual_price = $8,
            discount = $9,
            discount_type = $10,
            billing_price = $11,
            place = $12,
            supplier_email = $13,
            broker_name = $14,
            broker_contact = $15,
            broker_email = $16,
            ex_for = $17,
            order_date = $18,
            form_filled_by = $19
          WHERE id = $20
          RETURNING id
        `,
        [
          manufacturerName.trim(),
          effectiveProductId,
          effectiveItemName,
          resolvedHsn,
          packaging || null,
          quantity,
          unit,
          Number(actualPrice) || 0,
          Number(discount) || 0,
          discountType || 'amount',
          price,
          place || null,
          supplierEmail || null,
          brokerName || null,
          brokerContactNumber || null,
          brokerEmail || null,
          exFor || null,
          transactionDate,
          user.name,
          id,
        ]
      );

      if (oldLedger) {
        if (isInventoryUnit(unit)) {
          await run(
            `
              UPDATE inventory_ledger
              SET
                product_id = $1,
                item_name = $2,
                quantity = $3,
                unit = $4,
                transaction_date = $5::date,
                remarks = $6
              WHERE id = $7
            `,
            [
              effectiveProductId,
              effectiveItemName,
              quantity,
              unit,
              transactionDate,
              existing.po_number || 'Purchase Order',
              oldLedger.id,
            ]
          );
        } else {
          await run(
            `
              DELETE FROM inventory_ledger
              WHERE id = $1
            `,
            [oldLedger.id]
          );
        }
      } else if (isInventoryUnit(unit)) {
        await savePurchaseLedger(run, {
          purchaseId: id,
          purchaseOrderNumber: existing.po_number,
          companyCode: existing.company_code,
          productId: effectiveProductId,
          itemName: effectiveItemName,
          quantity,
          unit,
          orderDate: transactionDate,
        });
      }

      return { updated: updatedRows.length > 0 };
    });

    if (result.notFound) {
      return NextResponse.json(
        { error: 'Purchase Order not found.' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      { message: 'Purchase Order and Inventory updated successfully.' },
      { status: 200 }
    );

  } catch (error) {
    console.error('PUT Purchase Order Error:', error);

    return NextResponse.json(
      {
        error: error.status && error.status < 500
          ? error.message
          : 'Failed to update Purchase Order.',
      },
      { status: error.status || 500 }
    );
  }
}

// ==========================================
// PATCH - SAVE PRINT DETAILS
// No Inventory effect
// ==========================================

export async function PATCH(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const body = await request.json();

    const {
      id,
      gstRate,
      preparedBy,
      paymentTerms,
      validity,
    } = body;

    if (!id) {
      throw httpError('Purchase Order ID is required.');
    }

    const rate = Number(gstRate);

    if (
      gstRate === '' ||
      gstRate === null ||
      gstRate === undefined ||
      !Number.isFinite(rate) ||
      rate < 0 ||
      rate > 100
    ) {
      throw httpError(
        'Please enter a valid GST rate between 0 and 100.'
      );
    }

    const rows = await query({
      query: `
        SELECT
          id,
          qty,
          billing_price,
          item_name,
          hsn_code
        FROM purchase_orders
        WHERE id = ?
      `,
      values: [id],
    });

    if (!rows.length) {
      return NextResponse.json(
        { error: 'Purchase Order not found.' },
        { status: 404 }
      );
    }

    const subtotal = roundMoney(
      Number(rows[0].qty) * Number(rows[0].billing_price)
    );

    const gstAmount = roundMoney(subtotal * rate / 100);
    const grandTotal = roundMoney(subtotal + gstAmount);

    const updatedRows = await transaction(async (run) => {
      const resolvedHsn = await getHsnCode(
        run,
        rows[0].item_name,
        rows[0].hsn_code
      );

      return run(
        `
          UPDATE purchase_orders
          SET
            hsn_code = $1,
            gst_rate = $2,
            gst_amount = $3,
            subtotal = $4,
            grand_total = $5,
            prepared_by = $6,
            payment_terms = $7,
            validity = $8,
            print_updated_at = CURRENT_TIMESTAMP
          WHERE id = $9
          RETURNING *
        `,
        [
          resolvedHsn,
          rate,
          gstAmount,
          subtotal,
          grandTotal,
          preparedBy?.trim() || null,
          paymentTerms?.trim() || null,
          validity?.trim() || null,
          id,
        ]
      );
    });

    return NextResponse.json(
      {
        message: 'Print details saved successfully.',
        order: mapOrder(updatedRows[0]),
      },
      { status: 200 }
    );

  } catch (error) {
    console.error('PATCH Purchase Order Print Error:', error);

    return NextResponse.json(
      {
        error: error.status && error.status < 500
          ? error.message
          : 'Failed to save print details.',
      },
      { status: error.status || 500 }
    );
  }
}

// ==========================================
// DELETE - PURCHASE ORDER + STOCK REVERSAL
// ==========================================

export async function DELETE(request) {
  try {
    const { error } = await requireAuth();
    if (error) return error;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      throw httpError('ID is required.');
    }

    const snapshotRows = await query({
      query: `
        SELECT
          company_code,
          product_id,
          item_name,
          qty_unit
        FROM purchase_orders
        WHERE id = $1
      `,
      values: [id],
    });

    if (!snapshotRows.length) {
      return NextResponse.json(
        { error: 'Purchase Order not found.' },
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
          unit
        FROM inventory_ledger
        WHERE source_type = 'PURCHASE'
          AND source_id = $1
          AND transaction_type = 'PURCHASE'
      `,
      values: [String(id)],
    });

    const ledgerSnapshot = ledgerSnapshotRows[0] || null;

    const result = await transaction(async (run) => {
      const buckets = [purchaseBucket(snapshot)];

      if (ledgerSnapshot) {
        buckets.push(ledgerBucket(ledgerSnapshot));
      }

      await lockInventoryCompanies(run, [
        snapshot.company_code,
        ledgerSnapshot?.company_code,
      ]);

      await lockInventoryBuckets(run, buckets);

      const purchaseRows = await run(
        `
          SELECT *
          FROM purchase_orders
          WHERE id = $1
          FOR UPDATE
        `,
        [id]
      );

      if (!purchaseRows.length) {
        return { notFound: true };
      }

      const purchase = purchaseRows[0];

      assertInventoryBucketSnapshot(
        {
          companyCode: snapshot.company_code,
          productId: snapshot.product_id,
          itemName: snapshot.item_name,
          unit: snapshot.qty_unit,
        },
        {
          companyCode: purchase.company_code,
          productId: purchase.product_id,
          itemName: purchase.item_name,
          unit: purchase.qty_unit,
        },
        'Purchase Order changed while this request was being processed. Reload and try again.'
      );

      const ledgerRows = await run(
        `
          SELECT *
          FROM inventory_ledger
          WHERE source_type = 'PURCHASE'
            AND source_id = $1
            AND transaction_type = 'PURCHASE'
          FOR UPDATE
        `,
        [String(id)]
      );

      const ledger = ledgerRows[0] || null;

      if (Boolean(ledger) !== Boolean(ledgerSnapshot)) {
        throw httpError(
          'Purchase inventory changed while this request was being processed. Reload and try again.',
          409
        );
      }

      if (ledger) {
        assertInventoryBucketSnapshot(
          {
            companyCode: ledgerSnapshot.company_code,
            productId: ledgerSnapshot.product_id,
            itemName: ledgerSnapshot.item_name,
            unit: ledgerSnapshot.unit,
          },
          {
            companyCode: ledger.company_code,
            productId: ledger.product_id,
            itemName: ledger.item_name,
            unit: ledger.unit,
          },
          'Purchase inventory changed while this request was being processed. Reload and try again.'
        );
      }

      if (ledger && isInventoryUnit(ledger.unit)) {
        await assertInventoryPeriodsOpen(run, [{
          companyCode: ledger.company_code,
          transactionDate: ledger.transaction_date,
        }]);

        await run(
          `
            DELETE FROM inventory_ledger
            WHERE id = $1
          `,
          [ledger.id]
        );
      }

      const deletedRows = await run(
        `
          DELETE FROM purchase_orders
          WHERE id = $1
          RETURNING id
        `,
        [id]
      );

      return { deleted: deletedRows.length > 0 };
    });

    if (result.notFound) {
      return NextResponse.json(
        { error: 'Purchase Order not found.' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        message: 'Purchase Order and its Inventory entry deleted successfully.',
      },
      { status: 200 }
    );

  } catch (error) {
    console.error('DELETE Purchase Order Error:', error);

    return NextResponse.json(
      {
        error: error.status && error.status < 500
          ? error.message
          : 'Failed to delete Purchase Order.',
      },
      { status: error.status || 500 }
    );
  }
}
