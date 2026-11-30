import { NextResponse } from 'next/server';
import { query, transaction } from '@/lib/db';
import { requireAuth } from '@/lib/requireAuth';
const MAX = 10 * 1024 * 1024;
const types = {pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
const json = (data,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const id = (req,key)=>{const v=new URL(req.url).searchParams.get(key);return v&&/^\d+$/.test(v)&&Number(v)>0&&Number(v)<=2147483647?Number(v):null;};
const fail=e=>{if(e.status)return json({success:false,message:e.message},e.status);console.error('Tender attachment:',e);return json({success:false,message:'Attachment operation failed.'},500);};
export async function POST(req){try{
 const {error}=await requireAuth(['admin','staff']);if(error)return error;
 const tenderId=id(req,'stage2Id');const type=new URL(req.url).searchParams.get('type');
 if(!tenderId||!['PO','SD'].includes(type))return json({success:false,message:'Invalid tender or attachment type.'},400);
 let name;try{name=decodeURIComponent(req.headers.get('x-file-name')||'').split(/[\\/]/).pop();}catch{return json({success:false,message:'Invalid filename.'},400);}
 const ext=name.split('.').pop().toLowerCase();const mime=Object.hasOwn(types,ext)?types[ext]:null;
 if(!name||name.length>255||/[\x00-\x1f\x7f]/.test(name)||!mime)return json({success:false,message:'Unsupported filename or format.'},400);
 if(Number(req.headers.get('content-length'))>MAX)return json({success:false,message:'Maximum 10 MB per file.'},413);
 const reader=req.body?.getReader();if(!reader)return json({success:false,message:'Missing file.'},400);
 const chunks=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX){await reader.cancel();return json({success:false,message:'Maximum 10 MB per file.'},413);}chunks.push(Buffer.from(value));}
 if(!size)return json({success:false,message:'Empty file.'},400);
 const bytes=Buffer.concat(chunks);
 const valid=ext==='pdf'?bytes.subarray(0,5).toString()==='%PDF-':ext==='png'?bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):['jpg','jpeg'].includes(ext)?bytes.subarray(0,3).equals(Buffer.from('ffd8ff','hex')):['docx','xlsx'].includes(ext)?bytes.subarray(0,4).equals(Buffer.from('504b0304','hex')):bytes.subarray(0,8).equals(Buffer.from('d0cf11e0a1b11ae1','hex'));
 if(!valid)return json({success:false,message:'File content does not match its extension.'},400);const rows=await transaction(async run=>{
 const parent=await run('SELECT s.id,t.award_status FROM tender_stage2 s JOIN tenders t ON t.id=s.tender_id WHERE s.id=$1 FOR UPDATE OF t,s',[tenderId]);
 if(!parent.length)throw Object.assign(new Error('PO not found.'),{status:404});
 if(parent[0].award_status!=='Awarded')throw Object.assign(new Error('Tender is no longer awarded.'),{status:409});
 if(type==='SD'&&!(await run('SELECT 1 FROM tender_stage2_sd WHERE stage2_id=$1',[tenderId])).length)throw Object.assign(new Error('Save SD payment details first.'),{status:409});
 return run('INSERT INTO tender_stage2_attachments(stage2_id,attachment_type,file_name,mime_type,file_size,file_data) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[tenderId,type,name,mime,size,bytes]);
 });
 return rows.length?json({success:true,id:rows[0].id},201):json({success:false,message:'Tender not found.'},404);
 }catch(e){return fail(e);}}
export async function GET(req){try{const {error}=await requireAuth(['admin','staff']);if(error)return error;const attachmentId=id(req,'id');if(!attachmentId)return json({success:false,message:'Invalid ID.'},400);
 const rows=await query({query:'SELECT file_name,mime_type,file_data FROM tender_stage2_attachments WHERE id=?',values:[attachmentId]});const a=rows[0];if(!a?.file_data)return json({success:false,message:'File not found.'},404);
 const inline=new URL(req.url).searchParams.get('view')==='1'&&['application/pdf','image/png','image/jpeg'].includes(a.mime_type);
 return new Response(new Uint8Array(a.file_data),{headers:{'Content-Type':inline?a.mime_type:'application/octet-stream','Content-Disposition':`${inline?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(a.file_name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16))}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"sandbox; default-src 'none'"}});
 }catch(e){return fail(e);}}
export async function DELETE(req){try{const {error}=await requireAuth(['admin','staff']);if(error)return error;const attachmentId=id(req,'id');if(!attachmentId)return json({success:false,message:'Invalid ID.'},400);const rows=await query({query:'DELETE FROM tender_stage2_attachments WHERE id=? RETURNING id',values:[attachmentId]});return rows.length?json({success:true}):json({success:false,message:'File not found.'},404);}catch(e){return fail(e);}}