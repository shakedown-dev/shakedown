import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { isSecretFile, isSkippedPath } from '@shakedown-dev/core';
import { PRODUCT } from '@shakedown-dev/spec';

/**
 * Pattern-based repo scanners. Static analysis only: every finding has a file:line source and
 * is marked `static` in the Product Map. Nothing here assumes a domain; role names, entities and
 * routes come from the code. Frameworks covered: Express/Hono/Fastify/Koa-style routers,
 * NestJS, Next.js file routes, React Router, Flask/FastAPI, Django, Rails, Laravel; Prisma,
 * SQL, TypeORM, Drizzle, Django and Rails models; JS/TS, Python, Ruby and PHP tests.
 */

export interface ScannedRoute {
  method: string;
  path: string;
  source: string;
  roles: string[];
}
export interface ScannedEntity {
  entity: string;
  fields: string[];
  source: string;
}
export interface ScannedTest {
  kind: 'unit' | 'integration' | 'e2e';
  /** "path/to/test-file#test name" */
  ref: string;
  source: string;
}
export interface ScannedRole {
  id: string;
  sources: string[];
}
export interface ScanResult {
  /** Frameworks and tools the patterns recognised. */
  stack: string[];
  routes: ScannedRoute[];
  roles: ScannedRole[];
  entities: ScannedEntity[];
  tests: ScannedTest[];
  docs: Array<{ path: string; title?: string }>;
  /** Stable test ids in UI code (data-testid, testID, testTag): how ready the UI is for Scripts. */
  testIds: { count: number; files: number };
  filesScanned: number;
}

const CODE = /\.(m|c)?[jt]sx?$|\.(py|rb|php|prisma|sql|vue|svelte|astro)$/i;
const DOC = /(^|\/)(readme[^/]*|docs\/.+)\.md$/i;
const TEST_FILE =
  /\.(test|spec)\.(m|c)?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.py$|_spec\.rb$|Test\.php$/i;
const MAX_FILES = 5000;
const MAX_BYTES = 400_000;

async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files: string[] = [];
  for (const e of entries) {
    if (!e.isFile()) continue;
    const rel = relative(root, join(e.parentPath, e.name)).replaceAll('\\', '/');
    if (isSkippedPath(rel) || isSecretFile(rel) || rel.startsWith(`${PRODUCT.specDir}/`)) continue;
    if (CODE.test(rel) || DOC.test(rel)) files.push(rel);
  }
  return files.sort().slice(0, MAX_FILES);
}

const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;
const ID_SAFE = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');

/** Role-ish literal lists near permission checks. Deliberately narrow to avoid noise. */
const ROLE_PATTERNS: RegExp[] = [
  // type Role = 'a' | 'b'   /  type UserRole = "a" | "b"
  /type\s+\w*Role\w*\s*=\s*((?:\s*\|?\s*['"][\w-]+['"])+)/g,
  // enum Role { ... }  (TS or Prisma)
  /enum\s+\w*Role\w*\s*\{([^}]*)\}/g,
  // role === 'x', role == "x", role: 'x', role != 'x'
  /\brole\w*\s*(?:===?|!==?|:)\s*['"]([\w-]+)['"]/gi,
  // hasRole('x'), requireRole("x"), @Roles('a', 'b'), role_required('x'), authorize('x')
  /\b(?:has_?roles?|require_?roles?|roles?_required|Roles|authorize|is_?granted|can)\s*\(\s*((?:['"][\w-]+['"]\s*,?\s*)+)\)/gi,
  // guard(c, ['a', 'b']), allow(['a']), roles: ['a', 'b']
  /\b(?:guard|allow|only|permit|roles)\s*[(:]\s*(?:\w+\s*,\s*)?\[((?:\s*['"][\w-]+['"]\s*,?)+)\]/gi,
];
const LITERAL = /['"]([\w-]+)['"]|^\s*([A-Za-z][\w]*)\s*(?:=|$)/gm;

function rolesIn(fragment: string): string[] {
  const out: string[] = [];
  for (const m of fragment.matchAll(LITERAL)) {
    const v = m[1] ?? m[2];
    if (v) out.push(ID_SAFE(v));
  }
  return out.filter((r) => r.length > 1 && r.length <= 40);
}

const HTTP = '(get|post|put|patch|delete|all|head|options)';
const JS_ROUTE = new RegExp(
  `\\b(?:app|router|server|api|routes?|r|fastify|hono|koa)\\.${HTTP}\\(\\s*['"\`](/[^'"\`]*)['"\`]`,
  'gi',
);
const PY_ROUTE = new RegExp(
  `@\\w+\\.(route|${HTTP.slice(1, -1)})\\(\\s*['"](/[^'"]*)['"](?:[^)]*methods\\s*=\\s*\\[([^\\]]*)\\])?`,
  'gi',
);
const DJANGO_ROUTE = /\b(?:re_)?path\(\s*r?['"]([^'"]*)['"]/g;
const RAILS_ROUTE = new RegExp(`^\\s*${HTTP}\\s+['"]([^'"]+)['"]`, 'gim');
const RAILS_RESOURCES = /^\s*resources?\s+:(\w+)/gim;
const LARAVEL_ROUTE = new RegExp(
  `Route::${HTTP.replace(')', '|any)')}\\(\\s*['"]([^'"]+)['"]`,
  'gi',
);
const NEST_CONTROLLER = /@Controller\(\s*['"]([^'"]*)['"]/;
const NEST_ROUTE = new RegExp(
  `@${'(Get|Post|Put|Patch|Delete|All)'}\\(\\s*(?:['"]([^'"]*)['"])?\\s*\\)`,
  'g',
);
const CLIENT_ROUTE = /(?:<Route\b[^>]*\bpath=|\bpath:\s*)['"](\/[^'"]*)['"]/g;

function normalisePath(p: string): string {
  const withSlash = p.startsWith('/') ? p : `/${p}`;
  return withSlash.replace(/<(?:\w+:)?(\w+)>/g, ':$1').replace(/\/{2,}/g, '/');
}

function nextFileRoute(file: string): { method: string; path: string } | undefined {
  const app = /^(?:src\/)?app\/(.*)\/?(page|route)\.(m|c)?[jt]sx?$/.exec(file);
  if (app) {
    const segs = (app[1] ?? '')
      .split('/')
      .filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith('@'))
      .map((s) => s.replace(/^\[\.{3}(\w+)\]$/, '*').replace(/^\[(\w+)\]$/, ':$1'));
    return { method: app[2] === 'route' ? 'API' : 'PAGE', path: `/${segs.join('/')}` };
  }
  const pages = /^(?:src\/)?pages\/(.*)\.(m|c)?[jt]sx?$/.exec(file);
  if (pages && !/(^|\/)_/.test(pages[1] ?? '')) {
    const p = (pages[1] ?? '').replace(/(^|\/)index$/, '').replace(/\[(\w+)\]/g, ':$1');
    return { method: p.startsWith('api/') ? 'API' : 'PAGE', path: `/${p}` };
  }
  return undefined;
}

function testKind(file: string, text: string): ScannedTest['kind'] {
  if (/(^|\/)(e2e|playwright|cypress)\//i.test(file) || /@playwright\/test|cypress/.test(text))
    return 'e2e';
  if (
    /(^|\/)integration\//i.test(file) ||
    /supertest|\.request\(|request\(app|TestClient|self\.client\.|client\.(get|post)\(|fetch\(/.test(
      text,
    )
  )
    return 'integration';
  return 'unit';
}

const JS_TEST = /\b(?:it|test)(?:\.only|\.skip|\.concurrent)?\(\s*(['"`])((?:(?!\1).)+)\1/g;
const PY_TEST = /^\s*(?:async\s+)?def\s+(test_\w+)/gm;
const RB_TEST = /^\s*it\s+['"]([^'"]+)['"]/gm;
const PHP_TEST = /function\s+(test\w+)\s*\(/g;

function testsIn(file: string, text: string): ScannedTest[] {
  const kind = testKind(file, text);
  const pattern = /\.py$/.test(file)
    ? PY_TEST
    : /\.rb$/.test(file)
      ? RB_TEST
      : /\.php$/.test(file)
        ? PHP_TEST
        : JS_TEST;
  const out: ScannedTest[] = [];
  for (const m of text.matchAll(pattern)) {
    const name = (pattern === JS_TEST ? m[2] : m[1]) as string;
    out.push({ kind, ref: `${file}#${name}`, source: `${file}:${lineAt(text, m.index ?? 0)}` });
  }
  return out;
}

function entitiesIn(file: string, text: string): ScannedEntity[] {
  const out: ScannedEntity[] = [];
  const src = (i: number) => `${file}:${lineAt(text, i)}`;
  for (const m of text.matchAll(
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?(\w+)["`\]]?\s*\(([\s\S]*?)\)\s*;/gi,
  )) {
    const fields = (m[2] ?? '')
      .split(/,(?![^(]*\))/)
      .map((c) => /^\s*["`[]?(\w+)/.exec(c)?.[1] ?? '')
      .filter((f) => f && !/^(primary|foreign|unique|constraint|check|key|index)$/i.test(f));
    out.push({ entity: m[1] as string, fields, source: src(m.index ?? 0) });
  }
  for (const m of text.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    const fields = (m[2] ?? '')
      .split('\n')
      .map((l) => /^\s*(\w+)\s+\w/.exec(l)?.[1] ?? '')
      .filter(Boolean);
    out.push({ entity: m[1] as string, fields, source: src(m.index ?? 0) });
  }
  for (const m of text.matchAll(
    /class\s+(\w+)\((?:[\w.]*\.)?Model\):([\s\S]*?)(?=\nclass\s|\n\S|$)/g,
  )) {
    const fields = [...(m[2] ?? '').matchAll(/^\s+(\w+)\s*=\s*models\.\w+/gm)].map(
      (f) => f[1] as string,
    );
    out.push({ entity: m[1] as string, fields, source: src(m.index ?? 0) });
  }
  for (const m of text.matchAll(/create_table\s+["':](\w+)["']?[^\n]*\n([\s\S]*?)\n\s*end/g)) {
    const fields = [...(m[2] ?? '').matchAll(/t\.\w+\s+["':](\w+)/g)].map((f) => f[1] as string);
    out.push({ entity: m[1] as string, fields, source: src(m.index ?? 0) });
  }
  for (const m of text.matchAll(/@Entity\([^)]*\)\s*(?:export\s+)?class\s+(\w+)([\s\S]*?)\n\}/g)) {
    const fields = [...(m[2] ?? '').matchAll(/@\w*Column\([^)]*\)\s*(\w+)/g)].map(
      (f) => f[1] as string,
    );
    out.push({ entity: m[1] as string, fields, source: src(m.index ?? 0) });
  }
  for (const m of text.matchAll(
    /\b(?:pg|sqlite|mysql)Table\(\s*['"](\w+)['"]\s*,\s*\{([\s\S]*?)\}\s*[,)]/g,
  )) {
    const fields = [...(m[2] ?? '').matchAll(/^\s*(\w+)\s*:/gm)].map((f) => f[1] as string);
    out.push({ entity: m[1] as string, fields, source: src(m.index ?? 0) });
  }
  return out;
}

function routesIn(file: string, text: string): ScannedRoute[] {
  const out: ScannedRoute[] = [];
  const lines = text.split('\n');
  const add = (method: string, path: string, index: number) => {
    const line = lineAt(text, index);
    // Roles checked in the handler: look a few lines ahead for a role check.
    const block = lines.slice(line - 1, line + 6).join('\n');
    const roles = new Set<string>();
    for (const p of ROLE_PATTERNS.slice(2)) {
      p.lastIndex = 0;
      for (const m of block.matchAll(p)) for (const r of rolesIn(m[1] ?? '')) roles.add(r);
    }
    out.push({
      method: method.toUpperCase(),
      path: normalisePath(path),
      source: `${file}:${line}`,
      roles: [...roles].sort(),
    });
  };
  if (/\.(m|c)?[jt]sx?$/.test(file)) {
    for (const m of text.matchAll(JS_ROUTE)) add(m[1] as string, m[2] as string, m.index ?? 0);
    const base = NEST_CONTROLLER.exec(text)?.[1];
    if (base !== undefined)
      for (const m of text.matchAll(NEST_ROUTE))
        add(m[1] as string, `${base}/${m[2] ?? ''}`.replace(/\/$/, '') || '/', m.index ?? 0);
    // Client-side routes only where a client router is in use.
    if (
      !TEST_FILE.test(file) &&
      /react-router|vue-router|@tanstack\/(react-)?router|<Route\b/.test(text)
    )
      for (const m of text.matchAll(CLIENT_ROUTE)) add('PAGE', m[1] as string, m.index ?? 0);
  }
  if (/\.py$/.test(file)) {
    for (const m of text.matchAll(PY_ROUTE)) {
      const verb = (m[1] as string).toLowerCase();
      const methods = verb === 'route' ? (m[3]?.match(/[A-Za-z]+/g) ?? ['GET']) : [verb];
      for (const v of methods) add(v, m[2] as string, m.index ?? 0);
    }
    if (/urls\.py$/.test(file))
      for (const m of text.matchAll(DJANGO_ROUTE)) add('ANY', m[1] as string, m.index ?? 0);
  }
  if (/routes\.rb$/.test(file)) {
    for (const m of text.matchAll(RAILS_ROUTE)) add(m[1] as string, m[2] as string, m.index ?? 0);
    for (const m of text.matchAll(RAILS_RESOURCES)) add('RESOURCE', `/${m[1]}`, m.index ?? 0);
  }
  if (/\.php$/.test(file))
    for (const m of text.matchAll(LARAVEL_ROUTE)) add(m[1] as string, m[2] as string, m.index ?? 0);
  const fileRoute = nextFileRoute(file);
  if (fileRoute) out.push({ ...fileRoute, source: `${file}:1`, roles: [] });
  return out;
}

const STACK: Array<[string, RegExp]> = [
  ['hono', /from ['"]hono['"]/],
  ['express', /from ['"]express['"]|require\(['"]express['"]\)/],
  ['fastify', /from ['"]fastify['"]/],
  ['nestjs', /@nestjs\//],
  ['next', /from ['"]next(\/|['"])/],
  ['react', /from ['"]react['"]/],
  ['vue', /from ['"]vue['"]|<template>/],
  ['svelte', /from ['"]svelte/],
  ['flask', /from flask import/],
  ['fastapi', /from fastapi import/],
  ['django', /from django/],
  ['rails', /Rails\.application/],
  ['laravel', /Illuminate\\/],
  ['prisma', /^model\s+\w+\s*\{/m],
  ['vitest', /from ['"]vitest['"]/],
  ['jest', /from ['"]@jest\/|jest\.fn\(/],
  ['playwright', /@playwright\/test/],
  ['cypress', /\bcy\.\w+\(/],
  ['pytest', /import pytest/],
];

/** Scans a repo. Deterministic: same files, same result (sorted). */
export async function scanRepo(repoRoot: string): Promise<ScanResult> {
  const files = await listFiles(repoRoot);
  const stack = new Set<string>();
  const routes: ScannedRoute[] = [];
  const roleSources = new Map<string, Set<string>>();
  const entities: ScannedEntity[] = [];
  const tests: ScannedTest[] = [];
  const docs: ScanResult['docs'] = [];
  let testIdCount = 0;
  let testIdFiles = 0;
  let scanned = 0;

  for (const file of files) {
    const abs = join(repoRoot, file);
    if ((await stat(abs)).size > MAX_BYTES) continue;
    const text = await readFile(abs, 'utf8');
    scanned++;
    if (DOC.test(file)) {
      const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
      docs.push({ path: file, ...(title ? { title } : {}) });
      continue;
    }
    for (const [name, re] of STACK) if (re.test(text)) stack.add(name);
    if (TEST_FILE.test(file)) {
      tests.push(...testsIn(file, text));
      continue;
    }
    routes.push(...routesIn(file, text));
    entities.push(...entitiesIn(file, text));
    for (const pattern of ROLE_PATTERNS) {
      pattern.lastIndex = 0;
      for (const m of text.matchAll(pattern)) {
        for (const role of rolesIn(m[1] ?? '')) {
          const set = roleSources.get(role) ?? new Set<string>();
          set.add(`${file}:${lineAt(text, m.index ?? 0)}`);
          roleSources.set(role, set);
        }
      }
    }
    const ids =
      text.match(/data-testid=|\btestID=|\.testTag\(|accessibilityIdentifier/g)?.length ?? 0;
    if (ids) {
      testIdCount += ids;
      testIdFiles++;
    }
  }
  const seenRoute = new Set<string>();
  return {
    stack: [...stack].sort(),
    routes: routes.filter((r) => {
      const k = `${r.method} ${r.path}`;
      if (seenRoute.has(k)) return false;
      seenRoute.add(k);
      return true;
    }),
    roles: [...roleSources]
      .map(([id, s]) => ({
        id,
        sources: [...s].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).slice(0, 5),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    entities,
    tests,
    docs,
    testIds: { count: testIdCount, files: testIdFiles },
    filesScanned: scanned,
  };
}
