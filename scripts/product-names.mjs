// Finds hard-coded product names in code (docs/decisions.md D38).
//
// The product's names live in packages/spec/src/product.ts. Everywhere else, code must read them
// from PRODUCT. This scanner strips comments from every .ts/.mjs/.js file under apps/,
// packages/, scripts/, bench/ and integrations/ and reports any remaining occurrence of the
// name, except:
//   - packages/spec/src/product.ts itself,
//   - npm package specifiers under the scope ('@scope/name'), which the rename script rewrites,
//   - this file and the rename script (they hold the current name as data).
// Prose (comments, Markdown, YAML and JSON fixtures) is allowed: the rename script rewrites it.
//
// Usage: node scripts/product-names.mjs [root]   (exit 1 when something is found)
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));

/** The current names, read from product.ts so this file never needs editing on a rename. */
export function currentNames(root) {
  const src = readFileSync(join(root, 'packages/spec/src/product.ts'), 'utf8');
  const get = (k) => {
    const m = new RegExp(`^const ${k} = '([^']*)';$`, 'm').exec(src);
    if (!m) throw new Error(`product.ts: cannot find "const ${k} = '...';"`);
    return m[1];
  };
  return { name: get('NAME'), slug: get('SLUG'), scope: get('SCOPE'), org: get('ORG') };
}

const SCAN_DIRS = ['apps', 'packages', 'scripts', 'bench', 'integrations', 'packaging'];
const SKIP = /(^|[\\/])(node_modules|dist|\.out|\.turbo|coverage|schema)([\\/]|$)/;
const ALLOWED_FILES = new Set([
  'packages/spec/src/product.ts',
  'scripts/product-names.mjs',
  'scripts/rename-product.mjs',
  'scripts/prove-rename.mjs',
]);

function* codeFiles(root) {
  for (const top of SCAN_DIRS) {
    const base = join(root, top);
    let stack;
    try {
      stack = [base];
      readdirSync(base);
    } catch {
      continue;
    }
    while (stack.length) {
      const dir = stack.pop();
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (SKIP.test(relative(root, p))) continue;
        if (e.isDirectory()) stack.push(p);
        else if (/\.(ts|mts|mjs|js)$/.test(e.name) && !e.name.endsWith('.d.ts')) yield p;
      }
    }
  }
}

/**
 * Replaces comments with spaces (keeping newlines, so line numbers hold). Strings, template
 * literals and regex literals are kept as they are.
 */
export function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  const templateDepth = []; // brace depth at which each open template's ${ } closes
  let brace = 0;
  let lastSignificant = '';
  const regexCanStart = () =>
    lastSignificant === '' ||
    /[(,=:[!&|?{};+\-*%<>~^]$/.test(lastSignificant) ||
    /\b(return|typeof|case|in|of|delete|void|throw|new)$/.test(lastSignificant);
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      out += blank(src.slice(i, stop));
      i = stop;
      continue;
    }
    if (c === '/' && d === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      out += blank(src.slice(i, stop));
      i = stop;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
      lastSignificant = 'x';
      continue;
    }
    if (c === '`' || (c === '}' && templateDepth.length && templateDepth.at(-1) === brace)) {
      if (c === '}') templateDepth.pop();
      let j = i + 1;
      while (j < n && src[j] !== '`') {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === '$' && src[j + 1] === '{') {
          templateDepth.push(brace);
          j += 2;
          break;
        }
        j++;
      }
      const closed = src[j] === '`';
      out += src.slice(i, closed ? j + 1 : j);
      i = closed ? j + 1 : j;
      lastSignificant = closed ? 'x' : '{';
      continue;
    }
    if (c === '/' && regexCanStart()) {
      let j = i + 1;
      let inClass = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === '[') inClass = true;
        else if (src[j] === ']') inClass = false;
        else if (src[j] === '/' && !inClass) break;
        j++;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
      lastSignificant = 'x';
      continue;
    }
    if (c === '{') brace++;
    if (c === '}') brace--;
    out += c;
    if (!/\s/.test(c)) {
      lastSignificant = /[\w$]/.test(c) ? (lastSignificant + c).slice(-12) : c;
    }
    i++;
  }
  return out;
}

/** Every stray occurrence of the product name in code, as `file:line: text`. */
export function findStrayNames(root, names = currentNames(root)) {
  const words = [...new Set([names.name, names.slug, names.org])].filter(Boolean);
  const nameRe = new RegExp(
    words.map((w) => w.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')).join('|'),
    'i',
  );
  const scopeRe = new RegExp(
    `${names.scope.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}/[a-z0-9-]+`,
    'g',
  );
  const found = [];
  for (const file of codeFiles(root)) {
    const rel = relative(root, file).split(sep).join('/');
    if (ALLOWED_FILES.has(rel)) continue;
    const code = stripComments(readFileSync(file, 'utf8'));
    code.split('\n').forEach((line, idx) => {
      const cleaned = line.replace(scopeRe, '');
      if (nameRe.test(cleaned)) found.push(`${rel}:${idx + 1}: ${line.trim()}`);
    });
  }
  return found;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = process.argv[2] ?? join(HERE, '..');
  const found = findStrayNames(root);
  for (const f of found) console.log(f);
  console.log(
    found.length ? `\n${found.length} stray product name(s) in code.` : 'No stray product names.',
  );
  process.exit(found.length ? 1 : 0);
}
