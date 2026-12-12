// Triage never changes pass/fail (D55): notes live in triage.json next to run.json; run.json,
// junit.xml and the Run's status are byte-for-byte the same after triage, whatever the notes say.
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createToolContext, PRODUCT } from '@shakedown-dev/core';
import { type RunResult, readRun, readTriage, writeRunOutputs } from '@shakedown-dev/report';
import { describe, expect, it } from 'vitest';
import { adjustSeverity, submitTriageTool, TRIAGE_BRIEF, TRIAGE_TOOLS } from '../src/index.js';

function fixtureRun(status: RunResult['status']): RunResult {
  return {
    schema: `${PRODUCT.slug}.run/v1`,
    runId: 'r1',
    toolVersion: '0.0.0',
    project: 'demo',
    baseUrl: 'http://127.0.0.1:1',
    target: { host: '127.0.0.1', reason: 'loopback' },
    startedAt: '2026-12-11T00:00:00.000Z',
    finishedAt: '2026-12-11T00:00:01.000Z',
    status,
    options: {
      screenshots: 'issues',
      evidence: 'failures',
      mode: 'ci',
      allowUnapproved: false,
      unapprovedScripts: [],
      rateLimit: { requestsPerSecond: 50, burst: 20 },
      userAgent: 'x',
    },
    shifts: [
      {
        id: 'buyer/s',
        role: 'buyer',
        script: 's',
        scriptFile: 's.yaml',
        scriptStatus: 'approved',
        seed: 1,
        status: status === 'passed' ? 'passed' : 'failed',
        traces: [],
        steps: [
          {
            index: 0,
            id: 'total',
            action: 'expect',
            status: status === 'passed' ? 'passed' : 'failed',
            failedCheck: 'expect text',
            expected: '19.49',
            actual: '22.99',
            durationMs: 1,
            testLinks: 0,
            evidence: {},
          },
        ],
      },
    ],
    findings:
      status === 'passed'
        ? []
        : [
            {
              id: 'buyer/s#total',
              kind: 'assertion',
              severity: 'wrong-value',
              title: 't',
              message: 'm',
              shift: 'buyer/s',
              stepId: 'total',
              evidence: [],
            },
            {
              id: 'buyer/s#total-2',
              kind: 'assertion',
              severity: 'wrong-value',
              title: 't',
              message: 'm',
              shift: 'buyer/s',
              stepId: 'total',
              evidence: [],
            },
          ],
    needsLook: [],
  };
}

async function setup(status: RunResult['status']) {
  const repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-triage-`));
  const stateDir = join(repo, PRODUCT.stateDir);
  const runDir = join(stateDir, 'runs', '20261211T000000000Z-r1');
  await mkdir(runDir, { recursive: true });
  await writeRunOutputs(runDir, fixtureRun(status));
  const ctx = createToolContext({ repoRoot: repo, stateDir });
  return { ctx, runDir };
}

describe('triage never changes pass/fail', () => {
  it('leaves run.json, junit.xml and the status exactly as they were', async () => {
    const { ctx, runDir } = await setup('failed');
    const before = {
      json: await readFile(join(runDir, 'run.json'), 'utf8'),
      junit: await readFile(join(runDir, 'junit.xml'), 'utf8'),
    };
    const r = await submitTriageTool.run(
      submitTriageTool.input.parse({
        notes: [
          {
            ref: 'F1',
            explanation: 'Charged the old price.',
            severityAdjustment: 1,
            reason: 'money recorded wrong',
          },
          { ref: 'F2', explanation: 'Same bug.', duplicateOf: 'F1' },
        ],
      }),
      ctx,
    );
    expect(r.isError).toBeFalsy();
    expect(await readFile(join(runDir, 'run.json'), 'utf8')).toBe(before.json);
    expect(await readFile(join(runDir, 'junit.xml'), 'utf8')).toBe(before.junit);
    expect((await readRun(runDir)).status).toBe('failed');
    const t = await readTriage(runDir);
    expect(t?.notes[0]?.adjustedSeverity).toBe('blocked-workflow');
    expect(t?.notes[1]?.duplicateOf).toBe('F1');
    expect(t?.by).toBe('agent');
  });

  it('has no way to say "passed": unknown keys are refused', () => {
    for (const key of ['status', 'passed', 'pass', 'result', 'severity'])
      expect(
        submitTriageTool.input.safeParse({
          notes: [{ ref: 'F1', explanation: 'x', [key]: 'passed' }],
        }).success,
      ).toBe(false);
  });

  it('moves severity by at most one level and refuses unreasoned or unknown changes', async () => {
    const { ctx } = await setup('failed');
    expect(
      submitTriageTool.input.safeParse({
        notes: [{ ref: 'F1', explanation: 'x', severityAdjustment: 2 }],
      }).success,
    ).toBe(false);
    const noReason = await submitTriageTool.run(
      submitTriageTool.input.parse({
        notes: [{ ref: 'F1', explanation: 'x', severityAdjustment: -1 }],
      }),
      ctx,
    );
    expect(noReason.isError).toBe(true);
    const unknown = await submitTriageTool.run(
      submitTriageTool.input.parse({ notes: [{ ref: 'F9', explanation: 'x' }] }),
      ctx,
    );
    expect(unknown.isError).toBe(true);
    expect(adjustSeverity('data-corruption', 1)).toBe('data-corruption');
    expect(adjustSeverity('cosmetic', -1)).toBe('cosmetic');
    expect(adjustSeverity('wrong-value', -1)).toBe('friction');
  });

  it('the brief only names tools that exist', () => {
    const names = new Set([...TRIAGE_TOOLS.map((t) => t.name), 'read_file']);
    for (const t of TRIAGE_BRIEF.tools) expect(names.has(t)).toBe(true);
  });
});
