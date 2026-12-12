// Integration tests: the HTTP app against an in-memory database.
// Test names are referenced as test links, so keep them stable.
import { beforeEach, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

let app: ReturnType<typeof createApp>['app'];

beforeEach(() => {
  app = createApp({ allowReset: true }).app;
});

const form = (data: Record<string, string>, cookie?: string) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(data).toString(),
});

async function login(username: string, password: string): Promise<string> {
  const res = await app.request('/login', form({ username, password }));
  const sid = res.headers.get('set-cookie')?.match(/sid=([^;]+)/)?.[1];
  if (!sid) throw new Error('login failed');
  return `sid=${sid}`;
}

async function stockOf(sku: string): Promise<number | undefined> {
  const body = (await (await app.request('/api/listings')).json()) as {
    listings: Array<{ sku: string; stock: number }>;
  };
  return body.listings.find((l) => l.sku === sku)?.stock;
}

it('login with valid credentials redirects to the role home', async () => {
  const res = await app.request('/login', form({ username: 'buyer1', password: 'demo-buyer' }));
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe('/shop');
});

it('buyer adds one item and checks out', async () => {
  const cookie = await login('buyer1', 'demo-buyer');
  const add = await app.request('/cart/add', form({ listing: '2', qty: '1' }, cookie));
  expect(add.status).toBe(302);
  const order = await app.request('/checkout', form({}, cookie));
  expect(order.status).toBe(302);
  expect(await stockOf('TOTE-LINEN')).toBe(9);
});

it('seller changes a price', async () => {
  const cookie = await login('seller1', 'demo-seller');
  const res = await app.request('/seller/listings/4/price', form({ price: '7.50' }, cookie));
  expect(res.status).toBe(302);
  const body = (await (await app.request('/api/listings')).json()) as {
    listings: Array<{ sku: string; priceCents: number }>;
  };
  expect(body.listings.find((l) => l.sku === 'CANDLE-BEE')?.priceCents).toBe(750);
});

it('admin suspends a listing', async () => {
  const cookie = await login('admin1', 'demo-admin');
  const res = await app.request('/admin/listings/3/suspend', form({}, cookie));
  expect(res.status).toBe(302);
});

it('pages require login', async () => {
  const res = await app.request('/cart');
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe('/login');
});
