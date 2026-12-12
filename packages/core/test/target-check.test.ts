import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it, vi } from 'vitest';
import {
  assertTargetAllowed,
  checkTarget,
  TargetRefusedError,
  VerificationCache,
  type VerificationDeps,
} from '../src/index.js';

const TOKEN = 'tok_0123456789abcdef';

function deps(overrides: Partial<VerificationDeps> = {}): VerificationDeps {
  return {
    fetch: vi.fn(async () => new Response('not found', { status: 404 })),
    resolveTxt: vi.fn(async () => {
      throw Object.assign(new Error('ENODATA'), { code: 'ENODATA' });
    }),
    now: () => 1_000_000,
    ...overrides,
  };
}

describe('checkTarget', () => {
  it('allows loopback and private addresses without any network lookup', async () => {
    const d = deps();
    for (const url of [
      'http://localhost:3000',
      'http://127.0.0.1:4310/login',
      'http://192.168.1.10',
      'http://10.1.2.3:8080',
      'http://erp.internal',
      'http://[::1]:3000',
    ]) {
      const r = await checkTarget(url, { targets: { allowedHosts: [] }, deps: d });
      expect(r.allowed, url).toBe(true);
    }
    expect(d.fetch).not.toHaveBeenCalled();
    expect(d.resolveTxt).not.toHaveBeenCalled();
  });

  it('allows hosts listed in targets.allowedHosts', async () => {
    const r = await checkTarget('https://staging.example.com', {
      targets: { allowedHosts: ['staging.example.com'] },
      deps: deps(),
    });
    expect(r).toMatchObject({ allowed: true, reason: 'allowed-host' });
  });

  it('refuses a public host without verification, explaining how to verify', async () => {
    const r = await checkTarget('https://example.com', {
      targets: { allowedHosts: [], verificationToken: TOKEN },
      deps: deps(),
    });
    expect(r.allowed).toBe(false);
    if (r.allowed) return;
    expect(r.message).toContain('could not verify that you own it');
    expect(r.message).toContain(`https://example.com${PRODUCT.wellKnownPath}`);
    expect(r.message).toContain(`${PRODUCT.dnsTxtPrefix}${TOKEN}`);
  });

  it('refuses a public host when no token is configured, and says how to set one', async () => {
    const r = await checkTarget('https://example.com', {
      targets: { allowedHosts: [] },
      deps: deps(),
    });
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.message).toContain('targets.verificationToken');
  });

  it('refuses a public name even if it would resolve to a private address', async () => {
    const r = await checkTarget('http://rebind.example.com', {
      targets: { allowedHosts: [], verificationToken: TOKEN },
      deps: deps(),
    });
    expect(r.allowed).toBe(false);
  });

  it('allows a host verified by the well-known token file', async () => {
    const fetch = vi.fn(async (url: string, _init: RequestInit) =>
      url === `https://app.example.com${PRODUCT.wellKnownPath}`
        ? new Response(`# ${PRODUCT.slug}\n${TOKEN}\n`, { status: 200 })
        : new Response('', { status: 404 }),
    );
    const r = await checkTarget('https://app.example.com/login', {
      targets: { allowedHosts: [], verificationToken: TOKEN },
      deps: deps({ fetch }),
    });
    expect(r).toMatchObject({ allowed: true, reason: 'verified' });
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' });
  });

  it('does not accept a token file that only redirects elsewhere', async () => {
    const fetch = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: 'https://x.test/t' } }),
    );
    const r = await checkTarget('https://app.example.com', {
      targets: { allowedHosts: [], verificationToken: TOKEN },
      deps: deps({ fetch }),
    });
    expect(r.allowed).toBe(false);
  });

  it('allows a host verified by a DNS TXT record on a parent domain', async () => {
    const resolveTxt = vi.fn(async (name: string) => {
      if (name === 'example.com') return [['v=spf1 -all'], [`${PRODUCT.dnsTxtPrefix}`, TOKEN]];
      throw new Error('ENODATA');
    });
    const r = await checkTarget('https://a.b.example.com', {
      targets: { allowedHosts: [], verificationToken: TOKEN },
      deps: deps({ resolveTxt }),
    });
    expect(r).toMatchObject({ allowed: true, reason: 'verified', detail: 'TXT example.com' });
    expect(resolveTxt.mock.calls.map((c) => c[0])).toEqual([
      'a.b.example.com',
      'b.example.com',
      'example.com',
    ]);
  });

  it('caches a successful verification per host until it expires', async () => {
    let now = 0;
    const resolveTxt = vi.fn(async () => [[`${PRODUCT.dnsTxtPrefix}${TOKEN}`]]);
    const cache = new VerificationCache({ ttlMs: 1000 });
    const opts = {
      targets: { allowedHosts: [], verificationToken: TOKEN },
      cache,
      deps: deps({ resolveTxt, now: () => now }),
    };
    expect(await checkTarget('https://example.com', opts)).toMatchObject({ reason: 'verified' });
    now = 500;
    expect(await checkTarget('https://example.com', opts)).toMatchObject({ reason: 'cached' });
    expect(resolveTxt).toHaveBeenCalledTimes(1);
    now = 1500;
    expect(await checkTarget('https://example.com', opts)).toMatchObject({ reason: 'verified' });
    expect(resolveTxt).toHaveBeenCalledTimes(2);
  });

  it('a different token invalidates the cache', async () => {
    const cache = new VerificationCache();
    await cache.set('example.com', TOKEN, { method: 'dns', detail: 'TXT example.com' }, 0);
    expect(cache.get('example.com', TOKEN, 1)).toBeDefined();
    expect(cache.get('example.com', 'another-token-123456', 1)).toBeUndefined();
  });

  it('rejects non-http protocols', async () => {
    const r = await checkTarget('file:///etc/passwd', {
      targets: { allowedHosts: [] },
      deps: deps(),
    });
    expect(r.allowed).toBe(false);
  });

  it('assertTargetAllowed throws a TargetRefusedError', async () => {
    await expect(
      assertTargetAllowed('https://example.com', { targets: { allowedHosts: [] }, deps: deps() }),
    ).rejects.toBeInstanceOf(TargetRefusedError);
  });
});
