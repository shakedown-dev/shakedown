import { expect, it } from 'vitest';
import { dir, parseLang, t } from '../src/i18n.js';

it('Arabic is right-to-left and English is left-to-right', () => {
  expect(dir('ar')).toBe('rtl');
  expect(dir('en')).toBe('ltr');
});

it('unknown languages fall back to English', () => {
  expect(parseLang('fr')).toBe('en');
  expect(t(parseLang(undefined), 'sell')).toBe('Sell');
});
