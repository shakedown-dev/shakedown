// Guardrails enforced by the runner, against tiny local fixture servers.
import { userAgent, type VerificationDeps } from '@shakedown-dev/core';
import { PRODUCT } from '@shakedown-dev/spec';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RunSetupError, runScripts } from '../src/index.js';
import { fixtureProject, fixtureServer, html, tempDir } from './helpers.js';

const TOKEN = 'tok_0123456789abcdef';
const noNetwork: VerificationDeps = {
  fetch: async () => new Response('', { status: 404 }),
  resolveTxt: async () => {
    throw new Error('ENODATA');
  },
  now: () => 0,
};

const servers: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe('target check', () => {
  it('refuses a public host without verification, before any browser opens', async () => {
    const dir = await fixtureProject({
      baseUrl: 'https://example.com',
      project: `targets:\n  verificationToken: ${TOKEN}\n`,
      script: 'steps:\n  - { id: home, action: goto, url: / }\n',
    });
    const launch = vi.fn();
    const err = await runScripts({
      projectDir: dir,
      outDir: await tempDir(),
      launch,
      verificationDeps: noNetwork,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(RunSetupError);
    expect(err.kind).toBe('target');
    expect(err.message).toContain(`https://example.com${PRODUCT.wellKnownPath}`);
    expect(err.message).toContain(`${PRODUCT.dnsTxtPrefix}${TOKEN}`);
    expect(launch).not.toHaveBeenCalled();
  });

  it('allows a public host once ownership is verified (mocked DNS)', async () => {
    const dir = await fixtureProject({
      baseUrl: 'https://app.example.com',
      project: `targets:\n  verificationToken: ${TOKEN}\n`,
      script: 'steps:\n  - { id: home, action: goto, url: / }\n',
    });
    const launch = vi.fn(async () => {
      throw new Error('browser launch reached');
    });
    const deps: VerificationDeps = {
      ...noNetwork,
      resolveTxt: async (name) => {
        if (name === 'example.com') return [[`${PRODUCT.dnsTxtPrefix}${TOKEN}`]];
        throw new Error('ENODATA');
      },
    };
    await expect(
      runScripts({ projectDir: dir, outDir: await tempDir(), launch, verificationDeps: deps }),
    ).rejects.toThrow('browser launch reached');
    expect(launch).toHaveBeenCalledOnce();
  });

  it('allows a verified host via the well-known token file (mocked fetch)', async () => {
    const dir = await fixtureProject({
      baseUrl: 'https://app.example.com',
      project: `targets:\n  verificationToken: ${TOKEN}\n`,
      script: 'steps:\n  - { id: home, action: goto, url: / }\n',
    });
    const launch = vi.fn(async () => {
      throw new Error('browser launch reached');
    });
    const deps: VerificationDeps = {
      ...noNetwork,
      fetch: async (url) =>
        url === `https://app.example.com${PRODUCT.wellKnownPath}`
          ? new Response(TOKEN, { status: 200 })
          : new Response('', { status: 404 }),
    };
    await expect(
      runScripts({ projectDir: dir, outDir: await tempDir(), launch, verificationDeps: deps }),
    ).rejects.toThrow('browser launch reached');
  });

  it('runs against a private/loopback address without verification', async () => {
    const server = await fixtureServer({
      '/': { html: html('<h1 data-testid="hello">Hello</h1>') },
    });
    servers.push(server);
    const dir = await fixtureProject({
      baseUrl: server.url,
      script:
        'steps:\n  - { id: home, action: goto, url: / }\n  - { id: hello, action: expect, target: { testid: hello }, text: Hello }\n',
    });
    const { result } = await runScripts({
      projectDir: dir,
      outDir: await tempDir(),
      verificationDeps: noNetwork,
    });
    expect(result.status).toBe('passed');
    expect(result.target.reason).toBe('loopback');
  });

  it('blocks navigation to an unverified public host mid-Shift', async () => {
    const server = await fixtureServer({
      '/': { html: html('<a data-testid="away" href="https://example.com/">away</a>') },
    });
    servers.push(server);
    const dir = await fixtureProject({
      baseUrl: server.url,
      script:
        'steps:\n  - { id: home, action: goto, url: / }\n  - { id: leave, action: click, target: { testid: away } }\n',
    });
    const { result } = await runScripts({
      projectDir: dir,
      outDir: await tempDir(),
      verificationDeps: noNetwork,
    });
    const step = result.shifts[0]!.steps[1]!;
    expect(step.status).toBe('stopped');
    expect(step.error).toContain('Refusing to run against "example.com"');
    expect(result.findings[0]!.kind).toBe('guardrail');
  });
});

describe('user-agent', () => {
  it(`sends the ${PRODUCT.name} user-agent on every browser request`, async () => {
    const server = await fixtureServer({
      '/': { html: html('<img src="/pixel"><a data-testid="next" href="/next">next</a>') },
      '/next': { html: html('<p>next</p>') },
      '/pixel': { html: '' },
    });
    servers.push(server);
    const dir = await fixtureProject({
      baseUrl: server.url,
      script:
        'steps:\n  - { id: home, action: goto, url: / }\n  - { id: next, action: click, target: { testid: next } }\n',
    });
    await runScripts({ projectDir: dir, outDir: await tempDir() });
    expect(server.requests.length).toBeGreaterThanOrEqual(3);
    for (const r of server.requests) expect(r.userAgent).toBe(userAgent());
  });
});

describe('rate limit', () => {
  it('holds the per-host limit across a Shift', async () => {
    const server = await fixtureServer({ '/': { html: html('<p>ok</p>') } });
    servers.push(server);
    const steps = Array.from(
      { length: 6 },
      (_, i) => `  - { id: visit-${i}, action: goto, url: "/?n=${i}" }`,
    ).join('\n');
    const dir = await fixtureProject({
      baseUrl: server.url,
      project: 'rateLimit:\n  requestsPerSecond: 4\n  burst: 1\n',
      script: `steps:\n${steps}\n`,
    });
    const { result } = await runScripts({ projectDir: dir, outDir: await tempDir() });
    expect(result.status).toBe('passed');
    expect(result.options.rateLimit).toEqual({ requestsPerSecond: 4, burst: 1 });
    const times = server.requests.map((r) => r.at);
    expect(times.length).toBeGreaterThanOrEqual(6);
    // With 4 req/s and burst 1, request k+1 can't come earlier than k * 250 ms after the first.
    for (let k = 1; k < times.length; k++) {
      expect(times[k]! - times[0]!).toBeGreaterThanOrEqual(k * 250 - 30);
    }
  });
});

describe('CAPTCHA and bot challenges', () => {
  it('stops the Shift with a Finding when a CAPTCHA appears, and never continues', async () => {
    const server = await fixtureServer({
      '/': { html: html('<p data-testid="ok">ok</p>') },
      '/checkout': {
        // Markup only: the test must not load anything from the internet.
        html: html('<form><div class="g-recaptcha" data-sitekey="x"></div></form>'),
      },
    });
    servers.push(server);
    const dir = await fixtureProject({
      baseUrl: server.url,
      script:
        'steps:\n  - { id: home, action: goto, url: / }\n  - { id: checkout, action: goto, url: /checkout }\n  - { id: back, action: goto, url: / }\n',
    });
    const { result } = await runScripts({ projectDir: dir, outDir: await tempDir() });
    const shift = result.shifts[0]!;
    expect(shift.status).toBe('stopped');
    expect(shift.steps.map((s) => s.status)).toEqual(['passed', 'stopped', 'skipped']);
    expect(shift.steps[1]!.error).toContain('Google reCAPTCHA');
    expect(shift.steps[1]!.error).toContain('never solves or bypasses');
    expect(shift.steps[1]!.evidence.screenshot).toBeDefined();
    expect(result.findings[0]).toMatchObject({ kind: 'challenge', severity: 'blocked-workflow' });
    expect(server.requests.filter((r) => r.path === '/').length).toBe(1);
  });

  it('stops on an HTTP 429 challenge response', async () => {
    const server = await fixtureServer({
      '/': { status: 429, html: html('<p>slow down</p>', 'Too Many Requests') },
    });
    servers.push(server);
    const dir = await fixtureProject({
      baseUrl: server.url,
      script: 'steps:\n  - { id: home, action: goto, url: / }\n',
    });
    const { result } = await runScripts({ projectDir: dir, outDir: await tempDir() });
    expect(result.shifts[0]!.status).toBe('stopped');
    expect(result.findings[0]!.kind).toBe('challenge');
  });
});
