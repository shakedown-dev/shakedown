import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { reviewHash } from '@shakedown-dev/spec';
import { type Document, isMap, isScalar, isSeq, parseDocument } from 'yaml';
import type { LoadedProject } from './project.js';

/**
 * Human review: approving, rejecting and confirming (docs/decisions.md D39, D40). Used by the
 * terminal commands and by Studio. No MCP tool imports these: through MCP an agent can only
 * request approval.
 */

export class ReviewError extends Error {}

/** "Name <email>" from git config. Reviews are always attributed to a person. */
export function gitUser(cwd: string): string {
  const read = (key: string) => {
    try {
      return execFileSync('git', ['config', '--get', key], { cwd, encoding: 'utf8' }).trim();
    } catch {
      return '';
    }
  };
  const name = read('user.name');
  const email = read('user.email');
  if (!name) {
    throw new ReviewError(
      'No git user: set `git config user.name` (and user.email) first. Reviews record who made them.',
    );
  }
  return email ? `${name} <${email}>` : name;
}

export interface ReviewTarget {
  kind: 'Day' | 'Script';
  id: string;
  /** Absolute path of the file. */
  file: string;
}

/** Resolves "day:<id>", "script:<id>" or a bare id that names exactly one Day or Script. */
export function findReviewTarget(project: LoadedProject, ref: string): ReviewTarget {
  // Spec file paths are relative to the process working directory (spec loadSpecProject).
  const cwd = process.cwd();
  const m = /^(day|script):(.+)$/i.exec(ref);
  const id = m ? (m[2] as string) : ref;
  const want = m ? (m[1]?.toLowerCase() as 'day' | 'script') : undefined;
  const found: ReviewTarget[] = [];
  const dayFile = project.dayFiles.get(id);
  if (dayFile && want !== 'script') found.push({ kind: 'Day', id, file: resolve(cwd, dayFile) });
  const script = project.scripts.get(id);
  if (script && want !== 'day') found.push({ kind: 'Script', id, file: resolve(cwd, script.file) });
  if (found.length === 0) throw new ReviewError(`No Day or Script "${ref}".`);
  if (found.length > 1)
    throw new ReviewError(`"${id}" is both a Day and a Script: say day:${id} or script:${id}.`);
  return found[0] as ReviewTarget;
}

const REVIEW_FIELDS = [
  'approvedBy',
  'approvedAt',
  'approvedHash',
  'rejectedBy',
  'rejectedAt',
  'rejectionReason',
];

/** YAML output that keeps the hand-written look (comments, flow style without padding). */
export const YAML_OUT = { lineWidth: 0, flowCollectionPadding: false } as const;

async function edit(file: string, change: (doc: Document) => void) {
  const doc = parseDocument(await readFile(file, 'utf8'));
  if (doc.errors.length) throw new ReviewError(`${file}: ${doc.errors[0]?.message}`);
  change(doc);
  await writeFile(file, doc.toString(YAML_OUT));
  return doc;
}

/**
 * Sets top-level review fields right after `status` (or where `status` would be), so a reviewer
 * sees them together at the top of the file.
 */
export function setReviewFields(doc: Document, fields: Array<[string, string]>): void {
  const map = doc.contents;
  if (!isMap(map)) throw new ReviewError('expected a YAML mapping');
  const keyOf = () => map.items.map((p) => (isScalar(p.key) ? String(p.key.value) : String(p.key)));
  const before = keyOf().indexOf('status');
  for (const k of ['status', ...REVIEW_FIELDS]) doc.delete(k);
  const keys = keyOf();
  const anchor = ['roles', 'role', 'title', 'id'].map((k) => keys.indexOf(k)).find((i) => i >= 0);
  const at =
    before >= 0 ? Math.min(before, keys.length) : anchor === undefined ? keys.length : anchor + 1;
  const pairs = fields.map(([k, v]) => doc.createPair(k, v));
  map.items.splice(at, 0, ...pairs);
}

export interface ReviewRecord {
  target: ReviewTarget;
  by: string;
  at: string;
  hash?: string;
}

/** Approves the file's current content: status, who, when and the content hash. */
export async function approve(
  target: ReviewTarget,
  by: string,
  at = new Date().toISOString(),
): Promise<ReviewRecord> {
  let hash = '';
  await edit(target.file, (doc) => {
    hash = reviewHash(doc.toJS());
    setReviewFields(doc, [
      ['status', 'approved'],
      ['approvedBy', by],
      ['approvedAt', at],
      ['approvedHash', hash],
    ]);
  });
  return { target, by, at, hash };
}

/** Rejects the file: it never runs, in any mode, until someone sets it back to draft. */
export async function reject(
  target: ReviewTarget,
  by: string,
  reason: string | undefined,
  at = new Date().toISOString(),
): Promise<ReviewRecord> {
  await edit(target.file, (doc) => {
    setReviewFields(doc, [
      ['status', 'rejected'],
      ['rejectedBy', by],
      ['rejectedAt', at],
      ...(reason ? ([['rejectionReason', reason]] as Array<[string, string]>) : []),
    ]);
  });
  return { target, by, at };
}

/**
 * Confirms expectations in a Day (D40): a human says the expected value is right, so a failing
 * check against it is a Finding rather than "Needs a look". `ids` empty = every unconfirmed one.
 * Returns the ids confirmed.
 */
export async function confirmExpectations(
  file: string,
  ids: string[],
  by: string,
  at = new Date().toISOString(),
): Promise<string[]> {
  const done: string[] = [];
  const known: string[] = [];
  await edit(file, (doc) => {
    const steps = doc.get('steps');
    if (!isSeq(steps)) return;
    for (const step of steps.items) {
      if (!isMap(step)) continue;
      const list = step.get('expectations');
      if (!isSeq(list)) continue;
      for (const e of list.items) {
        if (!isMap(e)) continue;
        const id = String(e.get('id'));
        known.push(id);
        if (ids.length ? !ids.includes(id) : e.has('confirmedBy') || e.has('source')) continue;
        e.set('confirmedBy', by);
        e.set('confirmedAt', at);
        done.push(id);
      }
    }
    // Checked before anything is written: an unknown id changes nothing.
    const missing = ids.filter((id) => !known.includes(id));
    if (missing.length)
      throw new ReviewError(
        `No expectation ${missing.map((m) => `"${m}"`).join(', ')} in ${file}.`,
      );
  });
  return done;
}

/**
 * Confirms an invariant that cites no rule (D50): a human says the rule is right, so its failure
 * is a Finding rather than "Needs a look". Returns false when it was already cited or confirmed.
 */
export async function confirmInvariant(
  file: string,
  by: string,
  at = new Date().toISOString(),
): Promise<boolean> {
  let changed = false;
  await edit(file, (doc) => {
    if (doc.get('kind') !== 'Invariant') throw new ReviewError(`${file} is not an Invariant.`);
    if (doc.has('confirmedBy') || doc.has('source')) return;
    doc.set('confirmedBy', by);
    doc.set('confirmedAt', at);
    changed = true;
  });
  return changed;
}

/** What an agent asked a human to review, through MCP `request_approval`. */
export interface ApprovalRequest {
  at: string;
  items: Array<{ kind: 'Day' | 'Script'; id: string; day?: string }>;
  note?: string;
}

const REQUESTS = 'approval-requests.jsonl';

export async function appendApprovalRequest(stateDir: string, req: ApprovalRequest): Promise<void> {
  const { appendFile, mkdir } = await import('node:fs/promises');
  await mkdir(stateDir, { recursive: true });
  await appendFile(resolve(stateDir, REQUESTS), `${JSON.stringify(req)}\n`);
}

/** Newest first. Unreadable lines are skipped. */
export async function readApprovalRequests(stateDir: string): Promise<ApprovalRequest[]> {
  const text = await readFile(resolve(stateDir, REQUESTS), 'utf8').catch(() => '');
  const out: ApprovalRequest[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as ApprovalRequest);
    } catch {
      // a torn line from a crash: ignore
    }
  }
  return out.reverse();
}
