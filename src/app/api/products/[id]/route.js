import { NextResponse } from 'next/server';
import { query, transaction } from '@/lib/db';
import { requireAuth } from '@/lib/requireAuth';
import { canonicalProductName, normalizeProductName, validateProductName, canSelectProduct } from '@/lib/product-master.mjs';

const PRODUCT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function lockName(run, key) {
  await run(`SELECT pg_advisory_xact_lock(hashtextextended('product-master:' || $1, 0))`, [key]);
}

export async function GET(request, { params }) {
  const { user, error } = await requireAuth(['admin', 'staff']);
  if (error) return error;
  const { id } = await params;
  if (!PRODUCT_ID_PATTERN.test(id)) return NextResponse.json({ error: 'Invalid product ID.' }, { status: 400 });
  const rows = await query({
    query: `SELECT p.id, p.canonical_name, p.hsn_code, p.is_active, p.created_at, p.updated_at,
                   COALESCE(json_agg(a.alias_text ORDER BY a.alias_text) FILTER (WHERE a.id IS NOT NULL), '[]') AS aliases
            FROM public.product_master_products p LEFT JOIN public.product_master_aliases a ON a.product_id = p.id
            WHERE p.id = $1 AND ($2::boolean OR p.is_active = TRUE)
            GROUP BY p.id`,
    values: [id, canSelectProduct(user.role, false)],
  });
  if (!rows.length) return NextResponse.json({ error: 'Product not found.' }, { status: 404 });
  return NextResponse.json({ product: {
    id: rows[0].id, canonicalName: rows[0].canonical_name, hsnCode: rows[0].hsn_code || '', isActive: rows[0].is_active,
    createdAt: rows[0].created_at, updatedAt: rows[0].updated_at, aliases: rows[0].aliases || [],
  } });
}

export async function PATCH(request, { params }) {
  const { user, error } = await requireAuth(['admin']);
  if (error) return error;
  const { id } = await params;
  if (!PRODUCT_ID_PATTERN.test(id)) return NextResponse.json({ error: 'Invalid product ID.' }, { status: 400 });
  try {
    const body = await request.json();
    const result = await transaction(async (run) => {
      const currentRows = await run(`SELECT * FROM public.product_master_products WHERE id = $1 FOR UPDATE`, [id]);
      if (!currentRows.length) {
        const missing = new Error('Product not found.'); missing.status = 404; throw missing;
      }
      const current = currentRows[0];
      if (typeof body.hsnCode === 'string' && Object.keys(body).every((key) => key === 'hsnCode')) {
        const hsnCode = body.hsnCode.trim();
        if (hsnCode && !/^\d{4,8}$/.test(hsnCode)) {
          const invalid = new Error('HSN code must contain 4 to 8 digits.');
          invalid.status = 400;
          throw invalid;
        }
        const rows = await run(
          `UPDATE public.product_master_products SET hsn_code = NULLIF($2, ''), updated_by = $3, updated_at = NOW() WHERE id = $1 RETURNING *`,
          [id, hsnCode, user.id]
        );
        return rows[0];
      }
      if (typeof body.isActive === 'boolean' && Object.keys(body).every((key) => key === 'isActive')) {
        const rows = await run(`UPDATE public.product_master_products SET is_active = $2, updated_by = $3, updated_at = NOW() WHERE id = $1 RETURNING *`, [id, body.isActive, user.id]);
        return rows[0];
      }
      const validated = validateProductName(body.canonicalName);
      if (validated.error) { const invalid = new Error(validated.error); invalid.status = 400; throw invalid; }
      const { name, normalizedName } = validated.value;
      await lockName(run, current.normalized_name);
      await lockName(run, normalizedName);
      const conflicts = await run(`
        SELECT product_id FROM (
          SELECT id AS product_id FROM public.product_master_products WHERE normalized_name = $1 AND id <> $2
          UNION ALL
          SELECT product_id FROM public.product_master_aliases WHERE normalized_alias_key = $1
        ) keys LIMIT 1
      `, [normalizedName, id]);
      if (conflicts.length) { const conflict = new Error('This normalized name is already assigned to a product or alias.'); conflict.status = 409; throw conflict; }
      if (current.normalized_name !== normalizedName) {
        const oldAlias = await run(`SELECT id, product_id FROM public.product_master_aliases WHERE normalized_alias_key = $1`, [current.normalized_name]);
        if (oldAlias.length && oldAlias[0].product_id !== id) { const conflict = new Error('The current product name is already assigned as another product alias.'); conflict.status = 409; throw conflict; }
        if (!oldAlias.length) {
          await run(`INSERT INTO public.product_master_aliases (product_id, alias_text, normalized_alias_key, created_by) VALUES ($1, $2, $3, $4)`, [id, current.canonical_name, normalizeProductName(current.canonical_name), user.id]);
        }
      }
      const hsnCode = typeof body.hsnCode === 'string' ? body.hsnCode.trim() : current.hsn_code || '';
      if (hsnCode && !/^\d{4,8}$/.test(hsnCode)) {
        const invalid = new Error('HSN code must contain 4 to 8 digits.');
        invalid.status = 400;
        throw invalid;
      }
      const rows = await run(`UPDATE public.product_master_products SET canonical_name = $2, normalized_name = $3, hsn_code = NULLIF($4, ''), updated_by = $5, updated_at = NOW() WHERE id = $1 RETURNING *`, [id, name, normalizedName, hsnCode, user.id]);
      return rows[0];
    });
    return NextResponse.json({ product: { id: result.id, canonicalName: result.canonical_name, hsnCode: result.hsn_code || '', isActive: result.is_active, createdAt: result.created_at, updatedAt: result.updated_at } });
  } catch (updateError) {
    if (updateError.status) return NextResponse.json({ error: updateError.message }, { status: updateError.status });
    console.error('Product update failed:', updateError);
    return NextResponse.json({ error: 'Unable to update product.' }, { status: 500 });
  }
}
