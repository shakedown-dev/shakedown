// Integration tests: the HTTP app against an in-memory database.
// Test names are referenced as test links from the example Days, so keep them stable.
import { beforeEach, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

let app: ReturnType<typeof createApp>['app'];

beforeEach(() => {
  app = createApp({ allowReset: true }).app;
});

const form = (data: Record<string, string>, cookie?: string) => ({
  method: 'POST',
  headers: {
    'content-type': 'application/x-www-form-urlencoded',
    ...(cookie ? { cookie } : {}),
  },
  body: new URLSearchParams(data).toString(),
});

async function login(username: string, password: string): Promise<string> {
  const res = await app.request('/login', form({ username, password }));
  const sid = res.headers.get('set-cookie')?.match(/sid=([^;]+)/)?.[1];
  if (!sid) throw new Error('login failed');
  return `sid=${sid}`;
}

async function onHand(sku: string): Promise<number | undefined> {
  const res = await app.request('/api/stock');
  const body = (await res.json()) as { products: Array<{ sku: string; onHand: number }> };
  return body.products.find((p) => p.sku === sku)?.onHand;
}

it('login with valid credentials redirects to the role home', async () => {
  const cashier = await app.request(
    '/login',
    form({ username: 'cashier1', password: 'demo-cashier' }),
  );
  expect(cashier.status).toBe(302);
  expect(cashier.headers.get('location')).toBe('/sell');
  const stock = await app.request('/login', form({ username: 'stock1', password: 'demo-stock' }));
  expect(stock.headers.get('location')).toBe('/receive');
});

it('login with a wrong password is rejected', async () => {
  const res = await app.request('/login', form({ username: 'cashier1', password: 'nope' }));
  expect(res.status).toBe(401);
  expect(await res.text()).toContain('data-testid="error-message"');
});

it('cashier sells one unit and stock goes down', async () => {
  const cookie = await login('cashier1', 'demo-cashier');
  const res = await app.request('/sell', form({ sku: 'PARA-500', qty: '1' }, cookie));
  expect(res.status).toBe(302);
  const sale = await app.request(res.headers.get('location') ?? '', { headers: { cookie } });
  expect(await sale.text()).toMatch(/data-testid="sale-total">25\.00</);
  expect(await onHand('PARA-500')).toBe(49);
});

it('cashier cannot sell a prescription item', async () => {
  const cookie = await login('cashier1', 'demo-cashier');
  const res = await app.request('/sell', form({ sku: 'AMOX-250', qty: '1' }, cookie));
  expect(res.status).toBe(422);
  expect(await onHand('AMOX-250')).toBe(20);
});

it('stock view lists every product', async () => {
  const cookie = await login('pharma1', 'demo-pharmacist');
  const html = await (await app.request('/stock', { headers: { cookie } })).text();
  for (const sku of ['PARA-500', 'AMOX-250', 'VITC-1000']) {
    expect(html).toContain(`data-testid="stock-row-${sku}"`);
  }
});

it('pages require login', async () => {
  const res = await app.request('/stock');
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe('/login');
});
