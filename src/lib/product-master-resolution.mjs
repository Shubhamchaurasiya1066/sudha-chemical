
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

export async function resolveActiveProductIdentity(run, submittedName, submittedProductId) {
  const resolvedByName = await resolveActiveProductName(run, submittedName);

  if (!submittedProductId) return resolvedByName;

  const productId = String(submittedProductId).trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(productId)) {
    const error = new Error('Product ID must be a valid UUID.');
    error.status = 400;
    throw error;
  }

  if (String(resolvedByName.productId).toLowerCase() !== productId.toLowerCase()) {
    const error = new Error(
      'Product ID and product name do not match an active Product Master item.'
    );
    error.status = 409;
    throw error;
  }

  return resolvedByName;
}
