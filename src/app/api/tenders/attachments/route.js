import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { query } from '@/lib/db';
import { requireAuth } from '@/lib/requireAuth';
const MAX = 10 * 1024 * 1024;
const types = {pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
const json = (data,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const id = (req,key)=>{const v=new URL(req.url).searchParams.get(key);return v&&/^\d+$/.test(v)&&Number(v)>0&&Number(v)<=2147483647?Number(v):null;};
const fail=e=>{console.error('Tender attachment:',e);return json({success:false,message:'Attachment operation failed.'},500);};
export async function POST(req){try{
 const {error}=await requireAuth(['admin','staff']);if(error)return error;
 const tenderId=id(req,'tenderId');const type=new URL(req.url).searchParams.get('type');
 if(!tenderId||!['BID','EMD'].includes(type))return json({success:false,message:'Invalid tender or attachment type.'},400);
 let name;try{name=decodeURIComponent(req.headers.get('x-file-name')||'').split(/[\\/]/).pop();}catch{return json({success:false,message:'Invalid filename.'},400);}
 const ext=name.split('.').pop().toLowerCase();const mime=Object.hasOwn(types,ext)?types[ext]:null;
 if(!name||name.length>255||/[\x00-\x1f\x7f]/.test(name)||!mime)return json({success:false,message:'Unsupported filename or format.'},400);
 if(Number(req.headers.get('content-length'))>MAX)return json({success:false,message:'Maximum 10 MB per file.'},413);
 const reader=req.body?.getReader();if(!reader)return json({success:false,message:'Missing file.'},400);
 const chunks=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX){await reader.cancel();return json({success:false,message:'Maximum 10 MB per file.'},413);}chunks.push(Buffer.from(value));}
 if(!size)return json({success:false,message:'Empty file.'},400);
 const bytes=Buffer.concat(chunks);const rows=await query({query:`INSERT INTO tender_attachments(tender_id,attachment_type,file_name,storage_key,mime_type,file_size,file_data) SELECT id,?,?,?,?,?,? FROM tenders WHERE id=? RETURNING id`,values:[type,name,randomUUID(),mime,size,bytes,tenderId]});
 return rows.length?json({success:true,id:rows[0].id},201):json({success:false,message:'Tender not found.'},404);
 }catch(e){return fail(e);}}
export async function GET(req){try{const {error}=await requireAuth(['admin','staff']);if(error)return error;const attachmentId=id(req,'id');if(!attachmentId)return json({success:false,message:'Invalid ID.'},400);
 const rows=await query({query:'SELECT file_name,mime_type,file_data FROM tender_attachments WHERE id=?',values:[attachmentId]});const a=rows[0];if(!a?.file_data)return json({success:false,message:'File not found.'},404);
 const inline=new URL(req.url).searchParams.get('view')==='1'&&['application/pdf','image/png','image/jpeg'].includes(a.mime_type);
 return new Response(new Uint8Array(a.file_data),{headers:{'Content-Type':inline?a.mime_type:'application/octet-stream','Content-Disposition':`${inline?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(a.file_name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16))}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"sandbox; default-src 'none'"}});
 }catch(e){return fail(e);}}
export async function DELETE(req){try{const {error}=await requireAuth(['admin','staff']);if(error)return error;const attachmentId=id(req,'id');if(!attachmentId)return json({success:false,message:'Invalid ID.'},400);const rows=await query({query:'DELETE FROM tender_attachments WHERE id=? RETURNING id',values:[attachmentId]});return rows.length?json({success:true}):json({success:false,message:'File not found.'},404);}catch(e){return fail(e);}}