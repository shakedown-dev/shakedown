import { fileURLToPath } from 'node:url';
import { scanRepo, staticProductMap } from '@shakedown-dev/discovery';
import { Brief } from '@shakedown-dev/spec';
import { buildTestIndex } from '@shakedown-dev/testlinks';
import { describe, expect, it } from 'vitest';
import { checkDaySubmission, PLAN_BRIEF } from '../src/index.js';

const PHARMACY = fileURLToPath(new URL('../../../examples/demo-pharmacy', import.meta.url));

describe('checkDaySubmission', async () => {
  const scan = await scanRepo(PHARMACY);
  const map = staticProductMap(scan, 'demo-pharmacy');
  const index = await buildTestIndex(PHARMACY, map.tests, [
    ...new Set(scan.routes.map((r) => r.source.split(':')[0] as string)),
  ]);
  const day = (steps: unknown[], extra: Record<string, unknown> = {}) => ({
    id: 'd',
    title: 'T',
    variant: 'normal',
    roles: ['cashier'],
    steps,
    ...extra,
  });

  it('keeps static candidates, downgrades the rest to ai, and lists gaps', async () => {
    const r = await checkDaySubmission(
      day([
        {
          id: 'sell',
          description: 'Sells one',
          routes: ['POST /sell'],
          testLinks: [
            { ref: 'test/app.test.ts#cashier sells one unit and stock goes down' },
            { ref: 'test/app.test.ts#stock view lists every product' },
          ],
        },
        { id: 'stock', description: 'Looks', routes: ['GET /stock'] },
      ]),
      map,
      index,
    );
    if (!r.ok) throw new Error(r.problems.join('\n'));
    const links = r.value.day.steps[0]?.testLinks ?? [];
    expect(links.map((l) => l.source)).toEqual(['static', 'ai']);
    expect(r.value.downgraded).toHaveLength(1);
    expect(r.value.gaps).toEqual(['stock']);
    expect(r.value.day.status).toBe('draft');
  });

  it('accepts t-ids and refuses unknown routes, unknown tests and multi-role Days', async () => {
    const ok = await checkDaySubmission(
      day([{ id: 'a', description: 'x', routes: ['/sell'], testLinks: [{ ref: 't1' }] }]),
      map,
      index,
    );
    expect(ok.ok).toBe(true);
    const bad = await checkDaySubmission(
      day(
        [
          {
            id: 'a',
            description: 'x',
            routes: ['POST /nope'],
            testLinks: [{ ref: 'test/x.ts#y' }],
          },
        ],
        { roles: ['cashier', 'pharmacist'] },
      ),
      map,
      index,
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.problems.join('\n')).toContain('single-role');
    const bad2 = await checkDaySubmission(
      day([
        { id: 'a', description: 'x', routes: ['POST /nope'], testLinks: [{ ref: 'test/x.ts#y' }] },
      ]),
      map,
      index,
    );
    if (bad2.ok) throw new Error('expected problems');
    expect(bad2.problems.join('\n')).toContain('"POST /nope" is not a route');
    expect(bad2.problems.join('\n')).toContain('is not an existing test');
  });

  it('the plan brief is valid and domain-neutral', () => {
    expect(Brief.safeParse(PLAN_BRIEF).success).toBe(true);
    expect(JSON.stringify(PLAN_BRIEF).toLowerCase()).not.toMatch(/\b(pharmacy|cashier|erp)\b/);
  });
});
