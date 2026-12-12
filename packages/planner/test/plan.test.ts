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

  it('accepts t-ids and refuses unknown routes, unknown tests and multi-role Days without step roles', async () => {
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
    if (!bad.ok) expect(bad.problems.join('\n')).toContain('say which Role does it');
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

  it('keeps cited expectations, resolves t-id test sources, and refuses sources that point at nothing', async () => {
    const citations = {
      repoRoot: PHARMACY,
      rolepackRules: new Set(['erp-backoffice/stock-non-negative']),
    };
    const step = (expectations: unknown[]) =>
      day([{ id: 'sell', description: 'Sells two', routes: ['POST /sell'], expectations }]);
    const good = await checkDaySubmission(
      step([
        {
          id: 'total',
          says: '2 x 25.00',
          value: '50.00',
          source: { kind: 'code', ref: 'src/pricing.ts:11-15' },
        },
        {
          id: 'stock',
          says: 'never negative',
          source: { kind: 'rolepack', ref: 'erp-backoffice/stock-non-negative' },
        },
        { id: 'guess', says: 'a receipt is printed' },
      ]),
      map,
      index,
      citations,
    );
    if (!good.ok) throw new Error(good.problems.join('\n'));
    expect(good.value.day.steps[0]?.expectations.map((e) => e.id)).toEqual([
      'total',
      'stock',
      'guess',
    ]);
    const bad = await checkDaySubmission(
      step([
        { id: 'a', says: 'x', source: { kind: 'code', ref: 'src/pricing.ts:9999' } },
        { id: 'b', says: 'x', source: { kind: 'code', ref: 'src/invented.ts:1' } },
        {
          id: 'c',
          says: 'x',
          source: { kind: 'test', ref: 'test/pricing.test.ts#a test nobody wrote' },
        },
        { id: 'd', says: 'x', source: { kind: 'rolepack', ref: 'erp-backoffice/made-up' } },
      ]),
      map,
      index,
      citations,
    );
    if (bad.ok) throw new Error('expected problems');
    expect(bad.problems).toHaveLength(4);
    expect(bad.problems.join('\n')).toContain('line 9999 does not exist');
    expect(bad.problems.join('\n')).toContain('"src/invented.ts" does not exist');
    expect(bad.problems.join('\n')).toContain('no test named "a test nobody wrote"');
    expect(bad.problems.join('\n')).toContain('no role-pack rule');
  });

  it('the plan brief asks for cited expectations', () => {
    const text = JSON.stringify(PLAN_BRIEF);
    expect(text).toContain('expectations');
    expect(text).toContain('Never invent a source');
  });

  it('the plan brief is valid and domain-neutral', () => {
    expect(Brief.safeParse(PLAN_BRIEF).success).toBe(true);
    expect(JSON.stringify(PLAN_BRIEF).toLowerCase()).not.toMatch(/\b(pharmacy|cashier|erp)\b/);
  });
});
