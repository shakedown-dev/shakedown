import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  defineTool,
  fail,
  loadProject,
  ok,
  redactSecretPatterns,
  SEVERITIES,
  type Severity,
  type ToolContext,
} from '@shakedown-dev/core';
import {
  type AgentIssue,
  type BisectRecord,
  type RunResult,
  readRun,
  readTriage,
  type TriageNote,
  toAgentReport,
  writeBisect,
  writeTriage,
} from '@shakedown-dev/report';
import { bisectInvariants, RunSetupError, warmDriver } from '@shakedown-dev/runner';
import { Id } from '@shakedown-dev/spec';
import { z } from 'zod';
import { TRIAGE_BRIEF } from './brief.js';

async function latestRun(ctx: ToolContext): Promise<{ dir: string; run: RunResult } | undefined> {
  const base = join(ctx.stateDir, 'runs');
  const ids = (await readdir(base).catch(() => [] as string[])).sort().reverse();
  for (const id of ids) {
    try {
      return { dir: join(base, id), run: await readRun(join(base, id)) };
    } catch {
      // an unfinished Run folder: try the previous one
    }
  }
  return undefined;
}

/** Lines of a log that look like trouble, at most `max`, each cut short. */
async function trouble(path: string, max = 5): Promise<string[]> {
  const text = await readFile(path, 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter((l) => /error|warn|exception|\b[45]\d\d\b/i.test(l))
    .slice(0, max)
    .map((l) => redactSecretPatterns(l.slice(0, 200)));
}

async function excerpts(issue: AgentIssue, run: RunResult, dir: string): Promise<string[]> {
  const out: string[] = [];
  if (issue.invariant) {
    const check = (run.invariants ?? []).find(
      (c) =>
        c.id === issue.invariant?.id &&
        c.checkpoint === issue.invariant.checkpoint &&
        c.world === issue.invariant.world,
    );
    if (check?.evidence) {
      const probe = await readFile(join(dir, check.evidence), 'utf8').catch(() => '');
      if (probe)
        out.push(`probe answer: ${redactSecretPatterns(probe.replace(/\s+/g, ' ').slice(0, 500))}`);
    }
    return out;
  }
  const step = run.shifts.find((s) => s.id === issue.shift)?.steps.find((s) => s.id === issue.step);
  for (const [kind, file] of [
    ['console', step?.evidence.console],
    ['network', step?.evidence.network],
  ] as const) {
    if (!file) continue;
    for (const l of await trouble(join(dir, file))) out.push(`${kind}: ${l}`);
  }
  return out;
}

export const triageContextTool = defineTool({
  name: 'triage_context',
  title: 'Triage context for the latest Run',
  description:
    'Every Finding and "Needs a look" item of the latest Run: plain summary, rule-based severity, evidence excerpts (console and network trouble, probe answers), the steps just before a broken rule, and where to look. Read-only.',
  phase: 'report',
  readOnly: true,
  input: z.strictObject({}),
  async run(_input, ctx) {
    const last = await latestRun(ctx);
    if (!last) return fail('No Runs yet: run the Scripts first (run_scripts or run_affected).');
    const project = await loadProject(ctx.specDir);
    const report = toAgentReport(last.run, { project, runDir: last.dir, cwd: ctx.repoRoot });
    if (!report.issues.length)
      return ok(`Run ${last.run.runId} has nothing to triage: no Findings, nothing needs a look.`);
    const lines = [
      `Run ${last.run.runId} · ${last.run.status} · ${report.issues.length} issue(s) · brief ${TRIAGE_BRIEF.id}@${TRIAGE_BRIEF.version}`,
    ];
    for (const i of report.issues) {
      lines.push('');
      lines.push(
        `${i.ref} ${i.kind === 'finding' ? `[${i.severity}]` : '[needs a look]'}${i.drift ? ' UI changed' : ''}`,
      );
      lines.push(`  summary: ${i.summary}`);
      if (i.expectation)
        lines.push(
          `  expectation: ${i.expectation.says} (${i.expectation.source ?? i.expectation.state})`,
        );
      if (i.invariant) {
        lines.push(`  rule: ${i.invariant.says} (${i.invariant.source ?? i.invariant.state})`);
        if (i.invariant.firstBroken) lines.push(`  first broke after: ${i.invariant.firstBroken}`);
        else if (i.invariant.before?.length) {
          lines.push(`  just before: ${i.invariant.before.join(' · ')}`);
          if (i.day) lines.push(`  exact step: bisect_invariant { day: ${i.day} }`);
        }
      }
      if (i.after) lines.push(`  after: ${i.after}`);
      if (i.likely.length) lines.push(`  look at: ${i.likely.join('; ')}`);
      for (const e of await excerpts(i, last.run, last.dir)) lines.push(`  ${e}`);
    }
    lines.push(
      '',
      'Submit one note per issue with submit_triage. Notes are advisory: they never change pass/fail.',
    );
    return ok(lines.join('\n'));
  },
});

const describeRecord = (r: BisectRecord) =>
  r.firstBrokenTick === undefined
    ? `${r.invariant}: held after every one of ${r.probes} ticks`
    : `${r.invariant}: held through tick ${r.lastPassedTick}, broken after tick ${r.firstBrokenTick}${
        r.step ? `: ${r.step.shift} ${r.step.action} (step ${r.step.stepId})` : ''
      }${r.violations?.length ? `; ${r.violations.map((v) => `row ${v.index}: ${v.field} = ${JSON.stringify(v.actual)}, expected ${v.expected}`).join('; ')}` : ''}`;

export const bisectInvariantTool = defineTool({
  name: 'bisect_invariant',
  title: 'Find the step that broke a business rule',
  description:
    'Replays a multi-user Day on the shift clock with a read-only probe after every step, and returns the first step after which each rule (invariant) was broken. Exact, because the interleaving is scheduled. Cached by the app state and spec files.',
  phase: 'report',
  input: z.strictObject({
    day: Id,
    invariants: z.array(Id).optional(),
    fresh: z.boolean().default(false).describe('ignore a cached result and replay'),
  }),
  async run(input, ctx) {
    try {
      const b = await bisectInvariants({
        projectDir: ctx.specDir,
        day: input.day,
        ...(input.invariants ? { invariants: input.invariants } : {}),
        fresh: input.fresh,
        mode: 'draft',
        outDir: join(ctx.stateDir, 'runs-bisect'),
        cacheDir: join(ctx.stateDir, 'bisect'),
        driver: await warmDriver(ctx),
      });
      // Keep it with the latest Run of that Day, so reports and triage show it.
      const last = await latestRun(ctx);
      if (last?.run.worlds?.some((w) => w.day === input.day) && b.records.length)
        await writeBisect(last.dir, b.records);
      return ok(
        [
          `Bisect ${input.day}${b.cached ? ' (cached)' : ''}:`,
          ...b.records.map((r) => `  ${describeRecord(r)}`),
        ].join('\n'),
      );
    } catch (e) {
      if (e instanceof RunSetupError) return fail(e.message);
      return fail((e as Error).message);
    }
  },
});

const Note = z.strictObject({
  ref: z.string().regex(/^[FL]\d+$/, 'an issue ref like F1 or L2'),
  explanation: z.string().min(1).max(1200),
  likelyCause: z.string().min(1).max(600).optional(),
  severityAdjustment: z.union([z.literal(-1), z.literal(0), z.literal(1)]).default(0),
  reason: z.string().min(1).max(400).optional(),
  duplicateOf: z
    .string()
    .regex(/^[FL]\d+$/)
    .optional(),
});

/** One level up (+1, more severe) or down on the rubric, clamped at the ends. */
export function adjustSeverity(base: Severity, by: -1 | 0 | 1): Severity {
  const i = SEVERITIES.indexOf(base);
  const j = Math.min(SEVERITIES.length - 1, Math.max(0, i - by));
  return SEVERITIES[j] as Severity;
}

export const submitTriageTool = defineTool({
  name: 'submit_triage',
  title: 'Submit triage notes',
  description:
    'Saves advisory notes on the latest Run (explanation, likely cause, a severity adjustment of at most one level with a reason, duplicates). Never changes pass/fail, run.json or JUnit.',
  phase: 'report',
  input: z.strictObject({ notes: z.array(Note).min(1).max(100) }),
  async run(input, ctx) {
    const last = await latestRun(ctx);
    if (!last) return fail('No Runs yet.');
    const report = toAgentReport(last.run);
    const byRef = new Map(report.issues.map((i) => [i.ref, i]));
    const problems: string[] = [];
    const notes: TriageNote[] = [];
    for (const n of input.notes) {
      const issue = byRef.get(n.ref);
      if (!issue) {
        problems.push(`${n.ref}: no such issue in run ${last.run.runId}`);
        continue;
      }
      if (n.duplicateOf && (!byRef.has(n.duplicateOf) || n.duplicateOf === n.ref))
        problems.push(`${n.ref}: duplicateOf "${n.duplicateOf}" is not another issue of this Run`);
      if (n.severityAdjustment !== 0 && !n.reason)
        problems.push(`${n.ref}: a severity adjustment needs a reason`);
      if (n.severityAdjustment !== 0 && !issue.severity)
        problems.push(`${n.ref}: "Needs a look" items have no severity to adjust`);
      notes.push({
        ...n,
        ...(issue.severity
          ? { adjustedSeverity: adjustSeverity(issue.severity as Severity, n.severityAdjustment) }
          : {}),
      });
    }
    if (problems.length)
      return fail(`Fix these and submit again:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    const previous = await readTriage(last.dir);
    const merged = new Map((previous?.notes ?? []).map((n) => [n.ref, n]));
    for (const n of notes) merged.set(n.ref, n);
    await writeTriage(last.dir, {
      runId: last.run.runId,
      by: ctx.service<'agent' | 'built-in'>('host', () => 'agent'),
      briefVersion: TRIAGE_BRIEF.version,
      at: new Date().toISOString(),
      notes: [...merged.values()].sort((a, b) =>
        a.ref.localeCompare(b.ref, 'en', { numeric: true }),
      ),
    });
    const changed = notes.filter((n) => n.severityAdjustment !== 0).length;
    return ok(
      `Saved ${notes.length} note(s) on run ${last.run.runId}${changed ? ` (${changed} severity adjustment(s), advisory)` : ''}. The Run's result is unchanged: ${last.run.status}.`,
    );
  },
});

export const TRIAGE_TOOLS = [triageContextTool, bisectInvariantTool, submitTriageTool];
