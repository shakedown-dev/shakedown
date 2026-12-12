// Unit tests. Test names are referenced as test links, so keep them stable.
import { expect, it } from 'vitest';
import { formatMoney, parseMoney, shipping, subtotal } from '../src/pricing.js';

it('subtotal adds price times quantity for every line', () => {
  expect(
    subtotal([
      { unitPriceCents: 1200, qty: 2 },
      { unitPriceCents: 725, qty: 1 },
    ]),
  ).toBe(3125);
});

it('shipping is 4.99 below 50.00', () => {
  expect(shipping(4999)).toBe(499);
});

it('shipping is free from 50.00', () => {
  expect(shipping(5000)).toBe(0);
});

it('formatMoney and parseMoney round-trip cents', () => {
  expect(formatMoney(1850)).toBe('18.50');
  expect(parseMoney('18.5')).toBe(1850);
  expect(Number.isNaN(parseMoney('-1'))).toBe(true);
});
