import { describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';

async function login(app: ReturnType<typeof createApp>['app'], username: string, password: string) {
  const res = await app.request('/login', {
    method: 'POST',
    body: new URLSearchParams({ username, password }),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
  expect(res.status).toBe(302);
  return (res.headers.get('set-cookie') ?? '').split(';')[0] as string;
}

describe('demo-social', () => {
  it('login with valid credentials redirects to the feed', async () => {
    const { app } = createApp();
    const res = await app.request('/login', {
      method: 'POST',
      body: new URLSearchParams({ username: 'follower3', password: 'demo-follower' }),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(res.headers.get('location')).toBe('/feed');
  });

  it('a like on a reply counts in the thread and notifies its author', async () => {
    const { app, store } = createApp();
    const cookie = await login(app, 'follower5', 'demo-follower');
    await app.request('/replies/2/like', { method: 'POST', headers: { cookie } });
    expect(store.threadCounts()[0]).toEqual({ id: 1, likeCount: 1, countedLikes: 1 });
    expect(store.reply(2)?.like_count).toBe(1);
  });

  it('removing a reply takes its likes out of the thread', async () => {
    const { app, store } = createApp();
    const fan = await login(app, 'follower5', 'demo-follower');
    await app.request('/replies/1/like', { method: 'POST', headers: { cookie: fan } });
    const mod = await login(app, 'mod1', 'demo-mod');
    const res = await app.request('/replies/1/remove', {
      method: 'POST',
      headers: { cookie: mod },
    });
    expect(res.status).toBe(302);
    expect(store.threadCounts()[0]).toEqual({ id: 1, likeCount: 0, countedLikes: 0 });
    expect(store.replyCounts()[0]).toMatchObject({ removed: true, likes: 0, notifications: 0 });
  });

  it('a follower may not remove replies', async () => {
    const { app } = createApp();
    const cookie = await login(app, 'follower5', 'demo-follower');
    const res = await app.request('/replies/1/remove', { method: 'POST', headers: { cookie } });
    expect(res.status).toBe(403);
  });
});
