// Builds the single-package CLI for `npx` (docs/decisions.md D45). Publish-time only: the
// workspace packages stay unbundled (D13). Run `pnpm build` first.
//
//   node packaging/cli-bundle/build.mjs [--pack]
//
// Output: packaging/cli-bundle/out/ (package.json, dist/bin.mjs, packs/, LICENSE, NOTICE) and,
// with --pack, a tarball next to it. The package stays "private": nothing here publishes.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { removeOwned } from '../../packages/core/dist/index.js';
import { currentNames } from '../../scripts/product-names.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const HERE = fileURLToPath(new URL('.', import.meta.url));
const OUT = join(HERE, 'out');
const names = currentNames(ROOT);
const cli = JSON.parse(readFileSync(join(ROOT, 'apps/cli/package.json'), 'utf8'));
const drivers = JSON.parse(readFileSync(join(ROOT, 'packages/drivers/package.json'), 'utf8'));

await removeOwned(OUT, HERE);
mkdirSync(join(OUT, 'dist'), { recursive: true });

const t0 = performance.now();
const result = await build({
  entryPoints: [join(ROOT, 'apps/cli/dist/bin.js')],
  outfile: join(OUT, 'dist/bin.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: true,
  legalComments: 'external',
  metafile: true,
  // Playwright ships browsers and its own files: it stays a normal dependency.
  external: ['playwright', 'playwright-core', 'chromium-bidi', 'fsevents'],
  // Some bundled CommonJS code calls require() for Node built-ins.
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'warning',
});
// Role packs are data files the CLI reads next to its code (rolepacks: '../packs').
cpSync(join(ROOT, 'packages/rolepacks/packs'), join(OUT, 'packs'), { recursive: true });
// Studio's font files (SIL OFL 1.1), read next to its code the same way ('../assets/fonts').
cpSync(join(ROOT, 'apps/studio/assets'), join(OUT, 'assets'), { recursive: true });
for (const f of ['LICENSE', 'NOTICE']) cpSync(join(ROOT, f), join(OUT, f));

const pkg = {
  name: `${names.scope}/cli`,
  version: cli.version,
  // Never published by accident: the publish gate (Phase 6) removes this on purpose.
  private: true,
  description: cli.description,
  license: 'Apache-2.0',
  type: 'module',
  bin: { [names.slug]: 'dist/bin.mjs' },
  engines: { node: '>=22.13' },
  files: ['dist', 'packs', 'assets', 'LICENSE', 'NOTICE', 'README.md'],
  dependencies: { playwright: drivers.dependencies.playwright },
};
writeFileSync(join(OUT, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
writeFileSync(
  join(OUT, 'README.md'),
  `# ${names.name} CLI\n\nOne bundled package for \`npx ${pkg.name}\`. Built from the workspace at publish time.\n`,
);

const kb = (p) => Math.round(statSync(p).size / 1024);
const inputs = Object.keys(result.metafile.inputs).length;
console.log(
  `Bundled ${inputs} modules into dist/bin.mjs (${kb(join(OUT, 'dist/bin.mjs'))} KiB) in ${Math.round(performance.now() - t0)} ms.`,
);
if (process.argv.includes('--pack')) {
  const win = process.platform === 'win32';
  const file = execFileSync(win ? 'npm.cmd' : 'npm', ['pack', '--pack-destination', HERE], {
    cwd: OUT,
    encoding: 'utf8',
    shell: win,
  })
    .trim()
    .split('\n')
    .at(-1);
  console.log(`Packed ${file} (${kb(join(HERE, file))} KiB).`);
}
