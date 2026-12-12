import { relative } from 'node:path';
import type { LoadedProject } from '@shakedown-dev/core';
import { PRODUCT } from '@shakedown-dev/core';
import type { TriageFile, TriageNote } from './advisory.js';
import { plainSummary, roleOf } from './summary.js';
import type { RunResult, ShiftResult, StepResult } from './types.js';

/**
 * Agent-readable results (docs/decisions.md D42): one compact, structured record per Finding and
 * per "Needs a look" item, enough for a coding agent to act without opening a browser. Full
 * evidence stays one path away.
 */
export interface AgentIssue {
  /** F1, F2, ... for Findings; L1, L2, ... for "Needs a look". */
  ref: string;
  kind: 'finding' | 'needs-look';
  severity?: string;
  /** The step's element is gone: the UI changed (D43). Heal the Script, don't change the app. */
  drift?: true;
  shift: string;
  script: string;
  step: string;
  day?: string;
  dayStep?: string;
  /** One line: what went wrong (the raw message). */
  what: string;
  /** Plain-language summary from the evidence, no AI (D55). */
  summary: string;
  expected?: string;
  actual?: string;
  /** The expectation the check asserts, and where its value comes from. */
  expectation?: { id: string; says: string; source?: string; state: string };
  /** A broken business rule (D50): which invariant, where it was checked, and its source. */
  invariant?: {
    id: string;
    says: string;
    checkpoint: string;
    world: string;
    source?: string;
    state: string;
    /**
     * Each Role's last few steps before the check (D56), oldest first:
     * "seller: click #save-price (step raise-price, tick 12)".
     */
    before?: string[];
    /** From a bisect (D56): the step after which the rule first broke. */
    firstBroken?: string;
  };
  /** The action just before, for context. */
  after?: string;
  /** Routes the Day step uses, with their handler locations, and cited files. */
  likely: string[];
  repro: string;
  /** Folder with screenshot, DOM, logs; trace file. */
  evidence?: string;
  /** Advisory triage (D55): never changes the result or the rule-based severity above. */
  triage?: TriageNote & { by: TriageFile['by'] };
}

export interface AgentReport {
  status: RunResult['status'];
  mode: RunResult['options']['mode'];
  runId: string;
  scripts: number;
  passed: number;
  issues: AgentIssue[];
}

function describe(step: StepResult | undefined, scriptStep: unknown): string | undefined {
  if (!step) return undefined;
  const s = scriptStep as
    | { target?: Record<string, string>; value?: string; url?: string }
    | undefined;
  const target = s?.target
    ? 'testid' in s.target
      ? s.target.testid
      : `${s.target.role} "${s.target.name}"`
    : (s?.url ?? '');
  return `${step.action}${target ? ` ${target}` : ''}${s?.value !== undefined && step.action !== 'fill' ? ` = ${s.value}` : ''} (step "${step.id}")`;
}

export interface AgentReportOptions {
  project?: LoadedProject;
  /** The Run folder, to point at evidence. */
  runDir?: string;
  /** Paths in the output are relative to this (the repo root). */
  cwd?: string;
  /** The spec folder as the user would type it in a command. Default: PRODUCT.specDir. */
  specDir?: string;
  /** How many of each Role's steps to show before a broken invariant (D56). Default 3. */
  recentSteps?: number;
  /** Triage notes saved for this Run (triage.json), shown as advisory. */
  triage?: TriageFile;
}

/**
 * Each Role's last `n` steps up to the check's tick, oldest first (D56). Crowds are folded: of
 * a crowd's members only the latest steps count, so 50 followers don't drown the main Roles.
 */
function lastStepsBefore(
  run: RunResult,
  c: NonNullable<RunResult['invariants']>[number],
  project: LoadedProject | undefined,
  n: number,
): string[] {
  const world = run.worlds?.find((w) => w.id === c.world);
  if (!world || world.shifts.length < 2) return [];
  const limit = c.tick ?? Number.POSITIVE_INFINITY;
  const byRole = new Map<string, { tick: number; line: string }[]>();
  for (const shift of run.shifts.filter((s) => world.shifts.includes(s.id))) {
    const script = project?.scripts.get(shift.script)?.script;
    for (const step of shift.steps) {
      if (step.tick === undefined || step.tick > limit) continue;
      if (step.action === 'signal' || step.action === 'waitFor') continue;
      const list = byRole.get(shift.role) ?? [];
      const target = describe(
        step,
        script?.steps.find((s) => s.id === step.id),
      );
      list.push({
        tick: step.tick,
        line: `${roleOf(shift.id)}: ${target?.replace(/\)$/, `, tick ${step.tick})`) ?? step.id}`,
      });
      byRole.set(shift.role, list);
    }
  }
  return [...byRole.values()]
    .flatMap((l) => l.sort((a, b) => a.tick - b.tick).slice(-n))
    .sort((a, b) => a.tick - b.tick)
    .map((x) => x.line);
}

export function toAgentReport(run: RunResult, options: AgentReportOptions = {}): AgentReport {
  const { project } = options;
  const cwd = options.cwd ?? process.cwd();
  const rel = (p: string) => relative(cwd, p).replaceAll('\\', '/');
  const specDir = options.specDir ?? PRODUCT.specDir;
  const issues: AgentIssue[] = [];

  const context = (shift: ShiftResult, stepId: string) => {
    const script = project?.scripts.get(shift.script)?.script;
    const index = shift.steps.findIndex((s) => s.id === stepId);
    const step = shift.steps[index];
    const prev = [...shift.steps.slice(0, Math.max(index, 0))]
      .reverse()
      .find((s) => s.action !== 'expect');
    const day = script?.day ? project?.days.get(script.day) : undefined;
    const dayStep = day?.steps.find((d) => d.id === step?.dayStep);
    const exp = dayStep?.expectations.find((e) => e.id === step?.expectation);
    const likely: string[] = [];
    for (const ref of dayStep?.routes ?? []) {
      const m = /^([A-Za-z]+)\s+(\S+)$/.exec(ref.trim());
      const route = project?.productMap?.routes.find(
        (r) =>
          r.path === (m ? m[2] : ref.trim()) &&
          (!m || !r.method || r.method.toUpperCase() === m[1]?.toUpperCase()),
      );
      likely.push(route?.source ? `${ref} → ${route.source}` : ref);
    }
    if (exp?.source && (exp.source.kind === 'code' || exp.source.kind === 'docs'))
      likely.push(`rule: ${exp.source.ref}`);
    const stepDir = step?.evidence.screenshot ?? step?.evidence.dom;
    const evidence =
      options.runDir && stepDir
        ? rel(`${options.runDir}/${stepDir.split('/').slice(0, -1).join('/')}`)
        : options.runDir
          ? rel(options.runDir)
          : undefined;
    const prevScript = script?.steps.find((s) => s.id === prev?.id);
    return {
      step,
      day,
      dayStep,
      exp,
      likely,
      evidence,
      after: describe(prev, prevScript),
    };
  };

  const repro = (script: string) => `${PRODUCT.bin} run ${specDir} ${script}`;

  const invariantIssue = (
    c: NonNullable<RunResult['invariants']>[number],
    ref: string,
    kind: AgentIssue['kind'],
    severity?: string,
  ): AgentIssue => {
    const inv = project?.invariants.get(c.id);
    const day = project?.days.get(c.world);
    const what =
      c.error ??
      c.violations
        .slice(0, 3)
        .map(
          (v) => `row ${v.index}: ${v.field} = ${JSON.stringify(v.actual)}, expected ${v.expected}`,
        )
        .join('; ');
    const likely = [...new Set((day?.steps ?? []).flatMap((s) => s.routes))];
    const before = lastStepsBefore(run, c, project, options.recentSteps ?? 3);
    const b = (run.bisect ?? []).find((x) => x.invariant === c.id && x.world === c.world);
    const firstBroken = b?.step
      ? `${b.step.shift}: ${b.step.action} (step ${b.step.stepId}, tick ${b.firstBrokenTick})`
      : undefined;
    if (inv?.source && (inv.source.kind === 'code' || inv.source.kind === 'docs'))
      likely.push(`rule: ${inv.source.ref}`);
    return {
      ref,
      summary: '',
      kind,
      ...(severity ? { severity } : {}),
      shift: '',
      script: '',
      step: '',
      ...(day ? { day: day.id } : {}),
      what,
      invariant: {
        id: c.id,
        says: c.description,
        checkpoint: c.checkpoint,
        world: c.world,
        ...(inv?.source ? { source: `${inv.source.kind} ${inv.source.ref}` } : {}),
        state: c.state,
        ...(before.length ? { before } : {}),
        ...(firstBroken ? { firstBroken } : {}),
      },
      likely,
      repro: `${PRODUCT.bin} run ${specDir} ${c.world}`,
      ...(options.runDir && c.evidence ? { evidence: rel(`${options.runDir}/${c.evidence}`) } : {}),
    };
  };

  run.findings.forEach((f, i) => {
    const shift = run.shifts.find((s) => s.id === f.shift);
    if (f.kind === 'invariant') {
      const check = (run.invariants ?? []).find(
        (c) =>
          f.id === `invariant:${c.id}@${c.checkpoint}` ||
          f.id === `invariant:${c.id}@${c.checkpoint}#${c.world}`,
      );
      if (check) {
        issues.push(invariantIssue(check, `F${i + 1}`, 'finding', f.severity));
        return;
      }
    }
    if (!shift || !f.stepId) {
      issues.push({
        ref: `F${i + 1}`,
        summary: '',
        kind: 'finding',
        severity: f.severity,
        shift: f.shift ?? '',
        script: shift?.script ?? '',
        step: f.stepId ?? '',
        what: f.message,
        likely: [],
        repro: repro(shift?.script ?? ''),
      });
      return;
    }
    const c = context(shift, f.stepId);
    issues.push({
      ref: `F${i + 1}`,
      summary: '',
      kind: 'finding',
      severity: f.severity,
      ...(f.kind === 'drift' ? { drift: true as const } : {}),
      shift: shift.id,
      script: shift.script,
      step: f.stepId,
      ...(c.day ? { day: c.day.id } : {}),
      ...(c.dayStep ? { dayStep: c.dayStep.id } : {}),
      what: f.message,
      ...(c.step?.expected !== undefined ? { expected: c.step.expected } : {}),
      ...(c.step?.failedCheck?.startsWith('expect')
        ? { actual: c.step?.actual ?? '(nothing: the element was not found)' }
        : {}),
      ...(c.exp
        ? {
            expectation: {
              id: c.exp.id,
              says: c.exp.says,
              ...(c.exp.source ? { source: `${c.exp.source.kind} ${c.exp.source.ref}` } : {}),
              state: c.exp.source ? 'cited' : c.exp.confirmedBy ? 'confirmed' : 'unconfirmed',
            },
          }
        : {}),
      ...(c.after ? { after: c.after } : {}),
      likely: c.likely,
      repro: repro(shift.script),
      ...(c.evidence ? { evidence: c.evidence } : {}),
    });
  });

  (run.needsLook ?? []).forEach((n, i) => {
    const shift = run.shifts.find((s) => s.id === n.shift);
    const c = shift ? context(shift, n.stepId) : undefined;
    issues.push({
      ref: `L${i + 1}`,
      summary: '',
      kind: 'needs-look',
      shift: n.shift,
      script: shift?.script ?? '',
      step: n.stepId,
      day: n.day,
      dayStep: n.dayStep,
      what: n.message,
      ...(n.expected !== undefined ? { expected: n.expected } : {}),
      ...(n.actual !== undefined ? { actual: n.actual } : {}),
      expectation: { id: n.expectation.id, says: n.expectation.says, state: 'unconfirmed' },
      ...(c?.after ? { after: c.after } : {}),
      likely: c?.likely ?? [],
      repro: repro(shift?.script ?? ''),
      ...(c?.evidence ? { evidence: c.evidence } : {}),
    });
  });

  (run.invariants ?? [])
    .filter((c) => c.status === 'needs-look')
    .forEach((c, i) => {
      issues.push(invariantIssue(c, `L${(run.needsLook ?? []).length + i + 1}`, 'needs-look'));
    });

  for (const i of issues) {
    i.summary = plainSummary(i);
    const note =
      options.triage?.runId === run.runId
        ? options.triage.notes.find((n) => n.ref === i.ref)
        : undefined;
    if (note && options.triage) i.triage = { ...note, by: options.triage.by };
  }
  return {
    status: run.status,
    mode: run.options.mode,
    runId: run.runId,
    scripts: run.shifts.length,
    passed: run.shifts.filter((s) => s.status === 'passed').length,
    issues,
  };
}

function triageLines(i: AgentIssue): string[] {
  const t = i.triage;
  if (!t) return [];
  const out = [`  triage (advisory, ${t.by}): ${t.explanation}`];
  if (t.likelyCause) out.push(`    likely cause: ${t.likelyCause}`);
  if (t.severityAdjustment !== 0 && t.adjustedSeverity)
    out.push(
      `    severity: ${i.severity} → ${t.adjustedSeverity} suggested (${t.reason ?? 'no reason'})`,
    );
  if (t.duplicateOf) out.push(`    same bug as ${t.duplicateOf}`);
  return out;
}

/** The agent report as compact text: a header line, then a few lines per issue. */
export function formatAgentReport(r: AgentReport): string {
  const findings = r.issues.filter((i) => i.kind === 'finding');
  const looks = r.issues.filter((i) => i.kind === 'needs-look');
  const lines = [
    `${r.status === 'passed' ? '✓' : '✗'} ${r.passed}/${r.scripts} Scripts passed · ${findings.length} Finding(s) · ${looks.length} need a look · ${r.mode}${r.mode === 'draft' ? ' (unapproved files may have run)' : ''} · run ${r.runId}`,
  ];
  for (const i of r.issues) {
    if (i.invariant) {
      const v = i.invariant;
      lines.push(
        `${i.ref} ${i.kind === 'finding' ? `[${i.severity}] Finding` : 'Needs a look'}: invariant "${v.id}" broken at ${v.checkpoint} (${i.day ? `multi-user Day ${i.day}` : `Run ${v.world}`})`,
      );
      lines.push(`  rule: ${v.says} (${v.source ?? v.state})`);
      lines.push(`  what: ${i.what}`);
      if (v.firstBroken) lines.push(`  first broke after: ${v.firstBroken}`);
      else if (v.before?.length) lines.push(`  just before: ${v.before.join(' · ')}`);
      if (i.likely.length) lines.push(`  look at: ${i.likely.join('; ')}`);
      lines.push(`  repro: ${i.repro}`);
      if (i.evidence) lines.push(`  evidence: ${i.evidence}`);
      lines.push(...triageLines(i));
      lines.push(
        i.kind === 'finding'
          ? '  next: Roles acting at the same time broke this rule (every Shift may have passed). Fix the app so the rule holds under this interleaving; never weaken the rule.'
          : `  next: this rule cites no source and no human confirmed it. Do not change the app for it; tell the user (${PRODUCT.bin} confirm invariant:${v.id}).`,
      );
      continue;
    }
    lines.push(
      `${i.ref} ${i.kind === 'finding' ? (i.drift ? 'UI changed' : `[${i.severity}] Finding`) : 'Needs a look'}: ${i.shift} step "${i.step}"${i.day ? ` (Day ${i.day} · ${i.dayStep})` : ''}`,
    );
    lines.push(`  what: ${i.what}`);
    if (i.expectation)
      lines.push(
        `  expected: ${JSON.stringify(i.expected ?? '')} because "${i.expectation.says}" (${i.expectation.source ?? i.expectation.state})`,
      );
    if (i.actual !== undefined) lines.push(`  actual: ${JSON.stringify(i.actual)}`);
    if (i.after) lines.push(`  after: ${i.after}`);
    if (i.likely.length) lines.push(`  look at: ${i.likely.join('; ')}`);
    lines.push(`  repro: ${i.repro}`);
    if (i.evidence) lines.push(`  evidence: ${i.evidence}`);
    lines.push(...triageLines(i));
    if (i.drift)
      lines.push(
        `  next: if the element was renamed or moved, heal the Script: heal_script { script: ${i.script}, step: ${i.step} }. If it is really gone, the app broke: fix the app.`,
      );
    if (i.kind === 'needs-look')
      lines.push(
        `  next: if the app is right, fix the Day's expected value; if the Day is right, ask the user to confirm it (${PRODUCT.bin} confirm ${i.day} ${i.expectation?.id}). Do not change the app for it.`,
      );
  }
  if (findings.some((f) => !f.drift))
    lines.push(
      'Fix the app for each Finding (the expected values cite their source), then run again. Do not edit the expected value to make a check pass.',
    );
  return lines.join('\n');
}
