import { resolve } from 'node:path';
import {
  approve,
  confirmExpectations,
  confirmInvariant,
  findReviewTarget,
  gitUser,
  loadProject,
  ReviewError,
  type ReviewTarget,
  reject,
} from '@shakedown-dev/core';
import { expectationState, formatIssue, PRODUCT } from '@shakedown-dev/spec';
import type { Io } from '../io.js';

/**
 * Human review in the terminal (docs/decisions.md D39, D40): approve, reject, confirm. Every
 * review records the git user. Coding agents can't do this through MCP; they can only request
 * approval.
 */

async function open(dir: string, io: Io) {
  const project = await loadProject(resolve(io.cwd, dir));
  if (project.issues.length) {
    for (const issue of project.issues) io.err(formatIssue(issue));
    throw new ReviewError(`Fix these problems first (\`${PRODUCT.bin} validate ${dir}\`).`);
  }
  return project;
}

function fail(io: Io, e: unknown): number {
  if (e instanceof ReviewError) {
    io.err(e.message);
    return 2;
  }
  throw e;
}

const label = (t: ReviewTarget) => `${t.kind} ${t.id}`;

export async function approveCommand(refs: string[], options: { dir: string }, io: Io) {
  try {
    if (!refs.length) throw new ReviewError('Name the Days or Scripts to approve.');
    const project = await open(options.dir, io);
    const by = gitUser(io.cwd);
    const targets = refs.map((r) => findReviewTarget(project, r));
    for (const t of targets) {
      const rec = await approve(t, by);
      io.out(`✓ Approved ${label(t)} as ${by} (content ${rec.hash}).`);
      if (t.kind === 'Day') {
        const open = (project.days.get(t.id)?.steps ?? [])
          .flatMap((s) => s.expectations)
          .filter((e) => expectationState(e) === 'unconfirmed');
        if (open.length)
          io.out(
            `  ${open.length} expectation(s) cite no source and stay "Needs a look" until confirmed: ${PRODUCT.bin} confirm ${t.id} ${open.map((e) => e.id).join(' ')}`,
          );
      } else {
        const day = project.scripts.get(t.id)?.script.day;
        if (day && project.days.get(day)?.status !== 'approved' && !refs.includes(day))
          io.out(`  Its Day "${day}" is not approved yet; ci mode needs both.`);
      }
    }
    io.out('Any later edit to these files turns them back into drafts.');
    return 0;
  } catch (e) {
    return fail(io, e);
  }
}

export async function rejectCommand(
  refs: string[],
  options: { dir: string; reason?: string },
  io: Io,
) {
  try {
    if (!refs.length) throw new ReviewError('Name the Days or Scripts to reject.');
    const project = await open(options.dir, io);
    const by = gitUser(io.cwd);
    for (const t of refs.map((r) => findReviewTarget(project, r))) {
      await reject(t, by, options.reason);
      io.out(`✗ Rejected ${label(t)} as ${by}${options.reason ? `: ${options.reason}` : ''}.`);
    }
    io.out('Rejected files never run in any mode. Set status back to draft to bring one back.');
    return 0;
  } catch (e) {
    return fail(io, e);
  }
}

export async function confirmCommand(
  dayId: string,
  ids: string[],
  options: { dir: string },
  io: Io,
) {
  try {
    const project = await open(options.dir, io);
    if (dayId.startsWith('invariant:')) {
      const id = dayId.slice('invariant:'.length);
      const file = project.invariantFiles.get(id);
      if (!file) {
        io.err(
          `No Invariant "${id}". Known: ${[...project.invariants.keys()].join(', ') || 'none'}.`,
        );
        return 2;
      }
      const by = gitUser(io.cwd);
      const done = await confirmInvariant(resolve(process.cwd(), file), by);
      io.out(
        done
          ? `✓ Confirmed invariant ${id} as ${by}. Its failures are now Findings, not "Needs a look".`
          : `Invariant ${id} already cites a rule or was confirmed.`,
      );
      return 0;
    }
    const target = findReviewTarget(project, `day:${dayId}`);
    const by = gitUser(io.cwd);
    const done = await confirmExpectations(target.file, ids, by);
    if (!done.length) io.out(`Nothing to confirm in Day ${dayId}.`);
    else
      io.out(
        `✓ Confirmed ${done.length} expectation(s) in Day ${dayId} as ${by}: ${done.join(', ')}.`,
      );
    io.out('A failing check against a confirmed expectation is a Finding, not "Needs a look".');
    return 0;
  } catch (e) {
    return fail(io, e);
  }
}
