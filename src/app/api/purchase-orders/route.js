
import { query, transaction } from '@/lib/db';
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';

const COMPANIES = {
  SCC: 'SUDHA CHEMICAL COMPANY',
  SCP: 'SUDHA CORE CHEMICAL PRIVATE LIMITED',
  NAG: 'M/S NIRMAL AGENCIES (GWALIOR)',
  NAB: 'NIRMAL AGENCIES (BILASPUR)',
};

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

// ==========================================
// HSN CODE HELPER
// Priority:
// 1. Purchase Form / Existing PO HSN
// 2. Product HSN Master
// ==========================================

async function getHsnCode(run, itemName, fallback = '') {
  const enteredHsn = String(fallback || '').trim();

  // Purchase Form / Existing PO HSN gets priority.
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
// GET
// 1. Fetch all purchase orders
// 2. Fetch HSN for Print Modal
// ==========================================

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);

    const hsnForItem = searchParams.get('hsnForItem');

    // HSN Auto Fetch for Print Modal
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
        {
          hsnCode: rows[0]?.hsn_code || '',
        },
        { status: 200 }
      );
    }

    // Normal Purchase Orders List
    const results = await query({
      query: `
        SELECT *
        FROM purchase_orders
        ORDER BY created_at DESC
      `,
    });

    return NextResponse.json(
      {
        orders: results.map(mapOrder),
      },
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
// POST - CREATE PURCHASE ORDER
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
      return NextResponse.json(
        { error: 'Please select a valid company.' },
        { status: 400 }
      );
    }

    const quantity = Number(qty);
    const price = Number(billingPrice);

    if (
      !manufacturerName?.trim() ||
      !itemName?.trim() ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      !Number.isFinite(price) ||
      price < 0
    ) {
      return NextResponse.json(
        { error: 'Please enter valid required fields.' },
        { status: 400 }
      );
    }

    const year = new Date().getFullYear();
    const companyName = COMPANIES[companyCode];
    const orderId = id || randomUUID();

    const result = await transaction(async (run) => {

      // Entered HSN first, Master HSN second.
      const resolvedHsn = await getHsnCode(
        run,
        itemName.trim(),
        hsnCode
      );

      // Company-wise and year-wise sequence generation.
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
          qtyUnit || 'KG',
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
      { status: 500 }
    );
  }
}

// ==========================================
// PUT - UPDATE PURCHASE ORDER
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
      return NextResponse.json(
        { error: 'ID is required.' },
        { status: 400 }
      );
    }

    const updatedRows = await transaction(async (run) => {

      // Entered HSN first, Master HSN second.
      const resolvedHsn = await getHsnCode(
        run,
        itemName,
        hsnCode
      );

      return await run(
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
          manufacturerName,
          itemName,
          resolvedHsn,
          packaging || null,
          Number(qty),
          qtyUnit || 'KG',
          Number(actualPrice) || 0,
          Number(discount) || 0,
          discountType || 'amount',
          Number(billingPrice),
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
    });

    if (!updatedRows.length) {
      return NextResponse.json(
        { error: 'Purchase Order not found.' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      { message: 'Purchase Order updated successfully' },
      { status: 200 }
    );

  } catch (error) {
    console.error('PUT Purchase Order Error:', error);

    return NextResponse.json(
      { error: error.message },
      { status: 500 }
    );
  }
}

// ==========================================
// PATCH - SAVE PRINT DETAILS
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
      return NextResponse.json(
        { error: 'Purchase Order ID is required.' },
        { status: 400 }
      );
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
      return NextResponse.json(
        { error: 'Please enter a valid GST rate between 0 and 100.' },
        { status: 400 }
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

      // Existing PO HSN first, Master HSN second.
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
      { status: 500 }
    );
  }
}

// ==========================================
// DELETE - PURCHASE ORDER
// ==========================================

export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json(
        { error: 'ID is required' },
        { status: 400 }
      );
    }

    const deletedRows = await query({
      query: `
        DELETE FROM purchase_orders
        WHERE id = ?
        RETURNING id
      `,
      values: [id],
    });

    if (!deletedRows.length) {
      return NextResponse.json(
        { error: 'Purchase Order not found.' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      { message: 'Purchase Order deleted' },
      { status: 200 }
    );

  } catch (error) {
    console.error('DELETE Purchase Order Error:', error);

    return NextResponse.json(
      { error: error.message },
      { status: 500 }
    );
  }
}
