#!/usr/bin/env node
// Puts every demo app back to a known state for recordings (D60): the demo's spec folder and
// source as committed, no state folder (runs, baselines, bisect cache, approval requests), no
// untracked files in them (new recordings, healed Scripts, exports), and each running demo
// app reset through its reset hook. Touches examples/demo-* only.
//
// Usage: pnpm demo:reset [--dry-run]
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeOwned } from '../packages/core/dist/index.js';
import { PRODUCT } from '../packages/spec/dist/index.js';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const dry = process.argv.includes('--dry-run');
const PORTS = { 'demo-pharmacy': 4310, 'demo-marketplace': 4320, 'demo-social': 4330 };
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

const demos = readdirSync(join(root, 'examples')).filter((d) => d.startsWith('demo-'));
for (const demo of demos) {
  const base = `examples/${demo}`;
  const parts = ['src', PRODUCT.specDir, PRODUCT.exportDir].map((p) => `${base}/${p}`);
  const changed = git('status', '--porcelain', '--', ...parts)
    .split('\n')
    .filter(Boolean);
  const state = join(root, base, PRODUCT.stateDir);
  // Output of a plain Playwright run of the exported specs (V7).
  const playwrightOut = ['test-results', 'playwright-report']
    .map((d) => join(root, base, d))
    .filter((d) => existsSync(d));
  console.log(`${demo}:`);
  for (const line of changed) console.log(`  restore ${line}`);
  if (existsSync(state)) console.log(`  remove ${base}/${PRODUCT.stateDir}/`);
  for (const d of playwrightOut)
    console.log(`  remove ${d.slice(root.length + 1).replaceAll('\\', '/')}/`);
  if (!dry) {
    if (changed.length) {
      const tracked = parts.filter((p) => existsSync(join(root, p)));
      git(
        'restore',
        '--source=HEAD',
        '--staged',
        '--worktree',
        '--',
        ...tracked.filter((p) => git('ls-files', '--', p).trim()),
      );
      git('clean', '-fdq', '--', ...tracked);
    }
    // Only inside this demo's folder, never following links (D62).
    const own = join(root, 'examples', demo);
    await removeOwned(state, own);
    for (const d of playwrightOut) await removeOwned(d, own);
  }
  const port = PORTS[demo];
  if (port) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/__reset`, {
        method: 'POST',
        signal: AbortSignal.timeout(2000),
      });
      console.log(
        `  app on :${port}: ${dry ? 'would reset' : res.ok ? 'reset' : `reset answered ${res.status}`}`,
      );
    } catch {
      console.log(`  app on :${port}: not running`);
    }
  }
}
console.log(dry ? 'Dry run: nothing changed.' : 'Demo apps are back to their committed state.');
