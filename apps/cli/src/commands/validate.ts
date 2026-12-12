import { stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { checkDayCitations, loadProject, recordingCheckIds } from '@shakedown-dev/core';
import { rolePackRuleIds } from '@shakedown-dev/rolepacks';
import { expectationState, formatIssue, PRODUCT } from '@shakedown-dev/spec';
import type { Io } from '../io.js';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Validates every spec file in a folder. Returns the process exit code. */
export async function validate(dir: string, io: Io): Promise<number> {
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

  const project = await loadProject(root);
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
  const cited: string[] = [];
  for (const [id, day] of project.days) {
    for (const p of await checkDayCitations(day, citations))
      cited.push(`${project.dayFiles.get(id) ?? id}  ${p}`);
  }
  if (cited.length) {
    for (const c of cited) io.err(c);
    io.err('');
    io.err(`✗ ${plural(cited.length, 'citation')} point at nothing in ${dirname(root)}`);
    return 1;
  }

  const parts = [
    project.config ? '1 Project' : undefined,
    plural(project.roles.size, 'Role'),
    plural(project.days.size, 'Day'),
    plural(project.scripts.size, 'Script'),
    plural(project.invariants.size, 'Invariant'),
    project.recordings.size ? plural(project.recordings.size, 'Recording') : undefined,
  ].filter(Boolean);
  io.out(`✓ ${dir} is valid (${parts.join(', ')})`);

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
