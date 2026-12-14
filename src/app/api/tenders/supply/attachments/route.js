import { NextResponse, connection } from 'next/server';
import { transaction } from '@/lib/db';
import { requireAuth } from '@/lib/requireAuth';
import { verifyOrigin } from '@/lib/verifyOrigin';
import { unstable_rethrow } from 'next/navigation';
const MAX=4*1024*1024, TOTAL=50*1024*1024;
const json=(data,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
function stop(message,status=400){throw Object.assign(new Error(message),{status});}
function id(v){if(!/^\d+$/.test(v||'')||Number(v)<1||Number(v)>2147483647)stop('Invalid ID');return Number(v);}
const types={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
async function handle(req,method){await connection();try{
 const {user,error}=await requireAuth(method==='DELETE'?['admin']:['admin','staff']);if(error)return error;
 if(method!=='GET'){const invalid=verifyOrigin(req);if(invalid)return invalid;}
 const params=new URL(req.url).searchParams;
 if(method==='POST'){
 const bid=id(params.get('billId'));let name;try{name=decodeURIComponent(req.headers.get('x-file-name')||'');}catch{stop('Invalid file name');}
 if(!name||name.length>250||/[\x00-\x1f\x7f/\\]/.test(name))stop('Invalid file name');
 const ext=name.split('.').pop().toLowerCase();if(!Object.hasOwn(types,ext))stop('Unsupported file type');
 if(Number(req.headers.get('content-length'))>MAX)stop('File exceeds 4 MiB',413);
 const reader=req.body?.getReader();if(!reader)stop('Missing file');const chunks=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX){await reader.cancel();stop('File exceeds 4 MiB',413);}chunks.push(Buffer.from(value));}if(!size)stop('Empty file');const data=Buffer.concat(chunks);
 const saved=await transaction(async run=>{const [bill]=await run('SELECT id FROM tender_stage3_bills WHERE id=$1 FOR UPDATE',[bid]);if(!bill)stop('Supply entry not found',404);const [usage]=await run('SELECT COALESCE(SUM(file_size),0)::text AS used FROM tender_stage3_attachments WHERE bill_id=$1',[bid]);if(Number(usage.used)+size>TOTAL)stop('Combined attachment limit is 50 MiB',413);const [row]=await run('INSERT INTO tender_stage3_attachments(bill_id,file_name,mime_type,file_size,file_data,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[bid,name,types[ext],size,data,user.username]);return row;});return json({success:true,id:saved.id},201);
 }
 const aid=id(params.get('id'));
 if(method==='DELETE'){const rows=await transaction(run=>run('DELETE FROM tender_stage3_attachments WHERE id=$1 RETURNING id',[aid]));if(!rows.length)stop('Attachment not found',404);return json({success:true});}
 const [file]=await transaction(run=>run('SELECT file_name,mime_type,file_data FROM tender_stage3_attachments WHERE id=$1',[aid]));if(!file)stop('Attachment not found',404);
 return new Response(new Uint8Array(file.file_data),{headers:{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(file.file_name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16)), 'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 }catch(e){unstable_rethrow(e);if(e.status)return json({success:false,message:e.message},e.status);console.error('Supply attachments',e);return json({success:false,message:'Attachment operation failed'},500);}}
export const GET=req=>handle(req,'GET');
export const POST=req=>handle(req,'POST');
export const DELETE=req=>handle(req,'DELETE');
