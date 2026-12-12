import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadProject } from '@shakedown-dev/core';
import { formatIssue, PRODUCT } from '@shakedown-dev/spec';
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

  const parts = [
    project.config ? '1 Project' : undefined,
    plural(project.roles.size, 'Role'),
    plural(project.days.size, 'Day'),
    plural(project.scripts.size, 'Script'),
    plural(project.invariants.size, 'Invariant'),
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
