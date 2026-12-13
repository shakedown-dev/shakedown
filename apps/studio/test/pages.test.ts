import type { AgentIssue, RunResult } from '@shakedown-dev/report';
import { describe, expect, it } from 'vitest';
import { clock, groupIssues } from '../src/data.js';
import { multiLivePage } from '../src/live-page.js';
import { daysPage } from '../src/pages-spec.js';
import { swimlane, ticks } from '../src/swimlane.js';
import { CSS, page, type ShellContext } from '../src/ui.js';

const ctx: ShellContext = {
  project: 'demo',
  baseUrl: 'http://127.0.0.1:4330',
  counts: { runs: 1, days: 1, roles: 1, rules: 0, recordings: 0, approvals: 1 },
};
const shell = { ctx };

const project = {
  root: '/x',
  config: undefined,
  configFile: undefined,
  productMap: undefined,
  roles: new Map(),
  days: new Map([
    [
      'ar',
      {
        kind: 'Day',
        version: 1,
        id: 'ar',
        title: 'يوم مزدحم في الصيدلية',
        description: 'الكاشير يبيع أثناء استلام الشحنة',
        roles: ['cashier'],
        status: 'draft',
        timeline: [],
        steps: [
          {
            id: 's',
            role: 'cashier',
            description: 'يبيع عشر علب',
            routes: [],
            testLinks: [],
            expectations: [],
          },
        ],
      },
    ],
  ]),
  dayFiles: new Map(),
  scripts: new Map(),
  invariants: new Map(),
  invariantFiles: new Map(),
  recordings: new Map(),
  staleApprovals: [],
  issues: [],
} as never;

const step = (id: string, tick: number, action = 'click', status = 'passed', dayStep = 'work') => ({
  index: tick,
  id,
  action,
  dayStep,
  status,
  tick,
  durationMs: 1,
  testLinks: 0,
  evidence: {},
});

const run = {
  runId: '20261213T000000000Z-abcd1234',
  startedAt: '2026-12-13T00:00:00Z',
  finishedAt: '2026-12-13T00:00:10Z',
  status: 'failed',
  options: { mode: 'draft' },
  shifts: [
    {
      id: 'moderator/s1',
      role: 'moderator',
      script: 's1',
      day: 'w',
      steps: [
        step('a', 2),
        step('wait', 40, 'waitFor'),
        step('remove', 50, 'click', 'passed', 'remove-spam'),
      ],
    },
    {
      id: 'follower#01/s2',
      role: 'follower',
      member: 1,
      script: 's2',
      day: 'w',
      steps: [step('like', 10, 'request', 'passed', 'like')],
    },
    {
      id: 'follower#02/s2',
      role: 'follower',
      member: 2,
      script: 's2',
      day: 'w',
      steps: [step('like', 60, 'request', 'failed', 'like')],
    },
  ],
  worlds: [{ id: 'w', day: 'w', shifts: ['moderator/s1', 'follower#01/s2', 'follower#02/s2'] }],
  invariants: [
    {
      id: 'likes-match',
      description: '',
      checkpoint: 'removed',
      world: 'w',
      state: 'cited',
      status: 'failed',
      violations: [],
      tick: 50,
    },
    {
      id: 'likes-match',
      description: '',
      checkpoint: 'end',
      world: 'w',
      state: 'cited',
      status: 'failed',
      violations: [],
    },
  ],
} as unknown as RunResult;

const issue = (checkpoint: string): AgentIssue =>
  ({
    ref: '',
    kind: 'finding',
    shift: 'moderator/s1',
    script: 's1',
    step: 'remove',
    what: 'x',
    summary: `broke at ${checkpoint}`,
    likely: [],
    repro: 'repro',
    invariant: { id: 'likes-match', says: 'Likes match.', checkpoint, world: 'w', state: 'cited' },
  }) as AgentIssue;

describe('Studio pages (D63)', () => {
  it('lay out user text by its own direction, so Arabic reads right to left', () => {
    const html = daysPage(
      { project, runs: [], ui: { token: 't', reviewer: { ok: true, name: 'x' } }, repoRoot: '/x' },
      new URLSearchParams(),
      shell,
    );
    expect(html).toContain('<bdi>يوم مزدحم في الصيدلية</bdi>');
  });

  it('are keyboard usable: a skip link, labelled navigation and breadcrumbs, visible focus, no click-only controls', () => {
    for (const html of [
      page('x', '<p>x</p>', { ...shell, active: 'runs', crumbs: [['Runs']] }),
      multiLivePage([{ id: 'd', label: 'D', multi: true }], undefined, shell),
    ]) {
      expect(html).toMatch(/<a class="skip" href="#main">/);
      expect(html).toContain('<nav class="side" aria-label="Studio">');
      expect(html).toContain('<nav class="crumbs" aria-label="Breadcrumb">');
      expect(html).toContain(':focus-visible{outline:2px solid var(--focus)');
      expect(html).not.toMatch(/<(div|span|tr)[^>]*onclick/i);
      expect(html).toContain('prefers-reduced-motion');
      expect(html).toContain('<dialog id="keys"');
    }
  });

  it('keep the readability floor: no text below 12 px anywhere in the stylesheet', () => {
    const sizes = [...CSS.matchAll(/font(?:-size)?:[^;}]*?(\d+(?:\.\d+)?)px/g)].map((m) =>
      Number(m[1]),
    );
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
  });

  it('stay within their budgets: CSS and script per page', () => {
    const html = page('x', '', { ...shell, active: 'runs', crumbs: [['Runs']] });
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
    const js = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('');
    expect(css.length).toBeLessThan(20_000);
    expect(js.length).toBeLessThan(4_000);
    const live = multiLivePage([], undefined, shell);
    const liveJs = [...live.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('');
    expect(liveJs.length).toBeLessThan(14_000);
  });
});

describe('Findings', () => {
  it('are one per broken rule in a Day, with every check that caught it inside', () => {
    const groups = groupIssues([issue('removed'), issue('end')], run);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.ref).toBe('F1');
    expect(groups[0]?.issues).toHaveLength(2);
    expect(groups[0]?.checks.map((c) => c.checkpoint)).toEqual(['removed', 'end']);
  });
});

describe('The shift clock', () => {
  it('has one lane per Role, a crowd as one lane, waits as waits and failures kept', () => {
    const c = clock(run, 'w');
    expect(c.lanes.map((l) => [l.role, l.members])).toEqual([
      ['moderator', 1],
      ['follower', 2],
    ]);
    expect(c.lanes[0]?.segments.map((s) => s.kind)).toEqual(['act', 'wait', 'act']);
    expect(c.lanes[1]?.segments.some((s) => s.kind === 'fail')).toBe(true);
    expect(c.marks.filter((m) => m.kind === 'fail').map((m) => m.tick)).toEqual([50, 60]);
  });

  it('never puts text inside a bar: labels only in their own strip, cut to the bar', () => {
    const c = clock(run, 'w');
    const plain = swimlane(c);
    expect(plain).not.toMatch(/class="seg[^"]*"[^>]*>[^<]/);
    expect(plain).not.toContain('class="sl');
    const labelled = swimlane(c, { labels: true });
    expect(labelled).toContain('class="sl act"');
    expect(labelled).not.toMatch(/class="seg[^"]*"[^>]*>[^<]/);
  });

  it('labels the axis with round ticks and both ends', () => {
    expect(ticks(0, 223)).toEqual([0, 25, 50, 75, 100, 125, 150, 175, 200, 223]);
    expect(ticks(90, 130)).toEqual([90, 95, 100, 105, 110, 115, 120, 125, 130]);
  });
});
