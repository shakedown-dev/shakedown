import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import type { Citation, Day } from '@shakedown-dev/spec';
import { isSecretFile, isSkippedPath } from './tools/safe-files.js';

/**
 * Checks that a citation points at something real (D40): the file is inside the repo (and not a
 * secrets file), the line or line range exists, the test name appears in the test file, the
 * docs heading exists, the role-pack rule exists. A model can't invent a source.
 */
export interface CitationContext {
  repoRoot: string;
  /** Role-pack rules as "<pack id>/<rule id>". */
  rolepackRules: ReadonlySet<string>;
  /** Checks a person marked while recording, as "<recording id>#<check id>" (S11). */
  recordingChecks?: ReadonlySet<string>;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');

export async function repoFile(
  repoRoot: string,
  path: string,
): Promise<string | { problem: string }> {
  const abs = resolve(repoRoot, path);
  const rel = relative(repoRoot, abs);
  if (isAbsolute(path) || rel.startsWith('..') || isAbsolute(rel))
    return { problem: `"${path}" is outside the repo` };
  if (isSecretFile(rel) || isSkippedPath(rel)) return { problem: `"${path}" can't be cited` };
  const s = await stat(abs).catch(() => undefined);
  if (!s?.isFile()) return { problem: `"${path}" does not exist` };
  return readFile(abs, 'utf8');
}

function checkLines(text: string, spec: string, path: string): string | undefined {
  const [a, b] = spec.split('-').map(Number) as [number, number | undefined];
  const count = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  const end = b ?? a;
  if (a < 1 || end < a) return `"${path}:${spec}" is not a valid line range`;
  if (end > count) return `"${path}" has ${count} lines, so line ${end} does not exist`;
  return undefined;
}

/**
 * Text as an anchor compares it (D57): without whitespace, semicolons, commas and parentheses,
 * with every quote mark the same. A formatter (Biome, Prettier) changes exactly these, so a
 * reformatted line still matches its quote.
 */
export function normalizeForAnchor(text: string): string {
  return text.replace(/[\s;,()]+/g, '').replace(/['`]/g, '"');
}

/** The cited lines' text as a quote: each line trimmed, joined by one space, at most 400 chars. */
export function quoteOf(text: string, from: number, to: number): string {
  const lines = text
    .split('\n')
    .slice(from - 1, to)
    .map((l) => l.trim())
    .filter(Boolean);
  let q = lines.join(' ');
  if (q.length > 400) q = q.slice(0, 400).replace(/\s+\S*$/, '');
  return q;
}

export type CitationState =
  /** Points at something that exists; for a quoted citation, the quote is at the given lines. */
  | { state: 'ok' }
  /** The quoted text is still in the file, at other lines. Not a failure. */
  | { state: 'moved'; ref: string; from: number; to: number }
  /** The citation's target is gone (or never existed). Fails validate and CI. */
  | { state: 'broken'; problem: string };

/**
 * Finds a quote in a file's text. Several matches: the one nearest the line hint wins. Returns
 * the 1-based line range of the match, or undefined when the text is gone.
 */
export function findQuote(
  text: string,
  quote: string,
  hint: number,
): { from: number; to: number } | undefined {
  const want = normalizeForAnchor(quote);
  if (!want) return undefined;
  // One normalized string for the whole file, and the line of each of its characters.
  let flat = '';
  const lineOf: number[] = [];
  text.split('\n').forEach((line, i) => {
    const n = normalizeForAnchor(line);
    flat += n;
    for (let k = 0; k < n.length; k++) lineOf.push(i + 1);
  });
  let best: { from: number; to: number } | undefined;
  for (let at = flat.indexOf(want); at !== -1; at = flat.indexOf(want, at + 1)) {
    const hit = { from: lineOf[at] as number, to: lineOf[at + want.length - 1] as number };
    if (!best || Math.abs(hit.from - hint) < Math.abs(best.from - hint)) best = hit;
  }
  return best;
}

/**
 * Resolves a citation (D57). A quoted `path:line` citation is found by its text: same lines
 * is `ok`, other lines is `moved` (the line number is only a hint), no match is `broken`.
 * Other citations are checked as before (D40).
 */
export async function resolveCitation(c: Citation, ctx: CitationContext): Promise<CitationState> {
  const m = c.quote ? /^(.*?):(\d+)(?:-(\d+))?$/.exec(c.ref) : null;
  if (c.quote && m && (c.kind === 'code' || c.kind === 'docs')) {
    const [, path = '', a = '0', b] = m;
    const text = await repoFile(ctx.repoRoot, path);
    if (typeof text !== 'string') return { state: 'broken', problem: text.problem };
    const hit = findQuote(text, c.quote, Number(a));
    if (!hit)
      return {
        state: 'broken',
        problem: `the cited text is no longer in "${path}": ${JSON.stringify(c.quote.slice(0, 80))}`,
      };
    const end = Number(b ?? a);
    if (hit.from === Number(a) && hit.to === end) return { state: 'ok' };
    const ref = `${path}:${hit.from}${hit.to !== hit.from ? `-${hit.to}` : ''}`;
    return { state: 'moved', ref, from: hit.from, to: hit.to };
  }
  const problem = await checkCitationTarget(c, ctx);
  return problem ? { state: 'broken', problem } : { state: 'ok' };
}

/** A problem with the citation, or undefined when it points at something that exists. */
export async function checkCitation(
  c: Citation,
  ctx: CitationContext,
): Promise<string | undefined> {
  const r = await resolveCitation(c, ctx);
  return r.state === 'broken' ? r.problem : undefined;
}

async function checkCitationTarget(c: Citation, ctx: CitationContext): Promise<string | undefined> {
  if (c.kind === 'rolepack') {
    return ctx.rolepackRules.has(c.ref) ? undefined : `no role-pack rule "${c.ref}"`;
  }
  if (c.kind === 'recording') {
    return ctx.recordingChecks?.has(c.ref)
      ? undefined
      : `no marked check "${c.ref}" in the recordings`;
  }
  if (c.kind === 'test') {
    const i = c.ref.indexOf('#');
    const [path, name] = [c.ref.slice(0, i), c.ref.slice(i + 1)];
    const text = await repoFile(ctx.repoRoot, path);
    if (typeof text !== 'string') return text.problem;
    return text.includes(name) ? undefined : `no test named "${name}" in "${path}"`;
  }
  const m = /^(.*?)(?::(\d+(?:-\d+)?)|#(.+))$/.exec(c.ref);
  if (!m) return `"${c.ref}" has no line or heading`;
  const [, path = '', lines, heading] = m;
  const text = await repoFile(ctx.repoRoot, path);
  if (typeof text !== 'string') return text.problem;
  if (lines) return checkLines(text, lines, path);
  const want = slug(heading ?? '');
  const found = text
    .split('\n')
    .some((l) => /^#{1,6}\s/.test(l) && slug(l.replace(/^#{1,6}\s+/, '')) === want);
  return found ? undefined : `no heading "${heading}" in "${path}"`;
}

/** Every citation problem in a Day, as "steps.<i>.expectations.<j>.source: <problem>". */
export async function checkDayCitations(day: Day, ctx: CitationContext): Promise<string[]> {
  const problems: string[] = [];
  for (const [i, step] of day.steps.entries()) {
    for (const [j, e] of step.expectations.entries()) {
      if (!e.source) continue;
      const p = await checkCitation(e.source, ctx);
      if (p) problems.push(`steps.${i}.expectations.${j}.source (${e.id}): ${p}`);
    }
  }
  return problems;
}
