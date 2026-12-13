import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunResult } from '@shakedown-dev/report';
import { PRODUCT } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import {
  errorLines,
  RunSetupError,
  runCommand,
  setupErrorReport,
  summarize,
} from '../src/index.js';

const step = (id: string, tick: number, status = 'passed') => ({
  index: tick,
  id,
  action: 'click',
  dayStep: 'x',
  status,
  tick,
  durationMs: 1,
  testLinks: 0,
  evidence: {},
});
const shift = (id: string, day: string, status = 'passed') => ({
  id,
  role: id.split('/')[0]?.replace(/#\d+$/, ''),
  script: id.split('/')[1],
  scriptFile: '',
  scriptStatus: 'draft',
  day,
  seed: 1,
  status,
  steps: [step('a', 1), step('b', 9)],
  traces: [],
});

const run = {
  runId: '20261213T000000000Z-abcd1234',
  startedAt: '2026-12-13T00:00:00.000Z',
  finishedAt: '2026-12-13T00:00:43.800Z',
  status: 'failed',
  options: { mode: 'draft', allowUnapproved: false, unapprovedScripts: [] },
  baseUrl: 'http://127.0.0.1:1',
  shifts: [
    shift('moderator/like-wave-moderator', 'like-wave'),
    shift('follower#01/like-wave-follower', 'like-wave'),
    shift('moderator/moderator-normal', 'moderator-normal'),
    shift('moderator/moderator-busy', 'moderator-busy'),
  ],
  findings: [
    {
      id: 'invariant:thread-likes-match@reply-removed#like-wave',
      kind: 'invariant',
      severity: 'data-corruption',
      title: 'Invariant "thread-likes-match" broken at reply-removed: A thread counts its likes.',
      message: 'row 0: likeCount = 1, expected eq countedLikes (0)',
      evidence: [],
    },
    {
      id: 'invariant:thread-likes-match@end#like-wave',
      kind: 'invariant',
      severity: 'data-corruption',
      title: 'Invariant "thread-likes-match" broken at end: A thread counts its likes.',
      message: 'row 0: likeCount = 30, expected eq countedLikes (0)',
      evidence: [],
    },
  ],
  needsLook: [],
  worlds: [
    {
      id: 'like-wave',
      day: 'like-wave',
      shifts: ['moderator/like-wave-moderator', 'follower#01/like-wave-follower'],
    },
    { id: 'moderator-normal', shifts: ['moderator/moderator-normal'] },
    { id: 'moderator-busy', shifts: ['moderator/moderator-busy'] },
  ],
  invariants: [
    {
      id: 'thread-likes-match',
      description: 'A thread counts its likes.',
      checkpoint: 'reply-removed',
      world: 'like-wave',
      state: 'cited',
      status: 'failed',
      violations: [{ index: 0, field: 'likeCount', actual: 1, expected: 'eq countedLikes (0)' }],
      tick: 5,
    },
    {
      id: 'thread-likes-match',
      description: 'A thread counts its likes.',
      checkpoint: 'end',
      world: 'like-wave',
      state: 'cited',
      status: 'failed',
      violations: [{ index: 0, field: 'likeCount', actual: 30, expected: 'eq countedLikes (0)' }],
    },
  ],
} as unknown as RunResult;

describe('the Run summary (D64)', () => {
  it('shows a broken rule once, with every checkpoint inside, folds the passing Days, and says what to do next', () => {
    const lines: string[] = [];
    summarize(run, '/repo/.x/runs/abcd1234', {
      out: (l) => lines.push(l),
      err: (l) => lines.push(l),
      cwd: '/repo',
    });
    const text = lines.join('\n');
    expect(text.match(/F1 thread-likes-match/g)).toHaveLength(1);
    expect(text).not.toContain('F2');
    expect(text).toContain('at reply-removed: likeCount 1, expected eq countedLikes (0)');
    expect(text).toContain('at end: likeCount 30, expected eq countedLikes (0)');
    expect(text).toContain('✓ 2 more Days passed: moderator-normal, moderator-busy');
    expect(text).toMatch(
      /✗ Failed: 1 Finding in 1 of 3 Days\. 0 need a look\.\s+43\.8 s {2}AI calls 0/,
    );
    expect(text).toContain(`next: ${PRODUCT.bin} run ${PRODUCT.specDir} like-wave --bisect`);
    for (const l of lines) expect([...l].length, l).toBeLessThanOrEqual(80);
  });
});

describe('the Run summary at 120 columns', () => {
  it('uses the room: the passing Days by name, the output folder, the long draft notice', () => {
    const lines: string[] = [];
    summarize(run, '/repo/.x/runs/abcd1234', {
      out: (l) => lines.push(l),
      err: (l) => lines.push(l),
      cwd: '/repo',
      columns: 120,
    });
    const text = lines.join('\n');
    expect(text).toContain('Results are for a first look');
    expect(text).toContain('output .x/runs/abcd1234');
    expect(text).toContain('next: ');
    expect(text).toContain('find the exact step behind F1');
    for (const l of lines) expect([...l].length, l).toBeLessThanOrEqual(120);
  });
});

describe('errors (D64)', () => {
  it('say what happened, why, and the commands that fix it', () => {
    expect(errorLines({ what: 'No folder', why: 'Because.', fix: [['Run all', 'x run']] })).toEqual(
      ['✗ No folder', '  Because.', '', '  Run all:  x run'],
    );
  });

  it('an unreachable app exits 3 with the fix; other setup problems exit 2', () => {
    const r = setupErrorReport(
      new RunSetupError(
        'reset',
        'State reset failed: could not reach http://127.0.0.1:4330/api/reset (fetch failed). Is the app running?',
      ),
    );
    expect(r.code).toBe(3);
    expect(r.report.what).toBe('Nothing answers at http://127.0.0.1:4330, so no Shift started.');
    expect(r.report.fix?.map((f) => f[1])).toContain(`${PRODUCT.bin} run --start-app`);
    expect(setupErrorReport(new RunSetupError('selection', 'Unknown Script: nope.')).code).toBe(2);
  });

  it('a folder that does not exist is a usage error with the fix, not a stack trace', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'summary-'));
    const err: string[] = [];
    const code = await runCommand(
      'nope',
      [],
      { allowUnapproved: false, headed: false },
      { out: () => {}, err: (l) => err.push(l), cwd },
    );
    expect(code).toBe(2);
    expect(err[0]).toBe('✗ There is no folder named "nope" here, so nothing ran.');
    expect(err.join('\n')).toContain(`${PRODUCT.bin} init`);
  });
});
