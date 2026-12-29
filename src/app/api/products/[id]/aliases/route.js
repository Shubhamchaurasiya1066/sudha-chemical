import { NextResponse } from 'next/server';
import { query, transaction } from '@/lib/db';
import { requireAuth } from '@/lib/requireAuth';
import { canonicalProductName, normalizeProductName } from '@/lib/product-master.mjs';

const PRODUCT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request, { params }) {
  const { user, error } = await requireAuth(['admin']);
  if (error) return error;
  const { id } = await params;
  if (!PRODUCT_ID_PATTERN.test(id)) return NextResponse.json({ error: 'Invalid product ID.' }, { status: 400 });
  try {
    const body = await request.json();
    const aliasText = canonicalProductName(body?.aliasText);
    const normalizedAliasKey = normalizeProductName(aliasText);
    if (!normalizedAliasKey || aliasText.length > 200) return NextResponse.json({ error: 'Enter an alias up to 200 characters.' }, { status: 400 });
    const alias = await transaction(async (run) => {
      await run(`SELECT pg_advisory_xact_lock(hashtextextended('product-master:' || $1, 0))`, [normalizedAliasKey]);
      const products = await run(`SELECT id FROM public.product_master_products WHERE id = $1 FOR UPDATE`, [id]);
      if (!products.length) { const missing = new Error('Product not found.'); missing.status = 404; throw missing; }
      const canonical = await run(`SELECT id FROM public.product_master_products WHERE normalized_name = $1`, [normalizedAliasKey]);
      const existing = await run(`SELECT id, product_id, alias_text FROM public.product_master_aliases WHERE normalized_alias_key = $1`, [normalizedAliasKey]);
      if (canonical.length && canonical[0].id !== id) { const conflict = new Error('This name is the canonical name of another product.'); conflict.status = 409; throw conflict; }
      if (existing.length) {
        if (existing[0].product_id !== id) { const conflict = new Error('This alias belongs to another product.'); conflict.status = 409; throw conflict; }
        return existing[0];
      }
      if (canonical.length) return { id: null, product_id: id, alias_text: aliasText };
      const rows = await run(`INSERT INTO public.product_master_aliases (product_id, alias_text, normalized_alias_key, created_by) VALUES ($1, $2, $3, $4) RETURNING id, product_id, alias_text`, [id, aliasText, normalizedAliasKey, user.id]);
      return rows[0];
    });
    return NextResponse.json({ alias: { id: alias.id, productId: alias.product_id, aliasText: alias.alias_text } }, { status: alias.id ? 201 : 200 });
  } catch (aliasError) {
    if (aliasError.status) return NextResponse.json({ error: aliasError.message }, { status: aliasError.status });
    console.error('Product alias creation failed:', aliasError);
    return NextResponse.json({ error: 'Unable to add product alias.' }, { status: 500 });
  }
}
