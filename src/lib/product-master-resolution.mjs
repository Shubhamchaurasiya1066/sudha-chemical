
import {
  canonicalProductName,
  normalizeProductName,
  resolveProductIdentity,
  validateProductName,
} from './product-master.mjs';

/**
 * Resolve a transaction input using Product Master rows
 * inside the caller's PostgreSQL transaction.
 *
 * Returns:
 * {
 *   productId: UUID,
 *   canonicalName: string
 * }
 */
export async function resolveActiveProductName(run, submittedName) {
  const validation = validateProductName(submittedName);

  if (validation.error) {
    const error = new Error(validation.error);
    error.status = 400;
    throw error;
  }

  const key = normalizeProductName(validation.value.name);

  const canonicalRows = await run(
    `
      SELECT id, canonical_name, is_active
      FROM public.product_master_products
      WHERE normalized_name = $1
        AND is_active = TRUE
      FOR SHARE
    `,
    [key]
  );

  const aliasRows = await run(
    `
      SELECT
        p.id,
        p.canonical_name,
        p.is_active
      FROM public.product_master_aliases a
      JOIN public.product_master_products p
        ON p.id = a.product_id
      WHERE a.normalized_alias_key = $1
        AND p.is_active = TRUE
      FOR SHARE OF p
    `,
    [key]
  );

  const match = resolveProductIdentity(canonicalRows, aliasRows);

  if (match.conflict) {
    const error = new Error(
      'Product name matches conflicting Product Master entries.'
    );
    error.status = 409;
    throw error;
  }

  if (!match.product) {
    const error = new Error(
      'Product is not an active Product Master item. Select an approved product.'
    );
    error.status = 400;
    throw error;
  }

  return {
    productId: match.product.id,
    canonicalName: canonicalProductName(
      match.product.canonical_name
    ),
  };
}
