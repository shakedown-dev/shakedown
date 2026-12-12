import { stat } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fixCitations, loadProject, recordingCheckIds, reviewCitations } from '@shakedown-dev/core';
import { rolePackRuleIds } from '@shakedown-dev/rolepacks';
import { expectationState, formatIssue, PRODUCT } from '@shakedown-dev/spec';
import type { Io } from '../io.js';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Validates every spec file in a folder. Returns the process exit code. */
export async function validate(
  dir: string,
  io: Io,
  options: { fixCitations?: boolean } = {},
): Promise<number> {
  const root = resolve(io.cwd, dir);
  try {
    if (!(await stat(root)).isDirectory()) {
      io.err(`${PRODUCT.bin} validate: ${dir} is not a folder`);
      return 2;
    }
  } catch {
    io.err(`${PRODUCT.bin} validate: folder not found: ${dir}`);
    return 2;
  }

  let project = await loadProject(root);
  if (project.issues.length > 0) {
    for (const issue of project.issues) io.err(formatIssue(issue));
    io.err('');
    io.err(`✗ ${plural(project.issues.length, 'problem')} found in ${dir}`);
    return 1;
  }

  // Citations point into the app's repo: the folder that holds the spec folder (D40).
  const citations = {
    repoRoot: dirname(root),
    rolepackRules: rolePackRuleIds(),
    recordingChecks: recordingCheckIds(project),
  };
  const show = (f: string) => relative(io.cwd, f).replaceAll('\\', '/');
  if (options.fixCitations) {
    const changes = await fixCitations(project, citations);
    for (const c of changes) io.out(`  fixed ${show(c.file)}  ${c.owner}: ${c.change}`);
    io.out(
      changes.length
        ? `✓ ${plural(changes.length, 'citation')} updated`
        : '✓ citations already current',
    );
    project = await loadProject(root);
  }
  // Citations are anchored to the text they cite (D57): moved text is fine, gone text is not.
  const entries = await reviewCitations(project, citations);
  const broken = entries.filter((e) => e.state === 'broken');
  if (broken.length) {
    for (const e of broken) io.err(`${show(e.file)}  ${e.owner}: ${e.problem}`);
    io.err('');
    io.err(`✗ ${plural(broken.length, 'citation')} point at nothing in ${dirname(root)}`);
    return 1;
  }
  const moved = entries.filter((e) => e.state === 'moved');
  const unanchored = entries.filter((e) => e.state === 'unanchored');

  const parts = [
    project.config ? '1 Project' : undefined,
    plural(project.roles.size, 'Role'),
    plural(project.days.size, 'Day'),
    plural(project.scripts.size, 'Script'),
    plural(project.invariants.size, 'Invariant'),
    project.recordings.size ? plural(project.recordings.size, 'Recording') : undefined,
  ].filter(Boolean);
  io.out(`✓ ${dir} is valid (${parts.join(', ')})`);
  if (moved.length) {
    io.out(
      `  ${plural(moved.length, 'citation')} found at new lines (the cited text moved; still valid). Update the line hints: ${PRODUCT.bin} validate ${dir} --fix-citations`,
    );
    for (const e of moved) io.out(`    ${e.owner}: ${e.citation.ref} → ${e.ref}`);
  }
  if (unanchored.length)
    io.out(
      `  ${plural(unanchored.length, 'citation')} cite a line number only; anchor them to their text so a reformat can't break them: ${PRODUCT.bin} validate ${dir} --fix-citations`,
    );

  if (!project.config) {
    io.out(`  note: no Project file (kind: Project) found; \`${PRODUCT.bin} run\` will need one.`);
  }

  for (const day of project.days.values()) {
    const gaps = day.steps.filter((s) => s.testLinks.length === 0).map((s) => s.id);
    const status = day.status === 'approved' ? 'approved' : day.status;
    io.out(
      `  Day ${day.id} [${status}]: ${plural(day.steps.length, 'step')}, ${plural(gaps.length, 'coverage gap')}${gaps.length ? ` (${gaps.join(', ')})` : ''}`,
    );
    const exps = day.steps.flatMap((s) => s.expectations);
    const open = exps.filter((e) => expectationState(e) === 'unconfirmed').map((e) => e.id);
    if (exps.length)
      io.out(
        `    expectations: ${exps.length - open.length} cited or confirmed, ${open.length} unconfirmed${open.length ? ` (${open.join(', ')}: "Needs a look" until ${PRODUCT.bin} confirm ${day.id})` : ''}`,
      );
  }
  for (const { script } of project.scripts.values()) {
    if (script.status !== 'approved') {
      io.out(
        `  Script ${script.id} is ${script.status}: runs in draft mode only until a human approves it.`,
      );
    }
  }
  for (const s of project.staleApprovals) {
    io.out(
      `  ${s.kind} ${s.id} changed since ${s.approvedBy} approved it (${s.approvedAt}): it is a draft again. Re-approve: ${PRODUCT.bin} approve ${s.id}`,
    );
  }
  return 0;
}
