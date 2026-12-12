import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isSkippedPath } from '@shakedown-dev/core';

const run = promisify(execFile);

/** One changed file, with the changed line numbers on the new side (1-based). */
export interface ChangedFile {
  /** Repo-relative, forward slashes. */
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  /** For renames: the old path. */
  from?: string;
  /** Changed or added lines in the new file. For deleted files: empty. */
  lines: number[];
  /** Text of added and removed lines (for test ids and route paths that changed). */
  added: string[];
  removed: string[];
}

export interface DiffOptions {
  repoRoot: string;
  /** Compare against this ref (e.g. main, origin/main, HEAD~1). Default: HEAD. */
  base?: string;
}

async function git(repoRoot: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

/** The git top level, so diff paths can be made relative to the app's repo root. */
export async function gitTopLevel(dir: string): Promise<string> {
  return (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
}

/** Parses `git diff --unified=0` output. */
export function parseUnifiedDiff(text: string): ChangedFile[] {
  const files: ChangedFile[] = [];
  let cur: ChangedFile | undefined;
  let line = 0;
  for (const l of text.split('\n')) {
    if (l.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.+) b\/(.+)$/.exec(l);
      cur = { path: m?.[2] ?? '', status: 'modified', lines: [], added: [], removed: [] };
      if (m && m[1] !== m[2]) {
        cur.status = 'renamed';
        cur.from = m[1];
      }
      files.push(cur);
      continue;
    }
    if (!cur) continue;
    if (l.startsWith('new file mode')) cur.status = 'added';
    else if (l.startsWith('deleted file mode')) cur.status = 'deleted';
    else if (l.startsWith('@@')) {
      const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(l);
      line = Number(m?.[1] ?? 0);
      const count = m?.[2] === undefined ? 1 : Number(m[2]);
      // A pure deletion (+n,0) still changes the code around line n.
      if (count === 0 && line > 0) cur.lines.push(line);
    } else if (l.startsWith('+') && !l.startsWith('+++')) {
      cur.lines.push(line++);
      cur.added.push(l.slice(1));
    } else if (l.startsWith('-') && !l.startsWith('---')) {
      cur.removed.push(l.slice(1));
    }
  }
  return files;
}

/**
 * What changed between `base` (default HEAD) and the working tree, including untracked files
 * (every line of them counts as added). Paths are relative to `repoRoot`.
 */
export async function changedFiles(options: DiffOptions): Promise<ChangedFile[]> {
  const { repoRoot } = options;
  const diff = await git(repoRoot, [
    'diff',
    '--unified=0',
    '--no-color',
    '--no-ext-diff',
    '-M',
    '--relative',
    options.base ?? 'HEAD',
    '--',
    '.',
  ]);
  const files = parseUnifiedDiff(diff).filter((f) => !isSkippedPath(f.path));
  const untracked = (await git(repoRoot, ['ls-files', '--others', '--exclude-standard']))
    .split('\n')
    .filter(Boolean)
    // Dependencies, builds and run state are never part of a change, even when not ignored.
    .filter((p) => !isSkippedPath(p));
  for (const path of untracked) {
    const text = await readFile(join(repoRoot, path), 'utf8').catch(() => '');
    const lines = text.split('\n');
    files.push({
      path,
      status: 'added',
      lines: lines.map((_, i) => i + 1),
      added: lines,
      removed: [],
    });
  }
  return files;
}
