import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { type Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { openDatabase, type RoleId, resetDatabase, type User } from './db.js';
import { parseMoney } from './pricing.js';
import { type CartLines, Store } from './store.js';
import {
  adminPage,
  cartPage,
  forbiddenPage,
  loginPage,
  orderPage,
  sellerPage,
  shopPage,
} from './views.js';

export interface AppOptions {
  /** Enables POST /__reset. Only for local/staging testing. */
  allowReset?: boolean;
  db?: DatabaseSync;
}

const HOME: Record<RoleId, string> = {
  buyer: '/shop',
  seller: '/seller/listings',
  admin: '/admin/listings',
};

export function createApp(options: AppOptions = {}) {
  const db = options.db ?? openDatabase();
  const store = new Store(db);
  const sessions = new Map<string, { userId: number; cart: CartLines }>();
  const app = new Hono();

  const session = (c: Context) => {
    const sid = getCookie(c, 'sid');
    return sid ? sessions.get(sid) : undefined;
  };
  const num = (v: unknown) =>
    typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : Number.NaN;

  /** Returns the user if they have one of the roles, otherwise a response to send. */
  const guard = (c: Context, roles: RoleId[]): User | Response => {
    const s = session(c);
    const user = s && store.user(s.userId);
    if (!user) return c.redirect('/login');
    if (!roles.includes(user.role)) return c.html(forbiddenPage({ user }), 403);
    return user;
  };
  const cartOf = (c: Context) => session(c)?.cart ?? new Map<number, number>();

  app.get('/health', (c) => c.json({ ok: true }));

  app.post('/__reset', (c) => {
    if (!options.allowReset) return c.json({ error: 'reset is disabled' }, 404);
    resetDatabase(db);
    sessions.clear();
    return c.json({ ok: true });
  });

  app.get('/', (c) => {
    const s = session(c);
    const user = s && store.user(s.userId);
    return c.redirect(user ? HOME[user.role] : '/login');
  });

  app.get('/login', (c) => c.html(loginPage()));

  app.post('/login', async (c) => {
    const body = await c.req.parseBody();
    const user = store.login(String(body.username ?? ''), String(body.password ?? ''));
    if (!user) return c.html(loginPage('invalidLogin'), 401);
    const sid = randomUUID();
    sessions.set(sid, { userId: user.id, cart: new Map() });
    setCookie(c, 'sid', sid, { path: '/', httpOnly: true, sameSite: 'Lax' });
    return c.redirect(HOME[user.role]);
  });

  app.post('/logout', (c) => {
    const sid = getCookie(c, 'sid');
    if (sid) sessions.delete(sid);
    deleteCookie(c, 'sid', { path: '/' });
    return c.redirect('/login');
  });

  app.get('/shop', (c) => {
    const user = guard(c, ['buyer']);
    if (user instanceof Response) return user;
    return c.html(shopPage({ user }, store.activeListings()));
  });

  app.post('/cart/add', async (c) => {
    const user = guard(c, ['buyer']);
    if (user instanceof Response) return user;
    const body = await c.req.parseBody();
    const result = store.addToCart(cartOf(c), num(body.listing), num(body.qty));
    if ('error' in result)
      return c.html(shopPage({ user }, store.activeListings(), result.error, result.left), 422);
    return c.redirect('/cart?added=1');
  });

  app.post('/cart/remove', async (c) => {
    const user = guard(c, ['buyer']);
    if (user instanceof Response) return user;
    const body = await c.req.parseBody();
    cartOf(c).delete(num(body.listing));
    return c.redirect('/cart');
  });

  app.get('/cart', (c) => {
    const user = guard(c, ['buyer']);
    if (user instanceof Response) return user;
    return c.html(
      cartPage(
        { user },
        store.cartView(cartOf(c)),
        c.req.query('added') ? 'Added to your cart.' : undefined,
      ),
    );
  });

  app.post('/checkout', async (c) => {
    const user = guard(c, ['buyer']);
    if (user instanceof Response) return user;
    const body = await c.req.parseBody();
    const quote = Number.parseInt(String(body.quote ?? ''), 10);
    const result = store.checkout(user, cartOf(c), Number.isNaN(quote) ? undefined : quote);
    if ('error' in result)
      return c.html(cartPage({ user }, store.cartView(cartOf(c)), undefined, result.error), 422);
    return c.redirect(`/orders/${result.order.id}`);
  });

  app.get('/orders/:id', (c) => {
    const user = guard(c, ['buyer']);
    if (user instanceof Response) return user;
    const order = store.order(num(c.req.param('id')));
    if (!order || order.buyer_id !== user.id) return c.notFound();
    return c.html(orderPage({ user }, order, store.orderLines(order.id)));
  });

  app.get('/seller/listings', (c) => {
    const user = guard(c, ['seller']);
    if (user instanceof Response) return user;
    const mine = store.listings().filter((l) => l.seller_id === user.id);
    return c.html(
      sellerPage({ user }, mine, undefined, c.req.query('saved') ? 'Saved.' : undefined),
    );
  });

  app.post('/seller/listings', async (c) => {
    const user = guard(c, ['seller']);
    if (user instanceof Response) return user;
    const body = await c.req.parseBody();
    const result = store.createListing(
      user,
      String(body.sku ?? '')
        .trim()
        .toUpperCase(),
      String(body.title ?? '').trim(),
      parseMoney(String(body.price ?? '')),
      num(body.stock),
    );
    const mine = () => store.listings().filter((l) => l.seller_id === user.id);
    if ('error' in result) return c.html(sellerPage({ user }, mine(), result.error), 422);
    return c.redirect('/seller/listings?saved=1');
  });

  app.post('/seller/listings/:id/price', async (c) => {
    const user = guard(c, ['seller']);
    if (user instanceof Response) return user;
    const body = await c.req.parseBody();
    const result = store.setPrice(
      user,
      num(c.req.param('id')),
      parseMoney(String(body.price ?? '')),
    );
    const mine = store.listings().filter((l) => l.seller_id === user.id);
    if ('error' in result) return c.html(sellerPage({ user }, mine, result.error), 422);
    return c.redirect('/seller/listings?saved=1');
  });

  app.post('/seller/listings/:id/stock', async (c) => {
    const user = guard(c, ['seller']);
    if (user instanceof Response) return user;
    const body = await c.req.parseBody();
    const result = store.setStock(user, num(c.req.param('id')), num(body.stock));
    const mine = store.listings().filter((l) => l.seller_id === user.id);
    if ('error' in result) return c.html(sellerPage({ user }, mine, result.error), 422);
    return c.redirect('/seller/listings?saved=1');
  });

  app.get('/admin/listings', (c) => {
    const user = guard(c, ['admin']);
    if (user instanceof Response) return user;
    return c.html(
      adminPage({ user }, store.listings(), c.req.query('done') ? 'Listing suspended.' : undefined),
    );
  });

  app.post('/admin/listings/:id/suspend', (c) => {
    const user = guard(c, ['admin']);
    if (user instanceof Response) return user;
    if (!store.suspend(num(c.req.param('id')))) return c.notFound();
    return c.redirect('/admin/listings?done=1');
  });

  /** Read-only JSON used by Shakedown invariants. */
  app.get('/api/listings', (c) =>
    c.json({
      listings: store
        .listings()
        .map((l) => ({ sku: l.sku, stock: l.stock, priceCents: l.price_cents, status: l.status })),
    }),
  );

  /** Read-only JSON used by Shakedown invariants: what each order recorded and what was charged. */
  app.get('/api/orders', (c) =>
    c.json({
      orders: store
        .orders()
        .map((o) => ({ id: o.id, totalCents: o.total_cents, chargedCents: o.charged_cents })),
    }),
  );

  return { app, db, store };
}
