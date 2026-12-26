
import { query, transaction } from '@/lib/db';
import {
  assertInventoryPeriodsOpen,
  lockInventoryCompanies,
} from '@/lib/inventory-period-lock';
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';

const COMPANIES = {
  SCC: 'SUDHA CHEMICAL COMPANY',
  SCP: 'SUDHA CORE CHEMICAL PRIVATE LIMITED',
  NAG: 'M/S NIRMAL AGENCIES (GWALIOR)',
  NAB: 'NIRMAL AGENCIES (BILASPUR)',
};

const INVENTORY_UNITS = ['L', 'KG', 'MT', 'BAG'];

function formatDate(dateString) {
  if (!dateString) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
    return dateString;
  }

  const d = new Date(dateString);

  if (isNaN(d.getTime())) return null;

  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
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

function validatePurchase(body) {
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
      FROM product_hsn_master
      WHERE LOWER(TRIM(product_name)) = LOWER(TRIM($1))
      LIMIT 1
    `,
    [itemName]
  );

  return rows[0]?.hsn_code || null;
}

// ==========================================
// INVENTORY HELPERS
// ==========================================

// Serialize stock changes for the same company/product/unit.
async function lockInventoryBucket(run, companyCode, itemName, unit) {
  const key = `${companyCode}|${itemName.trim().toLowerCase()}|${unit}`;

  await run(
    `
      SELECT pg_advisory_xact_lock(
        hashtextextended($1, 0)
      )
    `,
    [key]
  );
}

// Check physical stock after removing/replacing a purchase entry.
// Ledger IN = positive stock.
// Ledger OUT = negative stock.
async function getPhysicalStock(run, companyCode, itemName, unit, excludeLedgerId = null) {
  const rows = await run(
    `
      SELECT
        COALESCE(
          SUM(
            CASE
              WHEN movement = 'IN' THEN quantity
              WHEN movement = 'OUT' THEN -quantity
              ELSE 0
            END
          ),
          0
        ) AS physical_qty
      FROM inventory_ledger
      WHERE company_code = $1
        AND LOWER(TRIM(item_name)) = LOWER(TRIM($2))
        AND unit = $3
        AND ($4::bigint IS NULL OR id <> $4::bigint)
    `,
    [companyCode, itemName, unit, excludeLedgerId]
  );

  return Number(rows[0]?.physical_qty || 0);
}

// Create or update the Purchase Stock IN ledger row.
// Unique source index prevents duplicate Purchase entries.
async function savePurchaseLedger(
  run,
  {
    purchaseId,
    purchaseOrderNumber,
    companyCode,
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
        $1, $2, 'PURCHASE', 'IN', $3, $4,
        COALESCE($5::date, CURRENT_DATE),
        'PURCHASE', $6, NULL, $7
      )
      ON CONFLICT (
        company_code,
        source_type,
        source_id,
        transaction_type
      )
      WHERE source_id IS NOT NULL
      DO UPDATE SET
        item_name = EXCLUDED.item_name,
        movement = EXCLUDED.movement,
        quantity = EXCLUDED.quantity,
        unit = EXCLUDED.unit,
        transaction_date = EXCLUDED.transaction_date,
        remarks = EXCLUDED.remarks
    `,
    [
      companyCode,
      itemName.trim(),
      quantity,
      String(unit).trim().toUpperCase(),
      formatDate(orderDate),
      String(purchaseId),
      purchaseOrderNumber || 'Purchase Order',
    ]
  );
}

// ==========================================
// GET
// ==========================================

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const hsnForItem = searchParams.get('hsnForItem');

    if (hsnForItem) {
      const rows = await query({
        query: `
          SELECT hsn_code
          FROM product_hsn_master
          WHERE LOWER(TRIM(product_name)) = LOWER(TRIM(?))
          LIMIT 1
        `,
        values: [hsnForItem],
      });

      return NextResponse.json(
        { hsnCode: rows[0]?.hsn_code || '' },
        { status: 200 }
      );
    }

    const results = await query({
      query: `
        SELECT *
        FROM purchase_orders
        ORDER BY created_at DESC
      `,
    });

    return NextResponse.json(
      { orders: results.map(mapOrder) },
      { status: 200 }
    );

  } catch (error) {
    console.error('GET Purchase Orders Error:', error);

    return NextResponse.json(
      { error: error.message },
      { status: 500 }
    );
  }
}

// ==========================================
// POST - CREATE PURCHASE ORDER + STOCK IN
// ==========================================

export async function POST(request) {
  try {
    const body = await request.json();

    const {
      id,
      companyCode,
      manufacturerName,
      itemName,
      hsnCode,
      packaging,
      qty,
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

    const companyName = COMPANIES[companyCode];
    const orderId = id || randomUUID();
    const year = new Date().getFullYear();
    const unit = String(qtyUnit || 'KG').trim().toUpperCase();

    const result = await transaction(async (run) => {
      if (isInventoryUnit(unit)) {
        await lockInventoryCompanies(run, [companyCode]);
        await assertInventoryPeriodsOpen(run, [{
          companyCode,
          transactionDate: formatDate(orderDate),
        }]);
      }

      const resolvedHsn = await getHsnCode(
        run,
        itemName.trim(),
        hsnCode
      );

      // Company-wise and year-wise PO sequence.
      const sequenceRows = await run(
        `
          INSERT INTO purchase_order_sequences
            (company_code, financial_year, last_number)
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
            order_date
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
            $11, $12, $13, $14, $15, $16, $17, $18,
            $19, $20, $21
          )
        `,
        [
          orderId,
          purchaseOrderNumber,
          companyCode,
          companyName,
          manufacturerName.trim(),
          itemName.trim(),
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
          formatDate(orderDate),
        ]
      );

      // Purchase immediately adds stock to Inventory.
      await savePurchaseLedger(run, {
        purchaseId: orderId,
        purchaseOrderNumber,
        companyCode,
        itemName: itemName.trim(),
        quantity,
        unit,
        orderDate,
      });

      return {
        purchaseOrderNumber,
        orderId,
      };
    });

    return NextResponse.json(
      {
        message: 'Purchase Order saved successfully',
        id: result.orderId,
        purchaseOrderNumber: result.purchaseOrderNumber,
      },
      { status: 201 }
    );

  } catch (error) {
    console.error('POST Purchase Order Error:', error);

    return NextResponse.json(
      { error: error.message || 'Failed to save Purchase Order.' },
      { status: error.status || 500 }
    );
  }
}

// ==========================================
// PUT - UPDATE PURCHASE ORDER + LEDGER
// ==========================================

export async function PUT(request) {
  try {
    const body = await request.json();

    const {
      id,
      manufacturerName,
      itemName,
      hsnCode,
      packaging,
      qty,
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
    const unit = String(qtyUnit || 'KG').trim().toUpperCase();

    const result = await transaction(async (run) => {
      // Lock the Purchase Order.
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

      const affectedPeriods = [];
      const affectedCompanies = [];

      if (oldLedger && isInventoryUnit(oldLedger.unit)) {
        affectedCompanies.push(oldLedger.company_code);
        affectedPeriods.push({
          companyCode: oldLedger.company_code,
          transactionDate: oldLedger.transaction_date,
        });
      }

      if (isInventoryUnit(unit)) {
        affectedCompanies.push(existing.company_code);
        affectedPeriods.push({
          companyCode: existing.company_code,
          transactionDate: formatDate(orderDate),
        });
      }

      await lockInventoryCompanies(run, affectedCompanies);
      await assertInventoryPeriodsOpen(run, affectedPeriods);

      // Lock old and new inventory buckets in deterministic order.
      const buckets = [];

      if (oldLedger) {
        buckets.push({
          companyCode: oldLedger.company_code,
          itemName: oldLedger.item_name,
          unit: oldLedger.unit,
        });
      }

      if (isInventoryUnit(unit)) {
        buckets.push({
          companyCode: existing.company_code,
          itemName: itemName.trim(),
          unit,
        });
      }

      const uniqueBuckets = [
        ...new Map(
          buckets.map((bucket) => [
            `${bucket.companyCode}|${bucket.itemName.toLowerCase()}|${bucket.unit}`,
            bucket,
          ])
        ).entries(),
      ].sort(([a], [b]) => a.localeCompare(b));

      for (const [, bucket] of uniqueBuckets) {
        await lockInventoryBucket(
          run,
          bucket.companyCode,
          bucket.itemName,
          bucket.unit
        );
      }

      // Check stock after removing the old Purchase ledger quantity.
      if (oldLedger) {
        const physicalWithoutOldPurchase = await getPhysicalStock(
          run,
          oldLedger.company_code,
          oldLedger.item_name,
          oldLedger.unit,
          oldLedger.id
        );

        const replacementQuantity =
          isInventoryUnit(unit) &&
          existing.company_code === oldLedger.company_code &&
          itemName.trim().toLowerCase() === oldLedger.item_name.trim().toLowerCase() &&
          unit === oldLedger.unit
            ? quantity
            : 0;

        if (
          physicalWithoutOldPurchase + replacementQuantity < -0.000001
        ) {
          throw httpError(
            'Purchase Order cannot be updated because its stock has already been dispatched. Physical Stock would become negative.',
            409
          );
        }
      }

      // If moving stock to another product/unit is not possible,
      // verify that the new ledger entry will not create an invalid result.
      if (
        isInventoryUnit(unit) &&
        (!oldLedger ||
          oldLedger.company_code !== existing.company_code ||
          oldLedger.item_name.trim().toLowerCase() !== itemName.trim().toLowerCase() ||
          oldLedger.unit !== unit)
      ) {
        const newBucketPhysical = await getPhysicalStock(
          run,
          existing.company_code,
          itemName.trim(),
          unit
        );

        if (newBucketPhysical < -0.000001) {
          throw httpError(
            'The destination Inventory bucket has invalid negative physical stock.',
            409
          );
        }
      }

      const resolvedHsn = await getHsnCode(
        run,
        itemName.trim(),
        hsnCode
      );

      const updatedRows = await run(
        `
          UPDATE purchase_orders SET
            manufacturer_name = $1,
            item_name = $2,
            hsn_code = $3,
            packaging = $4,
            qty = $5,
            qty_unit = $6,
            actual_price = $7,
            discount = $8,
            discount_type = $9,
            billing_price = $10,
            place = $11,
            supplier_email = $12,
            broker_name = $13,
            broker_contact = $14,
            broker_email = $15,
            ex_for = $16,
            order_date = $17
          WHERE id = $18
          RETURNING id
        `,
        [
          manufacturerName.trim(),
          itemName.trim(),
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
          formatDate(orderDate),
          id,
        ]
      );

      // Update the existing ledger row. Do not create duplicates.
      if (oldLedger) {
        if (isInventoryUnit(unit)) {
          await run(
            `
              UPDATE inventory_ledger
              SET
                item_name = $1,
                quantity = $2,
                unit = $3,
                transaction_date = COALESCE($4::date, CURRENT_DATE),
                remarks = $5
              WHERE id = $6
            `,
            [
              itemName.trim(),
              quantity,
              unit,
              formatDate(orderDate),
              existing.po_number || 'Purchase Order',
              oldLedger.id,
            ]
          );
        } else {
          // Unsupported unit: remove the old Inventory entry.
          await run(
            `DELETE FROM inventory_ledger WHERE id = $1`,
            [oldLedger.id]
          );
        }
      } else if (isInventoryUnit(unit)) {
        // Existing Purchase Order had no ledger entry.
        await savePurchaseLedger(run, {
          purchaseId: id,
          purchaseOrderNumber: existing.po_number,
          companyCode: existing.company_code,
          itemName: itemName.trim(),
          quantity,
          unit,
          orderDate,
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
      { error: error.message || 'Failed to update Purchase Order.' },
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

      return await run(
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
      { error: error.message || 'Failed to save print details.' },
      { status: error.status || 500 }
    );
  }
}

// ==========================================
// DELETE - PURCHASE ORDER + STOCK REVERSAL
// ==========================================

export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      throw httpError('ID is required.');
    }

    const result = await transaction(async (run) => {
      // Lock the Purchase Order.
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

      // Find and lock its exact Inventory ledger entry.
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

      if (ledger && isInventoryUnit(ledger.unit)) {
        await lockInventoryCompanies(run, [ledger.company_code]);
        await assertInventoryPeriodsOpen(run, [{
          companyCode: ledger.company_code,
          transactionDate: ledger.transaction_date,
        }]);

        await lockInventoryBucket(
          run,
          ledger.company_code,
          ledger.item_name,
          ledger.unit
        );

        // Check physical stock after removing this Purchase.
        const physicalWithoutPurchase = await getPhysicalStock(
          run,
          ledger.company_code,
          ledger.item_name,
          ledger.unit,
          ledger.id
        );

        if (physicalWithoutPurchase < -0.000001) {
          throw httpError(
            'This Purchase Order cannot be deleted because some of its stock has already been dispatched. Deleting it would make Physical Stock negative.',
            409
          );
        }

        await run(
          `DELETE FROM inventory_ledger WHERE id = $1`,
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
      { message: 'Purchase Order and its Inventory entry deleted successfully.' },
      { status: 200 }
    );

  } catch (error) {
    console.error('DELETE Purchase Order Error:', error);

    return NextResponse.json(
      { error: error.message || 'Failed to delete Purchase Order.' },
      { status: error.status || 500 }
    );
  }
}
