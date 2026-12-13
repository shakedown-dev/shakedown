import { relative, resolve } from 'node:path';
import type { RunEventBus } from '@shakedown-dev/core';
import {
  type ApprovalChangesRecord,
  type BisectRecord,
  type RunResult,
  type SelectionRecord,
  type ShiftResult,
  toAgentReport,
  writeBisect,
} from '@shakedown-dev/report';
import { PRODUCT, resolveRunMode, SEVERITY_STYLE, TERMINAL } from '@shakedown-dev/spec';
import { bisectInvariants } from './bisect.js';
import { RunSetupError } from './errors.js';
import { runScripts } from './run.js';
import { verifyRuns } from './verify.js';

export interface CommandIo {
  out(line: string): void;
  err(line: string): void;
  cwd: string;
  /** --verbose: evidence paths, traces, step notes, every crowd member. */
  verbose?: boolean;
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
  /**
   * After a Run with a broken invariant in a multi-user Day, replay that Day with a probe after
   * every tick to find the first breaking step (D56). Saved as bisect.json; cached.
   */
  bisect?: boolean;
  /**
   * Failure clips (D58): a GIF of each failed Shift's last seconds. Default: on in ci and
   * signoff modes, off in draft.
   */
  clips?: boolean;
  /** What ran and why (run --affected), recorded in run.json for the PR comment. */
  selection?: SelectionRecord;
  /** Demo pacing in ms after each step (D60); never changes a result. */
  pace?: number;
}

const ICON = {
  passed: TERMINAL.symbols.pass,
  failed: TERMINAL.symbols.fail,
  stopped: TERMINAL.symbols.stop,
  skipped: TERMINAL.symbols.skip,
  'needs-look': TERMINAL.symbols.look,
} as const;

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
  const verbose = io.verbose ?? false;
  const draft = run.options.mode === 'draft';
  const { symbols: S } = TERMINAL;
  if (run.approvalChanges) {
    for (const line of approvalSection(run.approvalChanges)) io.out(line);
    io.out('');
  }
  if (draft) {
    io.out(`${S.warn} ${DRAFT_BANNER}`);
    if (verbose && run.options.unapprovedScripts.length)
      io.out(`  unapproved: ${run.options.unapprovedScripts.join(', ')}`);
  } else io.out(`${S.info} ${run.options.mode} mode`);
  if (run.options.allowUnapproved && !draft) {
    io.out(
      `${S.warn} --allow-unapproved: ran without approval: ${run.options.unapprovedScripts.join(', ') || '(none needed it)'}`,
    );
  }

  // Shifts. A crowd's members fold into one line unless one of them failed (D52).
  const crowds = new Map<string, ShiftResult[]>();
  for (const shift of run.shifts) {
    if (shift.member !== undefined && shift.status === 'passed' && !verbose) {
      const key = `${shift.role}/${shift.script}`;
      crowds.set(key, [...(crowds.get(key) ?? []), shift]);
      continue;
    }
    const passed = shift.steps.filter((x) => x.status === 'passed').length;
    io.out(`${ICON[shift.status]} ${shift.id}  ${passed}/${shift.steps.length} steps passed`);
    for (const step of shift.steps) {
      if (step.note && verbose)
        io.out(`    ${S.skip} step ${step.index + 1} "${step.id}": ${step.note}`);
      if (step.status !== 'failed' && step.status !== 'stopped') continue;
      io.out(
        `    ${ICON[step.status]} step ${step.index + 1} "${step.id}": ${step.error ?? step.status}`,
      );
      if (step.drift)
        io.out(
          `      UI changed: a lookalike element is on the screen (renamed or moved?). Heal the Script, the app may be fine: ask your agent, or ${PRODUCT.bin} heal --brief`,
        );
      if (verbose)
        for (const file of Object.values(step.evidence))
          if (file) io.out(`      evidence: ${file}`);
    }
    if (verbose)
      for (const t of shift.traces)
        io.out(`    trace: ${t}  (open with: npx playwright show-trace <file>)`);
    if (shift.clip) io.out(`    clip: ${shift.clip}`);
  }
  for (const [key, members] of crowds)
    io.out(
      `${S.pass} ${key.split('/')[0]} × ${members.length} (crowd) ${key.split('/')[1]}  all passed`,
    );

  // Business rules: one line each; the story of a broken one is in Findings below.
  const checks = run.invariants ?? [];
  const report = toAgentReport(run);
  if (checks.length) {
    io.out('');
    const shown = checks.filter((x) => x.status !== 'passed');
    io.out(`Business rules: ${checks.length - shown.length}/${checks.length} checks passed`);
    for (const x of shown) {
      const icon =
        x.status === 'failed' || (x.status === 'error' && x.state !== 'unconfirmed')
          ? S.fail
          : S.look;
      io.out(
        `  ${icon} ${x.id} at ${x.checkpoint}${run.worlds && run.worlds.length > 1 ? ` (${x.world})` : ''}`,
      );
      if (icon === S.look)
        io.out(
          `      unconfirmed rule: Needs a look, not a Finding. Confirm it if it's right: ${PRODUCT.bin} confirm invariant:${x.id}`,
        );
      if (verbose && x.evidence) io.out(`      evidence: ${x.evidence}`);
    }
  }

  const findings = report.issues.filter((i) => i.kind === 'finding');
  if (findings.length) {
    io.out('');
    io.out(`Findings (${findings.length})`);
    for (const i of findings) {
      const sev = SEVERITY_STYLE[i.severity as keyof typeof SEVERITY_STYLE]?.label ?? i.severity;
      io.out(`  ${S.fail} ${i.ref} ${i.drift ? 'UI changed' : sev}: ${i.summary}`);
      if (i.invariant && !i.invariant.firstBroken && i.invariant.before?.length) {
        if (verbose) for (const b of i.invariant.before) io.out(`      before: ${b}`);
        if (!run.bisect)
          io.out(
            `      the exact step: ${PRODUCT.bin} run ${PRODUCT.specDir} ${i.invariant.world} --bisect`,
          );
      }
      io.out(`      repro: ${i.repro}`);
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
      `${S.look} Needs a look (${looks.length}): expected values nobody cited or confirmed. Not Findings: the app or the Day may be wrong.`,
    );
    for (const n of looks) {
      io.out(
        `  ${S.look} ${n.shift} step "${n.stepId}": expected ${JSON.stringify(n.expected ?? n.expectation.value ?? '?')}, got ${JSON.stringify(n.actual ?? '')}`,
      );
      io.out(`      "${n.expectation.says}" (Day ${n.day})`);
      io.out(
        `      app right? fix the Day. Day right? ${PRODUCT.bin} confirm ${n.day} ${n.expectation.id}`,
      );
    }
  }
  io.out('');
  const verdict = run.status === 'passed' ? `${S.pass} Run passed` : `${S.fail} Run failed`;
  io.out(
    `${verdict}${draft ? ' (draft)' : ''}${lookCount ? `, ${lookCount} need${lookCount === 1 ? 's' : ''} a look` : ''}  ${run.runId}`,
  );
  io.out(
    `  output: ${relative(io.cwd, runDir) || '.'}${verbose ? '  (run.json, junit.xml)' : `  ·  details: --verbose, or ${PRODUCT.bin} studio`}`,
  );
}

/** Bisects every broken invariant of every multi-user world in a Run (D56). */
async function bisectBroken(
  run: RunResult,
  options: Parameters<typeof runScripts>[0],
  io: CommandIo,
): Promise<BisectRecord[]> {
  const broken = new Map<string, Set<string>>();
  for (const c of run.invariants ?? []) {
    if (c.status !== 'failed') continue;
    const world = run.worlds?.find((w) => w.id === c.world);
    if (!world?.day || world.shifts.length < 2) continue;
    broken.set(world.day, (broken.get(world.day) ?? new Set()).add(c.id));
  }
  const out: BisectRecord[] = [];
  for (const [day, ids] of broken) {
    const { scripts: _s, ...rest } = options;
    const started = performance.now();
    const b = await bisectInvariants({ ...rest, day, invariants: [...ids] });
    io.out(
      `Bisect ${day}: ${b.cached ? 'cached result' : `replayed with a probe after every tick (${((performance.now() - started) / 1000).toFixed(1)} s)`}`,
    );
    out.push(...b.records);
  }
  if (out.length) io.out('');
  return out;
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
    ...((options.clips ?? resolveRunMode(options.mode) !== 'draft') ? { clips: true } : {}),
    ...(options.selection ? { selection: options.selection } : {}),
    ...(options.pace ? { pace: options.pace } : {}),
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
    if (options.bisect) {
      const records = await bisectBroken(result, runnerOptions, io);
      if (records.length) {
        await writeBisect(runDir, records);
        result.bisect = records;
      }
    }
    summarize(result, runDir, io);
    return result.status === 'passed' ? 0 : 1;
  } catch (error) {
    if (error instanceof RunSetupError) {
      io.err(`${TERMINAL.symbols.fail} ${error.message}`);
      return 2;
    }
    throw error;
  }
}
