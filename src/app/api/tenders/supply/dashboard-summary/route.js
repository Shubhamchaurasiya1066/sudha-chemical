import { NextResponse, connection } from 'next/server';
import { query } from '@/lib/db';
import { requireAuth } from '@/lib/requireAuth';
export async function GET() {
  await connection();
  try {
    const {error} = await requireAuth(['admin','staff']);
    if(error) return error;
    const data = await query({query:`WITH bills AS (
      SELECT stage2_id, SUM(qty) AS supplied,
        SUM(received_qty) AS received,
        SUM(qty) FILTER (WHERE received_qty IS NULL) AS pending,
        SUM(qty-received_qty) FILTER (WHERE received_qty IS NOT NULL) AS shortage
      FROM tender_stage3_bills GROUP BY stage2_id
    ), totals AS (
      SELECT s.unit, COUNT(*)::int AS "poCount", SUM(s.qty) AS total,
        SUM(COALESCE(b.supplied,0)) AS supplied,
        SUM(COALESCE(b.received,0)) AS received,
        SUM(COALESCE(b.pending,0)) AS pending,
        SUM(COALESCE(b.shortage,0)) AS shortage
      FROM tender_stage2 s LEFT JOIN bills b ON b.stage2_id=s.id GROUP BY s.unit
    ) SELECT unit,"poCount",total::text,supplied::text,received::text,pending::text,shortage::text,
      (total-supplied)::text AS remaining,
      COALESCE(ROUND(100*supplied/NULLIF(total,0),2),0)::text AS progress FROM totals ORDER BY unit`});
    return NextResponse.json({success:true,data},{headers:{'Cache-Control':'private, no-store'}});
  } catch(error) {
    console.error('Supply dashboard:',error);
    return NextResponse.json({success:false,message:'Unable to load supply summary.'},{status:500});
  }
}