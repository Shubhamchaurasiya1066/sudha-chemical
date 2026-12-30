import { NextResponse, connection } from 'next/server';
import { unstable_rethrow } from 'next/navigation';
import { query, transaction } from '@/lib/db';
import { verifyOrigin } from '@/lib/verifyOrigin';
import { requireAuth } from '@/lib/requireAuth';

const COMPANIES = [
  'SUDHA CORE CHEMICAL PRIVATE LTD., GWALIOR',
  'SUDHA CHEMICAL COMPANY, GWALIOR',
];
const json = (body, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store' },
});
class InputError extends Error {}
class NotFound extends Error {}
function fail(message) { throw new InputError(message); }
function handleError(error) {
  unstable_rethrow(error);
  if (error instanceof InputError || error instanceof SyntaxError)
    return json({ success: false, error: error.message }, 400);
  if (error instanceof NotFound)
    return json({ success: false, error: 'Bill not found' }, 404);
  if (['22003','22001','22007','22008','22P02','23514'].includes(error.code))
    return json({ success: false, error: 'Invalid bill data or amount' }, 400);
  console.error('Travel allowance API:', error.code || error.name);
  return json({ success: false, error: 'Internal server error' }, 500);
}
async function authorize(request, write = false) {
  await connection();
  const { error } = await requireAuth(['admin', 'staff']);
  if (error) return error;
  return (write && verifyOrigin(request)) || null;
}
function text(value, label, max, required = false) {
  if (value == null) value = '';
  if (typeof value !== 'string') fail(`${label} must be text`);
  value = value.trim();
  if (required && !value) fail(`${label} is required`);
  if (value.length > max) fail(`${label} is too long`);
  return value;
}
function date(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01' || value > '2099-12-31') fail(`Invalid ${label}`);
  const d = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== value) fail(`Invalid ${label}`);
  return value;
}
// Use integer paise to avoid floating-point currency summation errors.
const MAX = 999999999999999n;
function cents(value, label, max = MAX) {
  if (value == null || value === '') value = '0';
  if (!['string','number'].includes(typeof value)) fail(`Invalid ${label}`);
  const s = String(value).trim();
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(s)) fail(`${label} must be non-negative with at most 2 decimal places`);
  const [a,b=''] = s.split('.');
  const n = BigInt(a)*100n + BigInt(b.padEnd(2,'0'));
  if (n > max) fail(`${label} exceeds allowed limit`);
  return n;
}
function decimal(n) { return `${n/100n}.${String(n%100n).padStart(2,'0')}`; }
function getId(request, required = true) {
  const id = new URL(request.url).searchParams.get('id');
  if (id === null && !required) return null;
  if (!id || !/^[1-9]\d{0,15}$/.test(id) || !Number.isSafeInteger(Number(id))) fail('Invalid bill ID');
  return id;
}
function validate(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) fail('Invalid request body');
  if (!COMPANIES.includes(b.companyName)) fail('Invalid company name');
  if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 100) fail('Enter 1 to 100 expense entries');
  let total = 0n;
  const items = b.items.map((r,i) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) fail(`Invalid entry ${i+1}`);
    const entryDate = date(r.date, 'Date');
    const fare = cents(r.fare, 'Fare');
    const local = cents(r.localConveyance, 'Local Conveyance');
    const lodging = cents(r.lodging, 'Lodging');
    const food = cents(r.food, 'Food');
    const phone = cents(r.phone, 'Phone');
    const misc = cents(r.misc, 'Miscellaneous');
    const expenses = [fare, local, lodging, food, phone, misc];
    total += expenses.reduce((a,v)=>a+v,0n);
    if (total > MAX) fail('Total charges exceed allowed limit');
    const time = text(r.time,'Time',20);
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail(`Entry ${i+1}: invalid time`);
    const particulars = text(r.particulars,'Particulars',200,true);
    return [i+1, particulars, entryDate, '', entryDate, time, decimal(phone),
      decimal(local), decimal(fare), decimal(food), decimal(lodging), decimal(misc),
      entryDate, time || null, particulars, decimal(fare), decimal(local),
      decimal(lodging), decimal(phone), decimal(misc)];
  });
  return { items, header: [b.companyName, text(b.empId,'Employee ID',50,true),
    text(b.empName,'Employee Name',150,true), text(b.designation,'Designation',150),
    text(b.remarks,'Remarks',150), decimal(total), '0.00'] };
}
async function loadBill(run,id) {
  const rows = await run('SELECT * FROM public.travel_allowances WHERE id = $1', [id]);
  if (!rows.length) throw new NotFound();
  const items = await run(`SELECT *, from_date::text AS from_date, to_date::text AS to_date,
      entry_date::text AS entry_date, to_char(entry_time, 'HH24:MI') AS entry_time
    FROM public.travel_allowance_items WHERE travel_allowance_id = $1 ORDER BY serial_no`, [id]);
  return { ...rows[0], items };
}
export async function GET(request) {
  try {
    const error = await authorize(request); if (error) return error;
    const id = getId(request,false);
    if (id) {
      const data = await transaction(async run => {
        await run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        return loadBill(run,id);
      });
      return json({ success:true, data });
    }
    const data = await query({ query: 'SELECT * FROM public.travel_allowances ORDER BY created_at DESC, id DESC' });
    return json({ success:true, data });
  } catch (error) { return handleError(error); }
}
async function save(request, edit) {
  try {
    const error = await authorize(request,true); if (error) return error;
    const id = edit ? getId(request) : null;
    const { header, items } = validate(await request.json());
    const data = await transaction(async run => {
      let billId = id;
      if (edit) {
        const rows = await run(`UPDATE public.travel_allowances SET company_name=$1, emp_id=$2,
          emp_name=$3, designation=$4, department=$5, remarks=$5, total_charges=$6, cash_advance=$7,
          updated_at=CURRENT_TIMESTAMP WHERE id=$8 RETURNING id`, [...header,id]);
        if (!rows.length) throw new NotFound();
        await run('DELETE FROM public.travel_allowance_items WHERE travel_allowance_id=$1',[id]);
      } else {
        const rows = await run(`INSERT INTO public.travel_allowances
          (company_name,emp_id,emp_name,designation,department,remarks,total_charges,cash_advance)
          VALUES ($1,$2,$3,$4,$5,$5,$6,$7) RETURNING id`,header);
        billId = rows[0].id;
      }
      for (const item of items) {
        await run(`INSERT INTO public.travel_allowance_items
          (travel_allowance_id,serial_no,from_place,from_date,to_place,to_date,purpose,kms,
           mode_of_travel,transport,food,accommodation,others,entry_date,entry_time,
           particulars,fare,local_conveyance,lodging,phone,misc)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,[billId,...item]);
      }
      return loadBill(run,billId);
    });
    return json({success:true,message:edit?'Bill updated successfully':'Bill created successfully',data},edit?200:201);
  } catch (error) { return handleError(error); }
}
export async function POST(request) { return save(request,false); }
export async function PUT(request) { return save(request,true); }
export async function DELETE(request) {
  try {
    const error = await authorize(request,true); if (error) return error;
    const id = getId(request);
    const rows = await query({query:'DELETE FROM public.travel_allowances WHERE id = ? RETURNING id',values:[id]});
    if (!rows.length) throw new NotFound();
    return json({success:true,message:'Bill deleted successfully'});
  } catch (error) { return handleError(error); }
}
