import type { ScriptStep, Target } from '@shakedown-dev/spec';
import type { Locator, Page } from 'playwright';

export interface StepContext {
  page: Page;
  baseUrl: string;
  timeoutMs: number;
  /** Interpolated values for fill/select/expect. */
  resolve: (s: string) => string;
}

export interface StepOutcome {
  ok: boolean;
  failedCheck?: string;
  error?: string;
}

export function locate(page: Page, target: Target): Locator {
  if ('testid' in target) return page.getByTestId(target.testid);
  return page.getByRole(target.role as Parameters<Page['getByRole']>[0], {
    name: target.name,
    exact: true,
  });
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

export function firstLine(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return (msg.split('\n').find((l) => l.trim()) ?? msg).trim();
}

function pathOf(url: string, withSearch: boolean): string {
  const u = new URL(url);
  return withSearch ? `${u.pathname}${u.search}` : u.pathname;
}

/** Executes one Script step. Never throws: failures come back as an outcome. */
export async function executeStep(step: ScriptStep, ctx: StepContext): Promise<StepOutcome> {
  const { page, timeoutMs } = ctx;
  try {
    switch (step.action) {
      case 'goto': {
        const url = new URL(ctx.resolve(step.url), ctx.baseUrl).toString();
        await page.goto(url, { timeout: timeoutMs, waitUntil: 'load' });
        return { ok: true };
      }
      case 'click':
        await locate(page, step.target).click({ timeout: timeoutMs });
        await page.waitForLoadState('load', { timeout: timeoutMs });
        return { ok: true };
      case 'fill':
        await locate(page, step.target).fill(ctx.resolve(step.value), { timeout: timeoutMs });
        return { ok: true };
      case 'select':
        await locate(page, step.target).selectOption(ctx.resolve(step.value), {
          timeout: timeoutMs,
        });
        return { ok: true };
      case 'waitFor':
        // Signal waits are handled by the shift clock in the Runner, never here.
        if (!step.target) return { ok: true };
        await locate(page, step.target).waitFor({
          state: step.state ?? 'visible',
          timeout: timeoutMs,
        });
        return { ok: true };
      case 'signal':
        return { ok: true };
      case 'expect':
        return await expectStep(step, ctx);
    }
  } catch (e) {
    return { ok: false, failedCheck: step.action, error: firstLine(e) };
  }
}

async function expectStep(
  step: Extract<ScriptStep, { action: 'expect' }>,
  ctx: StepContext,
): Promise<StepOutcome> {
  const { page, timeoutMs } = ctx;
  const target = step.target ? locate(page, step.target) : undefined;
  const where = step.target ? describeTarget(step.target) : 'page';

  const fail = (check: string, message: string, error?: string): StepOutcome => ({
    ok: false,
    failedCheck: `expect ${check}`,
    error: error && message.endsWith('got nothing') ? `${message} (${error})` : message,
  });

  if (step.url !== undefined) {
    const expected = ctx.resolve(step.url);
    const withSearch = expected.includes('?');
    const r = await poll(
      async () => pathOf(page.url(), withSearch),
      (v) => v === expected,
      timeoutMs,
    );
    return r.ok ? { ok: true } : fail('url', `expected URL path "${expected}" but was "${r.last}"`);
  }
  if (!target) return fail('target', 'expect step has no target');

  if (step.visible !== undefined) {
    const want = step.visible;
    const r = await poll(
      () => target.isVisible(),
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
      // biome-ignore lint/performance/useDomNodeTextContent: Playwright locator; rendered text is what a user sees
      async () => normalize(await target.innerText({ timeout: 250 })),
      (v) => v === expected,
      timeoutMs,
    );
    return r.ok
      ? { ok: true }
      : fail(
          'text',
          `expected ${where} text "${expected}" but ${r.last === undefined ? 'got nothing' : `got "${r.last}"`}`,
          r.error,
        );
  }
  if (step.value !== undefined) {
    const expected = ctx.resolve(step.value);
    const r = await poll(
      () => target.inputValue({ timeout: 250 }),
      (v) => v === expected,
      timeoutMs,
    );
    return r.ok
      ? { ok: true }
      : fail(
          'value',
          `expected ${where} value "${expected}" but ${r.last === undefined ? 'got nothing' : `got "${r.last}"`}`,
          r.error,
        );
  }
  if (step.count !== undefined) {
    const expected = step.count;
    const r = await poll(
      () => target.count(),
      (v) => v === expected,
      timeoutMs,
    );
    return r.ok
      ? { ok: true }
      : fail('count', `expected ${expected} of ${where} but found ${r.last}`);
  }
  return fail('unknown', 'expect step has no check');
}
