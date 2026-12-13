import { existsSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import type { RunEventBus } from '@shakedown-dev/core';
import {
  type AgentIssue,
  type ApprovalChangesRecord,
  type BisectRecord,
  checkTick,
  dayChecks,
  dayShifts,
  groupIssues,
  type RunResult,
  runDays,
  type SelectionRecord,
  sawVsExpected,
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
  /** Terminal width, when known (default 80). */
  columns?: number;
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
  /** Called with the finished Run (for `run --json`); it only reads. */
  onResult?: (run: RunResult, runDir: string, exitCode: number) => void;
}

const ICON = {
  passed: TERMINAL.symbols.pass,
  failed: TERMINAL.symbols.fail,
  stopped: TERMINAL.symbols.stop,
  skipped: TERMINAL.symbols.skip,
  'needs-look': TERMINAL.symbols.look,
} as const;

export const DRAFT_BANNER =
  'Draft run: unapproved Days and Scripts may run. Results are for a first look, not for CI or sign-off.';
export const DRAFT_SHORT =
  'Draft run: unapproved Days and Scripts may run. Not for CI or sign-off.';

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

/** Pads a column; never cuts the text. */
const col = (t: string, n: number) => (t.length >= n ? `${t}  ` : t.padEnd(n));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** An error as three parts (D64): what happened, why, and the commands that fix it. */
export interface ErrorReport {
  what: string;
  why?: string;
  fix?: Array<[label: string, command: string]>;
}
export function errorLines(e: ErrorReport): string[] {
  const lines = [`${TERMINAL.symbols.fail} ${e.what}`];
  if (e.why) for (const l of e.why.split('\n')) lines.push(`  ${l}`);
  if (e.fix?.length) {
    lines.push('');
    const w = Math.max(...e.fix.map(([l]) => l.length)) + 3;
    for (const [label, cmd] of e.fix) lines.push(`  ${`${label}:`.padEnd(w)}${cmd}`);
  }
  return lines;
}

/**
 * The Run summary (D64): one line per Day that went wrong with its Findings under it, the
 * passing Days folded into one line, a verdict, and the next command to try. Quiet by default;
 * --verbose adds the steps before each break, evidence paths, traces and every crowd member.
 * Everything here is also in run.json and Studio.
 */
export function summarize(run: RunResult, runDir: string, io: CommandIo): void {
  const verbose = io.verbose ?? false;
  const draft = run.options.mode === 'draft';
  const { symbols: S } = TERMINAL;
  const width = io.columns ?? 80;
  if (run.approvalChanges) {
    for (const line of approvalSection(run.approvalChanges)) io.out(line);
    io.out('');
  }
  if (draft) {
    io.out(`${S.warn} ${width >= 110 ? DRAFT_BANNER : DRAFT_SHORT}`);
    if (verbose && run.options.unapprovedScripts.length)
      io.out(`  unapproved: ${run.options.unapprovedScripts.join(', ')}`);
  } else io.out(`${S.info} ${run.options.mode} mode`);
  if (run.options.allowUnapproved && !draft) {
    io.out(
      `${S.warn} --allow-unapproved: ran without approval: ${run.options.unapprovedScripts.join(', ') || '(none needed it)'}`,
    );
  }
  io.out('');

  const report = toAgentReport(run);
  const groups = groupIssues(report.issues, run);
  const findings = groups.filter((g) => g.kind === 'finding');
  const days = runDays(run);
  const broken = (d: string) =>
    new Set(
      dayChecks(run, d)
        .filter((c) => c.status === 'failed' || (c.status === 'error' && c.state !== 'unconfirmed'))
        .map((c) => c.id),
    );
  const looksAt = (d: string) =>
    dayChecks(run, d).filter(
      (c) => c.status === 'needs-look' || (c.status === 'error' && c.state === 'unconfirmed'),
    );
  const bad = (d: string) =>
    broken(d).size > 0 || dayShifts(run, d).some((s) => s.status !== 'passed');
  const dayW = Math.min(28, Math.max(12, ...days.map((d) => d.length + 2)));
  const roles = (d: string) => new Set(dayShifts(run, d).map((s) => s.role)).size;
  const dayFacts = (d: string) => {
    const sh = dayShifts(run, d);
    return `${col(plural(roles(d), 'Role'), 9)}${plural(sh.length, 'Shift')}`;
  };

  for (const d of days.filter(bad)) {
    const rules = broken(d);
    const failedShifts = dayShifts(run, d).filter((s) => s.status !== 'passed');
    const what = rules.size
      ? `${plural(rules.size, 'rule')} broke`
      : `${plural(failedShifts.length, 'Shift')} failed`;
    io.out(`${S.fail} ${col(d, dayW)}${col(what, 16)}${dayFacts(d)}`);
    for (const g of findings.filter((x) => x.world === d && x.issues[0]?.invariant)) {
      const i = g.issues[0] as AgentIssue;
      const hit = g.checks.filter((c) => c.status !== 'passed');
      const ticks = hit.map((c) => `t${checkTick(run, c)}`).join(', ');
      const sev =
        SEVERITY_STYLE[i.severity as keyof typeof SEVERITY_STYLE]?.label ?? i.severity ?? '';
      io.out(`    ${S.fail} ${col(`${g.ref} ${i.invariant?.id}`, 30)}${col(ticks, 12)}${sev}`);
      for (const c of hit) io.out(`        at ${c.checkpoint}: ${sawVsExpected(c)}`);
      if (i.invariant?.firstBroken) io.out(`        first broke after: ${i.invariant.firstBroken}`);
      if (verbose) for (const b of i.invariant?.before ?? []) io.out(`        before: ${b}`);
      if (verbose && hit.some((c) => c.evidence))
        for (const c of hit) if (c.evidence) io.out(`        evidence: ${c.evidence}`);
    }
    for (const c of looksAt(d)) {
      io.out(
        `    ${S.look} ${c.id} at ${c.checkpoint}: unconfirmed rule, Needs a look, not a Finding`,
      );
      io.out(`        right? ${PRODUCT.bin} confirm invariant:${c.id}`);
    }
    // Shifts that failed on their own (not a broken rule): the step and what it said.
    const shown = verbose ? dayShifts(run, d) : failedShifts;
    for (const shift of shown) {
      const passed = shift.steps.filter((x) => x.status === 'passed').length;
      const g = findings.find((x) => x.issues[0]?.shift === shift.id && !x.issues[0]?.invariant);
      io.out(
        `    ${ICON[shift.status]} ${col(`${g ? `${g.ref} ` : ''}${shift.id}`, 30)}${passed}/${shift.steps.length} steps`,
      );
      for (const step of shift.steps) {
        if (step.note && verbose)
          io.out(`        ${S.skip} step ${step.index + 1} "${step.id}": ${step.note}`);
        if (step.status !== 'failed' && step.status !== 'stopped') continue;
        io.out(`        step ${step.index + 1} "${step.id}": ${step.error ?? step.status}`);
        if (step.drift)
          io.out(
            `        UI changed: a lookalike element is on the screen (renamed or moved?). Heal the Script, the app may be fine: ${PRODUCT.bin} heal --brief`,
          );
        if (verbose)
          for (const file of Object.values(step.evidence))
            if (file) io.out(`        evidence: ${file}`);
      }
      if (verbose)
        for (const t of shift.traces)
          io.out(`        trace: ${t}  (npx playwright show-trace <file>)`);
      if (shift.clip) io.out(`        clip: ${shift.clip}`);
    }
  }
  const good = days.filter((d) => !bad(d));
  if (good.length) {
    const all = good.length === days.length;
    if (verbose || good.length === 1)
      for (const d of good) io.out(`${S.pass} ${col(d, dayW)}${col('passed', 16)}${dayFacts(d)}`);
    else {
      const head = `${S.pass} ${all ? `All ${good.length} Days passed` : `${good.length} more Days passed`}`;
      const names = good.join(', ');
      io.out(head.length + names.length + 2 <= width ? `${head}: ${names}` : head);
    }
  }

  const looks = run.needsLook ?? [];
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
  const lookCount = looks.length + days.reduce((n, d) => n + looksAt(d).length, 0);

  io.out('');
  const badDays = days.filter(bad).length;
  const verdict =
    run.status === 'passed'
      ? `${S.pass} Passed: ${plural(days.length, 'Day')}, ${plural(run.shifts.length, 'Shift')}.`
      : `${S.fail} Failed: ${plural(findings.length, 'Finding')} in ${badDays} of ${plural(days.length, 'Day')}.`;
  const tail = `${secs(Math.max(0, Date.parse(run.finishedAt) - Date.parse(run.startedAt)))}  AI calls 0`;
  const left = `${verdict} ${plural(lookCount, 'needs a look', 'need a look')}.`;
  io.out(
    `${left}${' '.repeat(Math.max(2, Math.min(width, 120) - 2 - left.length - tail.length))}${tail}`,
  );
  const short = run.runId.split('-').pop();
  const output = `output ${relative(io.cwd, runDir).replaceAll('\\', '/') || '.'}`;
  const runLine = `  Run ${short}${draft ? ' (draft)' : ''}   report: ${PRODUCT.bin} studio`;
  // The output folder on wide terminals and with --verbose; Studio and run.json have it anyway.
  io.out(
    verbose || runLine.length + output.length + 3 <= width
      ? `  Run ${short}${draft ? ' (draft)' : ''}   ${output}   report: ${PRODUCT.bin} studio`
      : runLine,
  );

  // The one next step worth taking.
  const first = findings[0]?.issues[0];
  let next: [string, string] | undefined;
  if (
    first?.invariant &&
    !first.invariant.firstBroken &&
    (run.worlds?.find((w) => w.id === first.invariant?.world)?.shifts.length ?? 0) > 1
  )
    next = [
      `${PRODUCT.bin} run ${PRODUCT.specDir} ${first.invariant.world} --bisect`,
      `find the exact step behind ${findings[0]?.ref}`,
    ];
  else if (first?.drift) next = [`${PRODUCT.bin} heal --brief`, 'the UI changed: heal the Script'];
  else if (first) next = [first.repro, `reproduce ${findings[0]?.ref}`];
  else if (lookCount) next = [`${PRODUCT.bin} studio`, 'confirm or fix what needs a look'];
  if (next) {
    io.out('');
    const full = `next: ${next[0]}    ${next[1]}`;
    io.out(full.length <= width ? full : `next: ${next[0]}`);
  }
}

/**
 * A setup error as what, why and fix (D64). Exit 3 when the app can't be reached, 2 for
 * everything else found before any browser opens.
 */
export function setupErrorReport(error: RunSetupError): { report: ErrorReport; code: number } {
  const [what = error.message, ...rest] = error.message.split('\n');
  const unreachable = /could not reach (\S+?)(?: \(|$)/.exec(what);
  if (error.kind === 'reset' && unreachable) {
    const url = new URL(unreachable[1] as string);
    return {
      code: 3,
      report: {
        what: `Nothing answers at ${url.origin}, so no Shift started.`,
        why: `The address is baseUrl in ${PRODUCT.specDir}/${PRODUCT.configFile}; the state reset could not reach it.`,
        fix: [
          ['Start the app, then run again', `${PRODUCT.bin} run`],
          [`Or let ${PRODUCT.name} start it (app.start)`, `${PRODUCT.bin} run --start-app`],
        ],
      },
    };
  }
  const fix: ErrorReport['fix'] =
    error.kind === 'spec'
      ? [['See every problem', `${PRODUCT.bin} validate`]]
      : error.kind === 'review-gate'
        ? [
            ['Approve them', `${PRODUCT.bin} approve <id>`],
            ['Or run them as a draft', `${PRODUCT.bin} run --mode draft`],
          ]
        : undefined;
  return {
    code: 2,
    report: { what, ...(rest.length ? { why: rest.join('\n') } : {}), ...(fix ? { fix } : {}) },
  };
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
  if (!existsSync(runnerOptions.projectDir)) {
    // "run nope": the first word after run is the folder, not a Script (D64).
    const spec = existsSync(resolve(io.cwd, PRODUCT.specDir));
    for (const line of errorLines({
      what: `There is no folder named "${dir}" here, so nothing ran.`,
      why: `The first word after run is the folder with your Days and Scripts (default: ${PRODUCT.specDir}).`,
      fix: spec
        ? [
            [`To run the Script or Day ${dir}`, `${PRODUCT.bin} run ${PRODUCT.specDir} ${dir}`],
            ['To run every Script', `${PRODUCT.bin} run`],
          ]
        : [['To set up this repo', `${PRODUCT.bin} init`]],
    }))
      io.err(line);
    return 2;
  }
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
    const code = result.status === 'passed' ? 0 : 1;
    options.onResult?.(result, runDir, code);
    return code;
  } catch (error) {
    if (error instanceof RunSetupError) {
      const { report, code } = setupErrorReport(error);
      for (const line of errorLines(report)) io.err(line);
      return code;
    }
    throw error;
  }
}
