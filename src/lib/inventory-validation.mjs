export const INVENTORY_UNITS = ['L', 'KG', 'MT', 'BAG'];

export function normalizeInventoryUnit(value) {
  const unit = String(value ?? '').trim().toUpperCase();
  if (INVENTORY_UNITS.includes(unit)) return unit;

  const error = new Error('Unit must be L, KG, MT or BAG.');
  error.status = 400;
  throw error;
}

export function isCalendarDate(value) {
  const match = typeof value === 'string'
    ? value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
    : null;
  if (!match) return false;

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  return year >= 1 && month >= 1 && month <= 12 && day >= 1 &&
    day <= daysInMonth[month - 1];
}

export function normalizeInventoryDate(value, message = 'A valid date in YYYY-MM-DD format is required.') {
  if (isCalendarDate(value)) return value;

  const error = new Error(message);
  error.status = 400;
  throw error;
}

export function remainingReservationQty(orderQty, dispatchedQty) {
  return Math.max(
    Number(orderQty || 0) - Number(dispatchedQty || 0),
    0
  );
}

export function validateAdjustmentPayload(body = {}) {
  const companyCode = String(body.company_code ?? '').trim().toUpperCase();
  const itemName = String(body.item_name ?? '').trim();
  const adjustmentType = body.adjustment_type;
  const quantity = Number(body.quantity);

  if (!['SCC', 'SCP', 'NAG', 'NAB'].includes(companyCode)) {
    return { error: 'Invalid company' };
  }
  if (!itemName) return { error: 'Product name is required' };
  if (!['IN', 'OUT'].includes(adjustmentType)) {
    return { error: 'Adjustment type must be IN or OUT' };
  }
  if (!Number.isFinite(quantity) || quantity <= 0) {
    return { error: 'Quantity must be greater than zero' };
  }
  let unit;
  try {
    unit = normalizeInventoryUnit(body.unit);
  } catch {
    return { error: 'Invalid unit' };
  }
  if (!isCalendarDate(body.transaction_date)) {
    return { error: 'Valid transaction date is required' };
  }

  return {
    value: {
      companyCode,
      itemName,
      adjustmentType,
      quantity,
      unit,
      transactionDate: body.transaction_date,
      remarks: body.remarks ? String(body.remarks).trim() : null,
    },
  };
}
