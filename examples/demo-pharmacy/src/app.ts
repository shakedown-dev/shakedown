import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { type Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { openDatabase, type RoleId, resetDatabase, type User } from './db.js';
import { parseLang } from './i18n.js';
import { Store } from './store.js';
import {
  forbiddenPage,
  loginPage,
  type PageContext,
  receiptPage,
  receivePage,
  salePage,
  sellPage,
  stockPage,
} from './views.js';

export interface AppOptions {
  /** Enables POST /__reset. Only for local/staging testing. */
  allowReset?: boolean;
  db?: DatabaseSync;
}

const HOME: Record<RoleId, string> = {
  cashier: '/sell',
  pharmacist: '/sell',
  stock_manager: '/receive',
};

export function createApp(options: AppOptions = {}) {
  const db = options.db ?? openDatabase();
  const store = new Store(db);
  const sessions = new Map<string, number>();
  const app = new Hono();

  const currentUser = (c: Context): User | undefined => {
    const sid = getCookie(c, 'sid');
    const id = sid ? sessions.get(sid) : undefined;
    return id === undefined ? undefined : store.user(id);
  };
  const pageCtx = (c: Context, user?: User): PageContext => ({
    lang: parseLang(getCookie(c, 'lang')),
    user,
    path: new URL(c.req.url).pathname,
  });
  const num = (v: unknown) =>
    typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : Number.NaN;

  /** Returns the user if they have one of the roles, otherwise a response to send. */
  const guard = (c: Context, roles: RoleId[]): User | Response => {
    const user = currentUser(c);
    if (!user) return c.redirect('/login');
    if (!roles.includes(user.role)) return c.html(forbiddenPage(pageCtx(c, user)), 403);
    return user;
  };

  app.get('/health', (c) => c.json({ ok: true }));

  app.post('/__reset', (c) => {
    if (!options.allowReset) return c.json({ error: 'reset is disabled' }, 404);
    resetDatabase(db);
    sessions.clear();
    return c.json({ ok: true });
  });

  app.get('/lang/:code', (c) => {
    const lang = parseLang(c.req.param('code'));
    setCookie(c, 'lang', lang, { path: '/', sameSite: 'Lax' });
    const next = c.req.query('next') ?? '/';
    return c.redirect(next.startsWith('/') && !next.startsWith('//') ? next : '/');
  });

  app.get('/', (c) => {
    const user = currentUser(c);
    return c.redirect(user ? HOME[user.role] : '/login');
  });

  app.get('/login', (c) => c.html(loginPage(pageCtx(c))));

  app.post('/login', async (c) => {
    const body = await c.req.parseBody();
    const user = store.login(String(body.username ?? ''), String(body.password ?? ''));
    if (!user) return c.html(loginPage(pageCtx(c), 'invalidLogin'), 401);
    const sid = randomUUID();
    sessions.set(sid, user.id);
    setCookie(c, 'sid', sid, { path: '/', httpOnly: true, sameSite: 'Lax' });
    return c.redirect(HOME[user.role]);
  });

  app.post('/logout', (c) => {
    const sid = getCookie(c, 'sid');
    if (sid) sessions.delete(sid);
    deleteCookie(c, 'sid', { path: '/' });
    return c.redirect('/login');
  });

  app.get('/sell', (c) => {
    const user = guard(c, ['cashier', 'pharmacist']);
    if (user instanceof Response) return user;
    return c.html(sellPage(pageCtx(c, user), store.products()));
  });

  app.post('/sell', async (c) => {
    const user = guard(c, ['cashier', 'pharmacist']);
    if (user instanceof Response) return user;
    const body = await c.req.parseBody();
    const result = store.sell(user, String(body.sku ?? ''), num(body.qty));
    if ('error' in result) {
      return c.html(sellPage(pageCtx(c, user), store.products(), result.error), 422);
    }
    return c.redirect(`/sales/${result.sale.id}`);
  });

  app.get('/sales/:id', (c) => {
    const user = guard(c, ['cashier', 'pharmacist']);
    if (user instanceof Response) return user;
    const sale = store.sale(num(c.req.param('id')));
    const product = sale && store.product(sale.product_id);
    if (!sale || !product) return c.notFound();
    return c.html(salePage(pageCtx(c, user), sale, product));
  });

  app.get('/stock', (c) => {
    const user = guard(c, ['cashier', 'pharmacist', 'stock_manager']);
    if (user instanceof Response) return user;
    return c.html(stockPage(pageCtx(c, user), store.products()));
  });

  app.get('/receive', (c) => {
    const user = guard(c, ['stock_manager']);
    if (user instanceof Response) return user;
    return c.html(receivePage(pageCtx(c, user), store.products()));
  });

  app.post('/receipts', async (c) => {
    const user = guard(c, ['stock_manager']);
    if (user instanceof Response) return user;
    const body = await c.req.parseBody();
    const result = store.openReceipt(
      user,
      String(body.supplier ?? '').trim(),
      String(body.sku ?? ''),
      num(body.expected),
    );
    if ('error' in result) {
      return c.html(receivePage(pageCtx(c, user), store.products(), result.error), 422);
    }
    return c.redirect(`/receipts/${result.receipt.id}`);
  });

  app.get('/receipts/:id', (c) => {
    const user = guard(c, ['stock_manager']);
    if (user instanceof Response) return user;
    const receipt = store.receipt(num(c.req.param('id')));
    const product = receipt && store.product(receipt.product_id);
    if (!receipt || !product) return c.notFound();
    return c.html(receiptPage(pageCtx(c, user), receipt, product));
  });

  app.post('/receipts/:id/confirm', async (c) => {
    const user = guard(c, ['stock_manager']);
    if (user instanceof Response) return user;
    const id = num(c.req.param('id'));
    const body = await c.req.parseBody();
    const result = store.confirmReceipt(id, num(body.received));
    if ('error' in result) {
      const receipt = store.receipt(id);
      const product = receipt && store.product(receipt.product_id);
      if (!receipt || !product) return c.notFound();
      return c.html(receiptPage(pageCtx(c, user), receipt, product, 'invalidQty'), 422);
    }
    return c.redirect(`/receipts/${id}`);
  });

  /** Read-only JSON used by Shakedown invariants. */
  app.get('/api/stock', (c) =>
    c.json({ products: store.products().map((p) => ({ sku: p.sku, onHand: p.on_hand })) }),
  );

  return { app, db, store };
}
