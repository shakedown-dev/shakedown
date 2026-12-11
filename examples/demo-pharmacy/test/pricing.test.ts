// Unit tests for pricing. Test names are referenced as test links from the example Days,
// so keep them stable. See PLANTED_BUGS.md for what is deliberately not covered.
import { expect, it } from 'vitest';
import { bulkDiscount, formatMoney, lineTotal } from '../src/pricing.js';

it('lineTotal is price times quantity below 10 units', () => {
  expect(lineTotal(2500, 1)).toBe(2500);
  expect(lineTotal(2500, 9)).toBe(22500);
});

it('lineTotal applies 10% bulk discount from 10 units', () => {
  expect(lineTotal(2500, 10)).toBe(22500);
  expect(lineTotal(1500, 20)).toBe(27000);
});

it('bulkDiscount is zero below the threshold', () => {
  expect(bulkDiscount(22500, 9)).toBe(0);
  expect(bulkDiscount(25000, 10)).toBe(2500);
});

it('formatMoney renders cents with two decimals', () => {
  expect(formatMoney(22500)).toBe('225.00');
  expect(formatMoney(5)).toBe('0.05');
  expect(formatMoney(-150)).toBe('-1.50');
});
