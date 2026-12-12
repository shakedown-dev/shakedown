import {
  checkTarget,
  defineTool,
  fail,
  HostRateLimiter,
  ok,
  type ToolContext,
  userAgent,
  VerificationCache,
} from '@shakedown-dev/core';
import {
  createDriver,
  type Driver,
  type DriverAction,
  type DriverSession,
} from '@shakedown-dev/drivers';
import { Perceiver } from '@shakedown-dev/perception';
import { envName, Target } from '@shakedown-dev/spec';
import { z } from 'zod';
import { loadConfig } from '../project.js';

/**
 * Screen tools: the perception ladder over a live app, for Discovery and compiling. Sessions
 * follow the same guardrails as a Run: target check before anything opens, the Shakedown
 * user-agent, per-host rate limiting, main-frame navigation only to allowed hosts.
 */

interface ScreenSession {
  session: DriverSession;
  eyes: Perceiver;
}

class Screens {
  #driver: Promise<Driver> | undefined;
  readonly sessions = new Map<string, ScreenSession>();

  driver(): Promise<Driver> {
    this.#driver ??= createDriver('web', { headless: process.env[envName('HEADED')] !== '1' });
    return this.#driver;
  }

  async closeAll(): Promise<void> {
    for (const s of this.sessions.values()) await s.session.close().catch(() => {});
    this.sessions.clear();
    if (this.#driver) await (await this.#driver).close().catch(() => {});
    this.#driver = undefined;
  }
}

function screens(ctx: ToolContext): Screens {
  return ctx.service('screens', () => {
    const s = new Screens();
    ctx.onClose(() => s.closeAll());
    return s;
  });
}

const Name = z
  .string()
  .regex(/^[a-z0-9_-]{1,40}$/)
  .default('main');

function get(ctx: ToolContext, name: string): ScreenSession | undefined {
  return screens(ctx).sessions.get(name);
}

const notOpen = (name: string) =>
  fail(`No screen "${name}" is open. Call screen_open first (it opens the app's base URL).`);

export const screenOpenTool = defineTool({
  name: 'screen_open',
  title: 'Open a screen',
  description:
    'Opens the running app in a fresh browser session (no cookies) at a path, and returns the compact view. Use one session per Role (name). Guardrails apply: only local or verified hosts.',
  phase: 'compile',
  input: z.strictObject({ name: Name, path: z.string().startsWith('/').default('/') }),
  async run(input, ctx) {
    const config = await loadConfig(ctx);
    const cache = new VerificationCache({ file: `${ctx.stateDir}/verification.json` });
    await cache.load();
    const target = await checkTarget(config.baseUrl, { targets: config.targets, cache });
    if (!target.allowed) return fail(target.message);
    const s = screens(ctx);
    const existing = s.sessions.get(input.name);
    if (existing) await existing.session.close().catch(() => {});
    const limiter = ctx.service('limiter', () => new HostRateLimiter(config.rateLimit));
    const allowed = new Set([target.host]);
    const session = await (await s.driver()).openSession({
      name: input.name,
      baseUrl: config.baseUrl,
      userAgent: userAgent(),
      timeoutMs: config.run.actionTimeoutMs,
      network: {
        checkNavigation: async (host) => {
          if (allowed.has(host)) return { allowed: true };
          const d = await checkTarget(`http://${host}/`, { targets: config.targets, cache });
          if (d.allowed) allowed.add(host);
          return d.allowed ? { allowed: true } : { allowed: false, message: d.message };
        },
        beforeRequest: (host) => limiter.acquire(host),
      },
      ...(config.run.clock ? { fixedTime: config.run.clock.fixedTime } : {}),
    });
    const eyes = new Perceiver(session);
    s.sessions.set(input.name, { session, eyes });
    const res = await session.perform({ kind: 'open', location: input.path });
    if (!res.ok)
      return fail(`Could not open ${input.path}: ${res.error}. Is the app running? (app_status)`);
    return ok(await eyes.look());
  },
});

export const screenLookTool = defineTool({
  name: 'screen_look',
  title: 'Look at the screen',
  description:
    'The compact view of the whole screen: interactive elements, test ids and headings with short refs (e12). mode "full" adds plain text. Prefer screen_act (returns a diff) and screen_query over repeated looks.',
  phase: 'compile',
  readOnly: true,
  input: z.strictObject({
    name: Name,
    mode: z.enum(['interactive', 'full']).default('interactive'),
  }),
  async run(input, ctx) {
    const s = get(ctx, input.name);
    return s ? ok(await s.eyes.look(input.mode)) : notOpen(input.name);
  },
});

export const screenQueryTool = defineTool({
  name: 'screen_query',
  title: 'Find on the screen',
  description:
    'Only the matching lines (by text, role or test id), including plain text the compact view leaves out, e.g. a total or a message.',
  phase: 'compile',
  readOnly: true,
  input: z.strictObject({
    name: Name,
    text: z.string().optional(),
    role: z.string().optional(),
    testid: z.string().optional(),
    limit: z.number().int().min(1).max(50).default(20),
  }),
  async run(input, ctx) {
    const s = get(ctx, input.name);
    if (!s) return notOpen(input.name);
    const q = {
      limit: input.limit,
      ...(input.text ? { text: input.text } : {}),
      ...(input.role ? { role: input.role } : {}),
      ...(input.testid ? { testid: input.testid } : {}),
    };
    return ok(await s.eyes.query(q));
  },
});

const Ref = z.string().regex(/^e\d+$/);
const Where = { ref: Ref.optional(), target: Target.optional() };
const Action = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('goto'), url: z.string().min(1) }),
  z.strictObject({ action: z.literal('click'), ...Where }),
  z.strictObject({ action: z.literal('fill'), ...Where, value: z.string() }),
  z.strictObject({ action: z.literal('select'), ...Where, value: z.string() }),
  z.strictObject({
    action: z.literal('waitFor'),
    ...Where,
    state: z.enum(['visible', 'hidden', 'attached', 'detached']).default('visible'),
  }),
]);
type Action = z.infer<typeof Action>;

function describeTarget(t: Target): string {
  return 'testid' in t
    ? `{ testid: ${t.testid} }`
    : `{ role: ${t.role}, name: ${JSON.stringify(t.name)} }`;
}

export const screenActTool = defineTool({
  name: 'screen_act',
  title: 'Act on the screen',
  description:
    "Runs a batch of typed actions (goto, click, fill, select, waitFor) by ref or target, stops at the first failure, and returns each action's stable Script target plus one diff of what changed. Batch several steps per call.",
  phase: 'compile',
  input: z.strictObject({ name: Name, actions: z.array(Action).min(1).max(20) }),
  async run(input, ctx) {
    const s = get(ctx, input.name);
    if (!s) return notOpen(input.name);
    if (!s.eyes.latest) await s.eyes.refresh();
    const lines: string[] = [];
    let failed = false;
    for (const [i, a] of input.actions.entries()) {
      const n = i + 1;
      let target: Target | undefined;
      if (a.action !== 'goto') {
        target = a.target ?? (a.ref ? s.eyes.target(a.ref) : undefined);
        if (!target) {
          lines.push(
            `${n} ${a.action}: ${a.ref ? `ref ${a.ref} has no stable target (no test id, no unique role + name); pick another element or pass a target` : 'needs a ref or a target'}`,
          );
          failed = true;
          break;
        }
      }
      const action = toDriverAction(a, target);
      const outcome = await s.session.perform(action);
      const blocked = s.session.takePolicyViolation();
      if (!outcome.ok || blocked) {
        lines.push(`${n} ${a.action} FAILED: ${blocked ?? (outcome.ok ? '' : outcome.error)}`);
        failed = true;
        break;
      }
      lines.push(`${n} ${a.action} ok${target ? `  target: ${describeTarget(target)}` : ''}`);
    }
    lines.push('', await s.eyes.changes());
    return failed ? { text: lines.join('\n'), isError: true } : ok(lines.join('\n'));
  },
});

function toDriverAction(a: Action, target: Target | undefined): DriverAction {
  switch (a.action) {
    case 'goto':
      return { kind: 'open', location: a.url };
    case 'click':
      return { kind: 'click', target: target as Target };
    case 'fill':
      return { kind: 'fill', target: target as Target, value: a.value };
    case 'select':
      return { kind: 'select', target: target as Target, value: a.value };
    case 'waitFor':
      return { kind: 'waitFor', target: target as Target, state: a.state };
  }
}

export const screenCropTool = defineTool({
  name: 'screen_crop',
  title: 'Picture of one element',
  description:
    'A small cropped image of one element by ref. Only when the text views cannot answer (charts, canvas, custom drawing).',
  phase: 'compile',
  readOnly: true,
  input: z.strictObject({
    name: Name,
    ref: Ref,
    maxWidth: z.number().int().min(50).max(800).default(400),
  }),
  async run(input, ctx) {
    const s = get(ctx, input.name);
    if (!s) return notOpen(input.name);
    const img = await s.eyes.crop(input.ref, input.maxWidth);
    if (!img) return fail(`Cannot crop ${input.ref}: unknown ref or the element has no size.`);
    return ok(`${input.ref}: ${img.width}x${img.height}`, [
      { data: img.data.toString('base64'), mimeType: img.mimeType },
    ]);
  },
});

export const screenShotTool = defineTool({
  name: 'screen_screenshot',
  title: 'Screenshot (last resort)',
  description:
    'The visible screen as a downscaled image. Last resort: costs far more than the text views.',
  phase: 'compile',
  readOnly: true,
  input: z.strictObject({ name: Name, maxWidth: z.number().int().min(200).max(1280).default(800) }),
  async run(input, ctx) {
    const s = get(ctx, input.name);
    if (!s) return notOpen(input.name);
    const img = await s.eyes.screenshot(input.maxWidth);
    if (!img) return fail('Could not capture the screen.');
    return ok(`screen: ${img.width}x${img.height}`, [
      { data: img.data.toString('base64'), mimeType: img.mimeType },
    ]);
  },
});

export const screenCloseTool = defineTool({
  name: 'screen_close',
  title: 'Close a screen',
  description: 'Closes a browser session.',
  phase: 'compile',
  input: z.strictObject({ name: Name }),
  async run(input, ctx) {
    const s = get(ctx, input.name);
    if (!s) return ok(`"${input.name}" was not open.`);
    await s.session.close();
    screens(ctx).sessions.delete(input.name);
    return ok(`Closed "${input.name}".`);
  },
});

export const SCREEN_TOOLS = [
  screenOpenTool,
  screenLookTool,
  screenQueryTool,
  screenActTool,
  screenCropTool,
  screenShotTool,
  screenCloseTool,
];
