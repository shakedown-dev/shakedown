// Token budgets on fixed demo-pharmacy pages: a regression in compactness fails CI.

import { type RunningServer, startServer } from '@shakedown-dev/demo-pharmacy';
import { createDriver, type Driver, type DriverSession } from '@shakedown-dev/drivers';
import { PRODUCT } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { estimateTokens, Perceiver } from '../src/index.js';

let demo: RunningServer;
let driver: Driver;
let session: DriverSession;
let eyes: Perceiver;

beforeAll(async () => {
  demo = await startServer({ port: 0, allowReset: true });
  driver = await createDriver('web', { headless: true });
  session = await driver.openSession({
    name: 'perception',
    baseUrl: demo.url,
    userAgent: `${PRODUCT.name}/test`,
    timeoutMs: 5000,
    network: { checkNavigation: async () => ({ allowed: true }), beforeRequest: async () => {} },
  });
  eyes = new Perceiver(session);
});

afterAll(async () => {
  await session?.close();
  await driver?.close();
  await demo?.close();
});

async function login() {
  await session.perform({ kind: 'open', location: '/login' });
  await session.perform({ kind: 'fill', target: { testid: 'login-username' }, value: 'cashier1' });
  await session.perform({
    kind: 'fill',
    target: { testid: 'login-password' },
    value: 'demo-cashier',
  });
  await session.perform({ kind: 'click', target: { testid: 'login-submit' } });
}

// Budgets in estimated tokens (chars / 4). Raise only with a reason in the commit message.
const BUDGET = { login: 105, sell: 200, stock: 300, diffAfterSale: 140, query: 40 };

describe('perception ladder on demo-pharmacy', () => {
  it('login page: compact view within budget, with refs and test ids', async () => {
    await session.perform({ kind: 'open', location: '/login' });
    const view = await eyes.look();
    expect(view).toContain('#login-username');
    expect(view).toMatch(/e\d+ button .*#login-submit/);
    expect(estimateTokens(view)).toBeLessThanOrEqual(BUDGET.login);
  });

  it('never shows a typed password', async () => {
    await session.perform({
      kind: 'fill',
      target: { testid: 'login-password' },
      value: 'demo-cashier',
    });
    expect(await eyes.look('full')).not.toContain('demo-cashier');
  });

  it('sell page and stock table within budget', async () => {
    await login();
    const sell = await eyes.look();
    expect(sell).toContain('#sell-product');
    expect(sell).toContain('PARA-500=');
    expect(estimateTokens(sell)).toBeLessThanOrEqual(BUDGET.sell);
    await session.perform({ kind: 'open', location: '/stock' });
    const stock = await eyes.look();
    expect(stock).toContain('#stock-qty-PARA-500');
    expect(estimateTokens(stock)).toBeLessThanOrEqual(BUDGET.stock);
  });

  it('after an action, the diff is much smaller than the new view', async () => {
    await session.perform({ kind: 'open', location: '/sell' });
    await eyes.look();
    await session.perform({
      kind: 'select',
      target: { testid: 'sell-product' },
      value: 'PARA-500',
    });
    await session.perform({ kind: 'fill', target: { testid: 'sell-qty' }, value: '2' });
    await session.perform({ kind: 'click', target: { testid: 'sell-submit' } });
    const diff = await eyes.changes();
    const full = await eyes.look();
    expect(diff).toContain('location:');
    expect(diff).toContain('#sale-total');
    expect(estimateTokens(diff)).toBeLessThanOrEqual(BUDGET.diffAfterSale);
    expect(diff.length).toBeLessThan(full.length);
  });

  it('a targeted query returns only matching lines, including plain text', async () => {
    const hits = await eyes.query({ text: 'total' });
    expect(hits).toContain('#sale-total');
    expect(estimateTokens(hits)).toBeLessThanOrEqual(BUDGET.query);
    expect(await eyes.query({ text: 'no such thing' })).toBe('no match');
  });

  it('maps refs to stable targets: test id first, never text-only', async () => {
    await eyes.look();
    const view = eyes.latest!;
    const total = view.lines.find((l) => l.node.testid === 'sale-total')!;
    expect(eyes.target(total.ref)).toEqual({ testid: 'sale-total' });
    const text = view.lines.find((l) => l.node.role === 'text');
    if (text) expect(eyes.target(text.ref)).toBeUndefined();
  });

  it('crops one element, downscaled, far smaller than a screenshot', async () => {
    const total = eyes.latest!.lines.find((l) => l.node.testid === 'sale-total')!;
    const crop = await eyes.crop(total.ref, 200);
    const shot = await eyes.screenshot(800);
    expect(crop?.mimeType).toBe('image/jpeg');
    expect(crop!.width).toBeLessThanOrEqual(200);
    expect(shot!.width).toBe(800);
    expect(crop!.data.length).toBeLessThan(shot!.data.length);
  });
});
