import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { type Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { openDatabase, type RoleId, resetDatabase, type User } from './db.js';
import { Store } from './store.js';
import { feedPage, forbiddenPage, loginPage, notificationsPage } from './views.js';

export interface AppOptions {
  /** Enables POST /__reset. Only for local/staging testing. */
  allowReset?: boolean;
  db?: DatabaseSync;
}

export function createApp(options: AppOptions = {}) {
  const db = options.db ?? openDatabase();
  const store = new Store(db);
  const sessions = new Map<string, number>();
  const app = new Hono();

  const current = (c: Context): User | undefined => {
    const sid = getCookie(c, 'sid');
    const id = sid ? sessions.get(sid) : undefined;
    return id ? store.user(id) : undefined;
  };
  const num = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : Number.NaN);
  /** The user if they have one of the roles, otherwise a response to send. */
  const guard = (c: Context, roles?: RoleId[]): User | Response => {
    const user = current(c);
    if (!user) return c.redirect('/login');
    if (roles && !roles.includes(user.role)) return c.html(forbiddenPage(user), 403);
    return user;
  };

  app.get('/health', (c) => c.json({ ok: true }));

  app.post('/__reset', (c) => {
    if (!options.allowReset) return c.json({ error: 'reset is disabled' }, 404);
    resetDatabase(db);
    sessions.clear();
    return c.json({ ok: true });
  });

  app.get('/', (c) => c.redirect(current(c) ? '/feed' : '/login'));
  app.get('/login', (c) => c.html(loginPage()));

  app.post('/login', async (c) => {
    const body = await c.req.parseBody();
    const user = store.login(String(body.username ?? ''), String(body.password ?? ''));
    if (!user) return c.html(loginPage('invalidLogin'), 401);
    const sid = randomUUID();
    sessions.set(sid, user.id);
    setCookie(c, 'sid', sid, { httpOnly: true, sameSite: 'Lax', path: '/' });
    return c.redirect('/feed');
  });

  app.post('/logout', (c) => {
    const sid = getCookie(c, 'sid');
    if (sid) sessions.delete(sid);
    deleteCookie(c, 'sid', { path: '/' });
    return c.redirect('/login');
  });

  app.get('/feed', (c) => {
    const user = guard(c);
    if (user instanceof Response) return user;
    const posts = store.posts().map((post) => ({
      post,
      author: store.user(post.author_id)?.display_name ?? '?',
      replies: store.replies(post.id),
    }));
    return c.html(feedPage(user, posts, store.notifications(user).length));
  });

  app.post('/posts/:id/like', (c) => {
    const user = guard(c);
    if (user instanceof Response) return user;
    const r = store.likePost(user, num(c.req.param('id')));
    return 'error' in r ? c.notFound() : c.redirect('/feed');
  });

  app.post('/replies/:id/like', (c) => {
    const user = guard(c);
    if (user instanceof Response) return user;
    const r = store.likeReply(user, num(c.req.param('id')));
    return 'error' in r ? c.notFound() : c.redirect('/feed');
  });

  app.post('/posts/:id/replies', async (c) => {
    const user = guard(c);
    if (user instanceof Response) return user;
    const body = await c.req.parseBody();
    const r = store.addReply(user, num(c.req.param('id')), String(body.body ?? ''));
    if ('error' in r) return r.error === 'notFound' ? c.notFound() : c.redirect('/feed');
    return c.redirect('/feed');
  });

  app.post('/replies/:id/remove', (c) => {
    const user = guard(c, ['moderator', 'page_admin']);
    if (user instanceof Response) return user;
    const r = store.removeReply(num(c.req.param('id')));
    return 'error' in r ? c.notFound() : c.redirect('/feed');
  });

  app.post('/posts/:id/pin', (c) => {
    const user = guard(c, ['page_admin']);
    if (user instanceof Response) return user;
    return store.pinPost(num(c.req.param('id'))) ? c.redirect('/feed') : c.notFound();
  });

  app.get('/notifications', (c) => {
    const user = guard(c);
    if (user instanceof Response) return user;
    return c.html(notificationsPage(user, store.notifications(user)));
  });

  /** Read-only JSON used by Shakedown invariants. */
  app.get('/api/threads', (c) => c.json({ threads: store.threadCounts() }));
  app.get('/api/replies', (c) =>
    c.json({
      replies: store.replyCounts().map((r) => ({
        ...r,
        // What still points at a removed reply; 0 for a visible one.
        leftovers: r.removed ? r.likes + r.notifications : 0,
      })),
    }),
  );

  return { app, db, store };
}
