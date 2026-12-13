// Times `npx` from a local tarball to the CLI's first output, with an empty npm cache, for
// (a) the bundled CLI and (b) the multi-package install (every workspace package packed).
// Both download Playwright from the npm registry. Nothing is published.
//
//   node packaging/cli-bundle/build.mjs --pack && node packaging/cli-bundle/measure.mjs
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeOwned } from '../../packages/core/dist/index.js';
import { currentNames } from '../../scripts/product-names.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const HERE = fileURLToPath(new URL('.', import.meta.url));
const WORK = join(HERE, '.measure');
const { slug } = currentNames(ROOT);
const win = process.platform === 'win32';
const npm = win ? 'npm.cmd' : 'npm';

await removeOwned(WORK, HERE);
mkdirSync(WORK, { recursive: true });

/** Runs a command; resolves with seconds to first stdout and to exit. */
function timed(cmd, args, cwd) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    let first;
    let out = '';
    const child = spawn(cmd, args, {
      cwd,
      shell: win,
      env: { ...process.env, npm_config_update_notifier: 'false' },
    });
    child.stdout.on('data', (d) => {
      first ??= performance.now();
      out += d;
    });
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => {
      const s = (t) => Math.round(((t ?? performance.now()) - t0) / 100) / 10;
      resolve({
        code,
        firstOutput: s(first),
        total: s(),
        out: out.trim().split('\n').slice(-3).join(' | '),
      });
    });
  });
}

function du(dir) {
  let bytes = 0;
  let files = 0;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        bytes += statSync(p).size;
        files++;
      }
    }
  };
  walk(dir);
  return { mb: Math.round(bytes / 1024 / 102.4) / 10, files };
}

async function npx(label, tarballs) {
  const dir = join(WORK, label);
  const cache = join(WORK, `${label}-cache`);
  mkdirSync(dir, { recursive: true });
  // Each folder is its own project, so npm never walks up to the monorepo's package.json.
  writeFileSync(join(dir, 'package.json'), '{ "name": "npx-check", "private": true }\n');
  const pkgArgs = tarballs.flatMap((t) => ['--package', t]);
  const r = await timed(
    npm,
    ['exec', '--yes', '--cache', cache, ...pkgArgs, '--', slug, '--version'],
    dir,
  );
  // Install footprint: a plain install of the same tarballs.
  const inst = join(WORK, `${label}-install`);
  mkdirSync(inst, { recursive: true });
  writeFileSync(join(inst, 'package.json'), '{ "name": "install-check", "private": true }\n');
  const i = await timed(
    npm,
    ['install', '--no-audit', '--no-fund', '--cache', cache, ...tarballs],
    inst,
  );
  if (i.code !== 0) throw new Error(`${label}: npm install failed: ${i.out}`);
  const size = du(join(inst, 'node_modules'));
  const warm = await timed(
    npm,
    ['exec', '--yes', '--cache', cache, ...pkgArgs, '--', slug, '--version'],
    dir,
  );
  return {
    label,
    tarballs: tarballs.length,
    npxFirstOutputSecs: r.firstOutput,
    npxTotalSecs: r.total,
    exit: r.code,
    output: r.out,
    secondNpxSecs: warm.total,
    installSecsWarmCache: i.total,
    node_modules: size,
  };
}

const bundle = readdirSync(HERE).find((f) => f.endsWith('.tgz'));
if (!bundle) throw new Error('No tarball: run build.mjs --pack first.');
const tarballs = join(WORK, 'tarballs');
mkdirSync(tarballs, { recursive: true });
execFileSync(
  win ? 'pnpm.cmd' : 'pnpm',
  [
    '-r',
    '--filter',
    './packages/**',
    '--filter',
    './apps/**',
    'pack',
    '--pack-destination',
    tarballs,
  ],
  { cwd: ROOT, stdio: 'ignore', shell: win },
);
const multi = readdirSync(tarballs)
  .filter((f) => f.endsWith('.tgz'))
  .map((f) => join(tarballs, f));

const results = [await npx('bundled', [join(HERE, bundle)]), await npx('multi-package', multi)];
console.log(JSON.stringify(results, null, 2));
