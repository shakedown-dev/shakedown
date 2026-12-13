// Proves the rename is one command: copies the repo (tracked and new, unignored files) to a temp
// folder, renames the product to a dummy name, then installs, lints, builds and tests the copy.
//
//   node scripts/prove-rename.mjs [--keep]
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeOwned } from '../packages/core/dist/index.js';
import { currentNames, findStrayNames } from './product-names.mjs';
import { renameProduct } from './rename-product.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DUMMY = {
  name: 'Testbed Probe',
  slug: 'testbed-probe',
  scope: '@testbed-probe-org',
  org: 'testbed-probe-org',
};

const work = mkdtempSync(join(tmpdir(), 'rename-proof-'));
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
  cwd: ROOT,
  encoding: 'utf8',
})
  .split('\0')
  .filter(Boolean);
for (const f of files) {
  mkdirSync(dirname(join(work, f)), { recursive: true });
  try {
    cpSync(join(ROOT, f), join(work, f));
  } catch {
    // deleted in the working tree
  }
}
console.log(`Copied ${files.length} files to ${work}`);

const t0 = performance.now();
renameProduct(work, DUMMY);
const stray = findStrayNames(work, currentNames(ROOT));
if (stray.length) {
  console.error(`Old name left in code:\n${stray.join('\n')}`);
  process.exit(1);
}

const shell = process.platform === 'win32';
const step = (label, cmd, args) => {
  const s = performance.now();
  const r = spawnSync(cmd, args, {
    cwd: work,
    stdio: 'inherit',
    shell,
    env: { ...process.env, CI: '' },
  });
  const secs = Math.round((performance.now() - s) / 100) / 10;
  console.log(`\n== ${label}: ${r.status === 0 ? 'ok' : `FAILED (${r.status})`} in ${secs}s\n`);
  if (r.status !== 0) process.exit(1);
};
// Reuse this repo's pnpm store (it may be on another drive than the temp folder).
const store = execFileSync('pnpm', ['store', 'path'], {
  cwd: ROOT,
  encoding: 'utf8',
  shell,
}).trim();
step('install', 'pnpm', ['install', '--prefer-offline', '--store-dir', store]);
step('lint:fix', 'pnpm', ['lint:fix']);
step('lint (incl. stray names)', 'pnpm', ['lint']);
step('build', 'pnpm', ['build', '--force', '--continue']);
step('test', 'pnpm', ['test', '--force', '--continue']);
console.log(`Rename proof passed in ${Math.round((performance.now() - t0) / 1000)}s (${work}).`);
// Never follows links, never leaves the temp folder (D62).
if (!process.argv.includes('--keep')) await removeOwned(work, tmpdir());
