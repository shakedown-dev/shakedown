// Built-in triage (D55): the same brief and tools the agent uses, with a model provider (a fake
// here). Notes are saved as built-in; run.json is untouched.
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRODUCT } from '@shakedown-dev/core';
import { FakeProvider, responsesFromToolCalls } from '@shakedown-dev/models';
import { type RunResult, readTriage, writeRunOutputs } from '@shakedown-dev/report';
import { describe, expect, it } from 'vitest';
import { runBuiltIn } from '../src/index.js';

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
    allowUnapproved: false,
    unapprovedScripts: [],
    rateLimit: { requestsPerSecond: 50, burst: 20 },
    userAgent: 'x',
  },
  shifts: [],
  findings: [
    {
      id: 'x',
      kind: 'error',
      severity: 'blocked-workflow',
      title: 't',
      message: 'checkout button did nothing',
      evidence: [],
    },
  ],
  needsLook: [],
};

describe('built-in triage', () => {
  it('runs the triage brief and saves advisory notes without touching the Run', async () => {
    const repo = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-bt-`));
    await mkdir(join(repo, PRODUCT.specDir), { recursive: true });
    const runDir = join(repo, PRODUCT.stateDir, 'runs', '20261211T000000000Z-r1');
    await writeRunOutputs(runDir, run);
    const before = await readFile(join(runDir, 'run.json'), 'utf8');
    const provider = new FakeProvider(
      responsesFromToolCalls(
        [
          { tool: 'get_brief', args: { id: 'triage' } },
          { tool: 'triage_context' },
          {
            tool: 'submit_triage',
            args: {
              notes: [
                { ref: 'F1', explanation: 'The click handler throws.', severityAdjustment: 0 },
              ],
            },
          },
        ],
        'One Finding: the checkout handler throws.',
      ),
    );
    const r = await runBuiltIn({ repoRoot: repo, provider, task: 'triage', cache: false });
    expect(r.stopped).toBe('done');
    const t = await readTriage(runDir);
    expect(t?.by).toBe('built-in');
    expect(t?.notes[0]?.ref).toBe('F1');
    expect(await readFile(join(runDir, 'run.json'), 'utf8')).toBe(before);
  });
});
