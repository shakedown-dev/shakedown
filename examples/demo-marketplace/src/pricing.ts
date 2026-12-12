/** Money is stored in integer cents. Never floats. */

export const FREE_SHIPPING_FROM_CENTS = 5000;
export const SHIPPING_CENTS = 499;

export function subtotal(lines: Array<{ unitPriceCents: number; qty: number }>): number {
  return lines.reduce((sum, l) => sum + l.unitPriceCents * l.qty, 0);
}

/** Free shipping from 50.00, otherwise a flat 4.99. Empty carts ship nothing. */
export function shipping(subtotalCents: number): number {
  if (subtotalCents === 0) return 0;
  return subtotalCents >= FREE_SHIPPING_FROM_CENTS ? 0 : SHIPPING_CENTS;
}

/** "1234" -> "12.34" */
export function formatMoney(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** "12.5" or "12.50" -> 1250; NaN when not a positive amount with at most two decimals. */
export function parseMoney(text: string): number {
  const m = /^\s*(\d+)(?:\.(\d{1,2}))?\s*$/.exec(text);
  if (!m) return Number.NaN;
  return Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
}
