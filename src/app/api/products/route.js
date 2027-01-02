import { NextResponse } from 'next/server';
import { query, transaction } from '@/lib/db';
import { requireAuth, requirePermission } from '@/lib/requireAuth';
import { canonicalProductName, normalizeProductName, validateProductName, canManageProducts, resolveProductIdentity } from '@/lib/product-master.mjs';

function productRow(row) {
  return {
    id: row.id,
    canonicalName: row.canonical_name,
    hsnCode: row.hsn_code || '',
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    aliases: row.aliases || [],
  };
}

async function lockName(run, normalizedName) {
  await run(`SELECT pg_advisory_xact_lock(hashtextextended('product-master:' || $1, 0))`, [normalizedName]);
}

export async function GET(request) {
  const { user, error } = await requireAuth(['admin', 'staff']);
  if (error) return error;
  const params = new URL(request.url).searchParams;
  const search = canonicalProductName(params.get('search') || '');
  const includeInactive = canManageProducts(user.role) && params.get('includeInactive') === 'true';
  const limit = Math.min(Math.max(Number(params.get('limit')) || 30, 1), 100);
  try {
    const rows = await query({
      query: `
        SELECT p.id, p.canonical_name, p.hsn_code, p.is_active, p.created_at, p.updated_at,
               COALESCE(json_agg(a.alias_text ORDER BY a.alias_text) FILTER (WHERE a.id IS NOT NULL), '[]') AS aliases
        FROM public.product_master_products p
        LEFT JOIN public.product_master_aliases a ON a.product_id = p.id
        WHERE ($1::boolean OR p.is_active = TRUE)
          AND ($2 = '' OR p.normalized_name LIKE $3 || '%' ESCAPE '\\'
               OR EXISTS (SELECT 1 FROM public.product_master_aliases ax
                          WHERE ax.product_id = p.id
                            AND ax.normalized_alias_key LIKE $3 || '%' ESCAPE '\\'))
        GROUP BY p.id
        ORDER BY p.normalized_name, p.id
        LIMIT $4
      `,
      values: [includeInactive, search, normalizeProductName(search).replace(/[\\%_]/g, '\\$&'), limit],
    });
    return NextResponse.json({
      products: rows.map(productRow),
      canManage: canManageProducts(user.role),
      canCreate: user.permissions.can_create_products,
    });
  } catch (dbError) {
    console.error('Product search failed:', dbError);
    return NextResponse.json({ error: 'Unable to search products.' }, { status: 500 });
  }
}

export async function POST(request) {
  const { user, error } = await requirePermission('can_create_products');
  if (error) return error;
  try {
    const body = await request.json();
    const validated = validateProductName(body?.canonicalName);
    if (validated.error) return NextResponse.json({ error: validated.error }, { status: 400 });
    const hsnCode = String(body?.hsnCode || '').trim();
    if (hsnCode && !/^\d{4,8}$/.test(hsnCode)) {
      return NextResponse.json({ error: 'HSN code must contain 4 to 8 digits.' }, { status: 400 });
    }
    const { name, normalizedName } = validated.value;
    const product = await transaction(async (run) => {
      await lockName(run, normalizedName);
      const canonical = await run(`SELECT * FROM public.product_master_products WHERE normalized_name = $1`, [normalizedName]);
      const alias = await run(`SELECT p.* FROM public.product_master_aliases a JOIN public.product_master_products p ON p.id = a.product_id WHERE a.normalized_alias_key = $1`, [normalizedName]);
      const match = resolveProductIdentity(canonical, alias);
      if (match.conflict) {
        const conflict = new Error('This product name conflicts with an alias assigned to another product.');
        conflict.status = 409;
        throw conflict;
      }
      if (match.product) return { ...match.product, existing: true };
      const rows = await run(
        `INSERT INTO public.product_master_products (canonical_name, normalized_name, hsn_code, created_by, updated_by)
         VALUES ($1, $2, NULLIF($3, ''), $4, $4) RETURNING *`,
        [name, normalizedName, hsnCode, user.id],
      );
      return { ...rows[0], existing: false };
    });
    return NextResponse.json({ product: productRow(product), existing: product.existing }, { status: product.existing ? 200 : 201 });
  } catch (createError) {
    if (createError.status) return NextResponse.json({ error: createError.message }, { status: createError.status });
    console.error('Product creation failed:', createError);
    return NextResponse.json({ error: 'Unable to create product.' }, { status: 500 });
  }
}