import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import {
  AppProcess,
  checkTarget,
  defineTool,
  detectStartCommands,
  fail,
  HostRateLimiter,
  loadProject,
  ok,
  type ToolContext,
  VerificationCache,
} from '@shakedown-dev/core';
import { PRODUCT_MAP_FILE } from '@shakedown-dev/discovery';
import { writePlaywrightExport } from '@shakedown-dev/export';
import { collisionHints } from '@shakedown-dev/planner';
import { recordingsText } from '@shakedown-dev/recorder';
import {
  formatAgentReport,
  type RunResult,
  readRun,
  readTriage,
  toAgentReport,
} from '@shakedown-dev/report';
import {
  RunSetupError,
  resetState,
  runScripts,
  summarize,
  verifyRuns,
  warmDriver,
} from '@shakedown-dev/runner';
import { affectedScripts } from '@shakedown-dev/select';
import { Id, PRODUCT, parseSpec, RunMode } from '@shakedown-dev/spec';
import { stringify } from 'yaml';
import { z } from 'zod';
import { renderTask, type TaskId } from '../briefs.js';
import { loadConfig, PROJECT_FILE } from '../project.js';

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

/** The task the agent is on, so the size ledger can split by Discovery / Planner / Compiler. */
export function currentTask(ctx: ToolContext): { id: string } {
  return ctx.service('task', () => ({ id: 'setup' }));
}

/** What comes next, derived from the files alone: stateless and repeatable. */
export async function nextTask(
  ctx: ToolContext,
): Promise<{ task: TaskId | 'setup' | 'run'; why: string }> {
  if (!(await exists(join(ctx.specDir, PROJECT_FILE))))
    return { task: 'setup', why: `There is no ${PRODUCT.specDir}/${PRODUCT.configFile} yet.` };
  if (!(await exists(join(ctx.specDir, PRODUCT_MAP_FILE))))
    return { task: 'discover', why: 'There is no Product Map yet.' };
  const project = await loadProject(ctx.specDir);
  if (project.issues.length)
    return {
      task: 'setup',
      why: `Some ${PRODUCT.name} files are invalid; fix them first:\n${project.issues
        .slice(0, 10)
        .map((i) => `  - ${i.file} ${i.field}: ${i.message}`)
        .join('\n')}`,
    };
  const map = parseSpec(
    await readFile(join(ctx.specDir, PRODUCT_MAP_FILE), 'utf8'),
    PRODUCT_MAP_FILE,
  );
  const roles =
    map.ok && map.document.kind === 'ProductMap'
      ? [...new Set(map.document.value.features.flatMap((f) => f.roles))].sort()
      : [];
  const days = [...project.days.values()];
  const unplanned = roles.filter(
    (r) =>
      !(['normal', 'busy'] as const).every((v) =>
        days.some((d) => d.roles.includes(r) && d.variant === v),
      ),
  );
  if (unplanned.length)
    return {
      task: 'plan',
      why: `Roles without a normal and a busy Day: ${unplanned.join(', ')}. Plan those.`,
    };
  // Multi-user Days (D52): when a role pack lists collisions between Roles this app has, at least
  // one multi-user Day.
  if (map.ok && map.document.kind === 'ProductMap') {
    const wanted = collisionHints(map.document.value)
      .filter((h) => h.startsWith('collision'))
      .map((h) => /\[([^\]]+)\]/.exec(h)?.[1]?.split(' + ') ?? [])
      .filter((rs) => new Set(rs).size > 1);
    if (wanted.length && !days.some((d) => d.roles.length > 1 && d.timeline.length > 0))
      return {
        task: 'plan',
        why: `No multi-user Day yet. Role-pack collisions this app can have: ${wanted.map((rs) => rs.join(' + ')).join('; ')}. Write a multi-user Day for the most likely one (plan_context lists them), with a timeline, and submit the invariants it may break.`,
      };
  }
  const scriptRoles = new Map<string, Set<string>>();
  for (const { script } of project.scripts.values()) {
    if (!script.day) continue;
    const set = scriptRoles.get(script.day) ?? new Set<string>();
    set.add(script.role);
    scriptRoles.set(script.day, set);
  }
  const uncompiled = days
    .filter((d) => d.roles.some((r) => !scriptRoles.get(d.id)?.has(r)))
    .map((d) => d.id)
    .sort();
  if (uncompiled.length)
    return {
      task: 'compile',
      why: `Days without a Script: ${uncompiled.join(', ')}. Compile them one at a time, starting with ${uncompiled[0]}.`,
    };
  return { task: 'run', why: 'Every Day has a Script: run them (no AI needed).' };
}

async function setupText(ctx: ToolContext): Promise<string> {
  const found = await detectStartCommands(ctx.repoRoot);
  const lines = [
    `Task: set up ${PRODUCT.name} for this app (once).`,
    '',
    'Find how the app starts and where it listens, then call `init_project` with:',
    '  baseUrl: the local URL the app serves (localhost or a private address only)',
    '  start:   one of the detected start commands below (omit if the app is already running)',
    '  resetPath (optional): a POST endpoint that resets test data, if the app has one',
    '',
    found.length
      ? 'Detected start commands:'
      : 'No start command detected; start the app yourself and pass only baseUrl.',
  ];
  for (const c of found.slice(0, 6))
    lines.push(`  ${c.command}   (${c.source}${c.port ? `, port ${c.port}` : ''})`);
  return lines.join('\n');
}

export const nextTaskTool = defineTool({
  name: 'next_task',
  title: 'What to do next',
  description:
    'Call this first and after each submit. Works out the next step from the project files (setup, discover, plan, compile, run) and returns its brief.',
  phase: 'setup',
  readOnly: true,
  input: z.strictObject({}),
  async run(_input, ctx) {
    const next = await nextTask(ctx);
    currentTask(ctx).id = next.task;
    if (next.task === 'setup') return ok(await setupText(ctx));
    if (next.task === 'run')
      return ok(
        `${next.why}\nCall \`run_scripts\` (draft mode by default), then \`report\`. Export plain Playwright specs with \`export_playwright\`.`,
      );
    return ok(`${next.why}\n\n${renderTask(next.task)}`);
  },
});

export const getBriefTool = defineTool({
  name: 'get_brief',
  title: 'Get a task brief',
  description:
    'Returns a task brief by id (discover, plan, compile, extend, triage) with its steps, rules and output format. Pass recording ids to plan, compile or extend from how a person really used the app.',
  phase: 'setup',
  readOnly: true,
  input: z.strictObject({
    id: z.enum(['discover', 'plan', 'compile', 'extend', 'triage']),
    recordings: z.array(Id).optional().describe('recording ids to use as worked examples'),
  }),
  async run(input, ctx) {
    currentTask(ctx).id = input.id;
    if (!input.recordings?.length) {
      if (input.id === 'extend')
        return fail('The extend brief needs recordings: [ids] (see list_recordings).');
      return ok(renderTask(input.id));
    }
    if (input.id === 'discover' || input.id === 'triage')
      return fail(`Recordings help plan, compile and extend, not ${input.id}.`);
    const { text, missing } = await recordingsText(ctx.specDir, { ids: input.recordings });
    if (missing.length)
      return fail(`Unknown recording(s): ${missing.join(', ')}. See list_recordings.`);
    return ok(renderTask(input.id, { recordings: text }));
  },
});

export const initProjectTool = defineTool({
  name: 'init_project',
  title: `Create ${PRODUCT.configFile}`,
  description: `Writes ${PRODUCT.specDir}/${PRODUCT.configFile}: the app name, its local base URL, how to start it (a detected command only) and an optional reset endpoint. Refuses public hosts and existing files.`,
  phase: 'setup',
  input: z.strictObject({
    name: Id.optional(),
    baseUrl: z.url(),
    start: z.string().min(1).optional(),
    cwd: z.string().default('.'),
    readyPath: z.string().startsWith('/').default('/'),
    resetPath: z.string().startsWith('/').optional(),
  }),
  async run(input, ctx) {
    const file = join(ctx.specDir, PROJECT_FILE);
    if (await exists(file))
      return fail(
        `${PRODUCT.specDir}/${PROJECT_FILE} already exists; edit it by hand if it needs changing.`,
      );
    const cache = new VerificationCache({ file: join(ctx.stateDir, 'verification.json') });
    const target = await checkTarget(input.baseUrl, { targets: { allowedHosts: [] }, cache });
    if (!target.allowed)
      return fail(
        `${target.message}\nFor a first run, use the app on localhost or a private address.`,
      );
    if (input.start) {
      const found = await detectStartCommands(ctx.repoRoot, input.cwd);
      if (!found.some((c) => c.command === input.start))
        return fail(
          `"${input.start}" is not a start command ${PRODUCT.name} detected. Use one of: ${found.map((c) => c.command).join(', ') || '(none found)'}; or start the app yourself, omit start, and a human can add app.start to ${PRODUCT.configFile} later.`,
        );
    }
    const name =
      input.name ??
      (basename(ctx.repoRoot)
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+/, '') ||
        'app');
    const doc = {
      kind: 'Project',
      version: 1,
      name,
      baseUrl: input.baseUrl,
      ...(input.start
        ? { app: { start: input.start, cwd: input.cwd, readyPath: input.readyPath } }
        : {}),
      reset: input.resetPath
        ? { type: 'http', method: 'POST', path: input.resetPath }
        : { type: 'none' },
      run: { screenshots: 'issues', evidence: 'failures' },
      data: {},
    };
    const text = `# ${PRODUCT.name} project file. Written by init_project; review it like code.\n${stringify(doc, { lineWidth: 0 })}`;
    const parsed = parseSpec(text, PROJECT_FILE);
    if (!parsed.ok) return fail(parsed.issues.map((i) => `${i.field}: ${i.message}`).join('\n'));
    await mkdir(ctx.specDir, { recursive: true });
    await writeFile(file, text);
    return ok(
      `Wrote ${PRODUCT.specDir}/${PROJECT_FILE} (${name}, ${input.baseUrl}). Call next_task.`,
    );
  },
});

function app(ctx: ToolContext): AppProcess {
  return ctx.service('app', () => {
    const p = new AppProcess();
    ctx.onClose(() => p.stop());
    return p;
  });
}

export const appStartTool = defineTool({
  name: 'app_start',
  title: 'Start the app',
  description: `Starts the app with app.start from ${PRODUCT.configFile} and waits until it answers. Does nothing if the app already answers at baseUrl.`,
  phase: 'setup',
  input: z.strictObject({}),
  async run(_input, ctx) {
    const config = await loadConfig(ctx);
    if (await AppProcess.answers(config.baseUrl))
      return ok(`The app already answers at ${config.baseUrl}.`);
    if (!config.app)
      return fail(
        `Nothing answers at ${config.baseUrl} and ${PRODUCT.configFile} has no app.start. Start the app yourself (or ask the user to), then continue.`,
      );
    try {
      const status = await app(ctx).start(ctx.repoRoot, config.app, config.baseUrl);
      return ok(`Started "${status.command}" (pid ${status.pid}); answering at ${config.baseUrl}.`);
    } catch (e) {
      const last = app(ctx).status().output.slice(-8).join('\n');
      return fail(`${(e as Error).message}${last ? `\nLast output:\n${last}` : ''}`);
    }
  },
});

export const appStatusTool = defineTool({
  name: 'app_status',
  title: 'Is the app running?',
  description: `Whether the app answers, and the last lines it printed if ${PRODUCT.name} started it.`,
  phase: 'setup',
  readOnly: true,
  input: z.strictObject({}),
  async run(_input, ctx) {
    const config = await loadConfig(ctx);
    const answers = await AppProcess.answers(config.baseUrl);
    const s = app(ctx).status();
    return ok(
      [
        `${config.baseUrl}: ${answers ? 'answering' : 'not answering'}`,
        s.command
          ? `started by ${PRODUCT.name}: ${s.command} (${s.running ? 'running' : `exited ${s.exitCode}`})`
          : `not started by ${PRODUCT.name}`,
        ...(s.output.length ? ['last output:', ...s.output.slice(-8)] : []),
      ].join('\n'),
    );
  },
});

export const appResetTool = defineTool({
  name: 'app_reset',
  title: 'Reset test data',
  description:
    "Calls the project's reset hook so the app is back to its seeded state, as at the start of every Run. Do it before walking a Day.",
  phase: 'setup',
  input: z.strictObject({}),
  async run(_input, ctx) {
    const config = await loadConfig(ctx);
    if (config.reset.type === 'none')
      return fail(
        `${PRODUCT.configFile} has no reset hook (reset: none); walk the Day from the current state instead.`,
      );
    try {
      await resetState(
        config,
        config.baseUrl,
        ctx.service('limiter', () => new HostRateLimiter(config.rateLimit)),
      );
      return ok('Reset to seeded state.');
    } catch (e) {
      return fail((e as Error).message);
    }
  },
});

export const appStopTool = defineTool({
  name: 'app_stop',
  title: 'Stop the app',
  description: `Stops the app if ${PRODUCT.name} started it.`,
  phase: 'setup',
  input: z.strictObject({}),
  async run(_input, ctx) {
    await app(ctx).stop();
    return ok(`Stopped (if ${PRODUCT.name} had started it).`);
  },
});

export const validateYamlTool = defineTool({
  name: 'validate_yaml',
  title: 'Validate a spec file',
  description: `Checks YAML for any ${PRODUCT.name} file kind (Project, ProductMap, Role, Day, Script, Invariant) and returns problems with line and field. Writes nothing.`,
  phase: 'setup',
  readOnly: true,
  input: z.strictObject({ yaml: z.string().min(1) }),
  async run(input) {
    const r = parseSpec(input.yaml, 'submitted.yaml');
    if (r.ok) return ok(`Valid ${r.document.kind}.`);
    return fail(
      r.issues.map((i) => `line ${i.line} ${i.field || '(root)'}: ${i.message}`).join('\n'),
    );
  },
});

function captureSummary(result: RunResult, runDir: string, cwd: string): string {
  const lines: string[] = [];
  summarize(result, runDir, { out: (l) => lines.push(l), err: (l) => lines.push(l), cwd });
  return lines.join('\n');
}

/** Run output for the agent (D42): compact records per Finding and "Needs a look" item. */
async function agentSummary(
  result: RunResult,
  runDir: string,
  ctx: ToolContext,
  format: 'agent' | 'human',
): Promise<string> {
  if (format === 'human') return captureSummary(result, runDir, ctx.repoRoot);
  const project = await loadProject(ctx.specDir);
  const triage = await readTriage(runDir);
  return formatAgentReport(
    toAgentReport(result, {
      project,
      runDir,
      ...(triage ? { triage } : {}),
      cwd: ctx.repoRoot,
      specDir: relative(ctx.repoRoot, ctx.specDir).replaceAll('\\', '/') || '.',
    }),
  );
}

const Format = z
  .enum(['agent', 'human'])
  .default('agent')
  .describe('agent: compact records per Finding (default); human: the terminal summary');

export const runScriptsTool = defineTool({
  name: 'run_scripts',
  title: 'Run Scripts',
  description:
    'Runs compiled Scripts with the deterministic engine (no AI). Draft mode by default: drafts run and every result is labelled draft. verify reruns N times and flags any difference.',
  phase: 'run',
  input: z.strictObject({
    scripts: z.array(Id).default([]),
    mode: RunMode.default('draft'),
    verify: z.number().int().min(2).max(20).optional(),
    format: Format,
  }),
  async run(input, ctx) {
    const options = {
      projectDir: ctx.specDir,
      scripts: input.scripts,
      mode: input.mode,
      outDir: join(ctx.stateDir, 'runs'),
      verificationCacheFile: join(ctx.stateDir, 'verification.json'),
      baselines: { dir: join(ctx.stateDir, 'baselines'), write: 'missing' as const },
      driver: await warmDriver(ctx),
    };
    try {
      if (input.verify) {
        const v = await verifyRuns(options, input.verify);
        const head = v.stable
          ? `Repeatable: all ${input.verify} runs gave identical step results.`
          : `NOT repeatable: ${v.differences.length} step result(s) differed.\n${v.differences
              .slice(0, 10)
              .map((d) => `  run ${d.run}: expected "${d.expected}", got "${d.actual}"`)
              .join('\n')}`;
        return {
          text: `${head}\n\n${await agentSummary(v.baseline, v.runs[0]?.runDir ?? '', ctx, input.format)}`,
          ...(v.stable ? {} : { isError: true }),
        };
      }
      const { result, runDir } = await runScripts(options);
      return ok(await agentSummary(result, runDir, ctx, input.format));
    } catch (e) {
      if (e instanceof RunSetupError) return fail(e.message);
      throw e;
    }
  },
});

export const runAffectedTool = defineTool({
  name: 'run_affected',
  title: 'Run what the change affects',
  description:
    'After you change the app: works out from git (working tree vs HEAD, or vs base) which Days and Scripts the change can affect, says why, and runs only those (no AI). Returns Findings and "Needs a look" items in a compact form.',
  phase: 'run',
  input: z.strictObject({
    base: z
      .string()
      .min(1)
      .optional()
      .describe('git ref to compare with, e.g. main (default HEAD)'),
    mode: RunMode.default('draft'),
    format: Format,
  }),
  async run(input, ctx) {
    const project = await loadProject(ctx.specDir);
    if (project.issues.length)
      return fail(`Some ${PRODUCT.name} files are invalid; fix them first (validate_yaml).`);
    let picked: Awaited<ReturnType<typeof affectedScripts>>;
    try {
      picked = await affectedScripts({
        project,
        repoRoot: ctx.repoRoot,
        ...(input.base ? { base: input.base } : {}),
      });
    } catch (e) {
      return fail(`Can't read the change from git: ${(e as Error).message.split('\n')[0]}`);
    }
    if (!picked.scripts.length) return ok(picked.explanation);
    try {
      const { result, runDir } = await runScripts({
        projectDir: ctx.specDir,
        scripts: picked.scripts,
        mode: input.mode,
        outDir: join(ctx.stateDir, 'runs'),
        verificationCacheFile: join(ctx.stateDir, 'verification.json'),
        baselines: { dir: join(ctx.stateDir, 'baselines'), write: 'missing' },
        driver: await warmDriver(ctx),
      });
      return ok(
        `${picked.explanation}\n\n${await agentSummary(result, runDir, ctx, input.format)}`,
      );
    } catch (e) {
      if (e instanceof RunSetupError) return fail(e.message);
      throw e;
    }
  },
});

async function latestRun(
  ctx: ToolContext,
): Promise<{ dir: string; result: RunResult } | undefined> {
  const base = join(ctx.stateDir, 'runs');
  const ids = (await readdir(base).catch(() => [] as string[])).sort();
  const id = ids.at(-1);
  if (!id) return undefined;
  const result = await readRun(join(base, id));
  return { dir: join(base, id), result };
}

export const reportTool = defineTool({
  name: 'report',
  title: 'Latest report',
  description:
    'The latest Run: per Finding and "Needs a look" item, what happened, expected vs actual with its source, the step, where to look and a repro command.',
  phase: 'report',
  readOnly: true,
  input: z.strictObject({ format: Format }),
  async run(input, ctx) {
    const last = await latestRun(ctx);
    if (!last) return fail('No Runs yet. Call run_scripts first.');
    return ok(await agentSummary(last.result, last.dir, ctx, input.format));
  },
});

export const exportPlaywrightTool = defineTool({
  name: 'export_playwright',
  title: 'Export Playwright specs',
  description: `Writes plain Playwright .spec.ts files for every single-role Script (default folder ${PRODUCT.exportDir}).`,
  phase: 'report',
  input: z.strictObject({ out: z.string().default(PRODUCT.exportDir) }),
  async run(input, ctx) {
    try {
      const r = await writePlaywrightExport({
        projectDir: ctx.specDir,
        outDir: join(ctx.repoRoot, input.out),
        regenerate: `${PRODUCT.bin} export --playwright ${PRODUCT.specDir} --out ${input.out}`,
      });
      return ok(
        `Wrote ${r.files.length} file(s) to ${input.out}. Run with: npx playwright test -c ${input.out}${r.skipped.length ? `\nSkipped: ${r.skipped.map((s) => `${s.script} (${s.reason})`).join(', ')}` : ''}`,
      );
    } catch (e) {
      return fail((e as Error).message);
    }
  },
});

export const PROJECT_TOOLS = [
  nextTaskTool,
  getBriefTool,
  initProjectTool,
  appStartTool,
  appStatusTool,
  appResetTool,
  appStopTool,
  validateYamlTool,
  runScriptsTool,
  runAffectedTool,
  reportTool,
  exportPlaywrightTool,
];
