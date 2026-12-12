import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { LoadedProject } from '@shakedown-dev/core';
import { isSecretFile, isSkippedPath } from '@shakedown-dev/core';
import { type Day, PRODUCT, type ProductMap, type Script } from '@shakedown-dev/spec';
import {
  blockEnd,
  CODE_FILE,
  type CodeSymbol,
  enclosing,
  importsOf,
  nonCodeLines,
  STYLE_OR_MARKUP,
  stripExt,
  symbols,
  usesOf,
} from './code.js';
import type { ChangedFile } from './git.js';

/**
 * Change-aware selection (docs/decisions.md D41): which Days and Scripts a change can affect,
 * and why. Deterministic and explainable. When it can't tell, it includes more, never less.
 */

export interface Picked {
  id: string;
  /** One line per reason, e.g. "src/pricing.ts: shipping changed, used by POST /cart/add". */
  reasons: string[];
}

export interface Selection {
  /** True when something changed that could affect anything (config, dependencies, unknown files). */
  all: boolean;
  days: Picked[];
  scripts: Picked[];
  /** Changed files that affect nothing Shakedown runs, with why. */
  ignored: Array<{ path: string; why: string }>;
  /** Changed files the selection couldn't follow; each one forced `all`. */
  unsure: Array<{ path: string; why: string }>;
}

export interface SelectInput {
  /** The app's repository root (paths in the diff are relative to it). */
  repoRoot: string;
  project: LoadedProject;
  /** Default: the project's own Product Map. Improves route lookup (handler file:line). */
  productMap?: ProductMap;
  changes: ChangedFile[];
}

interface RouteBlock {
  key: string; // "POST /cart/add"
  method?: string;
  path: string;
  file: string;
  start: number;
  end: number;
}

const DEPENDENCY_FILES =
  /(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|requirements[^/]*\.txt|pyproject\.toml|poetry\.lock|Pipfile(\.lock)?|go\.(mod|sum)|Gemfile(\.lock)?|composer\.(json|lock)|Cargo\.(toml|lock)|\.nvmrc|\.node-version|Dockerfile|docker-compose[^/]*\.ya?ml|\.env\.example|tsconfig[^/]*\.json|vite\.config\.[^/]+|next\.config\.[^/]+)$/;
const DOCS = /\.(md|mdx|rst|txt|adoc)$/i;
const TEST_FILE =
  /(^|\/)(test|tests|__tests__|spec|e2e)\/|\.(test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$/;
const MAX_DEPTH = 6;
/** A symbol used in more places than this is too generic to follow precisely. */
const MAX_USES = 40;

const routeKey = (method: string | undefined, path: string) =>
  method ? `${method.toUpperCase()} ${path}` : path;

function pathPattern(path: string): RegExp {
  const parts = path
    .split(/(:\w+|\*|\[\w+\]|\{\w+\})/)
    .map((p) =>
      /^(:\w+|\*|\[\w+\]|\{\w+\})$/.test(p)
        ? '[^\'"`\\s/?]+'
        : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    );
  return new RegExp(`['"\`]${parts.join('')}['"\`]`);
}

/** "POST /cart/add", "/cart/add" or "GET /orders/:id" against known routes. */
function routeMatches(ref: string, route: { method?: string | undefined; path: string }): boolean {
  const m = /^([A-Za-z]+)\s+(\S+)$/.exec(ref.trim());
  const method = m?.[1]?.toUpperCase();
  const path = m ? (m[2] as string) : ref.trim();
  if (method && route.method && method !== route.method.toUpperCase()) return false;
  return path === route.path;
}

/** Does a URL a Script opens hit this route (GET only)? */
function urlHits(url: string, route: { method?: string | undefined; path: string }): boolean {
  if (route.method && route.method.toUpperCase() !== 'GET') return false;
  const clean = url.split(/[?#]/)[0] as string;
  const re = pathPattern(route.path);
  return re.test(`'${clean}'`);
}

async function listCodeFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(root, { withFileTypes: true, recursive: true }).catch(() => []);
  for (const e of entries) {
    if (!e.isFile() || !CODE_FILE.test(e.name)) continue;
    const rel = relative(root, join(e.parentPath, e.name)).replaceAll('\\', '/');
    if (isSkippedPath(rel) || isSecretFile(rel) || rel.startsWith(`${PRODUCT.specDir}/`)) continue;
    // Tests don't change what the app does: never follow a change through them.
    if (TEST_FILE.test(rel)) continue;
    out.push(rel);
  }
  return out.sort();
}

function testidsIn(text: string): { exact: Set<string>; prefixes: Set<string> } {
  const exact = new Set<string>();
  const prefixes = new Set<string>();
  for (const m of text.matchAll(/data-testid\s*=\s*\\?["'`]([^"'`$\\]*)(\$\{)?/g)) {
    if (m[2] !== undefined) {
      if (m[1]) prefixes.add(m[1] as string);
    } else if (m[1]) exact.add(m[1] as string);
  }
  // testid: 'x' / testID="x" / getByTestId('x') style references
  for (const m of text.matchAll(/test[iI][dD]\W{0,3}\s*[:=(]\s*["'`]([^"'`$]+)["'`]/g))
    exact.add(m[1] as string);
  return { exact, prefixes };
}

export async function selectAffected(input: SelectInput): Promise<Selection> {
  const { repoRoot, project, changes } = input;
  const days = [...project.days.values()];
  const scripts = [...project.scripts.values()].map((s) => s.script);
  const dayReasons = new Map<string, string[]>();
  const scriptReasons = new Map<string, string[]>();
  const ignored: Selection['ignored'] = [];
  const unsure: Selection['unsure'] = [];
  let all = false;
  const pickDay = (id: string, why: string) => {
    const r = dayReasons.get(id) ?? [];
    if (!r.includes(why)) r.push(why);
    dayReasons.set(id, r);
  };
  const pickScript = (id: string, why: string) => {
    const r = scriptReasons.get(id) ?? [];
    if (!r.includes(why)) r.push(why);
    scriptReasons.set(id, r);
  };
  const specDirRel = relative(repoRoot, project.root).replaceAll('\\', '/');
  const stateDirRel = PRODUCT.stateDir;

  // ---- the code: files, symbols, route blocks, import graph ----
  const codeFiles = await listCodeFiles(repoRoot);
  const texts = new Map<string, string>();
  const read = async (f: string) => {
    if (!texts.has(f)) texts.set(f, await readFile(join(repoRoot, f), 'utf8').catch(() => ''));
    return texts.get(f) as string;
  };
  for (const f of codeFiles) await read(f);
  const symCache = new Map<string, CodeSymbol[]>();
  const symsOf = (f: string) => {
    if (!symCache.has(f)) symCache.set(f, symbols(texts.get(f) ?? ''));
    return symCache.get(f) as CodeSymbol[];
  };

  const knownRoutes: Array<{ method?: string | undefined; path: string; source?: string }> = (
    (input.productMap ?? project.productMap)?.routes ?? []
  ).map((r) => ({ method: r.method, path: r.path, ...(r.source ? { source: r.source } : {}) }));
  // Routes named only by Days (no Product Map): find their registration in the code.
  for (const d of days)
    for (const s of d.steps)
      for (const ref of s.routes) {
        const m = /^([A-Za-z]+)\s+(\S+)$/.exec(ref.trim());
        const r = { method: m?.[1]?.toUpperCase(), path: m ? (m[2] as string) : ref.trim() };
        if (!knownRoutes.some((k) => routeMatches(routeKey(r.method, r.path), k)))
          knownRoutes.push(r);
      }
  const blocks: RouteBlock[] = [];
  for (const r of knownRoutes) {
    let file: string | undefined;
    let line: number | undefined;
    const src = r.source ? /^(.+):(\d+)$/.exec(r.source) : null;
    if (src) {
      file = src[1];
      line = Number(src[2]);
    } else {
      const re = pathPattern(r.path);
      const method = r.method?.toLowerCase();
      for (const f of codeFiles) {
        const lines = (texts.get(f) ?? '').split('\n');
        const i = lines.findIndex(
          (l) =>
            re.test(l) &&
            (method
              ? new RegExp(`\\b${method}\\b`, 'i').test(l)
              : /\b(get|post|put|patch|delete|all|route)\b/i.test(l)),
        );
        if (i >= 0) {
          file = f;
          line = i + 1;
          break;
        }
      }
    }
    if (!file || !line) continue;
    const lines = (await read(file)).split('\n');
    blocks.push({
      key: routeKey(r.method, r.path),
      ...(r.method ? { method: r.method } : {}),
      path: r.path,
      file,
      start: line,
      end: blockEnd(lines, line),
    });
  }
  const blockAt = (file: string, line: number) =>
    blocks.filter((b) => b.file === file && line >= b.start && line <= b.end);

  // Reverse import graph (module without extension -> importers).
  const importers = new Map<string, Set<string>>();
  for (const f of codeFiles)
    for (const dep of importsOf(f, texts.get(f) ?? '')) {
      const set = importers.get(dep) ?? new Set<string>();
      set.add(f);
      importers.set(dep, set);
    }

  // ---- route -> Days and Scripts ----
  const affectedRoutes = new Map<string, string>(); // route key -> first reason
  const hitRoute = (b: RouteBlock, why: string) => {
    if (!affectedRoutes.has(b.key)) affectedRoutes.set(b.key, why);
  };

  /** Follows changed symbols to the routes that use them. */
  const follow = (file: string, changedLines: number[], origin: string) => {
    const seen = new Set<string>();
    const queue: Array<{ file: string; lines: number[]; chain: string; depth: number }> = [
      { file, lines: changedLines, chain: origin, depth: 0 },
    ];
    let lost = false;
    while (queue.length) {
      const { file: f, lines, chain, depth } = queue.shift() as (typeof queue)[number];
      const syms = symsOf(f);
      const names = new Set<string>();
      for (const line of lines) {
        const routeBlocks = blockAt(f, line);
        for (const b of routeBlocks) hitRoute(b, `${chain} → ${b.key}`);
        if (routeBlocks.length) continue;
        const sym = enclosing(syms, line);
        if (sym) names.add(sym.name);
        else lost = true; // top-level code we can't attribute to a symbol
      }
      if (depth >= MAX_DEPTH) continue;
      for (const name of names) {
        const key = `${f}#${name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        // Who uses it: this file and the files that import this file (and any file, by name,
        // for frameworks that wire modules without relative imports).
        const total: Array<{ file: string; lines: number[] }> = [];
        let count = 0;
        for (const g of codeFiles) {
          const uses = usesOf(texts.get(g) ?? '', name).filter(
            (l) => !(g === f && symsOf(f).some((s) => s.name === name && s.start === l)),
          );
          if (!uses.length) continue;
          count += uses.length;
          total.push({ file: g, lines: uses });
        }
        if (count > MAX_USES) {
          lost = true;
          continue;
        }
        for (const t of total)
          queue.push({
            file: t.file,
            lines: t.lines,
            chain: `${chain} → ${name}${t.file !== f ? ` (${t.file})` : ''}`,
            depth: depth + 1,
          });
      }
    }
    return lost;
  };

  /** Routes whose handler file reaches `file` through imports: the fallback. */
  const reachingRoutes = (file: string): RouteBlock[] => {
    const start = stripExt(file);
    const seen = new Set<string>([start]);
    const queue = [start];
    while (queue.length) {
      const m = queue.shift() as string;
      for (const imp of importers.get(m) ?? []) {
        const k = stripExt(imp);
        if (!seen.has(k)) {
          seen.add(k);
          queue.push(k);
        }
      }
    }
    return blocks.filter((b) => seen.has(stripExt(b.file)));
  };

  // ---- Script targets ----
  const scriptTestids = new Map<string, Set<string>>();
  for (const s of scripts) {
    const ids = new Set<string>();
    for (const step of s.steps)
      if ('target' in step && step.target && 'testid' in step.target) ids.add(step.target.testid);
    scriptTestids.set(s.id, ids);
  }

  for (const change of changes) {
    const path = change.path;
    const old = change.from;
    // Spec files: a changed Day or Script runs itself; the project file can change anything.
    if (specDirRel && (path.startsWith(`${specDirRel}/`) || old?.startsWith(`${specDirRel}/`))) {
      const abs = (p: string) => relative(process.cwd(), join(repoRoot, p)).replaceAll('\\', '/');
      const day = [...project.dayFiles].find(([, f]) => f === abs(path) || f === path)?.[0];
      const script = [...project.scripts.values()].find(
        (s) => s.file === abs(path) || s.file === path,
      )?.script;
      if (day) pickDay(day, `its Day file changed (${path})`);
      else if (script) pickScript(script.id, `its Script file changed (${path})`);
      else if (path.endsWith(`/${PRODUCT.configFile}`)) {
        all = true;
        unsure.push({
          path,
          why: 'the project file changed (base URL, reset, data, run settings)',
        });
      } else if (/\/roles\//.test(path)) {
        const role = path
          .split('/')
          .pop()
          ?.replace(/\.ya?ml$/, '');
        for (const d of days.filter((x) => role && x.roles.includes(role)))
          pickDay(d.id, `its Role "${role}" changed`);
      } else ignored.push({ path, why: 'spec file that does not change what runs' });
      continue;
    }
    if (path.startsWith(`${stateDirRel}/`)) continue;
    if (DEPENDENCY_FILES.test(path)) {
      all = true;
      unsure.push({
        path,
        why: 'dependencies or build settings changed: anything can behave differently',
      });
      continue;
    }
    if (TEST_FILE.test(path)) {
      // Tests don't change what the app does, even when a Day step links to them.
      const linked = days.filter((d) =>
        d.steps.some((s) => s.testLinks.some((l) => l.ref.split('#')[0] === path)),
      );
      ignored.push({
        path,
        why: linked.length
          ? `a test file (linked from ${linked.map((d) => d.id).join(', ')}; tests do not change the app)`
          : 'a test file (tests do not change the app)',
      });
      continue;
    }
    // Citations: a Day whose expectation cites changed lines (or a changed test/doc).
    let cited = false;
    for (const d of days)
      for (const s of d.steps)
        for (const e of s.expectations) {
          const ref = e.source?.ref;
          if (!ref) continue;
          const m = /^(.*?)(?::(\d+)(?:-(\d+))?|#(.+))$/.exec(ref);
          const file = m?.[1];
          if (file !== path) continue;
          const a = m?.[2] ? Number(m[2]) : undefined;
          const b = m?.[3] ? Number(m[3]) : a;
          const overlaps =
            a === undefined ||
            change.status === 'deleted' ||
            change.lines.some((l) => l >= (a as number) - 2 && l <= (b as number) + 2);
          if (overlaps) {
            pickDay(d.id, `${path}: the source its expectation "${e.id}" cites changed (${ref})`);
            cited = true;
          }
        }
    if (DOCS.test(path)) {
      if (!cited) ignored.push({ path, why: 'documentation no expectation cites' });
      continue;
    }
    if (STYLE_OR_MARKUP.test(path) || !CODE_FILE.test(path)) {
      if (
        CODE_FILE.test(path) ||
        STYLE_OR_MARKUP.test(path) ||
        !/\.(png|jpe?g|gif|svg|ico|webp|woff2?)$/i.test(path)
      ) {
        all = true;
        unsure.push({
          path,
          why: 'markup, styles or a file type selection can not follow: may affect any screen',
        });
      } else ignored.push({ path, why: 'a static asset' });
      continue;
    }

    // Code. 1) test ids that appear in changed lines: the Scripts that target them.
    const changedText = [...change.added, ...change.removed].join('\n');
    const { exact, prefixes } = testidsIn(changedText);
    for (const s of scripts) {
      for (const id of scriptTestids.get(s.id) ?? []) {
        if (exact.has(id) || [...prefixes].some((p) => id.startsWith(p)))
          pickScript(s.id, `${path}: element [data-testid="${id}"] it uses changed`);
      }
    }
    // 2) route paths that appear in changed lines.
    for (const b of blocks) {
      if (pathPattern(b.path).test(changedText)) hitRoute(b, `${path}: route ${b.path} changed`);
    }
    // 3) changed code followed through symbols to route handlers.
    if (change.status === 'deleted') {
      const reach = reachingRoutes(path);
      if (reach.length)
        for (const b of reach) hitRoute(b, `${path} was deleted; ${b.file} imports it`);
      else {
        all = true;
        unsure.push({
          path,
          why: 'a deleted code file no route reaches: can not tell what used it',
        });
      }
      continue;
    }
    if (!texts.has(path)) await read(path);
    if (!codeFiles.includes(path)) codeFiles.push(path);
    const before = affectedRoutes.size;
    // Blank lines and comments don't change what the code does.
    const text = texts.get(path) ?? '';
    const skip = nonCodeLines(text);
    const lines = text.split('\n');
    const codeLines = change.lines.filter(
      (l) => !skip.has(l) && (lines[l - 1] ?? '').trim() !== '',
    );
    const lost = follow(path, codeLines, path);
    if (lost) {
      // Some changed lines sit outside any function (or in a very common name): fall back to the
      // routes whose handler files import this file.
      const reach = reachingRoutes(path);
      for (const b of reach) hitRoute(b, `${path}: top-level code changed; ${b.file} imports it`);
      if (!reach.length && affectedRoutes.size === before && !cited) {
        all = true;
        unsure.push({ path, why: 'changed code that no route can be traced to' });
      }
    } else if (affectedRoutes.size === before && !cited && !exact.size && !prefixes.size) {
      // Followed to the end and nothing uses it. New or unused code, or code wired up in a way
      // this can't see: include everything rather than guess.
      all = true;
      unsure.push({ path, why: 'changed code that no route, Script element or citation leads to' });
    }
  }

  // Routes -> Day steps and Script URLs.
  for (const [key, why] of affectedRoutes) {
    const b = blocks.find((x) => x.key === key) as RouteBlock;
    for (const d of days)
      for (const s of d.steps)
        if (s.routes.some((ref) => routeMatches(ref, b)))
          pickDay(d.id, `${why} (step "${s.id}" uses it)`);
    for (const sc of scripts)
      for (const step of sc.steps)
        if (step.action === 'goto' && urlHits(step.url, b))
          pickScript(sc.id, `${why} (step "${step.id}" opens it)`);
  }

  // Days that list no routes can't be ruled out once a change reaches any route.
  if (affectedRoutes.size) {
    const [first] = affectedRoutes.values();
    for (const d of days)
      if (d.steps.every((s) => s.routes.length === 0))
        pickDay(d.id, `${first}; the Day lists no routes, so it can't be ruled out`);
  }
  // A Script picked on its own (e.g. an element it uses changed) brings its Day along.
  for (const [id, reasons] of [...scriptReasons]) {
    const day = scripts.find((s) => s.id === id)?.day;
    if (day) for (const r of reasons) pickDay(day, `${r} (Script ${id})`);
  }
  // Days -> their Scripts, Scripts -> their Days (a Script runs with its Day's checks).
  const out = (map: Map<string, string[]>) =>
    [...map].map(([id, reasons]) => ({ id, reasons })).sort((a, b) => a.id.localeCompare(b.id));
  if (all) {
    for (const d of days) if (!dayReasons.has(d.id)) pickDay(d.id, 'everything runs: see "unsure"');
  }
  // A collision needs every Role (D51): a change that reaches one Role's route re-runs the whole
  // multi-user Day, even when the other Roles' flows did not change.
  for (const [id, reasons] of dayReasons) {
    const day = days.find((d) => d.id === id);
    if (
      day &&
      day.roles.length > 1 &&
      day.timeline.length > 0 &&
      !reasons.some((r) => r.startsWith('multi-user Day'))
    )
      reasons.push(
        `multi-user Day: all ${day.roles.length} Roles (${day.roles.join(', ')}) re-run together`,
      );
  }
  for (const [id, reasons] of dayReasons)
    for (const s of scripts.filter((x) => x.day === id))
      for (const r of reasons) pickScript(s.id, r);
  if (all)
    for (const s of scripts)
      if (!scriptReasons.has(s.id)) pickScript(s.id, 'everything runs: see "unsure"');
  return { all, days: out(dayReasons), scripts: out(scriptReasons), ignored, unsure };
}

/** Script ids in selection order, for the Runner. */
export function selectedScripts(sel: Selection): string[] {
  return sel.scripts.map((s) => s.id);
}

export type { Day, Script };
