import {
  type DriverAction,
  type DriverSession,
  type ElementProperty,
  type ElementReading,
  firstLine,
} from '@shakedown-dev/drivers';
import type { ScriptStep, Target } from '@shakedown-dev/spec';

export { firstLine };

export interface StepContext {
  session: DriverSession;
  timeoutMs: number;
  /** Interpolated values for fill/select/expect. */
  resolve: (s: string) => string;
}

export interface StepOutcome {
  ok: boolean;
  failedCheck?: string;
  error?: string;
  /** For a failed value check: what the step expected and what the screen showed. */
  expected?: string;
  /** Undefined when nothing could be read (the element is missing). */
  actual?: string;
}

export function describeTarget(target: Target): string {
  return 'testid' in target
    ? `[data-testid="${target.testid}"]`
    : `${target.role} "${target.name}"`;
}

const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Polls until `check` passes or time runs out; returns the last observed value. */
async function poll<T>(
  read: () => Promise<T>,
  check: (v: T) => boolean,
  timeoutMs: number,
): Promise<{ ok: boolean; last: T | undefined; error?: string }> {
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  let error: string | undefined;
  for (;;) {
    try {
      last = await read();
      error = undefined;
      if (check(last)) return { ok: true, last };
    } catch (e) {
      error = firstLine(e);
    }
    if (Date.now() >= deadline) return { ok: false, last, ...(error ? { error } : {}) };
    await new Promise((r) => setTimeout(r, 50));
  }
}

function pathOf(url: string, withSearch: boolean): string {
  const u = new URL(url);
  return withSearch ? `${u.pathname}${u.search}` : u.pathname;
}

/** The driver action for a step, with values resolved. Undefined for checks and sync steps. */
export function toDriverAction(
  step: ScriptStep,
  resolve: (s: string) => string,
): DriverAction | undefined {
  switch (step.action) {
    case 'goto':
      return { kind: 'open', location: resolve(step.url) };
    case 'click':
      return { kind: 'click', target: step.target };
    case 'fill':
      return { kind: 'fill', target: step.target, value: resolve(step.value) };
    case 'select':
      return { kind: 'select', target: step.target, value: resolve(step.value) };
    case 'waitFor':
      // Signal waits are handled by the shift clock in the Runner, never by a driver.
      return step.target
        ? { kind: 'waitFor', target: step.target, state: step.state ?? 'visible' }
        : undefined;
    case 'request':
      return {
        kind: 'request',
        method: step.method,
        location: resolve(step.path),
        ...(step.form
          ? { form: Object.fromEntries(Object.entries(step.form).map(([k, v]) => [k, resolve(v)])) }
          : {}),
        ...(step.json !== undefined
          ? { json: JSON.parse(resolve(JSON.stringify(step.json))) }
          : {}),
        ...(step.status !== undefined ? { expectStatus: step.status } : {}),
      };
    default:
      return undefined;
  }
}

/** Executes one Script step through the driver. Never throws: failures come back as an outcome. */
export async function executeStep(step: ScriptStep, ctx: StepContext): Promise<StepOutcome> {
  try {
    if (step.action === 'expect') return await expectStep(step, ctx);
    const action = toDriverAction(step, ctx.resolve);
    if (!action) return { ok: true };
    const outcome = await ctx.session.perform(action);
    return outcome.ok
      ? { ok: true }
      : { ok: false, failedCheck: step.action, error: outcome.error };
  } catch (e) {
    return { ok: false, failedCheck: step.action, error: firstLine(e) };
  }
}

async function expectStep(
  step: Extract<ScriptStep, { action: 'expect' }>,
  ctx: StepContext,
): Promise<StepOutcome> {
  const { session, timeoutMs } = ctx;
  const where = step.target ? describeTarget(step.target) : 'page';
  const read = <P extends ElementProperty>(p: P): Promise<ElementReading[P]> =>
    session.read(step.target as Target, p);

  const fail = (
    check: string,
    message: string,
    error?: string,
    values?: { expected: unknown; actual: unknown },
  ): StepOutcome => ({
    ok: false,
    failedCheck: `expect ${check}`,
    error: error && message.endsWith('got nothing') ? `${message} (${error})` : message,
    ...(values ? { expected: String(values.expected) } : {}),
    ...(values && values.actual !== undefined ? { actual: String(values.actual) } : {}),
  });

  if (step.url !== undefined) {
    const expected = ctx.resolve(step.url);
    const withSearch = expected.includes('?');
    const r = await poll(
      async () => pathOf(session.location(), withSearch),
      (v) => v === expected,
      timeoutMs,
    );
    return r.ok
      ? { ok: true }
      : fail('url', `expected URL path "${expected}" but was "${r.last}"`, undefined, {
          expected,
          actual: r.last,
        });
  }
  if (!step.target) return fail('target', 'expect step has no target');

  if (step.visible !== undefined) {
    const want = step.visible;
    const r = await poll(
      () => read('visible'),
      (v) => v === want,
      timeoutMs,
    );
    return r.ok
      ? { ok: true }
      : fail('visible', `expected ${where} to be ${want ? 'visible' : 'hidden'}`);
  }
  if (step.text !== undefined) {
    const expected = normalize(ctx.resolve(step.text));
    const r = await poll(
      async () => normalize(await read('text')),
      (v) => v === expected,
      timeoutMs,
    );
    return r.ok
      ? { ok: true }
      : fail(
          'text',
          `expected ${where} text "${expected}" but ${r.last === undefined ? 'got nothing' : `got "${r.last}"`}`,
          r.error,
          { expected, actual: r.last },
        );
  }
  if (step.value !== undefined) {
    const expected = ctx.resolve(step.value);
    const r = await poll(
      () => read('value'),
      (v) => v === expected,
      timeoutMs,
    );
    return r.ok
      ? { ok: true }
      : fail(
          'value',
          `expected ${where} value "${expected}" but ${r.last === undefined ? 'got nothing' : `got "${r.last}"`}`,
          r.error,
          { expected, actual: r.last },
        );
  }
  if (step.count !== undefined) {
    const expected = step.count;
    const r = await poll(
      () => read('count'),
      (v) => v === expected,
      timeoutMs,
    );
    return r.ok
      ? { ok: true }
      : fail('count', `expected ${expected} of ${where} but found ${r.last}`, undefined, {
          expected,
          actual: r.last,
        });
  }
  return fail('unknown', 'expect step has no check');
}
