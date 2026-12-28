export const PURCHASE_ORDER_PAGE_SIZES = [20, 50, 100];

function readPositiveInteger(value, fallback, fieldName) {
  if (value === null || value === undefined || value === '') return fallback;
  if (!/^\d+$/.test(String(value))) {
    return { error: `${fieldName} must be a positive integer.` };
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return { error: `${fieldName} must be a positive integer.` };
  }

  return parsed;
}

export function parsePurchaseOrderPagination(searchParams) {
  const page = readPositiveInteger(searchParams.get('page'), 1, 'Page');
  if (typeof page === 'object') return page;

  const pageSize = readPositiveInteger(searchParams.get('pageSize'), 20, 'Page size');
  if (typeof pageSize === 'object') return pageSize;
  if (!PURCHASE_ORDER_PAGE_SIZES.includes(pageSize)) {
    return { error: 'Page size must be 20, 50 or 100.' };
  }

  return { page, pageSize };
}

export function purchaseOrderPaginationMetadata(totalRecords, requestedPage, pageSize) {
  const safeTotal = Math.max(0, Number(totalRecords) || 0);
  const totalPages = Math.ceil(safeTotal / pageSize);

  return {
    page: Math.min(requestedPage, Math.max(1, totalPages)),
    pageSize,
    totalRecords: safeTotal,
    totalPages,
  };
}

export function purchaseOrderSearchPattern(search) {
  const escaped = String(search).replace(/[\\%_]/g, '\\$&');
  return `%${escaped}%`;
}
