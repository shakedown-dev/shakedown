import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { parse } from 'yaml';

const run = promisify(execFile);

/**
 * One human-review change in a change set (D47): a Day, Script or Invariant that became
 * approved, rejected or went back to draft, or expected values that were confirmed. CI lists
 * these in their own section so a reviewer can't miss them. Who wrote the change is not
 * judged here: the PR review is the guard.
 */
export interface ApprovalChange {
  kind: 'Day' | 'Script' | 'Invariant' | 'Recording';
  id: string;
  /** Repo-relative path, forward slashes. */
  file: string;
  change: 'approved' | 'rejected' | 'unapproved' | 'confirmed';
  /** The name recorded in the file (approvedBy, rejectedBy or confirmedBy). */
  by?: string;
  /** For `confirmed`: the expectation or invariant ids confirmed in this change. */
  items?: string[];
}

export interface ApprovalChanges {
  base: string;
  changes: ApprovalChange[];
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

type Doc = Record<string, unknown> | undefined;

function readDoc(text: string | undefined): Doc {
  if (text === undefined) return undefined;
  try {
    const v = parse(text) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Every `{ id, confirmedBy }` found anywhere in the document, by id. */
function confirmations(doc: Doc): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) for (const x of v) walk(x);
    else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o.confirmedBy === 'string' && typeof o.id === 'string')
        out.set(o.id, o.confirmedBy);
      for (const x of Object.values(o)) walk(x);
    }
  };
  // The top-level confirmation of an Invariant is keyed by the Invariant id.
  if (doc && typeof doc.confirmedBy === 'string' && typeof doc.id === 'string')
    out.set(doc.id, doc.confirmedBy);
  for (const [k, x] of Object.entries(doc ?? {})) if (k !== 'confirmedBy') walk(x);
  return out;
}

const KINDS = new Set(['Day', 'Script', 'Invariant', 'Recording']);

/** Compares one file's review fields before and after. Pure, for tests. */
export function compareReview(file: string, before: Doc, after: Doc): ApprovalChange[] {
  if (!after || !KINDS.has(String(after.kind)) || typeof after.id !== 'string') return [];
  const kind = after.kind as ApprovalChange['kind'];
  const id = after.id;
  const out: ApprovalChange[] = [];
  const was = String(before?.status ?? 'draft');
  const now = String(after.status ?? 'draft');
  const approvedAgain =
    now === 'approved' && was === 'approved' && before?.approvedHash !== after.approvedHash;
  if (now !== was || approvedAgain) {
    if (now === 'approved')
      out.push({ kind, id, file, change: 'approved', by: String(after.approvedBy ?? '?') });
    else if (now === 'rejected')
      out.push({ kind, id, file, change: 'rejected', by: String(after.rejectedBy ?? '?') });
    else out.push({ kind, id, file, change: 'unapproved' });
  }
  const old = confirmations(before);
  const added = [...confirmations(after)].filter(([k]) => !old.has(k));
  const byName = new Map<string, string[]>();
  for (const [item, by] of added) byName.set(by, [...(byName.get(by) ?? []), item]);
  for (const [by, items] of byName) out.push({ kind, id, file, change: 'confirmed', by, items });
  return out;
}

/**
 * Review changes in the spec folder between `base` and the working tree. `specDir` is the
 * folder that holds the spec files; `base` a git ref such as `origin/main`.
 */
export async function approvalChanges(options: {
  specDir: string;
  base: string;
}): Promise<ApprovalChanges> {
  const top = (await git(options.specDir, ['rev-parse', '--show-toplevel'])).trim();
  const rel = relative(top, options.specDir).split(sep).join('/') || '.';
  const changed = (await git(top, ['diff', '--name-only', '--no-renames', options.base, '--', rel]))
    .split('\n')
    .filter(Boolean);
  const untracked = (await git(top, ['ls-files', '--others', '--exclude-standard', '--', rel]))
    .split('\n')
    .filter(Boolean);
  const files = [...new Set([...changed, ...untracked])].filter((f) => /\.ya?ml$/.test(f)).sort();
  const changes: ApprovalChange[] = [];
  for (const file of files) {
    const after = await readFile(join(top, file), 'utf8').catch(() => undefined);
    const before = await git(top, ['show', `${options.base}:${file}`]).catch(() => undefined);
    changes.push(...compareReview(file, readDoc(before), readDoc(after)));
  }
  return { base: options.base, changes };
}
