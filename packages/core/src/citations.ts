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

async function repoFile(repoRoot: string, path: string): Promise<string | { problem: string }> {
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

/** A problem with the citation, or undefined when it points at something that exists. */
export async function checkCitation(
  c: Citation,
  ctx: CitationContext,
): Promise<string | undefined> {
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
