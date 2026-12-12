import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PRODUCT } from '@shakedown-dev/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertDriverAvailable,
  createDriver,
  type Driver,
  DriverUnavailableError,
  type SessionOptions,
  type UiNode,
} from '../src/index.js';

const PAGE = `<!doctype html><html><head><title>Shop</title><link rel="icon" href="data:,"></head><body>
<nav><a href="/cart">Cart</a></nav>
<main>
  <h1>Checkout</h1>
  <div class="wrapper"><div class="inner">
    <label for="qty">Quantity</label><input id="qty" type="number" value="2">
    <label>Password <input type="password" value="hunter2"></label>
    <select aria-label="Shipping"><option>Standard</option><option selected>Express</option></select>
    <button data-testid="pay" disabled>Pay now</button>
    <span data-testid="total">Total 40.00</span>
  </div></div>
  <p style="display:none">hidden text</p>
  <p id="now"></p>
</main>
<script>document.getElementById('now').textContent = 'Year ' + new Date().getUTCFullYear();</script>
</body></html>`;

let url = '';
let close: () => Promise<void>;
let driver: Driver;

beforeAll(async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(PAGE);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => new Promise((r) => server.close(() => r()));
  driver = await createDriver('web', { headless: true });
});

afterAll(async () => {
  await driver?.close();
  await close?.();
});

const options = (extra: Partial<SessionOptions> = {}): SessionOptions => ({
  name: 'test',
  baseUrl: url,
  userAgent: `${PRODUCT.name}/test`,
  timeoutMs: 5000,
  network: { checkNavigation: async () => ({ allowed: true }), beforeRequest: async () => {} },
  ...extra,
});

const flat = (n: UiNode): UiNode[] => [n, ...(n.children ?? []).flatMap(flat)];

describe('web driver', () => {
  it('builds an interactive-first tree with refs, roles, names and states', async () => {
    const session = await driver.openSession(options());
    await session.perform({ kind: 'open', location: '/' });
    const tree = await session.tree();
    await session.close();
    const nodes = flat(tree);
    expect(tree.role).toBe('document');
    expect(tree.name).toBe('Shop');
    expect(nodes.find((n) => n.role === 'link')).toMatchObject({ name: 'Cart', interactive: true });
    expect(nodes.find((n) => n.role === 'heading')).toMatchObject({ name: 'Checkout' });
    expect(nodes.find((n) => n.role === 'spinbutton')).toMatchObject({
      name: 'Quantity',
      value: '2',
    });
    expect(nodes.find((n) => n.role === 'combobox')).toMatchObject({
      name: 'Shipping',
      value: 'Express',
    });
    expect(nodes.find((n) => n.testid === 'pay')).toMatchObject({
      role: 'button',
      name: 'Pay now',
      states: ['disabled'],
    });
    expect(nodes.find((n) => n.testid === 'total')).toMatchObject({ name: 'Total 40.00' });
    // Secrets never appear in the tree; hidden elements and wrappers are dropped.
    expect(JSON.stringify(tree)).not.toContain('hunter2');
    expect(JSON.stringify(tree)).not.toContain('hidden text');
    expect(nodes.some((n) => n.role === 'generic' && !n.testid)).toBe(false);
    // Refs are unique and follow document order.
    const refs = nodes.map((n) => n.ref);
    expect(new Set(refs).size).toBe(refs.length);
    expect(refs[0]).toBe('e1');
  });

  it('gives the same tree for the same page', async () => {
    const take = async () => {
      const s = await driver.openSession(options());
      await s.perform({ kind: 'open', location: '/' });
      const t = await s.tree();
      await s.close();
      return t;
    };
    expect(await take()).toEqual(await take());
  });

  it('pins the clock when asked (D28)', async () => {
    const session = await driver.openSession(options({ fixedTime: '2031-03-04T05:06:07Z' }));
    await session.perform({ kind: 'open', location: '/' });
    expect(await session.read({ testid: 'total' }, 'text')).toBe('Total 40.00');
    const markup = (await session.screen()).markup;
    await session.close();
    expect(markup).toContain('Year 2031');
  });

  it('reports secret inputs and refused navigations', async () => {
    const session = await driver.openSession(
      options({
        network: {
          checkNavigation: async (host) =>
            host === 'blocked.example' ? { allowed: false, message: 'nope' } : { allowed: true },
          beforeRequest: async () => {},
        },
      }),
    );
    await session.perform({ kind: 'open', location: '/' });
    expect(await session.isSecretInput({ role: 'textbox', name: 'Password' })).toBe(true);
    expect(await session.isSecretInput({ role: 'spinbutton', name: 'Quantity' })).toBe(false);
    const outcome = await session.perform({ kind: 'open', location: 'http://blocked.example/' });
    expect(outcome.ok).toBe(false);
    expect(session.takePolicyViolation()).toBe('nope');
    expect(session.takePolicyViolation()).toBeUndefined();
    await session.close();
  });
});

describe('driver registry', () => {
  it('refuses drivers that are not available yet, with a clear message', () => {
    expect(() => assertDriverAvailable('web')).not.toThrow();
    for (const kind of ['android', 'ios', 'windows', 'macos'] as const) {
      expect(() => assertDriverAvailable(kind)).toThrow(DriverUnavailableError);
    }
    expect(() => assertDriverAvailable('ios')).toThrow(/macOS host/);
  });
});
