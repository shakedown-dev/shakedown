import { readFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import type { DayStep, TestLink } from '@shakedown-dev/spec';

export type { TestLink };

/**
 * Static test links: which existing tests could exercise a step, found by analysis only.
 *
 * - Integration and e2e tests: the test's own body mentions the route's path (with parameters
 *   matched loosely, e.g. /orders/:id matches '/orders/42').
 * - Unit tests: the test file imports a module the route's handler file reaches within two
 *   relative-import hops.
 *
 * These are candidates. The reasoning side keeps the ones that fit a step (they stay
 * `static`); it may add others only as `ai` (unconfirmed). Coverage-backed links come later.
 */

export interface KnownTest {
  kind: TestLink['kind'];
  /** "path/to/test-file#test name" */
  ref: string;
}

export interface KnownRoute {
  method?: string | undefined;
  path: string;
  /** "file:line" of the handler. */
  source?: string | undefined;
}

export interface TestIndex {
  /** Test ref -> its body text. */
  bodies: Map<string, string>;
  /** Test file -> modules it imports (repo-relative, without extension). */
  testImports: Map<string, string[]>;
  /** Source file -> modules it imports. */
  imports: Map<string, string[]>;
  tests: KnownTest[];
}

const RELATIVE_IMPORT =
  /(?:import|export)[^'"]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)|^\s*from\s+\.(\w+)\s+import/gm;

const stripExt = (p: string) => p.replace(/\.(m|c)?[jt]sx?$|\.py$/, '');

function importsOf(file: string, text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(RELATIVE_IMPORT)) {
    const spec = m[1] ?? m[2] ?? (m[3] ? `./${m[3]}` : undefined);
    if (!spec) continue;
    out.push(stripExt(normalize(join(dirname(file), spec)).replaceAll('\\', '/')));
  }
  return out;
}

const TEST_START =
  /^\s*(?:it|test)(?:\.only|\.skip|\.concurrent)?\(\s*(['"`])((?:(?!\1).)+)\1|^\s*(?:async\s+)?def\s+(test_\w+)|^\s*it\s+['"]([^'"]+)['"]/;

/** Splits a test file into named bodies: from one test's start to the next one's. */
export function splitTests(text: string): Map<string, string> {
  const lines = text.split('\n');
  const out = new Map<string, string>();
  let name: string | undefined;
  let body: string[] = [];
  const flush = () => {
    if (name !== undefined) out.set(name, body.join('\n'));
  };
  for (const line of lines) {
    const m = TEST_START.exec(line);
    if (m) {
      flush();
      name = m[2] ?? m[3] ?? m[4];
      body = [line];
    } else if (name !== undefined) body.push(line);
  }
  flush();
  return out;
}

/** Reads the test files and the handler files' imports once. */
export async function buildTestIndex(
  repoRoot: string,
  tests: KnownTest[],
  sourceFiles: string[],
): Promise<TestIndex> {
  const bodies = new Map<string, string>();
  const testImports = new Map<string, string[]>();
  const imports = new Map<string, string[]>();
  const files = [...new Set(tests.map((t) => t.ref.split('#')[0] as string))];
  for (const file of files) {
    const text = await readFile(join(repoRoot, file), 'utf8').catch(() => '');
    testImports.set(file, importsOf(file, text));
    for (const [name, body] of splitTests(text)) bodies.set(`${file}#${name}`, body);
  }
  // Source import graph, two hops from every handler file.
  const queue = sourceFiles.map((f) => ({ file: f, depth: 0 }));
  const seen = new Set<string>();
  while (queue.length) {
    const { file, depth } = queue.shift() as { file: string; depth: number };
    if (seen.has(file)) continue;
    seen.add(file);
    let text = await readFile(join(repoRoot, file), 'utf8').catch(() => undefined);
    let resolved = file;
    if (text === undefined) {
      for (const ext of ['.ts', '.tsx', '.js', '.mjs', '.py']) {
        text = await readFile(join(repoRoot, file + ext), 'utf8').catch(() => undefined);
        if (text !== undefined) {
          resolved = file + ext;
          break;
        }
      }
    }
    if (text === undefined) continue;
    const deps = importsOf(resolved, text);
    imports.set(stripExt(resolved), deps);
    if (depth < 2) for (const d of deps) queue.push({ file: d, depth: depth + 1 });
  }
  return { bodies, testImports, imports, tests };
}

function pathPattern(path: string): RegExp {
  const parts = path
    .split(/(:\w+|\*|\[\w+\])/)
    .map((p) =>
      /^(:\w+|\*|\[\w+\])$/.test(p) ? '[^\'"`\\s/?]+' : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    );
  // The path as a string literal (or template), followed by its end, a query or a slash.
  return new RegExp(`['"\`]${parts.join('')}(?=['"\`?/]|\\$\\{)`);
}

function reachable(index: TestIndex, handlerFile: string): Set<string> {
  const start = stripExt(handlerFile);
  const out = new Set<string>([start]);
  let frontier = [start];
  for (let depth = 0; depth < 2; depth++) {
    const next: string[] = [];
    for (const f of frontier)
      for (const d of index.imports.get(f) ?? [])
        if (!out.has(d)) {
          out.add(d);
          next.push(d);
        }
    frontier = next;
  }
  return out;
}

export interface Candidate {
  ref: string;
  kind: TestLink['kind'];
  /** Why it is a candidate, e.g. "body mentions /sell" or "imports src/pricing". */
  why: string;
}

/** Static candidates for one route. Deterministic order: kind, then ref. */
export function candidatesForRoute(index: TestIndex, route: KnownRoute): Candidate[] {
  const out: Candidate[] = [];
  const pattern = pathPattern(route.path);
  for (const t of index.tests) {
    if (t.kind === 'unit') continue;
    const body = index.bodies.get(t.ref);
    if (body && pattern.test(body))
      out.push({ ref: t.ref, kind: t.kind, why: `body mentions ${route.path}` });
  }
  const handler = route.source?.split(':')[0];
  if (handler) {
    const reach = reachable(index, handler);
    reach.delete(stripExt(handler));
    for (const t of index.tests) {
      if (t.kind !== 'unit') continue;
      const file = t.ref.split('#')[0] as string;
      const hit = (index.testImports.get(file) ?? []).find((m) => reach.has(m));
      if (hit) out.push({ ref: t.ref, kind: t.kind, why: `imports ${hit}` });
    }
  }
  const order = { integration: 0, e2e: 1, unit: 2 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || a.ref.localeCompare(b.ref));
}

/** "POST /sell" or "/sell" -> the matching known routes. */
export function resolveRouteRef(ref: string, routes: KnownRoute[]): KnownRoute[] {
  const m = /^([A-Z]+)\s+(\S+)$/.exec(ref.trim());
  const method = m?.[1];
  const path = (m?.[2] ?? ref).trim();
  return routes.filter(
    (r) => r.path === path && (!method || (r.method ?? '').toUpperCase() === method),
  );
}

/** Steps with no links. */
export function gaps(steps: readonly Pick<DayStep, 'id' | 'testLinks'>[]): string[] {
  return steps.filter((s) => s.testLinks.length === 0).map((s) => s.id);
}
