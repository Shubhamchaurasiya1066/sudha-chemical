import { NextResponse } from 'next/server';
import { query, transaction } from '@/lib/db';
import { requireAuth } from '@/lib/requireAuth';
import { unstable_rethrow } from 'next/navigation';
const json = (data,status=200) => NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const auth = () => requireAuth(['admin','staff']);
const fail = e => { unstable_rethrow(e); console.error('Tender API:',e); return e.code==='23505'?json({success:false,message:'Tender ID already exists.'},409):e.code==='23503'?json({success:false,message:'Cannot delete tender while dependent records exist. Remove Stage 2 PO first if applicable.'},409):json({success:false,message:'Tender operation failed.'},500); };
const text = v => typeof v==='string'?v.trim():'';
const numeric = (v,required=false) => { if(v==null||v===''){if(required)throw Error('Quantity is required.');return null;} if(!['number','string'].includes(typeof v)||!String(v).trim()||!Number.isFinite(Number(v))||Number(v)<0)throw Error('Invalid numeric value.');return Number(v); };
function validate(b){
 if(!b||!text(b.tenderId)||!text(b.partyName)||!/^\d{4}-\d{2}-\d{2}$/.test(b.tenderDate||''))throw Error('Tender ID, party and date are required.');
 const d=new Date(b.tenderDate+'T00:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==b.tenderDate)throw Error('Invalid date.');
 if(!['YES','NO'].includes(b.ra)||!['YES','NO'].includes(b.splitting))throw Error('Invalid RA or splitting.');
 const allowed={Pending:[''],L1:['Awarded'],L2:['Awarded','Not Awarded']};
 if(!Object.hasOwn(allowed,b.position)||!allowed[b.position].includes(b.awardStatus))throw Error('Invalid tender status.');
 let pct=null;if(b.position==='L2'&&b.awardStatus==='Awarded'){pct=numeric(b.awardedPercentage,true);if(pct<=0||pct>100)throw Error('Awarded percentage must be greater than 0 and at most 100.');}
 if(!Array.isArray(b.items)||!b.items.length||b.items.length>500)throw Error('Enter 1 to 500 items.');
 const items=b.items.map(i=>{if(!text(i.itemName)||!['L','KG','MT','BAG'].includes(i.unit))throw Error('Invalid item or unit.');const qty=numeric(i.qty,true);if(qty<=0)throw Error('Quantity must be positive.');return {item_name:text(i.itemName),qty,unit:i.unit,rate:numeric(i.rate),gst:text(i.gst),freight:numeric(i.freight)};});
 return {values:[text(b.tenderId),b.tenderDate,text(b.partyName),b.ra==='YES',b.splitting==='YES',text(b.authorization),numeric(b.tenderFee),text(b.emd),text(b.emdTransaction),b.position,b.awardStatus,pct],items};
}
const selectSQL=`SELECT t.*, t.tender_date::text AS date_text, COALESCE((SELECT jsonb_agg(jsonb_build_object('itemName',i.item_name,'qty',i.qty::text,'unit',i.unit,'rate',COALESCE(i.rate::text,''),'gst',i.gst,'freight',COALESCE(i.freight::text,'')) ORDER BY i.id) FROM tender_items i WHERE i.tender_id=t.id),'[]'::jsonb) AS items, COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'type',a.attachment_type,'name',a.file_name,'size',a.file_size,'mimeType',a.mime_type) ORDER BY a.id) FROM tender_attachments a WHERE a.tender_id=t.id),'[]'::jsonb) AS attachments FROM tenders t`;
const map=t=>({id:t.id,tenderId:t.tender_id,tenderDate:t.date_text,partyName:t.party_name,ra:t.ra?'YES':'NO',splitting:t.splitting?'YES':'NO',authorization:t.authorization,tenderFee:t.tender_fee??'',emd:t.emd,emdTransaction:t.emd_transaction,position:t.position,awardStatus:t.award_status,awardedPercentage:t.awarded_percentage??'',items:t.items,attachments:t.attachments,createdAt:t.created_at,updatedAt:t.updated_at});
const idOf=req=>{const raw=new URL(req.url).searchParams.get('id');return raw&&/^\d+$/.test(raw)&&Number(raw)>0&&Number(raw)<=2147483647?Number(raw):null;};
export async function GET(req){try{const {error}=await auth();if(error)return error;const raw=new URL(req.url).searchParams.get('id');const id=idOf(req);if(raw!==null&&!id)return json({success:false,message:'Invalid ID.'},400);const rows=await query({query:selectSQL+(id?' WHERE t.id=?':' ORDER BY t.updated_at DESC'),values:id?[id]:[]});return id?(rows.length?json({success:true,data:map(rows[0])}):json({success:false,message:'Tender not found.'},404)):json({success:true,data:rows.map(map)});}catch(e){return fail(e);}}
const insertItems=`INSERT INTO tender_items(tender_id,item_name,qty,unit,rate,gst,freight) SELECT p.id,i.item_name,i.qty,i.unit,i.rate,i.gst,i.freight FROM parent p CROSS JOIN jsonb_to_recordset(?::jsonb) AS i(item_name text,qty numeric,unit text,rate numeric,gst text,freight numeric) RETURNING id`;
export async function POST(req){try{const {user,error}=await auth();if(error)return error;let v;try{v=validate(await req.json());}catch(e){return json({success:false,message:e.message},400);}const rows=await query({query:`WITH parent AS (INSERT INTO tenders(tender_id,tender_date,party_name,ra,splitting,"authorization",tender_fee,emd,emd_transaction,position,award_status,awarded_percentage,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id), inserted AS (${insertItems}) SELECT id FROM parent`,values:[...v.values,String(user.username??user.id??'unknown'),JSON.stringify(v.items)]});return json({success:true,id:rows[0].id},201);}catch(e){return fail(e);}}
export async function PUT(req){try{
 const {error}=await auth();if(error)return error;
 const id=idOf(req);if(!id)return json({success:false,message:'Invalid ID.'},400);
 let v;try{v=validate(await req.json());}catch(e){return json({success:false,message:e.message},400);}
 const result=await transaction(async run=>{
  const parent=await run('SELECT id FROM tenders WHERE id=$1 FOR UPDATE',[id]);
  if(!parent.length)return {status:404,message:'Tender not found.'};
  const stage=await run('SELECT product_name FROM tender_stage2 WHERE tender_id=$1',[id]);
  if(stage.length){
   if(v.values[10]!=='Awarded')return {status:409,message:'Remove Stage 2 PO before changing award status.'};
   if(!v.items.some(i=>i.item_name===stage[0].product_name))return {status:409,message:'Cannot remove the product used in Stage 2.'};
  }
  await run(`UPDATE tenders SET tender_id=$1,tender_date=$2,party_name=$3,ra=$4,splitting=$5,"authorization"=$6,tender_fee=$7,emd=$8,emd_transaction=$9,position=$10,award_status=$11,awarded_percentage=$12,updated_at=now() WHERE id=$13`,[...v.values,id]);
  await run('DELETE FROM tender_items WHERE tender_id=$1',[id]);
  await run(`INSERT INTO tender_items(tender_id,item_name,qty,unit,rate,gst,freight) SELECT $1,i.item_name,i.qty,i.unit,i.rate,i.gst,i.freight FROM jsonb_to_recordset($2::jsonb) AS i(item_name text,qty numeric,unit text,rate numeric,gst text,freight numeric)`,[id,JSON.stringify(v.items)]);
  return {status:200};
 });
 return result.status===200?json({success:true,id}):json({success:false,message:result.message},result.status);
}catch(e){return fail(e);}}
export async function DELETE(req){try{const {error}=await requireAuth(['admin']);if(error)return error;const id=idOf(req);if(!id)return json({success:false,message:'Invalid ID.'},400);const rows=await query({query:'DELETE FROM tenders WHERE id=? RETURNING id',values:[id]});return rows.length?json({success:true}):json({success:false,message:'Tender not found.'},404);}catch(e){return fail(e);}}