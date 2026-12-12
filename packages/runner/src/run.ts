import { createHash } from 'node:crypto';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import {
  type Clock,
  checkTarget,
  collectSecrets,
  detectChallenge,
  type Finding,
  HostRateLimiter,
  type LoadedProject,
  loadProject,
  RunEventBus,
  redact,
  type Severity,
  SHAKEDOWN_VERSION,
  userAgent,
  VerificationCache,
  type VerificationDeps,
} from '@shakedown-dev/core';
import {
  type RunOptionsRecord,
  type RunResult,
  type ShiftResult,
  type StepEvidence,
  type StepResult,
  writeRunOutputs,
} from '@shakedown-dev/report';
import {
  type EvidencePolicy,
  effectiveRunConfig,
  formatIssue,
  linksForStep,
  type ProjectConfig,
  type RunMode,
  resolveRunMode,
  type ScreenshotPolicy,
  type Script,
  type ScriptStep,
} from '@shakedown-dev/spec';
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import { RunSetupError } from './errors.js';
import { safeName, wantsScreenshot, wantsStepEvidence, wantsTrace } from './evidence.js';
import { interpolate } from './interpolate.js';
import { reviewGate, reviewGateMessage, selectedByDefault } from './review-gate.js';
import { executeStep, firstLine, locate } from './steps.js';
import { redactTraceZip } from './trace-redact.js';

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
  /** For tests: launches the browser. Default: Playwright Chromium. */
  launch?: (options: { headless: boolean }) => Promise<Browser>;
}

interface PreparedShift {
  script: Script;
  file: string;
  data: Record<string, unknown>;
}

const now = () => new Date().toISOString();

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

function severityFor(failedCheck: string | undefined, kind: Finding['kind']): Severity {
  if (kind === 'challenge' || kind === 'guardrail') return 'blocked-workflow';
  if (failedCheck && /^expect (text|value|count)$/.test(failedCheck)) return 'wrong-value';
  return 'blocked-workflow';
}

/** Validates files, applies the review gate and resolves data, all before any browser opens. */
async function prepare(project: LoadedProject, options: RunnerOptions, mode: RunMode) {
  if (project.issues.length > 0) {
    throw new RunSetupError(
      'spec',
      `Fix these problems first (see \`shakedown validate\`):\n${project.issues.map(formatIssue).join('\n')}`,
    );
  }
  const config = project.config;
  if (!config) {
    throw new RunSetupError('spec', `No Project file (kind: Project) found in ${project.root}.`);
  }

  const allowUnapproved = options.allowUnapproved ?? false;
  let selected: Array<{ file: string; script: Script }>;
  if (options.scripts && options.scripts.length > 0) {
    const unknown = options.scripts.filter((id) => !project.scripts.has(id));
    if (unknown.length) {
      throw new RunSetupError(
        'selection',
        `Unknown Script${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}. Known: ${[...project.scripts.keys()].join(', ')}`,
      );
    }
    selected = options.scripts.map(
      (id) => project.scripts.get(id) as { file: string; script: Script },
    );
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
  );
  if (gate.refusals.length)
    throw new RunSetupError('review-gate', reviewGateMessage(gate.refusals, mode));

  const shifts: PreparedShift[] = [];
  const missing: string[] = [];
  for (const { file, script } of selected) {
    if (!project.roles.has(script.role)) {
      throw new RunSetupError('spec', `Script "${script.id}" uses unknown Role "${script.role}".`);
    }
    const data = { ...config.data, ...script.data };
    const before = missing.length;
    for (const step of script.steps) {
      for (const v of stepStrings(step)) interpolate(v, data, missing);
    }
    for (let i = before; i < missing.length; i++) missing[i] = `${script.id}: ${missing[i]}`;
    shifts.push({ script, file, data });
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
    default:
      return [];
  }
}

async function resetState(config: ProjectConfig, baseUrl: string, limiter: HostRateLimiter) {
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

/**
 * Runs Scripts as Shifts and writes evidence, run.json and junit.xml.
 * Phase 1: Shifts run one after another, each starting from a fresh state reset.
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
  const outBase = resolve(options.outDir ?? join(process.cwd(), '.shakedown', 'runs'));
  const { id: runId, dir: runDir } = await uniqueDir(outBase, runIdFor(shifts));
  await mkdir(runDir, { recursive: true });

  const record: RunOptionsRecord = {
    screenshots: run.screenshots,
    evidence: run.evidence,
    mode,
    allowUnapproved: options.allowUnapproved ?? false,
    unapprovedScripts: unapproved,
    rateLimit: { ...config.rateLimit },
    userAgent: userAgent(),
  };
  const startedAt = now();
  events.emit('run:start', { runId, scripts: shifts.map((s) => s.script.id), startedAt });

  const launch = options.launch ?? ((o) => chromium.launch({ headless: o.headless }));
  const browser = await launch({ headless: run.headless });
  const results: ShiftResult[] = [];
  const findings: Finding[] = [];
  try {
    for (const shift of shifts) {
      await resetState(config, baseUrl, limiter);
      const r = await runShift({
        shift,
        project,
        browser,
        baseUrl,
        runId,
        runDir,
        screenshots: run.screenshots,
        evidence: run.evidence,
        timeoutMs: run.actionTimeoutMs,
        limiter,
        events,
        isAllowedHost: async (host) => {
          if (allowedHosts.has(host)) return { allowed: true };
          const d = await checkTarget(`http://${host}/`, targetOptions);
          if (d.allowed) allowedHosts.add(host);
          return d.allowed ? { allowed: true } : { allowed: false, message: d.message };
        },
      });
      results.push(r.shift);
      findings.push(...r.findings);
    }
  } finally {
    await browser.close();
  }

  const result: RunResult = {
    schema: 'shakedown.run/v1',
    runId,
    shakedownVersion: SHAKEDOWN_VERSION,
    project: config.name,
    baseUrl,
    target: { host: target.host, reason: target.reason },
    startedAt,
    finishedAt: now(),
    status: results.every((s) => s.status === 'passed') ? 'passed' : 'failed',
    options: record,
    shifts: results,
    findings,
  };
  await writeRunOutputs(runDir, result);
  events.emit('run:end', { runId, status: result.status, finishedAt: result.finishedAt });
  return { result, runDir };
}

interface ShiftArgs {
  shift: PreparedShift;
  project: LoadedProject;
  browser: Browser;
  baseUrl: string;
  runId: string;
  runDir: string;
  screenshots: ScreenshotPolicy;
  evidence: EvidencePolicy;
  timeoutMs: number;
  limiter: HostRateLimiter;
  events: RunEventBus;
  isAllowedHost: (host: string) => Promise<{ allowed: boolean; message?: string }>;
}

interface LogLine {
  step: number;
  line: Record<string, unknown>;
}

async function runShift(args: ShiftArgs): Promise<{ shift: ShiftResult; findings: Finding[] }> {
  const { shift, browser, runId, runDir, events } = args;
  const { script } = shift;
  const shiftId = `${script.role}/${script.id}`;
  const shiftDir = join(runDir, 'shifts', safeName(`${script.role}--${script.id}`));
  const rel = (p: string) => relative(runDir, p).replaceAll('\\', '/');
  const secrets = collectSecrets(shift.data);
  const day = script.day ? args.project.days.get(script.day) : undefined;
  const findings: Finding[] = [];

  events.emit('shift:start', { runId, shift: shiftId, role: script.role, script: script.id });

  const context: BrowserContext = await browser.newContext({
    userAgent: userAgent(),
    locale: 'en-US',
    timezoneId: 'UTC',
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });

  // Guardrails on every request: navigation targets are checked, every request is rate-limited.
  let blocked: string | undefined;
  await context.route('**/*', async (route) => {
    const request = route.request();
    let url: URL;
    try {
      url = new URL(request.url());
    } catch {
      return route.continue();
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return route.continue();
    // Main-frame navigations must stay on allowed hosts. Embedded third-party frames and
    // subresources (CDNs, fonts) are not targets, so they are only rate-limited.
    if (request.isNavigationRequest() && request.frame().parentFrame() === null) {
      const decision = await args.isAllowedHost(url.hostname);
      if (!decision.allowed) {
        blocked = decision.message ?? `Navigation to ${url.hostname} is not allowed.`;
        return route.abort('blockedbyclient');
      }
    }
    await args.limiter.acquire(url.host);
    return route.continue();
  });

  const tracing = args.evidence !== 'none';
  const tracePath = join(shiftDir, 'trace.zip');
  if (tracing) {
    await context.tracing.start({
      title: shiftId,
      screenshots: args.screenshots !== 'none',
      snapshots: true,
    });
  }

  const page: Page = await context.newPage();
  const logs = { console: [] as LogLine[], network: [] as LogLine[] };
  let current = -1;
  let lastDocument: { status: number; headers: Record<string, string> } | undefined;
  page.on('console', (m) =>
    logs.console.push({ step: current, line: { type: m.type(), text: m.text() } }),
  );
  page.on('pageerror', (e) =>
    logs.console.push({ step: current, line: { type: 'pageerror', text: e.message } }),
  );
  page.on('response', (r) => {
    const req = r.request();
    logs.network.push({
      step: current,
      line: { method: req.method(), url: req.url(), status: r.status(), type: req.resourceType() },
    });
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
      lastDocument = { status: r.status(), headers: r.headers() };
    }
  });
  page.on('requestfailed', (req) =>
    logs.network.push({
      step: current,
      line: {
        method: req.method(),
        url: req.url(),
        failure: req.failure()?.errorText ?? 'failed',
        type: req.resourceType(),
      },
    }),
  );

  const resolveValue = (s: string) => interpolate(s, shift.data);
  const steps: StepResult[] = [];
  let shiftStatus: ShiftResult['status'] = 'passed';

  for (const [index, step] of script.steps.entries()) {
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

    // Sync points (D26). Runs are single-role until Phase 4, so no partner Shift shares this
    // Run's world: a signal wait is skipped and noted, and a signal is simply recorded.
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
    events.emit('step:start', {
      runId,
      shift: shiftId,
      stepId: step.id,
      index,
      action: step.action,
    });
    const started = performance.now();

    // Anything typed into a password field is a secret, even if the data key does not say so.
    if (step.action === 'fill') {
      const type = await locate(page, step.target)
        .getAttribute('type', { timeout: args.timeoutMs })
        .catch(() => null);
      if (type === 'password') secrets.add(resolveValue(step.value));
    }

    blocked = undefined;
    let outcome = await executeStep(step, {
      page,
      baseUrl: args.baseUrl,
      timeoutMs: args.timeoutMs,
      resolve: resolveValue,
    });

    let kind: Finding['kind'] = outcome.failedCheck?.startsWith('expect') ? 'assertion' : 'error';
    let status: StepResult['status'] = outcome.ok ? 'passed' : 'failed';

    if (blocked) {
      outcome = { ok: false, failedCheck: 'guardrail target', error: blocked };
      kind = 'guardrail';
      status = 'stopped';
    } else {
      const challenge = await detectChallenge({
        ...(lastDocument ?? {}),
        url: page.url(),
        title: await page.title().catch(() => ''),
        html: await page.content().catch(() => ''),
      });
      if (challenge) {
        outcome = {
          ok: false,
          failedCheck: 'guardrail challenge',
          error: `Stopped: ${challenge.provider} detected (${challenge.reason}). Shakedown never solves or bypasses CAPTCHAs or bot challenges. Allow-list Shakedown's user-agent on your staging environment, or test an environment without bot protection.`,
        };
        kind = 'challenge';
        status = 'stopped';
      }
    }
    const durationMs = Math.round(performance.now() - started);
    events.emit('step:end', { runId, shift: shiftId, stepId: step.id, index, durationMs });

    const failed = status !== 'passed';
    const evidence = await captureStepEvidence({
      page,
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
      durationMs,
      evidence,
      ...(outcome.failedCheck && failed ? { failedCheck: outcome.failedCheck } : {}),
      ...(outcome.error && failed ? { error: redact(outcome.error, secrets) } : {}),
    };
    steps.push(result);
    events.emit('step:result', {
      runId,
      shift: shiftId,
      stepId: step.id,
      index,
      status,
      ...(result.error ? { error: result.error } : {}),
      evidence: Object.values(evidence).filter((v): v is string => Boolean(v)),
    });

    if (failed) {
      shiftStatus = status === 'stopped' ? 'stopped' : 'failed';
      const finding: Finding = {
        id: `${shiftId}#${step.id}`,
        kind,
        severity: severityFor(outcome.failedCheck, kind),
        title: `${shiftId}: step "${step.id}" ${status === 'stopped' ? 'stopped the Shift' : 'failed'}`,
        message: result.error ?? 'step failed',
        shift: shiftId,
        stepId: step.id,
        evidence: Object.values(evidence).filter((v): v is string => Boolean(v)),
      };
      findings.push(finding);
      events.emit('finding', { runId, finding });
    }
  }

  const traces: string[] = [];
  if (tracing) {
    if (wantsTrace(args.evidence, shiftStatus !== 'passed')) {
      await mkdir(shiftDir, { recursive: true });
      await context.tracing.stop({ path: tracePath });
      try {
        await redactTraceZip(tracePath, secrets);
        traces.push(rel(tracePath));
        for (const f of findings) f.evidence.push(rel(tracePath));
      } catch {
        // Never keep a trace we could not scrub.
        await rm(tracePath, { force: true });
      }
    } else {
      await context.tracing.stop();
    }
  }
  await context.close();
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
      status: shiftStatus,
      steps,
      traces,
    },
    findings,
  };
}

async function captureStepEvidence(o: {
  page: Page;
  dir: string;
  screenshot: boolean;
  stepEvidence: boolean;
  console: Array<Record<string, unknown>>;
  network: Array<Record<string, unknown>>;
  secrets: Set<string>;
  rel: (p: string) => string;
}): Promise<StepEvidence> {
  const evidence: StepEvidence = {};
  if (!o.screenshot && !o.stepEvidence) return evidence;
  await mkdir(o.dir, { recursive: true });
  if (o.screenshot) {
    const path = join(o.dir, 'screenshot.png');
    try {
      await o.page.screenshot({
        path,
        fullPage: true,
        animations: 'disabled',
        caret: 'hide',
        timeout: 5000,
      });
      evidence.screenshot = o.rel(path);
    } catch {
      // page may be closed or crashed; the step result still records the failure
    }
  }
  if (o.stepEvidence) {
    const jsonl = (rows: Array<Record<string, unknown>>) =>
      rows.map((r) => redact(JSON.stringify(r), o.secrets)).join('\n') + (rows.length ? '\n' : '');
    const dom = join(o.dir, 'dom.html');
    await writeFile(dom, redact(await o.page.content().catch(() => ''), o.secrets));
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
