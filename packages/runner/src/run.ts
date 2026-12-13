import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import {
  type Clock,
  CORE_VERSION,
  checkTarget,
  collectSecrets,
  detectChallenge,
  type Finding,
  HostRateLimiter,
  type LoadedProject,
  loadProject,
  type NeedsLook,
  RunEventBus,
  redact,
  removeOwned,
  ruleSeverity,
  userAgent,
  VerificationCache,
  type VerificationDeps,
} from '@shakedown-dev/core';
import {
  assertDriverAvailable,
  createDriver,
  type Driver,
  type DriverSession,
  DriverUnavailableError,
  type UiNode,
  type WebLaunch,
} from '@shakedown-dev/drivers';
import { checkInvariant, type ProbeDeps } from '@shakedown-dev/invariants';
import {
  type ApprovalChangesRecord,
  type BisectRecord,
  type InvariantCheckRecord,
  type RunOptionsRecord,
  type RunResult,
  type SelectionRecord,
  type ShiftResult,
  type StepEvidence,
  type StepResult,
  writeRunOutputs,
} from '@shakedown-dev/report';
import {
  type EvidencePolicy,
  effectiveRunConfig,
  expectationState,
  formatIssue,
  linksForStep,
  PRODUCT,
  type ProjectConfig,
  type RunMode,
  resolveRunMode,
  type ScreenshotPolicy,
  type Script,
  type ScriptStep,
  type Target,
} from '@shakedown-dev/spec';
import { ClipBuffer, type ClipFrame, posterPath, writeClip } from './clip/index.js';
import { RunSetupError } from './errors.js';
import { safeName, wantsScreenshot, wantsStepEvidence, wantsTrace } from './evidence.js';
import { interpolate } from './interpolate.js';
import { reviewGate, reviewGateMessage, selectedByDefault } from './review-gate.js';
import { executeStep, firstLine } from './steps.js';

export interface RunnerOptions {
  /** Folder with the Shakedown files (shakedown.yaml, roles/, scripts/, ...). */
  projectDir: string;
  /** Script ids to run. Default: every approved Script (every Script with allowUnapproved). */
  scripts?: string[];
  screenshots?: ScreenshotPolicy;
  evidence?: EvidencePolicy;
  /** Review-gate strictness. Default: ci when the CI environment variable is set, else draft. */
  mode?: RunMode;
  allowUnapproved?: boolean;
  /** Where Run folders go. Default: <cwd>/.shakedown/runs */
  outDir?: string;
  headless?: boolean;
  /** Overrides the Project baseUrl. The target check still applies. */
  baseUrl?: string;
  /** Subscribe through `events.source`; the Runner only emits. */
  events?: RunEventBus;
  /** For tests: stand-ins for network lookups used by host verification. */
  verificationDeps?: VerificationDeps;
  verificationCacheFile?: string;
  /** For tests: the clock used by the rate limiter. */
  clock?: Clock;
  /** For tests: launches the browser for the web driver. Default: Playwright Chromium. */
  launch?: WebLaunch;
  /**
   * Baseline UI trees for healing (D43): before each targeted step of a Shift that passes, the
   * screen's structured tree is saved under `<dir>/<script id>/`. `missing` writes them only
   * for Scripts that have none yet; `always` rewrites them (after a Script changes).
   */
  baselines?: { dir: string; write: 'missing' | 'always' | 'never' };
  /**
   * A driver that is already running (a warm browser), reused across Runs by long-lived callers
   * such as the MCP server. The Runner does not close it. Every Shift still gets a fresh,
   * isolated session (D45).
   */
  driver?: Driver;
  /** Review changes since the base ref (D47), worked out by the caller; recorded in run.json. */
  approvalChanges?: ApprovalChangesRecord;
  /** What ran and why, when the caller picked the Scripts by change-aware selection (D41). */
  selection?: SelectionRecord;
  /**
   * Live frames for a watcher (Studio's live view, D53): screencast where the driver can,
   * otherwise a small capture after each step. Off by default; never changes a result.
   */
  frames?: boolean;
  /**
   * Failure clips (D58): keep the last few seconds of each Shift's screen in memory and write a
   * GIF for Shifts that failed, or for every UI Shift of a world whose business rule broke.
   * Watching only; never changes a result.
   */
  clips?: boolean;
  /**
   * Demo pacing (D60): wait this many milliseconds after each step of the shift clock, so a
   * recording can follow it. Timing only: the order and every result stay the same.
   */
  pace?: number;
  /**
   * Bisect (D56): in multi-user worlds, probe these invariants (default: all) after every tick
   * and record the first tick after which each one is broken. Probes only read; slower Runs.
   */
  bisect?: { invariants?: string[] };
}

interface BisectState {
  probes: number;
  lastPassed: number;
  broken?: { tick: number; violations: BisectRecord['violations'] & {} };
}

interface Baseline {
  location: string;
  tree: UiNode;
}

async function readBaseline(path: string): Promise<Baseline | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Baseline;
  } catch {
    return undefined;
  }
}

function* nodes(n: UiNode): Generator<UiNode> {
  yield n;
  for (const c of n.children ?? []) yield* nodes(c);
}

/** The node a target pointed at in a saved tree. */
function findTarget(tree: UiNode, target: Target): UiNode | undefined {
  for (const n of nodes(tree)) {
    if (
      'testid' in target
        ? n.testid === target.testid
        : n.role === target.role && n.name === target.name
    )
      return n;
  }
  return undefined;
}

const norm = (s: string | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Is the old element still on screen under another identity? */
function hasLookalike(tree: UiNode, was: UiNode, target: Target): boolean {
  for (const n of nodes(tree)) {
    if ('testid' in target) {
      if (
        n.testid !== target.testid &&
        n.role === was.role &&
        was.name &&
        norm(n.name) === norm(was.name)
      )
        return true;
    } else if (
      (was.testid && n.testid === was.testid) ||
      (n.role === was.role && norm(n.name) === norm(was.name) && n.name !== was.name)
    ) {
      return true;
    }
  }
  return false;
}

/** Added to a missing-element Finding when no baseline tree exists for the step (D48). */
export const NO_BASELINE_NOTE = `no baseline: can't tell a renamed element from a missing one; rebuild baselines with \`${PRODUCT.bin} baselines rebuild --from <base ref>\``;

/** Where a Script's baseline trees live. */
export function baselineDir(dir: string, scriptId: string): string {
  return join(dir, safeName(scriptId));
}

/** File name of one step's baseline tree. */
export function baselineFile(index: number, stepId: string): string {
  return `${String(index + 1).padStart(2, '0')}-${safeName(stepId)}.json`;
}

interface PreparedShift {
  script: Script;
  file: string;
  data: Record<string, unknown>;
  /** A crowd member (D52): which one, of how many, and when it arrives (turns to wait). */
  member?: { n: number; count: number; arrival: number };
}

/** "<role>/<script>", or "<role>#07/<script>" for crowd member 7. */
export function shiftIdOf(shift: Pick<PreparedShift, 'script' | 'member'>): string {
  const m = shift.member;
  return m
    ? `${shift.script.role}#${String(m.n).padStart(String(m.count).length, '0')}/${shift.script.id}`
    : `${shift.script.role}/${shift.script.id}`;
}

/** Deterministic arrival turn for a crowd member: seeded, so every run gives the same crowd. */
function arrivalOf(seed: number, n: number, spread: number): number {
  let t = (seed * 2654435761 + n * 40503) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return Math.floor(r * (spread + 1));
}

const now = () => new Date().toISOString();
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

function runIdFor(shifts: PreparedShift[]): string {
  const stamp = now().replace(/[-:]/g, '').replace('.', '');
  const hash = createHash('sha256')
    .update(JSON.stringify(shifts.map((s) => [s.script.id, s.script.seed, s.script.steps])))
    .digest('hex')
    .slice(0, 8);
  return `${stamp}-${hash}`;
}

async function uniqueDir(base: string, id: string): Promise<{ id: string; dir: string }> {
  for (let n = 0; ; n++) {
    const candidate = n === 0 ? id : `${id}-${n}`;
    const dir = join(base, candidate);
    try {
      await stat(dir);
    } catch {
      return { id: candidate, dir };
    }
  }
}

/** Validates files, applies the review gate and resolves data, all before any browser opens. */
async function prepare(project: LoadedProject, options: RunnerOptions, mode: RunMode) {
  if (project.issues.length > 0) {
    throw new RunSetupError(
      'spec',
      `Fix these problems first (see \`${PRODUCT.bin} validate\`):\n${project.issues.map(formatIssue).join('\n')}`,
    );
  }
  const config = project.config;
  if (!config) {
    throw new RunSetupError('spec', `No Project file (kind: Project) found in ${project.root}.`);
  }

  const allowUnapproved = options.allowUnapproved ?? false;
  let selected: Array<{ file: string; script: Script }>;
  if (options.scripts && options.scripts.length > 0) {
    // A Day id stands for all of its Scripts (a multi-user Day runs as one world).
    const wanted = [
      ...new Set(
        options.scripts.flatMap((id) => {
          if (project.scripts.has(id) || !project.days.has(id)) return [id];
          const of = [...project.scripts.values()]
            .filter((s) => s.script.day === id)
            .map((s) => s.script.id)
            .sort();
          return of.length ? of : [id];
        }),
      ),
    ];
    options = { ...options, scripts: wanted };
    const unknown = wanted.filter((id) => !project.scripts.has(id));
    if (unknown.length) {
      throw new RunSetupError(
        'selection',
        `Unknown Script${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}. Known: ${[...project.scripts.keys()].join(', ')}`,
      );
    }
    selected = wanted.map((id) => project.scripts.get(id) as { file: string; script: Script });
  } else {
    selected = [...project.scripts.values()]
      .filter((s) => selectedByDefault(s.script, project.days, mode, allowUnapproved))
      .sort((a, b) => a.script.id.localeCompare(b.script.id));
  }
  if (selected.length === 0) {
    throw new RunSetupError(
      'selection',
      mode === 'draft' ? 'No Scripts to run.' : `No approved Scripts to run in ${mode} mode.`,
    );
  }

  const gate = reviewGate(
    selected.map((s) => s.script),
    project.days,
    mode,
    allowUnapproved,
    project.staleApprovals,
  );
  if (gate.refusals.length)
    throw new RunSetupError('review-gate', reviewGateMessage(gate.refusals, mode));

  const shifts: PreparedShift[] = [];
  const missing: string[] = [];
  for (const { file, script } of selected) {
    if (!project.roles.has(script.role)) {
      throw new RunSetupError('spec', `Script "${script.id}" uses unknown Role "${script.role}".`);
    }
    try {
      assertDriverAvailable(script.driver);
    } catch (e) {
      if (e instanceof DriverUnavailableError)
        throw new RunSetupError('driver', `Script "${script.id}": ${e.message}`);
      throw e;
    }
    const data = { ...config.data, ...script.data };
    const role = project.roles.get(script.role);
    const count = role?.count;
    if (count !== undefined && count > config.run.crowdMax)
      throw new RunSetupError(
        'spec',
        `Role "${script.role}" is a crowd of ${count}, above run.crowdMax (${config.run.crowdMax}). Crowds test concurrency logic at small scale; ${PRODUCT.name} is not a load-testing tool.`,
      );
    const memberData = (n: number) => ({
      member: {
        n: String(n),
        id: `${script.role}-${n}`,
        pad: String(n).padStart(String(count ?? 1).length, '0'),
      },
    });
    const before = missing.length;
    for (const step of script.steps) {
      for (const v of stepStrings(step))
        interpolate(v, count ? { ...data, ...memberData(1) } : data, missing);
    }
    for (let i = before; i < missing.length; i++) missing[i] = `${script.id}: ${missing[i]}`;
    if (!count) shifts.push({ script, file, data });
    else {
      const spread = role?.arrival?.spread ?? Math.floor(count / 2);
      for (let n = 1; n <= count; n++)
        shifts.push({
          script,
          file,
          data: { ...data, ...memberData(n) },
          member: { n, count, arrival: arrivalOf(script.seed, n, spread) },
        });
    }
  }
  if (missing.length) {
    throw new RunSetupError(
      'data',
      `Unknown data references:\n${[...new Set(missing)].map((m) => `  - ${m}`).join('\n')}`,
    );
  }
  return { config, shifts, unapproved: gate.unapproved };
}

function stepStrings(step: ScriptStep): string[] {
  switch (step.action) {
    case 'goto':
      return [step.url];
    case 'fill':
    case 'select':
      return [step.value];
    case 'expect':
      return [step.text, step.value, step.url].filter((v): v is string => v !== undefined);
    case 'request':
      return [
        step.path,
        ...Object.values(step.form ?? {}),
        ...(step.json !== undefined ? [JSON.stringify(step.json)] : []),
      ];
    default:
      return [];
  }
}

/** Runs the Project's reset hook (if any). Exported for tools that prepare a clean world. */
export async function resetState(config: ProjectConfig, baseUrl: string, limiter: HostRateLimiter) {
  if (config.reset.type === 'none') return;
  const url = new URL(config.reset.path, baseUrl);
  await limiter.acquire(url.host);
  let res: Response;
  try {
    res = await fetch(url, {
      method: config.reset.method,
      headers: { 'user-agent': userAgent() },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new RunSetupError(
      'reset',
      `State reset failed: could not reach ${url} (${firstLine(e)}). Is the app running?`,
    );
  }
  if (!res.ok) {
    throw new RunSetupError(
      'reset',
      `State reset failed: ${config.reset.method} ${url} returned HTTP ${res.status}.`,
    );
  }
}

interface World {
  /** The multi-user Day's id, or the single Script's id. */
  id: string;
  day?: string;
  shifts: PreparedShift[];
}

/**
 * Groups Shifts into worlds (D25, D51): the Scripts of a multi-user Day (several Roles and a
 * timeline) share one state; every other Script is a single-role world of its own. Within a world, Shifts are
 * ordered by the Day's role order, then by Script id: the order the shift clock takes turns.
 */
export function worldsOf(shifts: PreparedShift[], project: Pick<LoadedProject, 'days'>): World[] {
  const worlds: World[] = [];
  const byDay = new Map<string, World>();
  for (const shift of shifts) {
    const day = shift.script.day ? project.days.get(shift.script.day) : undefined;
    if (day && day.roles.length > 1 && day.timeline.length > 0) {
      let w = byDay.get(day.id);
      if (!w) {
        w = { id: day.id, day: day.id, shifts: [] };
        byDay.set(day.id, w);
        worlds.push(w);
      }
      w.shifts.push(shift);
    } else if (shift.member) {
      // A crowd's members share one world: they are one Script acting at once.
      let w = byDay.get(`crowd:${shift.script.id}`);
      if (!w) {
        w = { id: shift.script.id, shifts: [] };
        byDay.set(`crowd:${shift.script.id}`, w);
        worlds.push(w);
      }
      w.shifts.push(shift);
    } else {
      worlds.push({ id: shift.script.id, shifts: [shift] });
    }
  }
  for (const w of worlds) {
    const day = w.day ? project.days.get(w.day) : undefined;
    const rank = (role: string) => day?.roles.indexOf(role) ?? 0;
    w.shifts.sort(
      (a, b) =>
        rank(a.script.role) - rank(b.script.role) ||
        a.script.id.localeCompare(b.script.id) ||
        (a.member?.n ?? 0) - (b.member?.n ?? 0),
    );
  }
  return worlds;
}

/**
 * The shift clock (D26, D51): Shifts take turns, one step per turn, in a fixed order, so the
 * interleaving is scheduled, never raced: same inputs, same order, every time, on every driver.
 * A Shift waiting for a signal skips its turns until a partner reaches it. When nobody can move,
 * the waits that can never end are released as failures.
 */
async function runWorld(
  shifts: PreparedShift[],
  argsFor: (shift: PreparedShift) => ShiftArgs,
  onSignal: (name: string, tick: number) => Promise<void>,
  onTick?: (tick: number) => Promise<void>,
  pace = 0,
): Promise<ShiftOutcome[]> {
  const emitters = new Map<string, string[]>();
  for (const s of shifts)
    for (const step of s.script.steps)
      if (step.action === 'signal') {
        const ids = emitters.get(step.name) ?? [];
        ids.push(shiftIdOf(s));
        emitters.set(step.name, ids);
      }
  const waiters = new Map<string, string[]>();
  for (const s of shifts)
    for (const step of s.script.steps)
      if (step.action === 'waitFor' && step.signal) {
        const ids = waiters.get(step.signal) ?? [];
        ids.push(shiftIdOf(s));
        waiters.set(step.signal, ids);
      }
  let ticks = 0;
  const lanes = shifts.map((shift) => {
    const id = shiftIdOf(shift);
    // Only signals another Shift reaches count as partners; one's own signal is not a sync.
    const partners = new Set(
      [...emitters].filter(([, by]) => by.some((x) => x !== id)).map(([name]) => name),
    );
    return {
      id,
      gen: runShift(
        argsFor(shift),
        shifts.length > 1
          ? {
              partners,
              awaited: new Set(
                [...waiters].filter(([, by]) => by.some((x) => x !== id)).map(([name]) => name),
              ),
              tick: () => ++ticks,
            }
          : undefined,
      ),
      waiting: undefined as string | undefined,
      outcome: undefined as ShiftOutcome | undefined,
      /** Turns a crowd member waits before it arrives (seeded, D52). */
      arrival: shift.member?.arrival ?? 0,
    };
  });
  const reached = new Map<string, { by: string; tick: number }>();
  const done = (id: string) => lanes.find((l) => l.id === id)?.outcome !== undefined;
  for (;;) {
    let moved = false;
    for (const lane of lanes) {
      if (lane.outcome) continue;
      if (lane.arrival > 0) {
        lane.arrival--;
        moved = true;
        continue;
      }
      let resume: ShiftResume;
      if (lane.waiting) {
        const hit = reached.get(lane.waiting);
        if (hit) resume = { ok: true, by: hit.by, tick: hit.tick };
        else {
          const by = (emitters.get(lane.waiting) ?? []).filter((x) => x !== lane.id);
          if (!by.every(done)) continue;
          const failed = by.filter(
            (x) => lanes.find((l) => l.id === x)?.outcome?.shift.status !== 'passed',
          );
          resume = {
            ok: false,
            partnerFailed: failed.length > 0,
            reason: failed.length
              ? `signal "${lane.waiting}" was never reached: ${failed.join(', ')} did not finish`
              : `signal "${lane.waiting}" was never reached: ${by.join(', ')} ended without it`,
          };
        }
        lane.waiting = undefined;
      }
      const before = ticks;
      const r = await lane.gen.next(resume);
      moved = true;
      if (onTick && ticks > before) await onTick(ticks);
      if (pace > 0 && !r.done) await new Promise((ok) => setTimeout(ok, pace));
      if (r.done) {
        lane.outcome = r.value;
        continue;
      }
      if (r.value.kind === 'wait') lane.waiting = r.value.signal;
      else if (r.value.kind === 'signal') {
        if (!reached.has(r.value.name)) reached.set(r.value.name, { by: lane.id, tick: ticks });
        await onSignal(r.value.name, ticks);
      }
    }
    if (lanes.every((l) => l.outcome)) break;
    if (!moved) {
      // Everyone left is waiting on someone who is also waiting: release them all.
      for (const lane of lanes.filter((l) => l.waiting)) {
        const signal = lane.waiting as string;
        lane.waiting = undefined;
        const r = await lane.gen.next({
          ok: false,
          partnerFailed: false,
          reason: `signal "${signal}" can never be reached: every Shift left is waiting (deadlock)`,
        });
        if (r.done) lane.outcome = r.value;
      }
    }
  }
  return lanes.map((l) => l.outcome as ShiftOutcome);
}

/**
 * Runs Scripts as Shifts and writes evidence, run.json and junit.xml.
 * Shifts are grouped into worlds (one state reset each); a multi-user world runs on the shift
 * clock, and invariants are checked at its sync points and at its end.
 */
export async function runScripts(
  options: RunnerOptions,
): Promise<{ result: RunResult; runDir: string }> {
  const project = await loadProject(resolve(options.projectDir));
  const mode = resolveRunMode(options.mode);
  const { config, shifts, unapproved } = await prepare(project, options, mode);

  const run = effectiveRunConfig(
    {
      ...config.run,
      ...(options.screenshots ? { screenshots: options.screenshots } : {}),
      ...(options.evidence ? { evidence: options.evidence } : {}),
      ...(options.headless !== undefined ? { headless: options.headless } : {}),
    },
    mode,
  );
  const baseUrl = options.baseUrl ?? config.baseUrl;

  // Guardrail: the target must be allowed before any browser opens.
  const cache = new VerificationCache(
    options.verificationCacheFile ? { file: options.verificationCacheFile } : {},
  );
  await cache.load();
  const targetOptions = {
    targets: config.targets,
    cache,
    ...(options.verificationDeps ? { deps: options.verificationDeps } : {}),
  };
  const target = await checkTarget(baseUrl, targetOptions);
  if (!target.allowed) throw new RunSetupError('target', target.message);
  const allowedHosts = new Set([target.host]);

  const limiter = new HostRateLimiter(config.rateLimit, options.clock);
  const events = options.events ?? new RunEventBus();
  const outBase = resolve(options.outDir ?? join(process.cwd(), PRODUCT.stateDir, 'runs'));
  const { id: runId, dir: runDir } = await uniqueDir(outBase, runIdFor(shifts));
  await mkdir(runDir, { recursive: true });

  const record: RunOptionsRecord = {
    screenshots: run.screenshots,
    evidence: run.evidence,
    mode,
    allowUnapproved: options.allowUnapproved ?? false,
    unapprovedScripts: unapproved,
    rateLimit: limiter.limitFor(target.host),
    userAgent: userAgent(),
  };
  const startedAt = now();
  events.emit('run:start', { runId, scripts: shifts.map((s) => s.script.id), startedAt });

  // One driver per kind the Run's Scripts name (web for screens, http for crowds, D52).
  const drivers = new Map<string, Driver>();
  const owned: Driver[] = [];
  for (const kind of [...new Set(shifts.map((x) => x.script.driver))].sort()) {
    if (kind === 'web' && options.driver) drivers.set(kind, options.driver);
    else {
      const d = await createDriver(kind, {
        headless: run.headless,
        ...(options.launch ? { launch: options.launch } : {}),
      });
      drivers.set(kind, d);
      owned.push(d);
    }
  }
  const results: ShiftResult[] = [];
  const findings: Finding[] = [];
  const needsLook: NeedsLook[] = [];
  const invariants: InvariantCheckRecord[] = [];
  const bisect: BisectRecord[] = [];
  const worlds = worldsOf(shifts, project);
  const probeDeps: ProbeDeps = {
    baseUrl,
    beforeRequest: (host) => limiter.acquire(host),
    userAgent: userAgent(),
    specDir: project.root,
    repoRoot: dirname(resolve(project.root)),
  };
  const checkpoint = async (world: string, name: string, tick?: number) => {
    for (const inv of [...project.invariants.values()].sort((a, b) => a.id.localeCompare(b.id))) {
      if (!inv.checkpoints.includes(name)) continue;
      const c = await checkInvariant(inv, name, world, runId, probeDeps);
      const record: InvariantCheckRecord = { ...c, ...(tick !== undefined ? { tick } : {}) };
      if (c.status !== 'passed') {
        const file = join(runDir, 'invariants', `${safeName(`${world}--${inv.id}--${name}`)}.json`);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, `${JSON.stringify(c, null, 2)}\n`);
        record.evidence = relative(runDir, file).replaceAll('\\', '/');
      }
      invariants.push(record);
      const message =
        c.error ??
        c.violations
          .slice(0, 3)
          .map(
            (v) =>
              `row ${v.index}: ${v.field} = ${JSON.stringify(v.actual)}, expected ${v.expected}`,
          )
          .join('; ');
      events.emit('invariant', {
        runId,
        world,
        id: inv.id,
        checkpoint: name,
        status: c.status,
        state: c.state,
        ...(message ? { message } : {}),
      });
      if (c.status === 'failed' || (c.status === 'error' && c.state !== 'unconfirmed')) {
        const finding: Finding = {
          id: `invariant:${inv.id}@${name}${worlds.length > 1 ? `#${world}` : ''}`,
          kind: 'invariant',
          severity: ruleSeverity({ kind: 'invariant', probeError: c.status === 'error' }),
          title:
            c.status === 'error'
              ? `Invariant "${inv.id}" could not be checked at ${name}`
              : `Invariant "${inv.id}" broken at ${name}: ${inv.description}`,
          message,
          evidence: record.evidence ? [record.evidence] : [],
        };
        findings.push(finding);
        events.emit('finding', { runId, finding });
      }
    }
  };
  const shiftArgs = (shift: PreparedShift): ShiftArgs => ({
    shift,
    project,
    driver: drivers.get(shift.script.driver) as Driver,
    baseUrl,
    runId,
    runDir,
    screenshots: run.screenshots,
    evidence: run.evidence,
    timeoutMs: run.actionTimeoutMs,
    limiter,
    events,
    fixedTime: run.clock?.fixedTime,
    ...(options.baselines ? { baselines: options.baselines } : {}),
    ...(options.frames ? { frames: true } : {}),
    ...(options.clips ? { clips: true } : {}),
    isAllowedHost: async (host) => {
      if (allowedHosts.has(host)) return { allowed: true };
      const d = await checkTarget(`http://${host}/`, targetOptions);
      if (d.allowed) allowedHosts.add(host);
      return d.allowed ? { allowed: true } : { allowed: false, message: d.message };
    },
  });
  try {
    // One reset per world (D25): a multi-user Day shares one state; every other Script is its
    // own single-role world.
    for (const world of worlds) {
      await resetState(config, baseUrl, limiter);
      for (const d of drivers.values()) await d.resetApp();
      events.emit('world:start', {
        runId,
        world: world.id,
        ...(world.day ? { day: world.day } : {}),
        shifts: world.shifts.map(shiftIdOf),
      });
      // Bisect (D56): probe the chosen rules after every tick of a multi-user world, to find the
      // first step after which a rule is broken. Probes only read, so the world is unchanged.
      const watch =
        options.bisect && world.shifts.length > 1
          ? [...project.invariants.values()]
              .filter(
                (inv) => !options.bisect?.invariants || options.bisect.invariants.includes(inv.id),
              )
              .sort((a, b) => a.id.localeCompare(b.id))
          : [];
      const watched = new Map(
        watch.map((inv) => [inv.id, { probes: 0, lastPassed: 0 } as BisectState]),
      );
      let lastTick = 0;
      const onTick = watch.length
        ? async (tick: number) => {
            lastTick = tick;
            for (const inv of watch) {
              const st = watched.get(inv.id) as BisectState;
              if (st.broken !== undefined) continue;
              const c = await checkInvariant(inv, `tick:${tick}`, world.id, runId, probeDeps);
              st.probes++;
              if (c.status === 'passed') st.lastPassed = tick;
              else if (c.status === 'failed') st.broken = { tick, violations: c.violations };
            }
          }
        : undefined;
      const outcomes = await runWorld(
        world.shifts,
        shiftArgs,
        (name, tick) => checkpoint(world.id, name, tick),
        onTick,
        Math.max(0, Math.min(options.pace ?? 0, 10_000)),
      );
      await checkpoint(
        world.id,
        'end',
        world.shifts.length > 1 ? lastTick || undefined : undefined,
      );
      for (const [id, st] of watched) {
        const at = st.broken
          ? outcomes
              .flatMap((o) => o.shift.steps.map((step) => ({ shift: o.shift.id, step })))
              .find((x) => x.step.tick === st.broken?.tick)
          : undefined;
        bisect.push({
          invariant: id,
          world: world.id,
          probes: st.probes,
          lastPassedTick: st.lastPassed,
          ...(st.broken
            ? {
                firstBrokenTick: st.broken.tick,
                violations: st.broken.violations.slice(0, 3),
                ...(at
                  ? { step: { shift: at.shift, stepId: at.step.id, action: at.step.action } }
                  : {}),
              }
            : {}),
        });
      }
      events.emit('world:end', { runId, world: world.id });
      // Failure clips (D58): each failed Shift, and every UI Shift of a world whose business
      // rule broke (the rule broke between them, so each Role's last seconds matter).
      const ruleBroke = invariants.some(
        (c) =>
          c.world === world.id &&
          (c.status === 'failed' || (c.status === 'error' && c.state !== 'unconfirmed')),
      );
      for (const r of outcomes) {
        if (!r.clip || !r.dir || (r.shift.status === 'passed' && !ruleBroke)) continue;
        const file = join(r.dir, 'clip.gif');
        if (!(await writeClip(r.clip, file).catch(() => false))) continue;
        const rel = relative(runDir, file).replaceAll('\\', '/');
        r.shift.clip = rel;
        r.shift.clipPoster = posterPath(rel);
        for (const f of r.findings) f.evidence.push(rel);
        for (const f of findings)
          if (f.kind === 'invariant' && (worlds.length === 1 || f.id.endsWith(`#${world.id}`)))
            f.evidence.push(rel);
      }
      for (const r of outcomes) {
        results.push(r.shift);
        findings.push(...r.findings);
        needsLook.push(...r.needsLook);
      }
    }
  } finally {
    for (const d of owned) await d.close();
  }

  const result: RunResult = {
    schema: `${PRODUCT.slug}.run/v1`,
    runId,
    toolVersion: CORE_VERSION,
    project: config.name,
    baseUrl,
    target: { host: target.host, reason: target.reason },
    startedAt,
    finishedAt: now(),
    status:
      results.every((s) => s.status === 'passed') && !findings.some((f) => f.kind === 'invariant')
        ? 'passed'
        : 'failed',
    options: record,
    shifts: results,
    findings,
    needsLook,
    ...(options.approvalChanges ? { approvalChanges: options.approvalChanges } : {}),
    ...(options.selection ? { selection: options.selection } : {}),
    invariants,
    ...(options.bisect ? { bisect } : {}),
    worlds: worlds.map((w) => ({
      id: w.id,
      ...(w.day ? { day: w.day } : {}),
      shifts: w.shifts.map(shiftIdOf),
    })),
  };
  await writeRunOutputs(runDir, result);
  events.emit('run:end', { runId, status: result.status, finishedAt: result.finishedAt });
  return { result, runDir };
}

interface ShiftArgs {
  shift: PreparedShift;
  project: LoadedProject;
  driver: Driver;
  baseUrl: string;
  runId: string;
  runDir: string;
  screenshots: ScreenshotPolicy;
  evidence: EvidencePolicy;
  timeoutMs: number;
  limiter: HostRateLimiter;
  events: RunEventBus;
  fixedTime: string | undefined;
  isAllowedHost: (host: string) => Promise<{ allowed: boolean; message?: string }>;
  baselines?: RunnerOptions['baselines'];
  frames?: boolean;
  clips?: boolean;
}

interface LogLine {
  step: number;
  line: Record<string, unknown>;
}

/** What a Shift hands back to the shift clock between steps (D26, D51). */
export type ShiftYield =
  | { kind: 'step' }
  /** A signal step just passed: the clock records it and runs that checkpoint's invariants. */
  | { kind: 'signal'; name: string }
  /** The next step waits for a signal another Shift in this world will reach. */
  | { kind: 'wait'; signal: string };

/** The clock's answer to a wait: the signal was reached, or it never will be. */
export type ShiftResume =
  | { ok: true; by: string; tick: number }
  | { ok: false; reason: string; partnerFailed: boolean }
  | undefined;

export interface ShiftOutcome {
  shift: ShiftResult;
  findings: Finding[];
  needsLook: NeedsLook[];
  /** The last seconds of the screen, for a failure clip (D58); in memory only. */
  clip?: ClipFrame[];
  /** Where this Shift's evidence lives. */
  dir?: string;
}

/** The shared clock of one world (a multi-user Run). Absent in a single-role Run. */
export interface WorldClock {
  /** Signals some other Shift in this world reaches; only these are waited for. */
  partners: ReadonlySet<string>;
  /** Signals some other Shift in this world waits for. */
  awaited: ReadonlySet<string>;
  /** Next tick: one per executed step across every Shift of the world. */
  tick(): number;
}

async function* runShift(
  args: ShiftArgs,
  clock?: WorldClock,
): AsyncGenerator<ShiftYield, ShiftOutcome, ShiftResume> {
  const { shift, driver, runId, runDir, events } = args;
  const { script } = shift;
  const shiftId = shiftIdOf(shift);
  const shiftDir = join(runDir, 'shifts', safeName(shiftId.replace('/', '--')));
  const rel = (p: string) => relative(runDir, p).replaceAll('\\', '/');
  const secrets = collectSecrets(shift.data);
  const day = script.day ? args.project.days.get(script.day) : undefined;
  const findings: Finding[] = [];
  const needsLook: NeedsLook[] = [];

  events.emit('shift:start', { runId, shift: shiftId, role: script.role, script: script.id });

  const tracing = args.evidence !== 'none';
  const tracePath = join(shiftDir, 'trace.zip');
  const session: DriverSession = await driver.openSession({
    name: shiftId,
    baseUrl: args.baseUrl,
    userAgent: userAgent(),
    timeoutMs: args.timeoutMs,
    network: {
      checkNavigation: async (host) => {
        const decision = await args.isAllowedHost(host);
        return decision.allowed
          ? { allowed: true }
          : {
              allowed: false,
              message: decision.message ?? `Navigation to ${host} is not allowed.`,
            };
      },
      beforeRequest: (host) => args.limiter.acquire(host),
    },
    ...(args.fixedTime ? { fixedTime: args.fixedTime } : {}),
    ...(tracing ? { recording: { screenshots: args.screenshots !== 'none' } } : {}),
  });

  // Live frames for a watcher only (D53): emitted as events, never stored, never read back.
  // At most one frame per 150 ms per Shift; the latest one is never dropped (a screencast only
  // sends a frame when the screen changes, so a dropped last frame would leave a stale view).
  let lastFrame = 0;
  let pendingFrame:
    | { data: string; width: number; height: number; format?: 'jpeg' | 'png' }
    | undefined;
  let frameTimer: ReturnType<typeof setTimeout> | undefined;
  const sendFrame = () => {
    frameTimer = undefined;
    if (!pendingFrame) return;
    const f = pendingFrame;
    pendingFrame = undefined;
    lastFrame = Date.now();
    events.emit('frame', {
      runId,
      shift: shiftId,
      image: `data:image/${f.format ?? 'jpeg'};base64,${f.data}`,
      width: f.width,
      height: f.height,
    });
  };
  const emitFrame = (
    data: string,
    width: number,
    height: number,
    format: 'jpeg' | 'png' = 'jpeg',
  ) => {
    pendingFrame = { data, width, height, format };
    const wait = 150 - (Date.now() - lastFrame);
    if (wait <= 0) sendFrame();
    else frameTimer ??= setTimeout(sendFrame, wait);
  };
  // Failure clips (D58) share the screencast with live frames; PNG so the GIF stays sharp.
  const clip = args.clips && session.screencast ? new ClipBuffer() : undefined;
  let lastClipFrame = 0;
  // A screencast only sends frames when the compositor paints, and fast steps can finish
  // before it does: then the clip gets a capture of the step's result instead.
  const clipStep = async (stepStarted: number) => {
    if (!clip || lastClipFrame >= stepStarted) return;
    const img = await session.capture({ maxWidth: 640, format: 'png' }).catch(() => undefined);
    if (img) clip.push({ t: performance.now(), data: img.data.toString('base64') });
  };
  const stopFrames =
    (args.frames || clip) && session.screencast
      ? await session
          .screencast(
            (f) => {
              clip?.push({ t: performance.now(), data: f.data });
              lastClipFrame = performance.now();
              if (args.frames) emitFrame(f.data, f.width, f.height, f.format);
            },
            clip ? { format: 'png' } : {},
          )
          .catch(() => undefined)
      : undefined;
  const stillFrame = async () => {
    if (!args.frames || stopFrames) return;
    const img = await session.capture({ maxWidth: 480, quality: 50 }).catch(() => undefined);
    if (img) emitFrame(img.data.toString('base64'), img.width, img.height);
  };

  const logs = { console: [] as LogLine[], network: [] as LogLine[] };
  const baseDir = args.baselines ? baselineDir(args.baselines.dir, script.id) : undefined;
  const writeBaseline =
    !!args.baselines &&
    !!baseDir &&
    (args.baselines.write === 'always' ||
      (args.baselines.write === 'missing' && !(await exists(baseDir))));
  const pendingBaselines = new Map<string, { location: string; tree: UiNode }>();
  let current = -1;
  session.onLog((log) => logs[log.channel].push({ step: current, line: log.line }));

  const resolveValue = (s: string) => interpolate(s, shift.data);
  const steps: StepResult[] = [];
  let shiftStatus: ShiftResult['status'] = 'passed';

  for (const [index, step] of script.steps.entries()) {
    const stepStarted = performance.now();
    const base = {
      index,
      id: step.id,
      action: step.action,
      ...(step.dayStep ? { dayStep: step.dayStep } : {}),
      testLinks: linksForStep(step, day).length,
    };
    if (shiftStatus !== 'passed') {
      steps.push({ ...base, status: 'skipped', durationMs: 0, evidence: {} });
      events.emit('step:result', {
        runId,
        shift: shiftId,
        stepId: step.id,
        index,
        status: 'skipped',
        evidence: [],
      });
      continue;
    }

    // Sync points (D26, D51). In a multi-user world the shift clock holds a waiting Shift until
    // its partner reaches the signal. With no partner in the Run, a wait is skipped and noted.
    if (step.action === 'waitFor' && step.signal && clock?.partners.has(step.signal)) {
      events.emit('wait', { runId, shift: shiftId, signal: step.signal });
      const resume = yield { kind: 'wait', signal: step.signal };
      const tick = clock.tick();
      if (resume?.ok) {
        steps.push({
          ...base,
          status: 'passed',
          note: `waited for signal "${step.signal}" (reached by ${resume.by} at tick ${resume.tick})`,
          tick,
          durationMs: 0,
          evidence: {},
        });
        events.emit('step:result', {
          runId,
          shift: shiftId,
          stepId: step.id,
          index,
          status: 'passed',
          tick,
          evidence: [],
        });
      } else {
        const reason = resume?.reason ?? 'the shift clock gave up';
        shiftStatus = 'stopped';
        steps.push({
          ...base,
          status: 'stopped',
          error: reason,
          tick,
          durationMs: 0,
          evidence: {},
        });
        events.emit('step:result', {
          runId,
          shift: shiftId,
          stepId: step.id,
          index,
          status: 'stopped',
          tick,
          error: reason,
          evidence: [],
        });
        // A partner that failed already has its Finding; a wait that can never end is one.
        if (!resume?.partnerFailed) {
          const finding: Finding = {
            id: `${shiftId}#${step.id}`,
            kind: 'error',
            severity: ruleSeverity({ kind: 'error' }),
            title: `${shiftId}: step "${step.id}" waited for a signal that never came`,
            message: reason,
            shift: shiftId,
            stepId: step.id,
            evidence: [],
          };
          findings.push(finding);
          events.emit('finding', { runId, finding });
        }
      }
      yield { kind: 'step' };
      continue;
    }
    if (step.action === 'signal' && clock) {
      const tick = clock.tick();
      const waited = clock.awaited.has(step.name);
      steps.push({
        ...base,
        status: 'passed',
        note: `signal "${step.name}" reached${waited ? '' : '; no other Shift in this Run waits for it'}`,
        tick,
        durationMs: 0,
        evidence: {},
      });
      events.emit('sync', { runId, shift: shiftId, signal: step.name, tick });
      events.emit('step:result', {
        runId,
        shift: shiftId,
        stepId: step.id,
        index,
        status: 'passed',
        tick,
        evidence: [],
      });
      yield { kind: 'signal', name: step.name };
      continue;
    }
    const syncNote =
      step.action === 'waitFor' && step.signal
        ? `skipped: waits for signal "${step.signal}", but no partner Shift is in this Run`
        : step.action === 'signal'
          ? `signal "${step.name}" reached; no other Shift in this Run waits for it`
          : undefined;
    if (syncNote) {
      const status = step.action === 'signal' ? 'passed' : 'skipped';
      steps.push({ ...base, status, note: syncNote, durationMs: 0, evidence: {} });
      events.emit('step:result', {
        runId,
        shift: shiftId,
        stepId: step.id,
        index,
        status,
        evidence: [],
      });
      continue;
    }

    current = index;
    const tick = clock?.tick();
    events.emit('step:start', {
      runId,
      shift: shiftId,
      stepId: step.id,
      index,
      action: step.action,
      ...(tick !== undefined ? { tick } : {}),
    });
    const started = performance.now();

    // Anything typed into a password field is a secret, even if the data key does not say so.
    if (step.action === 'fill' && (await session.isSecretInput(step.target))) {
      secrets.add(resolveValue(step.value));
    }

    const target = 'target' in step ? step.target : undefined;
    if (writeBaseline && target) {
      pendingBaselines.set(baselineFile(index, step.id), {
        location: session.location(),
        tree: await session.tree(),
      });
    }

    session.takePolicyViolation();
    let outcome = await executeStep(step, {
      session,
      timeoutMs: args.timeoutMs,
      resolve: resolveValue,
    });
    const blocked = session.takePolicyViolation();

    let kind: Finding['kind'] = outcome.failedCheck?.startsWith('expect') ? 'assertion' : 'error';
    let status: StepResult['status'] = outcome.ok ? 'passed' : 'failed';

    if (blocked) {
      outcome = { ok: false, failedCheck: 'guardrail target', error: blocked };
      kind = 'guardrail';
      status = 'stopped';
    } else {
      const screen = await session.screen();
      const challenge = await detectChallenge({
        ...(screen.status !== undefined ? { status: screen.status } : {}),
        ...(screen.headers ? { headers: screen.headers } : {}),
        url: screen.location,
        title: screen.title,
        html: screen.markup,
      });
      if (challenge) {
        outcome = {
          ok: false,
          failedCheck: 'guardrail challenge',
          error: `Stopped: ${challenge.provider} detected (${challenge.reason}). ${PRODUCT.name} never solves or bypasses CAPTCHAs or bot challenges. Allow-list ${PRODUCT.name}'s user-agent on your staging environment, or test an environment without bot protection.`,
        };
        kind = 'challenge';
        status = 'stopped';
      }
    }
    // A value check against an expectation nobody has cited or confirmed is for a human to
    // look at, not a Finding (D40). Only when a value was read: a missing element is not a
    // disagreement about the value.
    const expectation =
      step.action === 'expect' && step.expectation
        ? day?.steps
            .find((d) => d.id === step.dayStep)
            ?.expectations.find((e) => e.id === step.expectation)
        : undefined;
    if (
      status === 'failed' &&
      kind === 'assertion' &&
      expectation &&
      expectationState(expectation) === 'unconfirmed' &&
      outcome.actual !== undefined
    ) {
      status = 'needs-look';
    }
    const durationMs = Math.round(performance.now() - started);
    events.emit('step:end', { runId, shift: shiftId, stepId: step.id, index, durationMs });

    // UI drift (D43): the step failed because its element is not on the screen at all, not
    // because a check disagreed. A Script patch (healing) fixes these, not the app.
    let drift = false;
    // No baseline (e.g. a CI job without the base branch's cached trees, D48): a missing element
    // can't be told apart from a rename, so it stays a Finding, with a note saying why.
    let noBaseline = false;
    if (
      status === 'failed' &&
      target &&
      (step.action !== 'expect' || outcome.actual === undefined || step.visible === true)
    ) {
      const count = await session.read(target, 'count').catch(() => undefined);
      if (count === 0 && !(baseDir && (await exists(join(baseDir, baselineFile(index, step.id))))))
        noBaseline = true;
      if (count === 0 && baseDir) {
        // Drift needs evidence of a rename or move: the last passing run had the element, and
        // the screen now shows one that looks the same (same role and accessible name). An
        // element that is simply missing is a Finding: the app may have broken.
        const before = await readBaseline(join(baseDir, baselineFile(index, step.id)));
        const was = before ? findTarget(before.tree, target) : undefined;
        if (was && hasLookalike(await session.tree(), was, target)) {
          drift = true;
          kind = 'drift';
        }
      }
    }

    const failed = status !== 'passed';
    const evidence = await captureStepEvidence({
      session,
      tree: drift,
      dir: join(shiftDir, 'steps', `${String(index + 1).padStart(2, '0')}-${safeName(step.id)}`),
      screenshot: wantsScreenshot(args.screenshots, failed),
      stepEvidence: wantsStepEvidence(args.evidence, failed),
      console: logs.console.filter((l) => l.step === index).map((l) => l.line),
      network: logs.network.filter((l) => l.step === index).map((l) => l.line),
      secrets,
      rel,
    });

    const result: StepResult = {
      ...base,
      status,
      ...(tick !== undefined ? { tick } : {}),
      durationMs,
      evidence,
      ...(step.action === 'expect' && step.expectation ? { expectation: step.expectation } : {}),
      ...(drift ? { drift: true } : {}),
      ...(noBaseline ? { note: NO_BASELINE_NOTE } : {}),
      ...(outcome.failedCheck && failed ? { failedCheck: outcome.failedCheck } : {}),
      ...(outcome.error && failed ? { error: redact(outcome.error, secrets) } : {}),
      ...(outcome.expected !== undefined && failed
        ? { expected: redact(outcome.expected, secrets) }
        : {}),
      ...(outcome.actual !== undefined && failed
        ? { actual: redact(outcome.actual, secrets) }
        : {}),
    };
    steps.push(result);
    events.emit('step:result', {
      runId,
      shift: shiftId,
      stepId: step.id,
      index,
      status,
      ...(tick !== undefined ? { tick } : {}),
      ...(result.error ? { error: result.error } : {}),
      evidence: Object.values(evidence).filter((v): v is string => Boolean(v)),
    });

    if (status === 'needs-look' && expectation && day && step.dayStep) {
      needsLook.push({
        id: `${shiftId}#${step.id}`,
        shift: shiftId,
        stepId: step.id,
        day: day.id,
        dayStep: step.dayStep,
        expectation: {
          id: expectation.id,
          says: expectation.says,
          ...(expectation.value !== undefined ? { value: expectation.value } : {}),
        },
        ...(result.expected !== undefined ? { expected: result.expected } : {}),
        ...(result.actual !== undefined ? { actual: result.actual } : {}),
        message: result.error ?? 'check failed',
        evidence: Object.values(evidence).filter((v): v is string => Boolean(v)),
      });
    } else if (failed) {
      shiftStatus = status === 'stopped' ? 'stopped' : 'failed';
      const finding: Finding = {
        id: `${shiftId}#${step.id}`,
        kind,
        severity: ruleSeverity({
          kind,
          ...(outcome.failedCheck ? { failedCheck: outcome.failedCheck } : {}),
          shownWhenHidden: step.action === 'expect' && step.visible === false,
          lastStep: index === script.steps.length - 1,
        }),
        title: drift
          ? `${shiftId}: step "${step.id}": the screen changed, its element is gone`
          : `${shiftId}: step "${step.id}" ${status === 'stopped' ? 'stopped the Shift' : 'failed'}`,
        message: noBaseline
          ? `${result.error ?? 'step failed'} (${NO_BASELINE_NOTE})`
          : (result.error ?? 'step failed'),
        shift: shiftId,
        stepId: step.id,
        evidence: Object.values(evidence).filter((v): v is string => Boolean(v)),
      };
      findings.push(finding);
      events.emit('finding', { runId, finding });
    }
    await stillFrame();
    await clipStep(stepStarted);
    yield { kind: 'step' };
  }

  if (writeBaseline && baseDir && shiftStatus === 'passed' && pendingBaselines.size) {
    await removeOwned(baseDir, args.baselines?.dir ?? dirname(baseDir));
    await mkdir(baseDir, { recursive: true });
    for (const [file, snap] of pendingBaselines)
      await writeFile(join(baseDir, file), redact(JSON.stringify(snap), secrets));
  }

  const traces: string[] = [];
  if (tracing) {
    if (wantsTrace(args.evidence, shiftStatus !== 'passed')) {
      // The driver never keeps a recording it could not scrub.
      if (await session.stopRecording({ path: tracePath, secrets })) {
        traces.push(rel(tracePath));
        for (const f of findings) f.evidence.push(rel(tracePath));
      }
    } else {
      await session.stopRecording();
    }
  }
  await stopFrames?.();
  if (frameTimer) clearTimeout(frameTimer);
  // The final screen, held at the end of a clip: what the Shift really ended on.
  if (clip) {
    const img = await session.capture({ maxWidth: 640, format: 'png' }).catch(() => undefined);
    if (img) clip.push({ t: performance.now(), data: img.data.toString('base64') });
  }
  // The last screen, so a watcher's panel ends on what the Shift really ended on.
  if (args.frames) {
    const img = await session.capture({ maxWidth: 640, quality: 50 }).catch(() => undefined);
    if (img)
      pendingFrame = { data: img.data.toString('base64'), width: img.width, height: img.height };
  }
  sendFrame();
  await session.close();
  events.emit('shift:end', { runId, shift: shiftId, status: shiftStatus });

  return {
    shift: {
      id: shiftId,
      role: script.role,
      script: script.id,
      scriptFile: shift.file,
      scriptStatus: script.status,
      ...(script.day ? { day: script.day } : {}),
      seed: script.seed,
      ...(shift.member ? { member: shift.member.n } : {}),
      status: shiftStatus,
      steps,
      traces,
    },
    findings,
    needsLook,
    ...(clip?.frames.length ? { clip: clip.frames } : {}),
    dir: shiftDir,
  };
}

async function captureStepEvidence(o: {
  session: DriverSession;
  /** Also keep the structured tree (for healing a drifted step). */
  tree?: boolean;
  dir: string;
  screenshot: boolean;
  stepEvidence: boolean;
  console: Array<Record<string, unknown>>;
  network: Array<Record<string, unknown>>;
  secrets: Set<string>;
  rel: (p: string) => string;
}): Promise<StepEvidence> {
  const evidence: StepEvidence = {};
  if (o.tree) {
    await mkdir(o.dir, { recursive: true });
    const path = join(o.dir, 'ui-tree.json');
    const tree = { location: o.session.location(), tree: await o.session.tree() };
    await writeFile(path, redact(JSON.stringify(tree), o.secrets));
    evidence.tree = o.rel(path);
  }
  if (!o.screenshot && !o.stepEvidence) return evidence;
  await mkdir(o.dir, { recursive: true });
  if (o.screenshot) {
    const path = join(o.dir, 'screenshot.png');
    // A closed or crashed surface gives no screenshot; the step result still records the failure.
    if (await o.session.screenshot(path)) evidence.screenshot = o.rel(path);
  }
  if (o.stepEvidence) {
    const jsonl = (rows: Array<Record<string, unknown>>) =>
      rows.map((r) => redact(JSON.stringify(r), o.secrets)).join('\n') + (rows.length ? '\n' : '');
    const snapshot = await o.session.snapshot();
    const dom = join(o.dir, snapshot.fileName);
    await writeFile(dom, redact(snapshot.content, o.secrets));
    evidence.dom = o.rel(dom);
    const consolePath = join(o.dir, 'console.jsonl');
    await writeFile(consolePath, jsonl(o.console));
    evidence.console = o.rel(consolePath);
    const networkPath = join(o.dir, 'network.jsonl');
    await writeFile(networkPath, jsonl(o.network));
    evidence.network = o.rel(networkPath);
  }
  return evidence;
}
