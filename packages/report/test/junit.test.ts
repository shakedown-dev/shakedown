import { PRODUCT } from '@shakedown-dev/core';
import { describe, expect, it } from 'vitest';
import { type RunResult, toJUnit } from '../src/index.js';

const run: RunResult = {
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
    allowUnapproved: true,
    unapprovedScripts: ['s'],
    rateLimit: { requestsPerSecond: 10, burst: 20 },
    userAgent: `${PRODUCT.name}/0.0.0`,
  },
  shifts: [
    {
      id: 'cashier/s',
      role: 'cashier',
      script: 's',
      scriptFile: 's.yaml',
      scriptStatus: 'draft',
      seed: 1,
      status: 'failed',
      traces: [],
      steps: [
        {
          index: 0,
          id: 'a',
          action: 'goto',
          status: 'passed',
          durationMs: 10,
          testLinks: 0,
          evidence: {},
        },
        {
          index: 1,
          id: 'b',
          action: 'expect',
          status: 'failed',
          failedCheck: 'expect text',
          error: 'expected "225.00" but got "200.00" <&>',
          durationMs: 20,
          testLinks: 1,
          evidence: { screenshot: 'shifts/x/steps/02-b/screenshot.png' },
        },
        {
          index: 2,
          id: 'c',
          action: 'click',
          status: 'skipped',
          durationMs: 0,
          testLinks: 0,
          evidence: {},
        },
      ],
    },
  ],
  findings: [],
};

describe('toJUnit', () => {
  const out = toJUnit(run);

  it('writes one testcase per step with failure and skipped markers', () => {
    expect(out).toContain('tests="3" failures="1" skipped="1"');
    expect(out).toContain('name="02 b"');
    expect(out).toContain('<skipped/>');
    expect(out).toContain('expected &quot;225.00&quot; but got &quot;200.00&quot; &lt;&amp;&gt;');
  });

  it('records the --allow-unapproved flag and the mode', () => {
    expect(out).toContain('<property name="allowUnapproved" value="true"/>');
    expect(out).toContain('<property name="mode" value="ci"/>');
    expect(out).not.toContain('DRAFT');
  });

  it('labels a draft Run in the suite names', () => {
    const draft = toJUnit({ ...run, options: { ...run.options, mode: 'draft' } });
    expect(draft).toContain(`<testsuites name="DRAFT ${PRODUCT.slug} r1"`);
    expect(draft).toContain('<testsuite name="[draft] cashier/s"');
    expect(draft).toContain('<property name="mode" value="draft"/>');
  });
});
