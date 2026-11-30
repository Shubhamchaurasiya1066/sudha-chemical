import { NextResponse, connection } from 'next/server';
import { query } from '@/lib/db';
import { requireAuth } from '@/lib/requireAuth';
const sql = `WITH today AS (
 SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d
), bills AS (
 SELECT sd_id, SUM(bill_amount) AS covered FROM tender_stage2_pbg_bills GROUP BY sd_id
), contracts AS (
 SELECT s.*, t.award_status, COALESCE(CASE WHEN sd.mode='PBG' THEN b.covered ELSE sd.amount END,0) AS covered
 FROM tender_stage2 s JOIN tenders t ON t.id=s.tender_id
 LEFT JOIN tender_stage2_sd sd ON sd.stage2_id=s.id LEFT JOIN bills b ON b.sd_id=sd.id
), tender_counts AS (
 SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE t.award_status='Awarded') AS awarded,
 COUNT(*) FILTER (WHERE t.position='Pending') AS pending,
 COUNT(*) FILTER (WHERE t.award_status='Awarded' AND s.id IS NULL) AS po_pending
 FROM tenders t LEFT JOIN tender_stage2 s ON s.tender_id=t.id
), contract_counts AS (
 SELECT COUNT(*) FILTER (WHERE award_status='Awarded' AND start_date<=d AND expiry_date>=d) AS active,
 COUNT(*) FILTER (WHERE award_status='Awarded' AND start_date<=d AND expiry_date BETWEEN d AND d+30) AS expiring,
 COALESCE(SUM(contract_value),0)::text AS contract_value,
 COALESCE(SUM(GREATEST(security_deposit-covered,0)),0)::text AS pending_sd
 FROM contracts CROSS JOIN today
)
SELECT * FROM tender_counts CROSS JOIN contract_counts`;
export async function GET(){
 await connection();
 try {
  const {error}=await requireAuth(['admin']);
  if(error)return error;
  const rows=await query({query:sql});
  return NextResponse.json({success:true,data:rows[0]},{headers:{'Cache-Control':'private, no-store'}});
 } catch(error){
  console.error('Tender dashboard summary:',error);
  return NextResponse.json({success:false,message:'Unable to load tender summary.'},{status:500});
 }
}