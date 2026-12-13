import type { AgentIssue } from './agent.js';
import type { InvariantCheckRecord, RunResult } from './types.js';

/**
 * A Finding as people read it (D63): one broken business rule in one Day is one Finding, however
 * many checkpoints caught it (each check stays listed inside it). Other issues stay one each.
 * Presentation only: run.json, the agent report and the PR comment keep every issue as it is.
 */
export interface IssueGroup {
  /** F1, F2, ... for Findings; L1, L2, ... for "Needs a look". */
  ref: string;
  kind: 'finding' | 'needs-look';
  /** The issues inside, in report order; the first one leads. */
  issues: AgentIssue[];
  /** For a business rule: its checks in this Day, in order. */
  checks: InvariantCheckRecord[];
  /** The Day (world) it happened in. */
  world?: string;
}

export function groupIssues(issues: AgentIssue[], run: RunResult): IssueGroup[] {
  const groups: IssueGroup[] = [];
  const byRule = new Map<string, IssueGroup>();
  let f = 0;
  let l = 0;
  for (const i of issues) {
    const key = i.invariant ? `${i.kind}:${i.invariant.id}@${i.invariant.world}` : undefined;
    const existing = key ? byRule.get(key) : undefined;
    if (existing) {
      existing.issues.push(i);
      continue;
    }
    const g: IssueGroup = {
      ref: i.kind === 'finding' ? `F${++f}` : `L${++l}`,
      kind: i.kind,
      issues: [i],
      checks: [],
      ...(i.invariant
        ? { world: worldDay(run, i.invariant.world) }
        : i.day
          ? { world: i.day }
          : {}),
    };
    if (key) byRule.set(key, g);
    groups.push(g);
  }
  for (const g of groups) {
    const inv = g.issues[0]?.invariant;
    if (!inv) continue;
    g.checks = (run.invariants ?? []).filter((c) => c.id === inv.id && c.world === inv.world);
  }
  return groups;
}

/** The first and last tick in a Day (a world). */
export function worldTicks(run: RunResult, world: string): { min: number; max: number } {
  const ids = new Set(run.worlds?.find((w) => w.id === world)?.shifts ?? []);
  const shifts = ids.size
    ? run.shifts.filter((s) => ids.has(s.id))
    : run.shifts.filter((s) => s.day === world);
  const ticks = shifts
    .flatMap((s) => s.steps.map((x) => x.tick))
    .filter((t): t is number => t !== undefined);
  return ticks.length
    ? { min: Math.min(0, ...ticks), max: Math.max(...ticks) }
    : { min: 0, max: 0 };
}

/** A check's tick; a check at "end" carries none, so it is the Day's last tick. */
export const checkTick = (run: RunResult, c: InvariantCheckRecord) =>
  c.tick ?? worldTicks(run, c.world).max;

/** What a broken check saw, in a few words: "likeCount 1, expected eq countedLikes (0)". */
export function sawVsExpected(c: InvariantCheckRecord): string {
  const v = c.violations[0];
  if (!v) return c.error ?? c.status;
  return `${v.field} ${JSON.stringify(v.actual)}, expected ${v.expected}${c.violations.length > 1 ? ` (+${c.violations.length - 1} more)` : ''}`;
}

/**
 * The Day a world belongs to: a multi-user Day's world carries it; a one-Script world takes its
 * Shift's Day; a world with neither is named after itself.
 */
export function worldDay(run: RunResult, world: string): string {
  const w = run.worlds?.find((x) => x.id === world);
  if (!w) return run.shifts.find((s) => s.id === world)?.day ?? world;
  return w.day ?? run.shifts.find((s) => w.shifts.includes(s.id))?.day ?? w.id;
}

/** The Days of a Run in the order they ran. */
export function runDays(run: RunResult): string[] {
  const seen: string[] = [];
  for (const w of run.worlds ?? []) {
    const d = worldDay(run, w.id);
    if (!seen.includes(d)) seen.push(d);
  }
  for (const s of run.shifts) if (s.day && !seen.includes(s.day)) seen.push(s.day);
  return seen;
}

/** The Shifts of one Day in a Run, across its worlds. */
export function dayShifts(run: RunResult, day: string) {
  const worlds = run.worlds ?? [];
  const inAWorld = new Set(worlds.flatMap((w) => w.shifts));
  const ids = new Set(worlds.filter((w) => worldDay(run, w.id) === day).flatMap((w) => w.shifts));
  return run.shifts.filter((s) => ids.has(s.id) || (!inAWorld.has(s.id) && s.day === day));
}

/** Business-rule checks that ran in one Day. */
export const dayChecks = (run: RunResult, day: string) =>
  (run.invariants ?? []).filter((c) => worldDay(run, c.world) === day);

/**
 * `run --json` (D64): one object with the result, the Findings as people read them, and where
 * the output is. Everything in it is already in run.json; this is the short form.
 */
export function runJson(run: RunResult, issues: AgentIssue[], runDir: string, exitCode: number) {
  const groups = groupIssues(issues, run);
  return {
    status: run.status,
    exitCode,
    mode: run.options.mode,
    runId: run.runId,
    runDir,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    days: runDays(run).map((d) => {
      const shifts = dayShifts(run, d);
      const broke = dayChecks(run, d).filter((c) => c.status === 'failed' || c.status === 'error');
      return {
        id: d,
        status: broke.length || shifts.some((s) => s.status !== 'passed') ? 'failed' : 'passed',
        shifts: shifts.length,
      };
    }),
    findings: groups.filter((g) => g.kind === 'finding').map((g) => findingJson(g, run)),
    needsLook: groups.filter((g) => g.kind === 'needs-look').map((g) => findingJson(g, run)),
  };
}

function findingJson(g: IssueGroup, run: RunResult) {
  const i = g.issues[0] as AgentIssue;
  return {
    ref: g.ref,
    ...(i.severity ? { severity: i.severity } : {}),
    ...(i.drift ? { uiChanged: true } : {}),
    ...(g.world ? { day: g.world } : {}),
    ...(i.invariant
      ? { rule: i.invariant.id, says: i.invariant.says }
      : { shift: i.shift, step: i.step }),
    ...(g.checks.length
      ? {
          checks: g.checks.map((c) => ({
            checkpoint: c.checkpoint,
            tick: checkTick(run, c),
            status: c.status,
            ...(c.status === 'passed' ? {} : { saw: sawVsExpected(c) }),
          })),
        }
      : {}),
    summaries: g.issues.map((x) => x.summary),
    ...(i.invariant?.firstBroken ? { firstBrokeAfter: i.invariant.firstBroken } : {}),
    repro: i.repro,
  };
}
