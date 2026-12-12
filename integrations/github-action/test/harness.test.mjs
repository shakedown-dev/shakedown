// Local harness for the Action (D58), Phase 5 exit checks 1 and 2 without GitHub: a git repo
// made from demo-marketplace, two pull requests, job 1 (run.mjs) in the PR's code, then job 2
// (publish) against a fake GitHub API.
//  - PR "break": the flat shipping fee changes; checkout totals are wrong. One comment with the
//    Finding, its severity, summary and an embedded clip; the check fails.
//  - PR "rename": only a data-testid changes. The comment (updated in place) says "UI changed"
//    with the healing path; the check passes.
import { execFileSync, spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCT } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { publish } from '../src/publish.mjs';
import { fakeGitHub } from './fake-github.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DEMO = join(ROOT, 'examples', 'demo-marketplace');
const CLI = join(ROOT, 'apps', 'cli', 'dist', 'bin.js');
const RUN = fileURLToPath(new URL('../src/run.mjs', import.meta.url));
const TSX = join(
  dirname(createRequire(join(DEMO, 'package.json')).resolve('tsx/package.json')),
  'dist',
  'cli.mjs',
);

const freePort = () =>
  new Promise((r) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => r(port));
    });
  });

let repo;
let gh;
const git = (...a) =>
  execFileSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.test', ...a], {
    cwd: repo,
    encoding: 'utf8',
  });

beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-action-`));
  for (const p of ['src', PRODUCT.specDir, 'package.json', 'tsconfig.json'])
    await cp(join(DEMO, p), join(repo, p), { recursive: true });
  await writeFile(join(repo, '.gitignore'), `node_modules\n${PRODUCT.stateDir}\n`);
  await symlink(join(DEMO, 'node_modules'), join(repo, 'node_modules'), 'junction');
  const port = await freePort();
  const configFile = join(repo, PRODUCT.specDir, PRODUCT.configFile);
  const config = (await readFile(configFile, 'utf8'))
    .replace(/baseUrl: .*/, `baseUrl: http://127.0.0.1:${port}`)
    .replace(
      /app:\n {2}start: .*\n {2}cwd: \.\n/,
      `app:\n  start: node "${TSX.replaceAll('\\', '/')}" src/server.ts\n  cwd: .\n  env: { DEMO_MARKETPLACE_PORT: "${port}" }\n`,
    );
  await writeFile(configFile, config);
  // A healthy main branch: planted bug 1 fixed, and the collision Day (bug 2) left out, so
  // each PR's comment is about what the PR changed.
  const store = join(repo, 'src', 'store.ts');
  await writeFile(
    store,
    (await readFile(store, 'utf8')).replace('qty < available', 'qty <= available'),
  );
  for (const f of [
    'days/price-change-at-checkout.yaml',
    'scripts/price-change-at-checkout-buyer.yaml',
    'scripts/price-change-at-checkout-seller.yaml',
  ])
    await rm(join(repo, PRODUCT.specDir, f));
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'app');
  gh = await fakeGitHub();
}, 60_000);

afterAll(async () => {
  await gh?.close();
});

/** Job 1 on a branch: returns its exit code and the bundle folder. */
function job1(branch) {
  const bundle = join(repo, `${PRODUCT.stateDir}/bundle-${branch}`);
  const r = spawnSync(process.execPath, [RUN], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      CI: 'true',
      SD_CLI: CLI,
      SD_BASE: 'main',
      SD_BUNDLE: bundle,
      SD_ALLOW_UNAPPROVED: 'true',
      SD_SHA: git('rev-parse', 'HEAD').trim(),
      // The base commit's worktree gets the same dependencies as the checkout.
      SD_PREPARE: `node -e "require('fs').symlinkSync(process.argv[1], 'node_modules', 'junction')" "${join(DEMO, 'node_modules').replaceAll('\\', '/')}"`,
      ANTHROPIC_API_KEY: '',
    },
    timeout: 300_000,
  });
  return { code: r.status, bundle, log: `${r.stdout}\n${r.stderr}` };
}

const job2 = (bundle) =>
  publish({
    token: 'test-token',
    apiUrl: gh.url,
    repository: 'acme/shop',
    event: { pull_request: { number: 7, head: { repo: { full_name: 'acme/shop' } } } },
    bundle,
    artifactUrl: 'https://github.example/acme/shop/actions/runs/1#artifacts',
  });

describe('the Action on two pull requests (local harness)', () => {
  it('a PR that breaks a flow gets one comment with the Finding, severity, summary and a clip', async () => {
    const t0 = performance.now();
    git('checkout', '-qb', 'break');
    const pricing = join(repo, 'src', 'pricing.ts');
    await writeFile(
      pricing,
      (await readFile(pricing, 'utf8')).replace('SHIPPING_CENTS = 499', 'SHIPPING_CENTS = 599'),
    );
    git('commit', '-qam', 'raise shipping');
    const r = job1('break');
    expect(r.code, r.log).toBe(1);
    const posted = await job2(r.bundle);
    expect(posted.updated).toBe(false);
    expect(gh.state.comments).toHaveLength(1);
    const body = gh.state.comments[0].body;
    expect(body.startsWith(`<!-- ${PRODUCT.slug}:pr-comment -->`)).toBe(true);
    expect(body).toMatch(/### ❌ .*Finding/);
    expect(body).toContain('**wrong-value**');
    expect(body).toMatch(/expected "4\.99".*but the screen showed "5\.99"/);
    expect(body).toContain('What ran and why');
    expect(body).toMatch(
      new RegExp(`<img src="https?://[^"]+/acme/shop/${PRODUCT.slug}-assets/pr-7/[^"]+\\.gif"`),
    );
    // The clip really is on the assets branch, as a GIF.
    const index = JSON.parse(gh.branchFile(`${PRODUCT.slug}-assets`, 'index.json').toString());
    expect(index.length).toBeGreaterThan(0);
    expect(gh.branchFile(`${PRODUCT.slug}-assets`, index[0].path).subarray(0, 6).toString()).toBe(
      'GIF89a',
    );
    console.log(`break PR: job 1 + job 2 in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    await writeFile(join(tmpdir(), `${PRODUCT.slug}-harness-break.md`), body);
  }, 400_000);

  it('a PR that only renames a data-testid gets "UI changed" with the healing path, in place', async () => {
    const t0 = performance.now();
    git('checkout', '-q', 'main');
    git('checkout', '-qb', 'rename');
    const views = join(repo, 'src', 'views.ts');
    await writeFile(
      views,
      (await readFile(views, 'utf8')).replace(
        'data-testid="checkout"',
        'data-testid="place-order"',
      ),
    );
    git('commit', '-qam', 'rename the checkout test id');
    const r = job1('rename');
    if (r.code !== 0) console.log(r.log);
    expect(r.code).toBe(0);
    const posted = await job2(r.bundle);
    expect(posted.updated).toBe(true);
    expect(gh.state.comments).toHaveLength(1);
    const body = gh.state.comments[0].body;
    expect(body).toContain('UI changed');
    expect(body).toContain('heal_script');
    expect(body).toContain('Healing brief');
    expect(body).toMatch(/place-order/);
    expect(body).not.toContain('#### Findings');
    console.log(`rename PR: job 1 + job 2 in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    await writeFile(join(tmpdir(), `${PRODUCT.slug}-harness-rename.md`), body);
  }, 400_000);
});
