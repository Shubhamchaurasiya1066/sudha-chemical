import { query, transaction } from '@/lib/db';
import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/requireAuth';
import {
  normalizeInventoryUnit,
  remainingReservationQty,
} from '@/lib/inventory-validation.mjs';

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

// --------------------------------------------------
// GET: Fetch all Sales Orders
// --------------------------------------------------
export async function GET() {
  try {
    const { error } = await requireAuth();
    if (error) return error;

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
        ORDER BY s.created_at DESC
      `,
    });

    const orders = results.map((row) => {
      const orderedQty = Number(row.qty) || 0;
      const dispatchedQty = Number(row.dispatched_qty) || 0;
      const remainingQty = remainingReservationQty(orderedQty, dispatchedQty);

      return {
        id: row.id,
        orderNumber: row.order_number,

        companyCode: row.company_code,
        companyName: getCompanyName(
          row.company_code,
          row.company_name
        ),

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

    return NextResponse.json({ orders }, { status: 200 });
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
    const { error } = await requireAuth();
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
      qty,
      qtyUnit,
      rate,
      freight,
      exFor,
      paymentTerms,
      gstExtra,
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

    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(orderDate || '')) || Number.isNaN(Date.parse(`${orderDate}T00:00:00Z`))) {
      return NextResponse.json({ error: 'Please enter a valid order date.' }, { status: 400 });
    }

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

    await transaction(async (run) => {
      await run(`
        INSERT INTO sales_orders (
          id,
          order_number,
          company_code,
          company_name,
          manufacturer_name,
          place,
          customer_name,
          customer_address,
          customer_number,
          customer_email,
          purchase_number,
          shipping_address,
          item_name,
          qty,
          qty_unit,
          rate,
          freight,
          ex_for,
          payment_terms,
          gst_extra,
          other_person_name,
          broker_name,
          broker_contact,
          broker_email,
          filled_by,
          order_date,
          status
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
          $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27
        )
      `, [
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
        String(itemName).trim(),
        Number(qty),
        unit,
        Number(rate),
        Number(freight || 0),
        exFor || null,
        paymentTerms || null,
        Boolean(gstExtra),
        otherPersonName || null,
        brokerName || null,
        brokerContactNumber || null,
        brokerEmailId || null,
        filledBy || null,
        orderDate || null,
        'Pending',
      ]);
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Sales Order saved successfully.',
        companyCode,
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
    const { error } = await requireAuth();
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
      qty,
      qtyUnit,
      rate,
      freight,
      exFor,
      paymentTerms,
      gstExtra,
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

    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(orderDate || '')) || Number.isNaN(Date.parse(`${orderDate}T00:00:00Z`))) {
      return NextResponse.json({ error: 'Please enter a valid order date.' }, { status: 400 });
    }

    const unit = normalizeInventoryUnit(qtyUnit);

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

    const result = await transaction(async (run) => {
      const existing = await run(
        `SELECT * FROM sales_orders WHERE id = $1 FOR UPDATE`,
        [id]
      );

      const current = existing[0];
      if (!current) return { notFound: true };

      const dispatchedRows = await run(
        `SELECT COALESCE(SUM(qty), 0) AS dispatched_qty
         FROM dispatch_orders
         WHERE sales_order_id = $1`,
        [id]
      );
      const dispatchedQty = Number(dispatchedRows[0]?.dispatched_qty) || 0;

      if (Number(qty) < dispatchedQty) {
        return {
          quantityConflict: true,
          dispatchedQty,
          currentUnit: current.qty_unit,
        };
      }

      const companyChanged = companyCode !== current.company_code;
      const stockDetailsChanged =
        String(itemName).trim() !== current.item_name ||
        unit !== String(current.qty_unit || '').trim().toUpperCase() ||
        manufacturerName !== current.manufacturer_name ||
        place !== current.place;

      if (dispatchedQty > 0 && (companyChanged || stockDetailsChanged)) {
        return { stockDetailsConflict: true };
      }

      await run(`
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
          qty = $12,
          qty_unit = $13,
          rate = $14,
          freight = $15,
          ex_for = $16,
          payment_terms = $17,
          gst_extra = $18,
          other_person_name = $19,
          broker_name = $20,
          broker_contact = $21,
          broker_email = $22,
          filled_by = $23,
          order_date = $24
        WHERE id = $25
      `, [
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
        String(itemName).trim(),
        Number(qty),
        unit,
        Number(rate),
        Number(freight || 0),
        exFor || null,
        paymentTerms || null,
        Boolean(gstExtra),
        otherPersonName || null,
        brokerName || null,
        brokerContactNumber || null,
        brokerEmailId || null,
        filledBy || null,
        orderDate,
        id,
      ]);

      return { updated: true };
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
        { status: 400 }
      );
    }

    if (result.stockDetailsConflict) {
      return NextResponse.json(
        {
          error: 'Company, item, unit, manufacturer and destination cannot change after dispatch has started.',
        },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: 'Sales Order updated successfully.',
        companyCode,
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
      const existing = await run(
        `SELECT id FROM sales_orders WHERE id = $1 FOR UPDATE`,
        [id]
      );

      if (!existing.length) return { notFound: true };

      const linkedDispatches = await run(
        `SELECT
           COUNT(*) AS count,
           COALESCE(SUM(qty), 0) AS dispatched_qty
         FROM dispatch_orders
         WHERE sales_order_id = $1`,
        [id]
      );

      if (Number(linkedDispatches[0]?.count) > 0) {
        return { hasDispatches: true };
      }

      const deletedRows = await run(
        `DELETE FROM sales_orders WHERE id = $1 RETURNING id`,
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
      { error: 'Failed to delete Sales Order.' },
      { status: 500 }
    );
  }
}
