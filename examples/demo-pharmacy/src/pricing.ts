/** Money is stored in integer cents (piastres). Never floats. */

export const BULK_THRESHOLD = 10;
export const BULK_DISCOUNT_PERCENT = 10;

/** Discount for buying in bulk: 10% off from 10 units. */
export function bulkDiscount(grossCents: number, qty: number): number {
  return qty >= BULK_THRESHOLD ? Math.round((grossCents * BULK_DISCOUNT_PERCENT) / 100) : 0;
}

/** Price of one sale line, bulk discount included. */
export function lineTotal(unitPriceCents: number, qty: number): number {
  const gross = unitPriceCents * qty;
  return gross - bulkDiscount(gross, qty);
}

/** "1234" -> "12.34". Western digits in both languages so amounts are unambiguous. */
export function formatMoney(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
