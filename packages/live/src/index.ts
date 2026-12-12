import type { RunEventSource } from '@shakedown-dev/core';

/**
 * The live view's model (D53): what a watcher sees of a Run, built only from the Runner's
 * read-only events. It takes a RunEventSource, which cannot emit, and nothing else, so watching
 * can never change timing or results. The same Run gives the same result with and without it
 * (tested in test/same-result.test.ts).
 */

export interface LivePanel {
  /** "<role>/<script>" */
  shift: string;
  role: string;
  script: string;
  status: 'running' | 'waiting' | 'passed' | 'failed' | 'stopped';
  /** The step running now, or the last one. */
  step?: string;
  steps: number;
  /** The sync point this Shift waits for. */
  waitingFor?: string;
  /** Latest live frame (a data URL), when the watcher asked for frames. */
  frame?: string;
}

/** A crowd Role (D52) as one summary: how many members, how fast, how many errors. */
export interface LiveCrowd {
  role: string;
  script: string;
  members: number;
  finished: number;
  passed: number;
  failed: number;
  waiting: number;
  actions: number;
  errors: number;
  /** Actions per second over the last few seconds. */
  perSecond: number;
}

export interface LiveTimelineEntry {
  tick?: number;
  /** Milliseconds since the Run started. */
  at: number;
  kind: 'sync' | 'invariant' | 'finding' | 'world';
  shift?: string;
  label: string;
  status?: string;
}

export interface LiveInvariant {
  id: string;
  checkpoint: string;
  world: string;
  status: 'passed' | 'failed' | 'needs-look' | 'error';
  state: 'cited' | 'confirmed' | 'unconfirmed';
  message?: string;
}

export interface LiveState {
  runId?: string;
  status: 'idle' | 'running' | 'passed' | 'failed';
  world?: { id: string; day?: string; shifts: number };
  panels: LivePanel[];
  crowds: LiveCrowd[];
  /** Sync points, invariant checks and Findings, in order. */
  timeline: LiveTimelineEntry[];
  invariants: LiveInvariant[];
  findings: Array<{ id: string; title: string; severity: string; kind: string }>;
  needsLook: Array<{ shift: string; step: string; message: string }>;
  /** The shift clock's latest tick. */
  tick: number;
}

const empty = (): LiveState => ({
  status: 'idle',
  panels: [],
  crowds: [],
  timeline: [],
  invariants: [],
  findings: [],
  needsLook: [],
  tick: 0,
});

/** "follower#07/like-wave-follower" -> { role: follower, member: 7, script } */
function parseShift(id: string): { role: string; member?: number; script: string } {
  const [left = '', script = ''] = id.split('/');
  const hash = left.indexOf('#');
  return hash < 0
    ? { role: left, script }
    : { role: left.slice(0, hash), member: Number(left.slice(hash + 1)), script };
}

export interface LiveSession {
  /** A copy of the current state. */
  state(): LiveState;
  /** Called after every change (not for frames alone when `frames` is false). */
  onChange(listener: (state: LiveState) => void): () => void;
  close(): Promise<void>;
}

export interface LiveOptions {
  /** Keep the latest frame per panel (default true). */
  frames?: boolean;
  /** For tests: the clock. */
  now?: () => number;
}

const MAX_TIMELINE = 500;

/** Builds the live model from a read-only event source. */
export function attachLive(source: RunEventSource, options: LiveOptions = {}): LiveSession {
  const now = options.now ?? (() => Date.now());
  let s = empty();
  let started = now();
  const listeners = new Set<(state: LiveState) => void>();
  const actionTimes = new Map<string, number[]>();
  const changed = () => {
    for (const l of listeners) l(structuredClone(s));
  };
  const at = () => now() - started;
  const panel = (shift: string) => s.panels.find((p) => p.shift === shift);
  const crowd = (role: string, script: string) => {
    let c = s.crowds.find((x) => x.role === role && x.script === script);
    if (!c) {
      c = {
        role,
        script,
        members: 0,
        finished: 0,
        passed: 0,
        failed: 0,
        waiting: 0,
        actions: 0,
        errors: 0,
        perSecond: 0,
      };
      s.crowds.push(c);
    }
    return c;
  };
  const crowdWaiting = new Map<string, Set<string>>();
  const timeline = (e: LiveTimelineEntry) => {
    s.timeline.push(e);
    if (s.timeline.length > MAX_TIMELINE) s.timeline.splice(0, s.timeline.length - MAX_TIMELINE);
  };

  const offs = [
    source.on('run:start', (e) => {
      s = empty();
      started = now();
      s.runId = e.runId;
      s.status = 'running';
      actionTimes.clear();
      crowdWaiting.clear();
      changed();
    }),
    source.on('world:start', (e) => {
      s.world = { id: e.world, ...(e.day ? { day: e.day } : {}), shifts: e.shifts.length };
      s.panels = [];
      s.crowds = [];
      crowdWaiting.clear();
      for (const id of e.shifts) {
        const p = parseShift(id);
        if (p.member !== undefined) crowd(p.role, p.script).members++;
        else
          s.panels.push({ shift: id, role: p.role, script: p.script, status: 'running', steps: 0 });
      }
      timeline({
        at: at(),
        kind: 'world',
        label: `${e.day ? 'multi-user Day' : 'Run'} ${e.world}: ${e.shifts.length} Shifts`,
      });
      changed();
    }),
    source.on('step:start', (e) => {
      const p = parseShift(e.shift);
      if (e.tick !== undefined) s.tick = Math.max(s.tick, e.tick);
      if (p.member !== undefined) return;
      const x = panel(e.shift);
      if (x) {
        x.status = 'running';
        x.step = e.stepId;
        delete x.waitingFor;
      }
      changed();
    }),
    source.on('step:result', (e) => {
      const p = parseShift(e.shift);
      if (e.tick !== undefined) s.tick = Math.max(s.tick, e.tick);
      if (p.member !== undefined) {
        const c = crowd(p.role, p.script);
        crowdWaiting.get(`${p.role}/${p.script}`)?.delete(e.shift);
        c.waiting = crowdWaiting.get(`${p.role}/${p.script}`)?.size ?? 0;
        if (e.status !== 'skipped') c.actions++;
        if (e.status === 'failed' || e.status === 'stopped') c.errors++;
        const times = actionTimes.get(`${p.role}/${p.script}`) ?? [];
        times.push(now());
        while (times.length && (times[0] as number) < now() - 3000) times.shift();
        actionTimes.set(`${p.role}/${p.script}`, times);
        c.perSecond = Math.round((times.length / 3) * 10) / 10;
      } else {
        const x = panel(e.shift);
        if (x) {
          x.steps++;
          x.step = e.stepId;
          delete x.waitingFor;
        }
      }
      changed();
    }),
    source.on('wait', (e) => {
      const p = parseShift(e.shift);
      if (p.member !== undefined) {
        const key = `${p.role}/${p.script}`;
        const set = crowdWaiting.get(key) ?? new Set<string>();
        set.add(e.shift);
        crowdWaiting.set(key, set);
        crowd(p.role, p.script).waiting = set.size;
      } else {
        const x = panel(e.shift);
        if (x) {
          x.status = 'waiting';
          x.waitingFor = e.signal;
        }
      }
      changed();
    }),
    source.on('sync', (e) => {
      // A crowd reaches the same sync point once per member: show the first one only.
      if (!s.timeline.some((t) => t.kind === 'sync' && t.label === e.signal))
        timeline({ tick: e.tick, at: at(), kind: 'sync', shift: e.shift, label: e.signal });
      changed();
    }),
    source.on('shift:end', (e) => {
      const p = parseShift(e.shift);
      if (p.member !== undefined) {
        const c = crowd(p.role, p.script);
        c.finished++;
        if (e.status === 'passed') c.passed++;
        else c.failed++;
      } else {
        const x = panel(e.shift);
        if (x) {
          x.status = e.status;
          delete x.waitingFor;
        }
      }
      changed();
    }),
    source.on('invariant', (e) => {
      const entry: LiveInvariant = {
        id: e.id,
        checkpoint: e.checkpoint,
        world: e.world,
        status: e.status,
        state: e.state,
        ...(e.message ? { message: e.message } : {}),
      };
      s.invariants.push(entry);
      timeline({
        tick: s.tick,
        at: at(),
        kind: 'invariant',
        label: `${e.id} @ ${e.checkpoint}`,
        status: e.status,
      });
      changed();
    }),
    source.on('finding', (e) => {
      s.findings.push({
        id: e.finding.id,
        title: e.finding.title,
        severity: e.finding.severity,
        kind: e.finding.kind,
      });
      timeline({
        tick: s.tick,
        at: at(),
        kind: 'finding',
        ...(e.finding.shift ? { shift: e.finding.shift } : {}),
        label: e.finding.title,
        status: e.finding.severity,
      });
      changed();
    }),
    source.on('step:result', (e) => {
      if (e.status === 'needs-look')
        s.needsLook.push({ shift: e.shift, step: e.stepId, message: e.error ?? 'check failed' });
    }),
    source.on('run:end', (e) => {
      s.status = e.status;
      for (const p of s.panels)
        if (p.status === 'running' || p.status === 'waiting') p.status = 'stopped';
      changed();
    }),
    source.on('frame', (e) => {
      if (options.frames === false) return;
      const x = panel(e.shift);
      if (x) x.frame = e.image;
    }),
  ];

  return {
    state: () => structuredClone(s),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async close() {
      for (const off of offs) off();
      listeners.clear();
    },
  };
}
