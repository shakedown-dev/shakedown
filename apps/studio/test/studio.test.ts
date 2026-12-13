import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type RunningServer, startServer } from '@shakedown-dev/demo-pharmacy';
import { runScripts } from '@shakedown-dev/runner';
import { PRODUCT } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Studio, startStudio } from '../src/index.js';

const SPEC = fileURLToPath(
  new URL(`../../../examples/demo-pharmacy/${PRODUCT.specDir}`, import.meta.url),
);

let demo: RunningServer;
let studio: Studio;
let repo: string;
let screenshot = '';
let runId = '';
let failedShift = '';

beforeAll(async () => {
  demo = await startServer({ port: 0, allowReset: true });
  repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-studio-`));
  // Reviews are recorded as the repo's git user; ignore the machine's global git config.
  await writeFile(join(repo, '.gitconfig-empty'), '');
  process.env.GIT_CONFIG_GLOBAL = join(repo, '.gitconfig-empty');
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'Studio Tester'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'tester@example.test'], { cwd: repo });
  await cp(SPEC, join(repo, PRODUCT.specDir), { recursive: true });
  const yaml = (
    await readFile(join(repo, `${PRODUCT.specDir}/${PRODUCT.configFile}`), 'utf8')
  ).replace(/baseUrl: .*/, `baseUrl: ${demo.url}`);
  await writeFile(join(repo, `${PRODUCT.specDir}/${PRODUCT.configFile}`), yaml);
  const { result } = await runScripts({
    projectDir: join(repo, PRODUCT.specDir),
    outDir: join(repo, `${PRODUCT.stateDir}/runs`),
    mode: 'draft',
  });
  runId = result.runId;
  failedShift =
    result.shifts.find((s) => s.steps.some((x) => x.error?.includes('sale-total')))?.id ?? '';
  screenshot =
    result.shifts.flatMap((s) => s.steps).find((s) => s.evidence.screenshot)?.evidence.screenshot ??
    '';
  studio = await startStudio({ repoRoot: repo, port: 0 });
});

afterAll(async () => {
  await studio?.close();
  await demo?.close();
});

describe('Studio report', () => {
  it('opens on the latest Run: the draft label, its Findings and its Days', async () => {
    const res = await fetch(studio.url);
    const html = await res.text();
    expect(res.url).toBe(`${studio.url}/runs/${runId}`);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(html).toContain('<b>Draft run.</b>');
    expect(html).toContain('<h2 id="f-h">Findings</h2>');
    expect(html).toContain(`href="/runs/${runId}/findings/F1"`);
    expect(html).toContain('<h2 id="d-h">Days in this run</h2>');
    expect(html).toContain('href="/runs" data-g="r" aria-current="page"');
  });

  it('gives every Run, Finding, Shift, Day, Script, Role and rule its own page', async () => {
    const get = async (path: string) => {
      const r = await fetch(`${studio.url}${path}`);
      expect(r.status, path).toBe(200);
      return r.text();
    };
    const shift = await get(`/runs/${runId}/shifts/${encodeURIComponent(failedShift)}`);
    expect(shift).toContain(
      'expected [data-testid=&quot;sale-total&quot;] text &quot;225.00&quot; but got &quot;200.00&quot;',
    );
    expect(shift).toContain(`/evidence/${runId}/${screenshot}`);
    expect(await get(`/runs/${runId}/findings/F1`)).toContain('Copy for my agent');
    expect(await get(`/runs/${runId}/timeline`)).toContain('class="clock lab"');
    expect(await get(`/runs/${runId}/output`)).toContain('run.json');
    const days = await get('/days');
    expect(days).toContain('cashier');
    const pages = await Promise.all(['/days/busy-evening', '/days/normal-morning'].map(get));
    expect(pages.join('')).toContain('No test');
    expect(pages.join('')).toContain('cited</span>');
    expect(await get('/scripts/cashier-bulk-sale')).toContain('cashier-bulk-sale');
    expect(await get('/roles/cashier')).toContain('Scripts');
    expect(await get('/rules/stock-non-negative')).toContain('stock-non-negative');
    expect(await get('/approvals')).toContain('Approve selected');
    expect(await get('/search?q=cashier')).toContain('/roles/cashier');
    expect((await fetch(`${studio.url}/days/nope`)).status).toBe(404);
    const font = await fetch(`${studio.url}/assets/fonts/plex-sans-latin.woff2`);
    expect(font.headers.get('content-type')).toBe('font/woff2');
    expect((await fetch(`${studio.url}/assets/fonts/..%2Fpackage.json`)).status).toBe(404);
  });

  it('sorts and filters lists from the link', async () => {
    const html = await (await fetch(`${studio.url}/runs?sort=-time&result=failed`)).text();
    expect(html).toContain('aria-sort="descending"');
    expect(html).toContain('<option value="failed" selected>');
  });

  it('serves evidence inertly and refuses paths outside the runs folder', async () => {
    const img = await fetch(`${studio.url}/evidence/${runId}/${screenshot}`);
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/png');
    const dom = await fetch(
      `${studio.url}/evidence/${runId}/${screenshot.replace('screenshot.png', 'dom.html')}`,
    );
    expect(dom.headers.get('content-type')).toContain('text/plain');
    expect(
      (await fetch(`${studio.url}/evidence/..%2F..%2F${PRODUCT.specDir}%2F${PRODUCT.configFile}`))
        .status,
    ).toBe(404);
  });
});

const form = async (html: string) => /name="token" value="([0-9a-f]+)"/.exec(html)?.[1] ?? '';
const post = (body: Record<string, string>, headers: Record<string, string> = {}) =>
  fetch(`${studio.url}/api/review`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(body).toString(),
  });

describe('Studio review buttons', () => {
  it('shows approve and reject buttons as the git user', async () => {
    const html = await (await fetch(`${studio.url}/scripts/stock-manager-receive`)).text();
    expect(html).toContain('Approve Script');
    expect(html).toContain('title="as Studio Tester &lt;tester@example.test&gt;"');
    expect(await form(html)).toMatch(/^[0-9a-f]{32}$/);
  });

  it('refuses reviews without the page token or from another site', async () => {
    const token = await form(await (await fetch(`${studio.url}/approvals`)).text());
    const body = { kind: 'Script', id: 'stock-manager-receive', action: 'approve' };
    expect((await post(body, { origin: studio.url })).status).toBe(403);
    expect((await post({ ...body, token }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post({ ...body, token })).status).toBe(403);
    const text = await readFile(
      join(repo, PRODUCT.specDir, 'scripts', 'stock-manager-receive.yaml'),
      'utf8',
    );
    expect(text).toContain('status: draft');
  });

  it('approves from the report page, recording the git user and the content hash', async () => {
    const token = await form(await (await fetch(`${studio.url}/approvals`)).text());
    const r = await post(
      { token, kind: 'Script', id: 'stock-manager-receive', action: 'approve' },
      { origin: studio.url },
    );
    expect(r.status).toBe(303);
    const text = await readFile(
      join(repo, PRODUCT.specDir, 'scripts', 'stock-manager-receive.yaml'),
      'utf8',
    );
    expect(text).toMatch(
      /status: approved\napprovedBy: Studio Tester <tester@example.test>\napprovedAt: \S+\napprovedHash: [0-9a-f]{16}\n/,
    );
    const rej = await post(
      { token, kind: 'Day', id: 'busy-evening', action: 'reject', reason: 'too long' },
      { origin: studio.url },
    );
    expect(rej.status).toBe(303);
    expect(
      await readFile(join(repo, PRODUCT.specDir, 'days', 'busy-evening.yaml'), 'utf8'),
    ).toContain('rejectionReason: too long');
  });
});

describe('Studio bulk approval', () => {
  it('approves several drafts at once and sends you back where you were', async () => {
    const token = await form(await (await fetch(`${studio.url}/approvals`)).text());
    const body = new URLSearchParams({ token, action: 'approve', back: '/approvals?kind=script' });
    body.append('item', 'Script:cashier-bulk-sale');
    body.append('item', 'Script:cashier-small-sale');
    const r = await fetch(`${studio.url}/api/review`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: studio.url },
      body: body.toString(),
    });
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/approvals?kind=script');
    for (const id of ['cashier-bulk-sale', 'cashier-small-sale'])
      expect(
        await readFile(join(repo, PRODUCT.specDir, 'scripts', `${id}.yaml`), 'utf8'),
      ).toContain('status: approved');
    // A return address off Studio is ignored.
    const evil = new URLSearchParams({
      token,
      action: 'approve',
      back: '//evil.example/x',
      item: 'Day:normal-morning',
    });
    const e = await fetch(`${studio.url}/api/review`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: studio.url },
      body: evil.toString(),
    });
    expect(e.headers.get('location')).toBe('/approvals');
  });
});

describe('Studio business rules', () => {
  it('lists invariants with their state, and confirms an unconfirmed one as the git user', async () => {
    const file = join(repo, PRODUCT.specDir, 'invariants', 'prices-positive.yaml');
    await writeFile(
      file,
      [
        'kind: Invariant',
        'version: 1',
        'id: prices-positive',
        'description: Every product has a positive price',
        'probe: { type: http, method: GET, path: /api/stock, select: products }',
        'assert:',
        '  every: { field: priceCents, op: gt, value: 0 }',
        'checkpoints: [end]',
        '',
      ].join('\n'),
    );
    const html = await (await fetch(`${studio.url}/rules`)).text();
    expect(html).toContain('id="invariant-stock-non-negative"');
    expect(html).toContain('Confirm rule');
    const token = await form(html);
    const r = await post(
      { token, kind: 'Invariant', id: 'prices-positive', action: 'confirm' },
      { origin: studio.url },
    );
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/rules/prices-positive');
    expect(await readFile(file, 'utf8')).toMatch(
      /confirmedBy: Studio Tester <tester@example.test>\nconfirmedAt: \S+/,
    );
    // Without the token: refused, as for every review.
    expect(
      (
        await post(
          { kind: 'Invariant', id: 'prices-positive', action: 'confirm' },
          { origin: studio.url },
        )
      ).status,
    ).toBe(403);
  });
});

describe('Studio live view', () => {
  it('lists the Days to run, with frames allowed as data URLs only on that page', async () => {
    const r = await fetch(`${studio.url}/live`);
    expect(r.headers.get('content-security-policy')).toContain("img-src 'self' data:");
    const html = await r.text();
    expect(html).toContain('<option value="normal-morning">');
    expect(html).toContain('All Scripts');
    expect(html).toContain('Watching never changes a Run');
  });

  it('refuses Runs started from another site', async () => {
    const r = await fetch(`${studio.url}/api/run`, {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    expect(r.status).toBe(403);
  });

  it('streams a Run started from Studio as read-only events', async () => {
    const controller = new AbortController();
    const stream = await fetch(`${studio.url}/api/events`, { signal: controller.signal });
    const reader = (stream.body as ReadableStream<Uint8Array>).getReader();
    const started = await fetch(`${studio.url}/api/run`, {
      method: 'POST',
      headers: { origin: studio.url },
    });
    expect(started.status).toBe(202);
    let text = '';
    const decoder = new TextDecoder();
    while (!text.includes('event: run:end')) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value);
    }
    controller.abort();
    expect(text).toContain('event: run:start');
    expect(text).toContain('event: step:result');
    expect(text).toContain('event: finding');
    expect(text).toMatch(/event: run:end\ndata: \{[^\n]*"status":"failed"/);
    // The multi-window view's model (D53) and live frames from the browser Shifts.
    expect(text).toContain('event: live');
    expect(text).toContain('event: frame');
    expect(text).toContain('"panels":[');
  });
});

describe('Studio demo mode (D60)', () => {
  it('shows no local paths, user names or e-mail addresses', async () => {
    const plain = await (await fetch(`${studio.url}/approvals`)).text();
    expect(plain).toContain('Studio Tester');
    const demo = await startStudio({ repoRoot: repo, port: 0, demo: true, theme: 'dark' });
    try {
      for (const path of ['/', '/live', '/scripts/cashier-small-sale', '/approvals']) {
        const html = await (await fetch(`${demo.url}${path}`)).text();
        expect(html).toMatch(/<html lang="en" data-demo data-theme="dark">/);
        expect(html).not.toContain('Studio Tester');
        expect(html).not.toContain('tester@example.test');
        expect(html).not.toContain(repo);
        expect(html).not.toContain(repo.replaceAll('\\', '/'));
      }
    } finally {
      await demo.close();
    }
  });
});
