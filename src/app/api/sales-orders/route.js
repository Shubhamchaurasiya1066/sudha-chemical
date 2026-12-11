import { query } from '@/lib/db';
import { NextResponse } from 'next/server';

// 1. GET: Saare sales orders fetch karne ke liye
export async function GET() {
  try {
    const results = await query({
      query: `SELECT s.*,
        COALESCE(d.dispatched_qty, 0) AS dispatched_qty,
        COALESCE(d.dispatch_count, 0) AS dispatch_count
        FROM sales_orders s
        LEFT JOIN (
          SELECT sales_order_id, SUM(qty) AS dispatched_qty, COUNT(*) AS dispatch_count
          FROM dispatch_orders
          WHERE sales_order_id IS NOT NULL
          GROUP BY sales_order_id
        ) d ON d.sales_order_id = s.id
        ORDER BY s.created_at DESC`,
    });
    
    const orders = results.map(row => {
      const orderedQty = Number(row.qty) || 0;
      const dispatchedQty = Number(row.dispatched_qty) || 0;
      const remainingQty = Math.max(orderedQty - dispatchedQty, 0);
      return ({
      id: row.id,
      orderNumber: row.order_number,
      companyName: row.company_name,
      manufacturerName: row.manufacturer_name,
      place: row.place,
      customerName: row.customer_name,
      customerAddress: row.customer_address,
      customerNumber: row.customer_number,
      emailId: row.customer_email,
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
      dispatchStatus: dispatchedQty <= 0 ? 'Pending' : remainingQty > 0 ? 'Partially Dispatched' : 'Fully Dispatched',
    });
    });

    return NextResponse.json({ orders }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// 2. POST: Naya sales order save karne ke liye
export async function POST(request) {
  try {
    const body = await request.json();
    const {
      id, orderNumber, companyName, manufacturerName, place,
      customerName, customerAddress, customerNumber, emailId,
      itemName, qty, qtyUnit, rate, freight, exFor, paymentTerms,
      gstExtra, otherPersonName, brokerName, brokerContactNumber,
      brokerEmailId, filledBy, orderDate
    } = body;

    await query({
      query: `INSERT INTO sales_orders 
        (id, order_number, company_name, manufacturer_name, place, 
         customer_name, customer_address, customer_number, customer_email, 
         item_name, qty, qty_unit, rate, freight, ex_for, payment_terms, 
         gst_extra, other_person_name, broker_name, broker_contact, 
         broker_email, filled_by, order_date) 
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      values: [
        id, orderNumber, companyName, manufacturerName, place,
        customerName, customerAddress, customerNumber, emailId,
        itemName, qty, qtyUnit, rate, freight, exFor, paymentTerms,
        Boolean(gstExtra), otherPersonName, brokerName, brokerContactNumber,
        brokerEmailId, filledBy, orderDate
      ],
    });

    return NextResponse.json({ message: 'Sales Order saved successfully' }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// 3. PUT: Order Edit (Update) karne ke liye
export async function PUT(request) {
  try {
    const body = await request.json();
    const {
      id, companyName, manufacturerName, place, customerName, customerAddress,
      customerNumber, emailId, itemName, qty, qtyUnit, rate, freight, exFor,
      paymentTerms, gstExtra, otherPersonName, brokerName, brokerContactNumber,
      brokerEmailId, filledBy
    } = body;

    const existing = await query({
      query: `SELECT s.*, COALESCE(SUM(d.qty), 0) AS dispatched_qty
        FROM sales_orders s
        LEFT JOIN dispatch_orders d ON d.sales_order_id = s.id
        WHERE s.id = ?
        GROUP BY s.id`,
      values: [id],
    });
    const current = existing[0];
    if (!current) return NextResponse.json({ error: 'Sales Order not found' }, { status: 404 });

    const dispatchedQty = Number(current.dispatched_qty) || 0;
    if (Number(qty) < dispatchedQty) {
      return NextResponse.json({ error: `Quantity cannot be less than already dispatched quantity (${dispatchedQty} ${current.qty_unit}).` }, { status: 400 });
    }
    if (dispatchedQty > 0 && (itemName !== current.item_name || qtyUnit !== current.qty_unit || manufacturerName !== current.manufacturer_name || place !== current.place)) {
      return NextResponse.json({ error: 'Item, unit, manufacturer and destination cannot change after dispatch has started.' }, { status: 400 });
    }

    await query({
      query: `UPDATE sales_orders SET 
        company_name = ?, manufacturer_name = ?, place = ?, customer_name = ?, 
        customer_address = ?, customer_number = ?, customer_email = ?, 
        item_name = ?, qty = ?, qty_unit = ?, rate = ?, freight = ?, ex_for = ?, 
        payment_terms = ?, gst_extra = ?, other_person_name = ?, broker_name = ?, 
        broker_contact = ?, broker_email = ?, filled_by = ? 
        WHERE id = ?`,
      values: [
        companyName, manufacturerName, place, customerName, customerAddress,
        customerNumber, emailId, itemName, qty, qtyUnit, rate, freight, exFor,
        paymentTerms, Boolean(gstExtra), otherPersonName, brokerName, brokerContactNumber,
        brokerEmailId, filledBy, id
      ],
    });

    return NextResponse.json({ message: 'Sales Order updated successfully' }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// 4. DELETE: Order delete karne ke liye
export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) return NextResponse.json({ error: "ID is required" }, { status: 400 });

    const linkedDispatches = await query({
      query: 'SELECT COUNT(*) AS count FROM dispatch_orders WHERE sales_order_id = ?',
      values: [id],
    });
    if (Number(linkedDispatches[0]?.count) > 0) {
      return NextResponse.json({ error: 'This sales order has dispatch records and cannot be deleted.' }, { status: 409 });
    }

    await query({
      query: 'DELETE FROM sales_orders WHERE id = ?',
      values: [id],
    });

    return NextResponse.json({ message: 'Sales Order deleted' }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
