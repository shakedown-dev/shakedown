import { PRODUCT } from '@shakedown-dev/core';
import { describe, expect, it } from 'vitest';
import { type RunResult, roleOf, type StepResult, toAgentReport } from '../src/index.js';

const step = (
  id: string,
  action: string,
  tick: number,
  extra: Partial<StepResult> = {},
): StepResult => ({
  index: tick,
  id,
  action,
  status: 'passed',
  tick,
  durationMs: 1,
  testLinks: 0,
  evidence: {},
  ...extra,
});

const base = (): RunResult => ({
  schema: `${PRODUCT.slug}.run/v1`,
  runId: 'r1',
  toolVersion: '0.0.0',
  project: 'demo',
  baseUrl: 'http://127.0.0.1:1',
  target: { host: '127.0.0.1', reason: 'loopback' },
  startedAt: '2026-12-11T00:00:00.000Z',
  finishedAt: '2026-12-11T00:00:01.000Z',
  status: 'failed',
  options: {
    screenshots: 'issues',
    evidence: 'failures',
    mode: 'ci',
    allowUnapproved: false,
    unapprovedScripts: [],
    rateLimit: { requestsPerSecond: 50, burst: 20 },
    userAgent: 'x',
  },
  shifts: [],
  findings: [],
  needsLook: [],
});

describe('plain-language summaries (D55)', () => {
  it('says what was expected, what happened and where, for a value check', () => {
    const run = base();
    run.shifts = [
      {
        id: 'buyer/checkout',
        role: 'buyer',
        script: 'checkout',
        scriptFile: 'x.yaml',
        scriptStatus: 'approved',
        seed: 1,
        status: 'failed',
        traces: [],
        steps: [
          step('open', 'goto', 1),
          step('total', 'expect', 2, {
            status: 'failed',
            failedCheck: 'expect text',
            expected: '19.49',
            actual: '22.99',
          }),
        ],
      },
    ];
    run.findings = [
      {
        id: 'buyer/checkout#total',
        kind: 'assertion',
        severity: 'wrong-value',
        title: 't',
        message: 'expected "19.49", got "22.99"',
        shift: 'buyer/checkout',
        stepId: 'total',
        evidence: [],
      },
    ];
    const [issue] = toAgentReport(run).issues;
    expect(issue?.summary).toBe(
      'buyer expected "19.49" at step "total", but the screen showed "22.99".',
    );
  });

  it("a broken invariant names each Role's last steps before the check, and the bisect step", () => {
    const run = base();
    const shift = (id: string, role: string, steps: StepResult[]) => ({
      id,
      role,
      script: id.split('/')[1] as string,
      scriptFile: 'x.yaml',
      scriptStatus: 'approved' as const,
      seed: 1,
      status: 'passed' as const,
      traces: [],
      steps,
    });
    run.shifts = [
      shift('buyer/b', 'buyer', [
        step('add', 'click', 1),
        step('cart', 'goto', 3),
        step('pay', 'click', 5),
        step('late', 'click', 9),
      ]),
      shift('seller/s', 'seller', [
        step('open', 'goto', 2),
        step('price', 'fill', 4),
        step('save', 'click', 6),
      ]),
    ];
    run.worlds = [{ id: 'day', day: 'day', shifts: ['buyer/b', 'seller/s'] }];
    run.invariants = [
      {
        id: 'charged',
        description: 'charged equals recorded',
        checkpoint: 'end',
        world: 'day',
        state: 'cited',
        status: 'failed',
        violations: [{ index: 0, field: 'chargedCents', actual: 1949, expected: 'eq totalCents' }],
        tick: 6,
      },
    ];
    run.findings = [
      {
        id: 'invariant:charged@end',
        kind: 'invariant',
        severity: 'data-corruption',
        title: 't',
        message: 'm',
        evidence: [],
      },
    ];
    let [issue] = toAgentReport(run, { recentSteps: 2 }).issues;
    expect(issue?.invariant?.before).toEqual([
      'buyer: goto (step "cart", tick 3)',
      'seller: fill (step "price", tick 4)',
      'buyer: click (step "pay", tick 5)',
      'seller: click (step "save", tick 6)',
    ]);
    expect(issue?.summary).toContain(
      'did not hold at the end of the Day while buyer, seller acted together',
    );
    run.bisect = [
      {
        invariant: 'charged',
        world: 'day',
        probes: 6,
        lastPassedTick: 4,
        firstBrokenTick: 5,
        step: { shift: 'buyer/b', stepId: 'pay', action: 'click' },
      },
    ];
    [issue] = toAgentReport(run).issues;
    expect(issue?.summary).toContain(
      'It first broke right after buyer/b: click (step pay, tick 5).',
    );
  });

  it('names crowd members plainly', () => {
    expect(roleOf('follower#07/like')).toBe('follower #7');
    expect(roleOf('buyer/x')).toBe('buyer');
  });
});
