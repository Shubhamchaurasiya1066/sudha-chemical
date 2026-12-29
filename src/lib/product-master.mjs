export function normalizeProductName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function canonicalProductName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

export function validateProductName(value) {
  const name = canonicalProductName(value);
  if (!name) return { error: 'Product name is required.' };
  if (name.length > 200) return { error: 'Product name must be 200 characters or fewer.' };
  return { value: { name, normalizedName: normalizeProductName(name) } };
}

export function canManageProducts(role) {
  return role === 'admin';
}

export function canSelectProduct(role, isActive) {
  return role === 'admin' || isActive === true;
}

export function resolveProductIdentity(canonicalRows = [], aliasRows = []) {
  if (canonicalRows[0] && aliasRows[0] && canonicalRows[0].id !== aliasRows[0].id) {
    return { conflict: true, product: null };
  }
  return { conflict: false, product: canonicalRows[0] || aliasRows[0] || null };
}
