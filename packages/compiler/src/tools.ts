import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineTool, fail, lineDiff, loadProject, ok } from '@shakedown-dev/core';
import { RunSetupError, verifyRuns, warmDriver } from '@shakedown-dev/runner';
import { type Brief, type Day, Id, PRODUCT, Script, stripReview } from '@shakedown-dev/spec';
import { isMap, parse, parseDocument, stringify } from 'yaml';
import { z } from 'zod';

const PROJECT_FILE = PRODUCT.configFile;
const DATA_REF = /\$\{\s*data\.([A-Za-z0-9_.-]+)\s*\}/g;

function lookup(data: unknown, path: string): unknown {
  let cur: unknown = data;
  for (const k of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

/** Data keys (never values) a Script may reference, e.g. users.buyer.username. */
function dataKeys(data: unknown, prefix = ''): string[] {
  if (data === null || typeof data !== 'object' || Array.isArray(data))
    return prefix ? [prefix] : [];
  return Object.entries(data as Record<string, unknown>).flatMap(([k, v]) =>
    dataKeys(v, prefix ? `${prefix}.${k}` : k),
  );
}

export const compileContextTool = defineTool({
  name: 'compile_context',
  title: 'Context for compiling one Day',
  description:
    'The Day to compile (steps, routes, expected outcomes), its Role, the data keys Scripts can reference (values hidden) and any existing Script for it.',
  phase: 'compile',
  readOnly: true,
  input: z.strictObject({ day: Id, role: Id.optional() }),
  async run(input, ctx) {
    const project = await loadProject(ctx.specDir);
    const day = project.days.get(input.day);
    if (!day)
      return fail(
        `Unknown Day "${input.day}". Days: ${[...project.days.keys()].join(', ') || 'none'}`,
      );
    const multi = day.roles.length > 1;
    if (multi && !input.role) {
      const done = new Set(
        [...project.scripts.values()]
          .filter((s) => s.script.day === day.id)
          .map((s) => s.script.role),
      );
      return ok(
        `Day ${day.id} is multi-user: ${day.roles.join(', ')}. Compile one Script per Role: compile_context { day: ${day.id}, role } (still to do: ${day.roles.filter((r) => !done.has(r)).join(', ') || 'none'}).`,
      );
    }
    const role = input.role ?? (day.roles[0] as string);
    if (!day.roles.includes(role))
      return fail(`Role "${role}" is not in Day ${day.id} (${day.roles.join(', ')}).`);
    const existing = [...project.scripts.values()].find(
      (s) => s.script.day === day.id && s.script.role === role,
    );
    const keys = dataKeys(project.config?.data ?? {});
    const lines = [
      `Day ${day.id}: ${day.title} (${day.variant ?? 'normal'}, ${day.status})`,
      `role: ${role}   base URL: ${project.config?.baseUrl ?? '?'}`,
      '',
      'steps:',
      ...day.steps
        .filter((s) => s.role === role)
        .map(
          (s) =>
            `  ${s.id}: ${s.description}${s.routes.length ? `  [${s.routes.join(', ')}]` : ''}`,
        ),
      ...(multi
        ? [
            '',
            `other Roles at the same time: ${day.steps
              .filter((s) => s.role !== role)
              .map((s) => `${s.role}: ${s.id}`)
              .join('; ')}`,
            'sync steps this Script needs (from the Day timeline):',
            ...syncPlan(day, role).map((x) => `  ${x}`),
          ]
        : []),
      '',
      `data keys: ${keys.map((k) => `\${data.${k}}`).join(' ') || 'none yet'}`,
    ];
    if (!keys.some((k) => k.startsWith(`users.${role}.`)))
      lines.push(
        `No test account for ${role} yet. If the app needs a sign-in, find the seeded test account in the repo and call set_test_account.`,
      );
    const recs = [...project.recordings.values()].filter((r) => r.recording.role === role);
    if (recs.length)
      lines.push(
        '',
        `recordings of ${role} (reuse their targets; get_recording): ${recs.map((r) => r.recording.id).join(', ')}`,
      );
    lines.push(
      '',
      existing
        ? `existing Script: ${existing.script.id} (${existing.script.steps.length} steps, ${existing.script.status}); submitting the same id replaces it and shows the diff.`
        : `no Script yet; use id: ${multi ? `${day.id}-${role.replaceAll('_', '-')}` : day.id}`,
    );
    return ok(lines.join('\n'));
  },
});

export const setTestAccountTool = defineTool({
  name: 'set_test_account',
  title: 'Save a seeded test account',
  description: `Stores a seeded test account (from the app's seed data or docs) in ${PRODUCT.configFile} under data.users.<role>, so Scripts can use \${data.users.<role>.username} and .password. Never use a real person's credentials.`,
  phase: 'compile',
  input: z.strictObject({ role: Id, username: z.string().min(1), password: z.string().min(1) }),
  async run(input, ctx) {
    const file = join(ctx.specDir, PROJECT_FILE);
    const text = await readFile(file, 'utf8').catch(() => undefined);
    if (text === undefined) return fail(`No ${PRODUCT.configFile} yet: call next_task.`);
    const doc = parseDocument(text);
    if (!isMap(doc.get('data'))) doc.set('data', doc.createNode({}));
    doc.setIn(
      ['data', 'users', input.role],
      doc.createNode({ username: input.username, password: input.password }),
    );
    await writeFile(file, doc.toString({ lineWidth: 0 }));
    return ok(
      `Saved data.users.${input.role} (username, password) in ${PRODUCT.configFile}. Use \${data.users.${input.role}.username} and \${data.users.${input.role}.password}.`,
    );
  },
});

/** Problems with a Script against the project: refs, Day steps, data. Empty when fine. */
export async function checkScript(script: Script, specDir: string): Promise<string[]> {
  const project = await loadProject(specDir);
  const problems: string[] = [];
  if (!project.roles.has(script.role)) problems.push(`role: unknown Role "${script.role}"`);
  const day = script.day ? project.days.get(script.day) : undefined;
  if (!script.day) problems.push('day: a compiled Script names the Day it implements');
  else if (!day) problems.push(`day: unknown Day "${script.day}"`);
  if (day && !day.roles.includes(script.role))
    problems.push(`role: Day "${day.id}" is for ${day.roles.join(', ')}, not ${script.role}`);
  const data = { ...(project.config?.data ?? {}), ...script.data };
  script.steps.forEach((s, i) => {
    if (!s.dayStep)
      problems.push(`steps.${i}.dayStep: every step names the Day step it implements`);
    else if (day && !day.steps.some((d) => d.id === s.dayStep))
      problems.push(`steps.${i}.dayStep: "${s.dayStep}" is not a step of Day "${day.id}"`);
    // Value checks assert a Day expectation (D40); `visible` checks are structural.
    if (s.action === 'expect' && s.visible === undefined && day) {
      const ds = day.steps.find((d) => d.id === s.dayStep);
      const exp = ds?.expectations.find((e) => e.id === s.expectation);
      const check = s.text ?? s.value ?? s.count ?? s.url;
      if (!s.expectation)
        problems.push(
          `steps.${i}.expectation: a value check names the Day expectation it asserts (${ds?.expectations.map((e) => e.id).join(', ') || `add one to Day step "${s.dayStep}" first`})`,
        );
      else if (ds && !exp)
        problems.push(
          `steps.${i}.expectation: "${s.expectation}" is not an expectation of Day step "${s.dayStep}"`,
        );
      else if (
        exp?.value !== undefined &&
        check !== undefined &&
        String(exp.value) !== String(check)
      )
        problems.push(
          `steps.${i}: checks ${JSON.stringify(check)} but expectation "${exp.id}" says ${JSON.stringify(exp.value)}`,
        );
    }
    for (const m of JSON.stringify(s).matchAll(DATA_REF)) {
      const v = lookup(data, m[1] as string);
      if (v === undefined || typeof v === 'object')
        problems.push(`steps.${i}: \${data.${m[1]}} is not set (set_test_account, or Script data)`);
    }
  });
  if (day) {
    const covered = new Set(script.steps.map((s) => s.dayStep));
    const mine = day.steps.filter((d) => d.role === script.role);
    const missing = mine.filter((d) => !covered.has(d.id)).map((d) => d.id);
    if (missing.length) problems.push(`Day steps not compiled: ${missing.join(', ')}`);
    const others = script.steps.filter((x) => x.dayStep && !mine.some((d) => d.id === x.dayStep));
    if (others.length)
      problems.push(
        `steps ${others.map((x) => x.id).join(', ')}: implement another Role's Day steps; each Role has its own Script`,
      );
    problems.push(...syncProblems(script, day));
  }
  return problems;
}

/** The signal/waitFor steps a Role's Script needs for its Day's timeline (D26). */
export function syncPlan(day: Day, role: string): string[] {
  const out: string[] = [];
  for (const t of day.timeline) {
    if (t.by === role)
      out.push(
        `after the steps of "${t.after}": { action: signal, name: ${t.name}, dayStep: ${t.after} }`,
      );
    for (const u of t.unblocks)
      if (u.role === role)
        out.push(
          `in "${u.before}", before its actions (signing in may come first): { action: waitFor, signal: ${t.name}, dayStep: ${u.before} }`,
        );
  }
  return out;
}

function syncProblems(script: Script, day: Day): string[] {
  const problems: string[] = [];
  const steps = script.steps;
  const at = (dayStep: string) =>
    steps.map((x, i) => (x.dayStep === dayStep ? i : -1)).filter((i) => i >= 0);
  for (const t of day.timeline) {
    if (t.by === script.role) {
      const i = steps.findIndex((x) => x.action === 'signal' && x.name === t.name);
      const own = at(t.after);
      if (i < 0)
        problems.push(`timeline "${t.name}": add a signal step after Day step "${t.after}"`);
      else if (own.length && i < Math.max(...own.filter((k) => k !== i)))
        problems.push(
          `timeline "${t.name}": the signal must come after every step of "${t.after}"`,
        );
    }
    for (const u of t.unblocks) {
      if (u.role !== script.role) continue;
      const i = steps.findIndex((x) => x.action === 'waitFor' && x.signal === t.name);
      const own = at(u.before).filter((k) => k !== i);
      if (i < 0)
        problems.push(
          `timeline "${t.name}": add a waitFor { signal: ${t.name} } before Day step "${u.before}"`,
        );
      // Signing in may belong to the same Day step; what the wait guards must come after it.
      else if (own.length && i > Math.max(...own))
        problems.push(
          `timeline "${t.name}": the waitFor must come before the actions of "${u.before}"`,
        );
    }
  }
  return problems;
}

export const submitScriptTool = defineTool({
  name: 'submit_script',
  title: 'Submit a Script',
  description: `Validates a compiled Script (YAML), saves ${PRODUCT.specDir}/scripts/<id>.yaml as a draft, shows the diff against the previous version, then runs it 3 times with the deterministic engine and reports results and repeatability.`,
  phase: 'compile',
  input: z.strictObject({
    yaml: z.string().min(1),
    runs: z.number().int().min(2).max(10).default(3),
  }),
  async run(input, ctx) {
    let raw: Record<string, unknown>;
    try {
      raw = parse(input.yaml) as Record<string, unknown>;
    } catch (e) {
      return fail(`Not valid YAML: ${(e as Error).message.split('\n')[0]}`);
    }
    if (!raw || typeof raw !== 'object') return fail('Expected a Script mapping.');
    // Drafts only: whatever the submission says, a human approves later.
    const rest = stripReview(raw);
    const parsed = Script.safeParse({ kind: 'Script', version: 1, ...rest, status: 'draft' });
    if (!parsed.success)
      return fail(
        `Fix these and submit again:\n${parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n')}`,
      );
    const script = parsed.data;
    const dir = join(ctx.specDir, 'scripts');
    const file = join(dir, `${script.id}.yaml`);
    const before = await readFile(file, 'utf8').catch(() => undefined);
    const text = `# Script, compiled by ${PRODUCT.name}. status: draft until a human approves it.\n${stringify(script, { lineWidth: 0 })}`;
    await mkdir(dir, { recursive: true });
    await writeFile(file, text);
    const problems = await checkScript(script, ctx.specDir);
    if (problems.length) {
      return fail(
        `Saved, but fix these and submit again:\n${problems.map((p) => `  - ${p}`).join('\n')}`,
      );
    }
    const lines = [
      `Saved ${PRODUCT.specDir}/scripts/${script.id}.yaml (draft, ${script.steps.length} steps).`,
    ];
    if (before !== undefined) lines.push('changes:', lineDiff(before, text));
    // A multi-user Day runs as one world once every Role has its Script (D51).
    const project = await loadProject(ctx.specDir);
    const day = script.day ? project.days.get(script.day) : undefined;
    const siblings = day
      ? [...project.scripts.values()]
          .filter((x) => x.script.day === day.id)
          .map((x) => x.script.role)
      : [];
    const world = day && day.roles.length > 1 && day.roles.every((r) => siblings.includes(r));
    if (day && day.roles.length > 1 && !world)
      lines.push(
        `Multi-user Day ${day.id}: replaying this Script alone (its waits are skipped) until every Role has a Script (${day.roles.filter((r) => !siblings.includes(r)).join(', ')} still to do).`,
      );
    try {
      const v = await verifyRuns(
        {
          projectDir: ctx.specDir,
          scripts: world && day ? [day.id] : [script.id],
          mode: 'draft',
          outDir: join(ctx.stateDir, 'runs'),
          verificationCacheFile: join(ctx.stateDir, 'verification.json'),
          // A newly compiled Script's passing walk is the baseline healing compares with (D43).
          baselines: { dir: join(ctx.stateDir, 'baselines'), write: 'always' },
          driver: await warmDriver(ctx),
        },
        input.runs,
      );
      const shift = v.baseline.shifts.find((x) => x.script === script.id) ?? v.baseline.shifts[0];
      if (world) {
        const broken = v.baseline.findings.filter((f) => f.kind === 'invariant');
        const looks = (v.baseline.invariants ?? []).filter((c) => c.status === 'needs-look');
        lines.push(
          `Ran Day ${day?.id} as one world: ${v.baseline.shifts.map((x) => `${x.id} ${x.status}`).join(', ')}.`,
          broken.length
            ? `Invariants broken: ${broken.map((f) => f.title).join('; ')}. That is the collision: a Finding, keep the Scripts as they are.`
            : `Invariants: ${(v.baseline.invariants ?? []).length} checks, none broken${looks.length ? ` (${looks.length} need a look)` : ''}.`,
        );
      }
      const failedStep = shift?.steps.find((s) => s.status === 'failed' || s.status === 'stopped');
      lines.push(
        '',
        `${input.runs} runs: ${v.stable ? 'repeatable' : 'NOT repeatable'}; result: ${v.baseline.status}${shift ? ` (${shift.steps.filter((s) => s.status === 'passed').length}/${shift.steps.length} steps passed)` : ''}`,
      );
      if (!v.stable) {
        lines.push(
          'A Script must give the same result every time. Wait for elements (waitFor) instead of time, and avoid targets that change between runs.',
        );
        return { text: lines.join('\n'), isError: true };
      }
      if (failedStep) {
        const kind = failedStep.failedCheck?.startsWith('expect') ? 'check' : 'action';
        lines.push(
          `step "${failedStep.id}" failed: ${failedStep.error ?? failedStep.status}`,
          kind === 'check'
            ? 'If the expected value is what the Day and the business rules say, this is a Finding (a real bug): keep the Script as it is. If the expectation was wrong, fix it and submit again.'
            : 'An action failed: check the target with screen_query and submit again.',
        );
      }
    } catch (e) {
      if (e instanceof RunSetupError) return fail(`Saved, but it cannot run yet: ${e.message}`);
      throw e;
    }
    return ok(lines.join('\n'));
  },
});

export const COMPILER_TOOLS = [compileContextTool, setTestAccountTool, submitScriptTool];

export const COMPILE_BRIEF: Brief = {
  id: 'compile',
  version: '1.3.0',
  title: 'Compile a Day into a Script',
  goal: 'Walk the Day once in the running app and write a Script: exact, replayable typed steps with stable targets and checks of the outcomes the Day expects. The deterministic engine runs it from then on, with no AI.',
  inputs: [
    {
      name: 'recordings',
      description: 'Recordings of this Role (worked examples): their targets are known to work.',
    },
  ],
  steps: [
    'Pick a Day without a Script (next_task names one) and call `compile_context`. A multi-user Day needs one Script per Role: call it with `role` for each, and add the signal and waitFor steps it lists exactly where it says.',
    "If `compile_context` lists recordings of the Role, read them with `get_recording`: reuse their steps and targets where the Day follows the same flow, and walk only what they don't cover.",
    'If the role signs in and has no test account in data, find the seeded test account in the repo (seed data, fixtures, README) and call `set_test_account`.',
    '`app_start` if needed and `app_reset` for a clean world, then `screen_open` with name = the role and the start path.',
    'Do the Day with `screen_act`, several actions per call. Each result lists the stable target of every action and one diff of what changed; use `screen_query` to find a value. Avoid repeated `screen_look`.',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a Script data reference, shown to the agent
    'Write the Script: the actions you performed with their reported targets, `${data.users.<role>.username}` / `.password` for credentials, `dayStep` on every step, and an `expect` after each intent checking the outcome the Day states (from the business rule), not the value the screen showed. Every text/value/count/url check names the Day `expectation` it asserts and uses its value; `visible` checks need none.',
    'Submit with `submit_script`. It runs the Script 3 times. A failing check on a cited or confirmed expectation is a Finding: keep it, do not change the expected value to match the screen. A failing check on an unconfirmed one is "Needs a look": leave it for a human. Then call `next_task`.',
  ],
  rules: [
    'Only the typed actions: goto, click, fill, select, waitFor, expect (and signal for multi-user Days).',
    'Targets: test id first, else role + accessible name. Never text alone, never by position.',
    'No fixed waits; wait for an element instead. Every step names its dayStep.',
    "Never set status or approval fields; never use a real person's credentials.",
  ],
  tools: [
    'compile_context',
    'set_test_account',
    'read_file',
    'app_start',
    'app_reset',
    'screen_open',
    'screen_act',
    'screen_query',
    'screen_look',
    'submit_script',
  ],
  output: {
    kind: 'Script',
    submitWith: 'submit_script',
    example: `
id: member-busy
role: member
day: member-busy
steps:
  - { id: open-login, dayStep: sign-in, action: goto, url: /login }
  - { id: user, dayStep: sign-in, action: fill, target: { testid: login-email }, value: "\${data.users.member.username}" }
  - { id: pass, dayStep: sign-in, action: fill, target: { testid: login-password }, value: "\${data.users.member.password}" }
  - { id: submit, dayStep: sign-in, action: click, target: { role: button, name: Sign in } }
  - { id: book, dayStep: book-last-seat, action: click, target: { testid: book-class-12 } }
  - { id: seats-zero, dayStep: book-last-seat, action: expect, target: { testid: seats-left-12 }, text: "0", expectation: seats-zero }
  - { id: confirmed, dayStep: book-last-seat, action: expect, target: { testid: booking-status }, text: confirmed, expectation: booking-confirmed }
`,
  },
};
