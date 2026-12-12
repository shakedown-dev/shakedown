// Renames the product in one command (docs/decisions.md D38).
//
//   pnpm rename-product --name "New Name" --slug newname --scope @newscope [--org neworg] [--root <dir>] [--dry-run]
//
// What it changes, in every text file of the repo except docs/decisions.md (history):
//   1. the npm scope        (@shakedown-dev/x  -> @newscope/x)
//   2. the GitHub org       (shakedown-dev     -> neworg; default: the scope without "@")
//   3. env vars             (SHAKEDOWN_X       -> NEWNAME_X)
//   4. the display name     (Shakedown         -> New Name)
//   5. the slug             (shakedown         -> newname): binary, folders, config file, MCP server
// then renames files and folders whose names contain the slug (e.g. examples/*/shakedown/,
// shakedown.yaml). Code never hard-codes the name (scripts/product-names.mjs checks that), so
// these textual replacements only touch packages/spec/src/product.ts, package specifiers,
// prose, fixtures and config.
//
// Afterwards: pnpm install && pnpm lint:fix && pnpm build && pnpm test
import { readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { currentNames, findStrayNames } from './product-names.mjs';

const TEXT = /\.(ts|mts|cts|js|mjs|cjs|json|jsonc|ya?ml|md|txt|html|css|toml|sh|ps1)$/i;
const TEXT_NAMES = new Set([
  '.gitignore',
  '.npmignore',
  '.nvmrc',
  'NOTICE',
  'LICENSE',
  '.editorconfig',
]);
const SKIP =
  /(^|\/)(node_modules|dist|\.git|\.turbo|coverage|\.out|test-results|playwright-report)(\/|$)/;
const EXEMPT = new Set(['docs/decisions.md']);

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function validateNames({ name, slug, scope, org }) {
  const problems = [];
  if (!name || /['`\\$]/.test(name))
    problems.push('--name is required and may not contain quotes, backslashes or "$"');
  if (!/^[a-z][a-z0-9-]*$/.test(slug ?? ''))
    problems.push('--slug must be lower-case letters, digits and "-", starting with a letter');
  if (!/^@[a-z0-9][a-z0-9-._]*$/.test(scope ?? ''))
    problems.push('--scope must look like @something');
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(org ?? ''))
    problems.push('--org must be a GitHub organisation name');
  return problems;
}

function* walk(root, dir = root) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    const rel = relative(root, p).split(sep).join('/');
    if (SKIP.test(rel)) continue;
    if (e.isDirectory()) yield* walk(root, p);
    else yield { path: p, rel };
  }
}

/** The ordered textual replacements for a rename from `from` to `to`. */
export function replacements(from, to) {
  const envFrom = from.slug.toUpperCase().replace(/-/g, '_');
  const envTo = to.slug.toUpperCase().replace(/-/g, '_');
  return [
    [new RegExp(esc(from.scope), 'g'), to.scope],
    [new RegExp(`(?<![\\w@-])${esc(from.org)}(?![\\w-])`, 'g'), to.org],
    [new RegExp(`\\b${esc(envFrom)}(?=_|\\b)`, 'g'), envTo],
    [new RegExp(esc(from.name), 'g'), to.name],
    [new RegExp(esc(from.slug), 'g'), to.slug],
  ];
}

export function renameProduct(root, to, { dryRun = false, log = console.log } = {}) {
  const from = currentNames(root);
  const rules = replacements(from, to);
  const changed = [];
  for (const { path, rel } of walk(root)) {
    if (EXEMPT.has(rel)) continue;
    if (!TEXT.test(path) && !TEXT_NAMES.has(basename(path))) continue;
    if (statSync(path).size > 5_000_000) continue;
    const before = readFileSync(path, 'utf8');
    let after = before;
    for (const [re, value] of rules) after = after.replace(re, value);
    if (after !== before) {
      changed.push(rel);
      if (!dryRun) writeFileSync(path, after);
    }
  }
  // Paths whose last segment contains the slug, deepest first.
  const moves = [];
  const collect = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (SKIP.test(relative(root, p).split(sep).join('/'))) continue;
      if (e.isDirectory()) collect(p);
      if (e.name.includes(from.slug)) moves.push(p);
    }
  };
  collect(root);
  moves.sort((a, b) => b.length - a.length);
  for (const p of moves) {
    const target = join(dirname(p), basename(p).split(from.slug).join(to.slug));
    log(`move ${relative(root, p)} -> ${relative(root, target)}`);
    if (!dryRun) renameSync(p, target);
  }
  log(
    `${dryRun ? 'Would change' : 'Changed'} ${changed.length} files and ${moves.length} paths: "${from.name}" -> "${to.name}".`,
  );
  if (!dryRun) {
    const stray = findStrayNames(root, to);
    const old = findStrayNames(root, from);
    if (old.length) log(`Warning: the old name is still in code:\n${old.join('\n')}`);
    if (stray.length) log(`Note: names outside product.ts:\n${stray.join('\n')}`);
  }
  return { from, changed, moves };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { values } = parseArgs({
    options: {
      name: { type: 'string' },
      slug: { type: 'string' },
      scope: { type: 'string' },
      org: { type: 'string' },
      root: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
  });
  const to = {
    name: values.name,
    slug: values.slug,
    scope: values.scope,
    org: values.org ?? values.scope?.replace(/^@/, ''),
  };
  const problems = validateNames(to);
  if (problems.length) {
    console.error(problems.map((p) => `rename-product: ${p}`).join('\n'));
    process.exit(2);
  }
  const root = values.root ?? fileURLToPath(new URL('..', import.meta.url));
  renameProduct(root, to, { dryRun: values['dry-run'] });
  if (!values['dry-run'])
    console.log('Next: pnpm install && pnpm lint:fix && pnpm build && pnpm test');
}
