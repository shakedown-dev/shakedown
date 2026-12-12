import { fileURLToPath } from 'node:url';
import { scanRepo } from '@shakedown-dev/discovery';
import { describe, expect, it } from 'vitest';
import {
  buildTestIndex,
  candidatesForRoute,
  gaps,
  resolveRouteRef,
  splitTests,
} from '../src/index.js';

const PHARMACY = fileURLToPath(new URL('../../../examples/demo-pharmacy', import.meta.url));

describe('static test-link candidates on demo-pharmacy', async () => {
  const scan = await scanRepo(PHARMACY);
  const handlers = [...new Set(scan.routes.map((r) => r.source.split(':')[0] as string))];
  const index = await buildTestIndex(PHARMACY, scan.tests, handlers);
  const refs = (route: string) =>
    resolveRouteRef(route, scan.routes).flatMap((r) =>
      candidatesForRoute(index, r).map((c) => c.ref),
    );

  it('links POST /sell to the tests that call it, and the pricing unit tests the handler reaches', () => {
    const c = refs('POST /sell');
    expect(c).toContain('test/app.test.ts#cashier sells one unit and stock goes down');
    expect(c).toContain('test/app.test.ts#cashier cannot sell a prescription item');
    expect(c).toContain('test/pricing.test.ts#lineTotal applies 10% bulk discount from 10 units');
    expect(c).not.toContain('test/app.test.ts#stock view lists every product');
  });

  it('links GET /stock and POST /login, and finds nothing for the untested receipt routes', () => {
    expect(refs('GET /stock')).toContain('test/app.test.ts#stock view lists every product');
    expect(refs('POST /login')).toContain(
      'test/app.test.ts#login with valid credentials redirects to the role home',
    );
    // Answer key: receiving a delivery has no tests (expected gap).
    expect(
      refs('POST /receipts').filter((r) => !r.includes('.test.ts#') || r.includes('app.test')),
    ).toEqual([]);
    expect(refs('POST /receipts/:id/confirm').filter((r) => r.includes('app.test'))).toEqual([]);
  });

  it('splits test files into bodies', () => {
    const bodies = splitTests("it('a', () => {\n  x('/a');\n});\ntest(\"b\", () => {});\n");
    expect([...bodies.keys()]).toEqual(['a', 'b']);
    expect(bodies.get('a')).toContain("'/a'");
  });

  it('reports steps without links as gaps', () => {
    expect(
      gaps([
        { id: 'a', testLinks: [{ kind: 'unit', ref: 't.ts#x', source: 'static', confidence: 1 }] },
        { id: 'b', testLinks: [] },
      ]),
    ).toEqual(['b']);
  });
});
