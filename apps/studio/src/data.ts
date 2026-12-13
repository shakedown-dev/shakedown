import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { LoadedProject } from '@shakedown-dev/core';
import {
  type AgentIssue,
  type InvariantCheckRecord,
  type RunResult,
  readRun,
  type ShiftResult,
} from '@shakedown-dev/report';

/**
 * What Studio's pages read (D63): the Runs on disk, Findings grouped per broken rule, and the
 * shift clock's lanes. Presentation only: nothing here changes a result or what was reported.
 */

export interface RunRef {
  id: string;
  dir: string;
}

/** Every Run folder, newest first (Run ids start with their start time). */
export async function listRunIds(runsDir: string): Promise<RunRef[]> {
  const ids = (await readdir(runsDir).catch(() => [] as string[])).sort().reverse();
  return ids.map((id) => ({ id, dir: join(runsDir, id) }));
}

export async function loadRun(runsDir: string, id: string): Promise<RunResult | undefined> {
  if (!/^[\w.-]+$/.test(id)) return undefined;
  return readRun(join(runsDir, id)).catch(() => undefined);
}

/** Every readable Run, newest first. */
export async function loadRuns(runsDir: string): Promise<RunResult[]> {
  const out: RunResult[] = [];
  for (const r of await listRunIds(runsDir)) {
    const run = await readRun(r.dir).catch(() => undefined);
    if (run) out.push(run);
  }
  return out;
}

/** The short id people read and type: the hash after the timestamp. */
export const shortId = (runId: string) => runId.split('-').pop() ?? runId;

export const durationMs = (run: RunResult) =>
  Math.max(0, Date.parse(run.finishedAt) - Date.parse(run.startedAt));

/** The Role of a Shift id ("follower#27/like-wave-follower" → "follower"). */
export const roleKey = (shift: string) => (shift.split('/')[0] ?? shift).replace(/#\d+$/, '');

/** The Days a Run touched, in the order they ran. */
export function runDays(run: RunResult): string[] {
  const seen: string[] = [];
  for (const w of run.worlds ?? []) if (!seen.includes(w.day ?? w.id)) seen.push(w.day ?? w.id);
  for (const s of run.shifts) if (s.day && !seen.includes(s.day)) seen.push(s.day);
  return seen;
}

/**
 * A Finding as people read it: one broken business rule in one Day is one Finding, however many
 * checkpoints caught it (each check stays listed inside it). Other issues stay one each. The
 * agent report and run.json are unchanged; this is how Studio and the terminal show them.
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
      ...(i.invariant ? { world: i.invariant.world } : i.day ? { world: i.day } : {}),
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

/** The last tick in a Day, for checks at "end" that carry no tick of their own. */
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

export const checkTick = (run: RunResult, c: InvariantCheckRecord) =>
  c.tick ?? worldTicks(run, c.world).max;

// ---------- the shift clock ----------

export type SegKind = 'act' | 'wait' | 'fail';
export interface Segment {
  from: number;
  to: number;
  kind: SegKind;
  label: string;
  /** The steps inside, for the tooltip. */
  steps: string[];
}
export interface Lane {
  role: string;
  /** The Role's name from its file ("Page admin"), else its id. */
  name: string;
  /** "Ali, 9 steps" or "50 in a crowd". */
  sub: string;
  members: number;
  shifts: string[];
  segments: Segment[];
}
export interface Mark {
  tick: number;
  kind: 'sync' | 'fail';
  label: string;
}
export interface Clock {
  world: string;
  min: number;
  max: number;
  lanes: Lane[];
  marks: Mark[];
}

function shiftSegments(shift: ShiftResult): Segment[] {
  const out: Segment[] = [];
  let prev: number | undefined;
  for (const s of shift.steps) {
    if (s.tick === undefined || s.status === 'skipped') continue;
    const from = prev ?? Math.max(0, s.tick - 1);
    const kind: SegKind =
      s.status === 'failed' || s.status === 'stopped'
        ? 'fail'
        : s.action === 'waitFor'
          ? 'wait'
          : 'act';
    const label = s.dayStep ?? s.id;
    const last = out[out.length - 1];
    if (last && last.kind === kind && (kind === 'wait' || last.label === label)) {
      last.to = s.tick;
      last.steps.push(s.id);
    } else out.push({ from, to: Math.max(s.tick, from + 1), kind, label, steps: [s.id] });
    prev = s.tick;
  }
  return out;
}

/** Merges the members of a crowd into one lane: one span per Day step, failures kept apart. */
function crowdSegments(shifts: ShiftResult[]): Segment[] {
  const spans = new Map<string, Segment>();
  const fails: Segment[] = [];
  for (const sh of shifts)
    for (const seg of shiftSegments(sh)) {
      if (seg.kind === 'fail') {
        fails.push(seg);
        continue;
      }
      if (seg.kind === 'wait') continue;
      const s = spans.get(seg.label);
      if (s) {
        s.from = Math.min(s.from, seg.from);
        s.to = Math.max(s.to, seg.to);
      } else spans.set(seg.label, { ...seg, steps: [...seg.steps] });
    }
  return [...spans.values(), ...fails].sort((a, b) => a.from - b.from);
}

/** The lanes of one Day in a Run: one per Role, a crowd as one lane. */
export function clock(run: RunResult, world: string, project?: LoadedProject): Clock {
  const ids = run.worlds?.find((w) => w.id === world)?.shifts;
  const shifts = ids
    ? run.shifts.filter((s) => ids.includes(s.id))
    : run.shifts.filter((s) => s.day === world);
  const byRole = new Map<string, ShiftResult[]>();
  for (const s of shifts) {
    const k = roleKey(s.id);
    byRole.set(k, [...(byRole.get(k) ?? []), s]);
  }
  const lanes: Lane[] = [...byRole].map(([role, list]) => {
    const steps = list[0]?.steps.length ?? 0;
    const name = project?.roles.get(role)?.name;
    return {
      role,
      name: name ?? role,
      sub: list.length > 1 ? `${list.length} in a crowd` : `${steps} step${steps === 1 ? '' : 's'}`,
      members: list.length,
      shifts: list.map((s) => s.id),
      segments: list.length > 1 ? crowdSegments(list) : shiftSegments(list[0] as ShiftResult),
    };
  });
  const { min, max } = worldTicks(run, world);
  const marks: Mark[] = [];
  for (const s of shifts) {
    const script = project?.scripts.get(s.script)?.script;
    for (const st of s.steps) {
      if (st.action !== 'signal' || st.tick === undefined) continue;
      const def = script?.steps.find((x) => x.id === st.id) as { name?: string } | undefined;
      const label = def?.name ?? st.id;
      // A sync point is reached once: the earliest Shift to signal it.
      const m = marks.find((x) => x.kind === 'sync' && x.label === label);
      if (m) m.tick = Math.min(m.tick, st.tick);
      else marks.push({ tick: st.tick, kind: 'sync', label });
    }
  }
  for (const c of run.invariants ?? []) {
    if (c.world !== world || (c.status !== 'failed' && c.status !== 'error')) continue;
    const t = c.tick ?? max;
    const label = `${c.id} at ${c.checkpoint}`;
    const m = marks.find((x) => x.kind === 'fail' && x.tick === t);
    if (m) m.label += `; ${label}`;
    else marks.push({ tick: t, kind: 'fail', label });
  }
  marks.sort((a, b) => a.tick - b.tick);
  return { world, min, max: Math.max(max, min + 1), lanes, marks };
}

/** Every step of a Day in tick order: the table twin of the shift clock. */
export function clockSteps(
  run: RunResult,
  world: string,
): Array<{ tick: number; shift: string; role: string; step: ShiftResult['steps'][number] }> {
  const ids = run.worlds?.find((w) => w.id === world)?.shifts;
  const shifts = ids
    ? run.shifts.filter((s) => ids.includes(s.id))
    : run.shifts.filter((s) => s.day === world);
  return shifts
    .flatMap((sh) =>
      sh.steps
        .filter((s) => s.tick !== undefined)
        .map((step) => ({ tick: step.tick as number, shift: sh.id, role: roleKey(sh.id), step })),
    )
    .sort((a, b) => a.tick - b.tick || a.shift.localeCompare(b.shift));
}

/** Days that ran with several Roles on one clock: the ones worth a timeline. */
export function multiWorlds(run: RunResult): string[] {
  return (run.worlds ?? []).filter((w) => new Set(w.shifts.map(roleKey)).size > 1).map((w) => w.id);
}
