function normalized(value) {
  return String(value ?? '').trim();
}

export function monthlyClosingBucketKey(bucket = {}) {
  const companyCode = normalized(bucket.companyCode ?? bucket.company_code).toUpperCase();
  const productId = normalized(bucket.productId ?? bucket.product_id);
  const itemName = String(bucket.itemName ?? bucket.item_name ?? '');
  const unit = normalized(bucket.unit).toUpperCase();

  return JSON.stringify(
    productId
      ? ['P', companyCode, productId.toLowerCase(), unit]
      : ['L', companyCode, itemName, unit]
  );
}

export function monthlyClosingBucketLabel(bucket = {}) {
  const companyCode = normalized(bucket.companyCode ?? bucket.company_code).toUpperCase();
  const productId = normalized(bucket.productId ?? bucket.product_id);
  const itemName = normalized(bucket.itemName ?? bucket.item_name);
  const unit = normalized(bucket.unit).toUpperCase();

  return productId
    ? `${companyCode} / product ${productId} / ${unit}`
    : `${companyCode} / ${itemName} / ${unit}`;
}

export function validatePreviousMonthlyClosingBuckets({
  targetBuckets,
  previousBuckets,
  previousYear,
  previousMonth,
}) {
  const previousByKey = new Map(
    previousBuckets.map((bucket) => [
      monthlyClosingBucketKey(bucket),
      bucket,
    ])
  );

  const missing = [];
  const unlocked = [];

  for (const bucket of targetBuckets) {
    const key = monthlyClosingBucketKey(bucket);
    const previous = previousByKey.get(key);

    if (!previous) {
      missing.push(bucket);
      continue;
    }

    if (!previous.isLocked && !previous.is_locked) {
      unlocked.push(bucket);
    }
  }

  if (missing.length > 0) {
    const labels = missing
      .map(monthlyClosingBucketLabel)
      .join(', ');
    const error = new Error(
      `Previous month (${String(previousMonth).padStart(2, '0')}/${previousYear}) closing is missing for: ${labels}.`
    );
    error.status = 409;
    throw error;
  }

  if (unlocked.length > 0) {
    const labels = unlocked
      .map(monthlyClosingBucketLabel)
      .join(', ');
    const error = new Error(
      `Previous month (${String(previousMonth).padStart(2, '0')}/${previousYear}) closing is unlocked for: ${labels}.`
    );
    error.status = 409;
    throw error;
  }
}
