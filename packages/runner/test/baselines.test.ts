// Healing baselines rebuilt from another commit (D48), and the "no baseline" note on a missing
// element when there is nothing to compare with.
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { AppProcess } from '@shakedown-dev/core';
import { AppConfig, PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import {
  NO_BASELINE_NOTE,
  readBaselineManifest,
  rebuildBaselines,
  runScripts,
} from '../src/index.js';
import { tempDir } from './helpers.js';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
  });

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

const server = (testid: string) => `import { createServer } from 'node:http';
createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html><html><head><title>Shop</title><link rel="icon" href="data:,"></head><body><button data-testid="${testid}">Buy</button></body></html>');
}).listen(Number(process.env.PORT), '127.0.0.1');
`;

describe('baselines rebuilt from a commit', () => {
  it('rebuilds from the base commit, so a rename on the branch is drift, not a bug', async () => {
    const port = await freePort();
    const repo = await tempDir(`${PRODUCT.slug}-rebuild-`);
    const spec = join(repo, 'app', PRODUCT.specDir);
    await mkdir(join(spec, 'scripts'), { recursive: true });
    await writeFile(join(repo, 'app', 'server.mjs'), server('buy'));
    await writeFile(
      join(spec, PRODUCT.configFile),
      `kind: Project\nversion: 1\nname: shop\nbaseUrl: http://127.0.0.1:${port}\napp:\n  start: node server.mjs\n  cwd: app\n  env: { PORT: "${port}" }\n`,
    );
    await writeFile(join(spec, 'role.yaml'), 'kind: Role\nversion: 1\nid: buyer\nname: Buyer\n');
    await writeFile(
      join(spec, 'scripts', 'buy.yaml'),
      `kind: Script\nversion: 1\nid: buy\nrole: buyer\nsteps:\n  - { id: home, action: goto, url: / }\n  - { id: buy, action: click, target: { testid: buy } }\n`,
    );
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'base');
    // The branch renames the button's test id (same role and name).
    await writeFile(join(repo, 'app', 'server.mjs'), server('purchase'));

    const baselinesDir = join(repo, PRODUCT.stateDir, 'baselines');
    const { manifest } = await rebuildBaselines({ specDir: spec, from: 'main', baselinesDir });
    expect(manifest.ref).toBe('main');
    expect(manifest.commit).toBe(git(repo, 'rev-parse', 'main').trim());
    expect(manifest.scripts).toEqual([{ id: 'buy', status: 'passed', baseline: true }]);
    expect((await readBaselineManifest(baselinesDir))?.commit).toBe(manifest.commit);
    // The temporary worktree is gone.
    expect(git(repo, 'worktree', 'list').trim().split('\n')).toHaveLength(1);

    // The branch's app: with the rebuilt baseline the missing test id is drift.
    const app = new AppProcess();
    await app.start(
      repo,
      AppConfig.parse({ start: 'node server.mjs', cwd: 'app', env: { PORT: String(port) } }),
      `http://127.0.0.1:${port}`,
    );
    try {
      const withBaseline = await runScripts({
        projectDir: spec,
        outDir: await tempDir(),
        mode: 'draft',
        baselines: { dir: baselinesDir, write: 'never' },
      });
      const step = withBaseline.result.shifts[0]!.steps[1]!;
      expect(step.drift).toBe(true);
      expect(withBaseline.result.findings[0]!.kind).toBe('drift');

      // Without baselines (a CI job with no cache) it stays a Finding, and says why.
      const without = await runScripts({
        projectDir: spec,
        outDir: await tempDir(),
        mode: 'draft',
        baselines: { dir: await tempDir(), write: 'never' },
      });
      const s2 = without.result.shifts[0]!.steps[1]!;
      expect(s2.drift).toBeUndefined();
      expect(s2.note).toBe(NO_BASELINE_NOTE);
      expect(without.result.findings[0]!.kind).not.toBe('drift');
      expect(without.result.findings[0]!.message).toContain('no baseline');
    } finally {
      await app.stop();
    }
  });
});

describe('worktree cleanup', () => {
  it('unlinks links without emptying what they point at', async () => {
    const {
      mkdtemp,
      mkdir: mk,
      writeFile: wf,
      symlink,
      readdir: rd,
    } = await import('node:fs/promises');
    const { tmpdir: td } = await import('node:os');
    const { join: j } = await import('node:path');
    const { unlinkLinks } = await import('../src/index.js');
    const outside = await mkdtemp(j(td(), 'outside-'));
    await wf(j(outside, 'keep.txt'), 'x');
    const tree = await mkdtemp(j(td(), 'tree-'));
    await mk(j(tree, 'a'), { recursive: true });
    await symlink(outside, j(tree, 'a', 'node_modules'), 'junction');
    await unlinkLinks(tree);
    expect(await rd(j(tree, 'a'))).toEqual([]);
    expect(await rd(outside)).toEqual(['keep.txt']);
  });
});
