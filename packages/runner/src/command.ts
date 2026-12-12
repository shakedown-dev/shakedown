import { relative, resolve } from 'node:path';
import type { RunEventBus } from '@shakedown-dev/core';
import type { ApprovalChangesRecord, RunResult } from '@shakedown-dev/report';
import { PRODUCT } from '@shakedown-dev/spec';
import { RunSetupError } from './errors.js';
import { runScripts } from './run.js';
import { verifyRuns } from './verify.js';

export interface CommandIo {
  out(line: string): void;
  err(line: string): void;
  cwd: string;
}

export interface CommandOptions {
  screenshots?: 'all' | 'issues' | 'none';
  evidence?: 'full' | 'failures' | 'none';
  mode?: 'draft' | 'ci' | 'signoff';
  allowUnapproved: boolean;
  verify?: number;
  headed: boolean;
  out?: string;
  baseUrl?: string;
  /** Review changes since the base ref (D47); printed in their own section and kept in run.json. */
  approvalChanges?: ApprovalChangesRecord;
  /** A watcher's event bus (`run --live`); the Runner only emits to it. */
  events?: RunEventBus;
  /** Live frames for the watcher (D53). Never changes a result. */
  frames?: boolean;
}

const ICON = { passed: '✓', failed: '✗', stopped: '■', skipped: '·', 'needs-look': '?' } as const;

export const DRAFT_BANNER =
  'DRAFT run: unapproved Days and Scripts may run. Results are for a first look, not for CI or sign-off.';

/**
 * The "Approved in this PR" section (D47): every human-review change since the base ref, grouped
 * by change and name, so a reviewer sees approvals made in the same PR as the code.
 */
export function approvalSection(a: ApprovalChangesRecord): string[] {
  const label = {
    approved: 'Approved',
    rejected: 'Rejected',
    unapproved: 'Back to draft',
    confirmed: 'Confirmed expected values',
  } as const;
  if (!a.changes.length) return [`Approval changes since ${a.base}: none`];
  const lines = [`Approval changes since ${a.base} (check these in review):`];
  const groups = new Map<string, ApprovalChangesRecord['changes']>();
  for (const c of a.changes) {
    const key = `${c.change}\u0000${c.by ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  for (const [key, list] of groups) {
    const [change, by] = key.split('\u0000') as [keyof typeof label, string];
    const counts = new Map<string, number>();
    for (const c of list) counts.set(c.kind, (counts.get(c.kind) ?? 0) + (c.items?.length ?? 1));
    const what = [...counts]
      .map(([k, n]) =>
        change === 'confirmed' ? `${n} in ${k}s` : `${n} ${k}${n === 1 ? '' : 's'}`,
      )
      .join(', ');
    lines.push(`  ${label[change]} in this PR: ${what}${by ? `, by ${by}` : ''}`);
    for (const c of list)
      lines.push(`    ${c.kind} ${c.id}${c.items ? ` (${c.items.join(', ')})` : ''}  ${c.file}`);
  }
  return lines;
}

export function summarize(run: RunResult, runDir: string, io: CommandIo): void {
  const draft = run.options.mode === 'draft';
  io.out(`Mode: ${run.options.mode}`);
  if (run.approvalChanges) {
    for (const line of approvalSection(run.approvalChanges)) io.out(line);
    io.out('');
  }
  if (draft) {
    io.out(`! ${DRAFT_BANNER}`);
    if (run.options.unapprovedScripts.length)
      io.out(`  unapproved: ${run.options.unapprovedScripts.join(', ')}`);
  }
  if (run.options.allowUnapproved && !draft) {
    io.out(
      `! --allow-unapproved: ran without approval: ${run.options.unapprovedScripts.join(', ') || '(none needed it)'}`,
    );
  }
  for (const shift of run.shifts) {
    const passed = shift.steps.filter((s) => s.status === 'passed').length;
    io.out(`${ICON[shift.status]} ${shift.id}  ${passed}/${shift.steps.length} steps passed`);
    for (const step of shift.steps) {
      if (step.note) io.out(`    · step ${step.index + 1} "${step.id}": ${step.note}`);
      if (step.status !== 'failed' && step.status !== 'stopped') continue;
      io.out(
        `    ${ICON[step.status]} step ${step.index + 1} "${step.id}": ${step.error ?? step.status}`,
      );
      for (const file of Object.values(step.evidence)) {
        if (file) io.out(`      evidence: ${file}`);
      }
    }
    for (const t of shift.traces)
      io.out(`    trace: ${t}  (open with: npx playwright show-trace <file>)`);
  }
  const checks = run.invariants ?? [];
  if (checks.length) {
    io.out('');
    const shown = checks.filter((x) => x.status !== 'passed');
    io.out(
      `Invariants: ${checks.length - shown.length}/${checks.length} checks passed${
        run.worlds?.some((w) => w.shifts.length > 1)
          ? ` (multi-user: ${run.worlds
              .filter((w) => w.shifts.length > 1)
              .map((w) => w.id)
              .join(', ')})`
          : ''
      }`,
    );
    for (const x of shown) {
      const icon =
        x.status === 'failed' || (x.status === 'error' && x.state !== 'unconfirmed') ? '✗' : '?';
      const msg =
        x.error ??
        x.violations
          .slice(0, 3)
          .map(
            (v) =>
              `row ${v.index}: ${v.field} = ${JSON.stringify(v.actual)}, expected ${v.expected}`,
          )
          .join('; ');
      io.out(`  ${icon} ${x.id} at ${x.checkpoint} (${x.world}): ${msg}`);
      if (icon === '?')
        io.out(
          `      unconfirmed rule (no source, no human confirmed it): Needs a look, not a Finding. ${PRODUCT.bin} confirm invariant:${x.id}`,
        );
      if (x.evidence) io.out(`      evidence: ${x.evidence}`);
    }
  }
  const looks = run.needsLook ?? [];
  const lookCount =
    looks.length +
    checks.filter(
      (x) => x.status === 'needs-look' || (x.status === 'error' && x.state === 'unconfirmed'),
    ).length;
  if (looks.length) {
    io.out('');
    io.out(
      `? Needs a look (${looks.length}): checks on expected values that cite no source and no human has confirmed. Not Findings: the app or the Day may be wrong.`,
    );
    for (const n of looks) {
      io.out(
        `  ? ${n.shift} step "${n.stepId}": expected ${JSON.stringify(n.expected ?? n.expectation.value ?? '?')}, got ${JSON.stringify(n.actual ?? '')}`,
      );
      io.out(
        `      Day ${n.day} · ${n.dayStep} · expectation ${n.expectation.id}: ${n.expectation.says}`,
      );
      io.out(
        `      app right? fix the Day. Day right? ${PRODUCT.bin} confirm ${n.day} ${n.expectation.id} (then it is a Finding)`,
      );
    }
  }
  io.out('');
  const verdict = run.status === 'passed' ? '✓ Run passed' : '✗ Run failed';
  io.out(
    `${verdict}${draft ? ' (draft)' : ''}${lookCount ? `, ${lookCount} need${lookCount === 1 ? 's' : ''} a look` : ''}  ${run.runId}`,
  );
  io.out(`  output: ${relative(io.cwd, runDir) || '.'}  (run.json, junit.xml)`);
}

/** `shakedown run`: returns the exit code (0 passed, 1 failed or unstable, 2 refused/setup error). */
export async function runCommand(
  dir: string,
  scripts: string[],
  options: CommandOptions,
  io: CommandIo,
): Promise<number> {
  const runnerOptions = {
    projectDir: resolve(io.cwd, dir),
    scripts,
    allowUnapproved: options.allowUnapproved,
    ...(options.mode ? { mode: options.mode } : {}),
    headless: !options.headed,
    outDir: resolve(io.cwd, options.out ?? `${PRODUCT.stateDir}/runs`),
    verificationCacheFile: resolve(io.cwd, `${PRODUCT.stateDir}/verification.json`),
    baselines: { dir: resolve(io.cwd, `${PRODUCT.stateDir}/baselines`), write: 'missing' as const },
    ...(options.screenshots ? { screenshots: options.screenshots } : {}),
    ...(options.evidence ? { evidence: options.evidence } : {}),
    ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
    ...(options.approvalChanges ? { approvalChanges: options.approvalChanges } : {}),
    ...(options.events ? { events: options.events } : {}),
    ...(options.frames ? { frames: true } : {}),
  };
  try {
    if (options.verify) {
      io.out(`Verifying: ${options.verify} runs, comparing every step result.`);
      const v = await verifyRuns(runnerOptions, options.verify, (n, r) => {
        io.out(`  run ${n}/${options.verify}: ${r.status}  ${r.runId}`);
      });
      io.out('');
      summarize(v.baseline, v.runs[0]?.runDir ?? '', io);
      io.out('');
      if (!v.stable) {
        io.err(`✗ Not repeatable: ${v.differences.length} step result(s) differed from run 1.`);
        for (const d of v.differences.slice(0, 20)) {
          io.err(
            `  run ${d.run}: expected "${d.expected ?? '(missing)'}", got "${d.actual ?? '(missing)'}"`,
          );
        }
        return 1;
      }
      io.out(`✓ Repeatable: all ${options.verify} runs gave identical step results.`);
      return v.baseline.status === 'passed' ? 0 : 1;
    }
    const { result, runDir } = await runScripts(runnerOptions);
    summarize(result, runDir, io);
    return result.status === 'passed' ? 0 : 1;
  } catch (error) {
    if (error instanceof RunSetupError) {
      io.err(error.message);
      return 2;
    }
    throw error;
  }
}
