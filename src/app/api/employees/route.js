import { query } from '@/lib/db';
import { NextResponse, connection } from 'next/server';
import { requirePermission } from '@/lib/requireAuth';
import { verifyOrigin } from '@/lib/verifyOrigin';
import bcrypt from 'bcryptjs';
const fields=Object.entries({emp_name:'empName',emp_number:'empNumber',laptop_number:'laptopNumber',father_name:'fatherName',designation:'designation',department:'department',aadhar_no:'aadharNo',pan_no:'panNo',pf_no:'pfNo',esi_no:'esiNo',bank_name:'bankName',account_no:'accountNo',ifsc_code:'ifscCode',photo:'photo',cv_file_name:'cvFileName',cv_file_data:'cvFileData',joining_date:'joiningDate'});
const json=(data,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
function handleError(e){if(e.code==='23505')return json({error:'Employee ID already exists'},409);if(e.code==='23503')return json({error:'Employee is linked to other records and cannot be deleted'},409);if(e instanceof SyntaxError||['22001','22007','22008','22P02'].includes(e.code))return json({error:'Invalid employee data'},400);console.error('Employees API:',e.code||e.name);return json({error:'Internal server error'},500);}
async function auth(request) {
  await connection();

  const { error } = await requirePermission(
    'can_manage_employees'
  );

  return error || (request && verifyOrigin(request)) || null;
}
export async function GET(){try{const error=await auth();if(error)return error;const employees=await query({query:'SELECT *, joining_date::text AS joining_date FROM employees ORDER BY created_at DESC'});return json({employees});}catch(e){return handleError(e);}}
async function save(request,edit){try{const error=await auth(request);if(error)return error;const b=await request.json();if(!b||typeof b!=='object'||Array.isArray(b))return json({error:'Invalid request body'},400);if(typeof b.empId!=='string'||!b.empId.trim()||typeof b.empName!=='string'||!b.empName.trim())return json({error:'Employee ID and Name are required'},400);const id=b.empId.trim();b.empName=b.empName.trim();if(b.joiningDate!==undefined){const s=b.joiningDate;if(s===''||s===null)b.joiningDate=null;else {if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s)||s<'1900-01-01'||s>'2099-12-31')return json({error:'Invalid joining date'},400);const d=new Date(s+'T00:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==s)return json({error:'Invalid joining date'},400);}}
const selected=fields.filter(([col,key])=>!edit||col!=='joining_date'||b[key]!==undefined);for(const [,key] of selected){if(b[key]!=null&&typeof b[key]!=='string'&&typeof b[key]!=='number')return json({error:'Invalid '+key},400);}
const values=selected.map(([,key])=>b[key]??null);if(edit){const rows=await query({query:`UPDATE employees SET ${selected.map(([col])=>col+' = ?').join(',')} WHERE emp_id = ? RETURNING emp_id`,values:[...values,id]});if(!rows.length)return json({error:'Employee not found'},404);return json({message:'Employee updated successfully'});}await query({query:`INSERT INTO employees (emp_id,${selected.map(([col])=>col).join(',')}) VALUES (${Array(selected.length+1).fill('?').join(',')})`,values:[id,...values]});return json({message:'Employee added successfully'},201);}catch(e){return handleError(e);}}
export async function POST(request){return save(request,false);}
export async function PUT(request){return save(request,true);}
export async function DELETE(request){
  try{
    const error=await auth(request);if(error)return error;
    const body=await request.json();
    const empId=typeof body?.empId==='string'?body.empId.trim():'';
    const adminId=typeof body?.adminId==='string'?body.adminId.trim():'';
    const adminPassword=typeof body?.adminPassword==='string'?body.adminPassword:'';
    if(!empId||!adminId||!adminPassword)return json({error:'Employee ID, Admin ID and password are required'},400);
    const users=await query({query:'SELECT password FROM users WHERE username = ? AND role = ? LIMIT 1',values:[adminId,'admin']});
    const admin=users[0];
    const valid=admin&&typeof admin.password==='string'&&await bcrypt.compare(adminPassword,admin.password);
    if(!valid)return json({error:'Invalid admin ID or password'},401);
    const rows=await query({query:'DELETE FROM employees WHERE emp_id = ? RETURNING emp_id',values:[empId]});
    if(!rows.length)return json({error:'Employee not found'},404);
    return json({message:'Employee deleted successfully'});
  }catch(e){return handleError(e);}
}
