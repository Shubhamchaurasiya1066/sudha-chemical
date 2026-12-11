import { query, transaction } from '@/lib/db';
import { NextResponse } from 'next/server';

function formatDate(dateString) {
    if (!dateString) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) return dateString;
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) return null;
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function text(value) {
    return String(value ?? '').trim();
}

function validateNumbers(body) {
    const qty = Number(body.qty);
    const rate = Number(body.rate);
    const gst = Number(body.gst || 0);
    const freight = Number(body.freight || 0);
    if (!Number.isFinite(qty) || qty <= 0) throw new Error('Dispatch quantity must be greater than zero.');
    if (!Number.isFinite(rate) || rate < 0) throw new Error('Rate must be a non-negative number.');
    if (!Number.isFinite(gst) || gst < 0) throw new Error('GST must be a non-negative number.');
    if (!Number.isFinite(freight) || freight < 0) throw new Error('Freight must be a non-negative number.');
    return { qty, rate, gst, freight };
}

function mapOrder(row) {
    return {
        id: row.id,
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

export async function GET() {
    try {
        const results = await query({
            query: `SELECT d.*, s.order_number AS sales_order_number
                FROM dispatch_orders d
                LEFT JOIN sales_orders s ON s.id = d.sales_order_id
                ORDER BY d.created_at DESC`,
        });
        return NextResponse.json({ success: true, orders: results.map(mapOrder) });
    } catch (error) {
        console.error('Dispatch GET error:', error);
        return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }
}

async function linkedSale(run, salesOrderId, dispatchId = null) {
    if (!salesOrderId) return null;
    const sales = await run('SELECT * FROM sales_orders WHERE id = $1 FOR UPDATE', [salesOrderId]);
    if (!sales.length) throw new Error('Linked sales order was not found.');
    const totals = await run(
        `SELECT COALESCE(SUM(qty), 0) AS dispatched_qty
         FROM dispatch_orders
         WHERE sales_order_id = $1 AND ($2::bigint IS NULL OR id <> $2::bigint)`,
        [salesOrderId, dispatchId],
    );
    return { ...sales[0], dispatchedQty: Number(totals[0].dispatched_qty) || 0 };
}

function dispatchValues(body, sale) {
    const numbers = validateNumbers(body);
    if (!text(body.customerName) || !text(body.itemName) || !text(body.transportName)) {
        throw new Error('Customer, item and transport are required.');
    }
    if (sale && numbers.qty > Number(sale.qty) - sale.dispatchedQty) {
        const remaining = Math.max(Number(sale.qty) - sale.dispatchedQty, 0);
        throw new Error(`Only ${remaining} ${sale.qty_unit} is remaining in Sales Order ${sale.order_number}.`);
    }

    const itemName = sale ? sale.item_name : text(body.itemName);
    const qtyUnit = sale ? sale.qty_unit : text(body.qtyUnit) || 'KG';
    const rate = sale ? Number(sale.rate) : numbers.rate;
    const customerName = sale ? sale.customer_name : text(body.customerName);
    const place = sale ? sale.place : text(body.place);
    const baseAmount = numbers.qty * rate;
    const totalAmount = baseAmount + (baseAmount * numbers.gst) / 100 + numbers.freight;

    return [
        formatDate(body.date), text(body.godownLocation), customerName, place, itemName,
        rate, numbers.gst, numbers.qty, qtyUnit, text(body.transportName), numbers.freight,
        text(body.paymentTerms), text(body.invoiceNumber), totalAmount, sale?.id || null,
    ];
}

export async function POST(request) {
    try {
        const body = await request.json();
        await transaction(async (run) => {
            const sale = await linkedSale(run, text(body.salesOrderId) || null);
            const values = dispatchValues(body, sale);
            await run(
                `INSERT INTO dispatch_orders
                (date, godown_location, customer_name, place, item_name, rate, gst, qty, qty_unit,
                 transport_name, freight, payment_terms, invoice_number, total_amount, sales_order_id)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
                values,
            );
        });
        return NextResponse.json({ success: true, message: 'Dispatch Order saved successfully.' }, { status: 201 });
    } catch (error) {
        console.error('Dispatch POST error:', error);
        return NextResponse.json({ success: false, message: error.message }, { status: error.code ? 500 : 400 });
    }
}

export async function PUT(request) {
    try {
        const body = await request.json();
        const id = Number(body.id);
        if (!Number.isInteger(id) || id <= 0) {
            return NextResponse.json({ success: false, message: 'Valid dispatch ID is required.' }, { status: 400 });
        }
        await transaction(async (run) => {
            const existing = await run('SELECT * FROM dispatch_orders WHERE id = $1 FOR UPDATE', [id]);
            if (!existing.length) throw new Error('Dispatch record was not found.');
            const salesOrderId = text(body.salesOrderId) || existing[0].sales_order_id || null;
            const sale = await linkedSale(run, salesOrderId, id);
            const values = dispatchValues(body, sale);
            await run(
                `UPDATE dispatch_orders SET
                 date=$1, godown_location=$2, customer_name=$3, place=$4, item_name=$5, rate=$6,
                 gst=$7, qty=$8, qty_unit=$9, transport_name=$10, freight=$11, payment_terms=$12,
                 invoice_number=$13, total_amount=$14, sales_order_id=$15 WHERE id=$16`,
                [...values, id],
            );
        });
        return NextResponse.json({ success: true, message: 'Dispatch Order updated successfully.' });
    } catch (error) {
        console.error('Dispatch PUT error:', error);
        return NextResponse.json({ success: false, message: error.message }, { status: error.code ? 500 : 400 });
    }
}

export async function DELETE(request) {
    try {
        const id = new URL(request.url).searchParams.get('id');
        if (!id) return NextResponse.json({ success: false, message: 'ID is required.' }, { status: 400 });
        const deleted = await query({ query: 'DELETE FROM dispatch_orders WHERE id = ? RETURNING id', values: [id] });
        if (!deleted.length) return NextResponse.json({ success: false, message: 'Dispatch record was not found.' }, { status: 404 });
        return NextResponse.json({ success: true, message: 'Dispatch Order deleted.' });
    } catch (error) {
        console.error('Dispatch DELETE error:', error);
        return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }
}
