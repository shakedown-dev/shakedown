import type { Invariant } from '@shakedown-dev/spec';
import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/index.js';

const stockNonNegative: Invariant = {
  kind: 'Invariant',
  version: 1,
  id: 'stock-non-negative',
  description: 'stock >= 0',
  probe: { type: 'http', method: 'GET', path: '/api/stock', select: 'products' },
  assert: { every: { field: 'onHand', op: 'gte', value: 0 } },
  checkpoints: ['end'],
};

describe('evaluate', () => {
  it('passes when every row satisfies the rule', () => {
    expect(evaluate(stockNonNegative, [{ onHand: 0 }, { onHand: 5 }]).passed).toBe(true);
  });

  it('reports each violating row', () => {
    const r = evaluate(stockNonNegative, [{ onHand: 3 }, { onHand: -5 }]);
    expect(r.passed).toBe(false);
    expect(r.violations).toEqual([{ index: 1, field: 'onHand', actual: -5, expected: 'gte 0' }]);
  });

  it('fails when the probe does not return a list', () => {
    expect(evaluate(stockNonNegative, { error: 'x' }).passed).toBe(false);
  });
});

describe('field-to-field rules and probes (D50)', () => {
  const charged: Invariant = {
    ...stockNonNegative,
    id: 'charged-matches-recorded',
    assert: { every: { field: 'charged', op: 'eq', value: { field: 'recorded' } } },
  };

  it('compares two fields of the same row', () => {
    const r = evaluate(charged, [
      { charged: 100, recorded: 100 },
      { charged: 100, recorded: 120 },
    ]);
    expect(r.violations).toEqual([
      { index: 1, field: 'charged', actual: 100, expected: 'eq recorded (120)' },
    ]);
  });

  it('runs a custom-function probe from the repo, and refuses one outside it', async () => {
    const { mkdtemp, writeFile, mkdir } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { checkInvariant } = await import('../src/index.js');
    const repo = await mkdtemp(join(tmpdir(), 'inv-'));
    const spec = join(repo, 'spec');
    await mkdir(spec);
    await writeFile(
      join(repo, 'probe.mjs'),
      'export function rows(ctx) { return [{ onHand: ctx.checkpoint === "end" ? -1 : 2 }]; }\n',
    );
    const inv: Invariant = {
      ...stockNonNegative,
      probe: { type: 'fn', module: '../probe.mjs', export: 'rows' },
    };
    const deps = {
      baseUrl: 'http://127.0.0.1:1',
      beforeRequest: async () => {},
      userAgent: 'test',
      specDir: spec,
      repoRoot: repo,
    };
    expect((await checkInvariant(inv, 'mid', 'w', 'r', deps)).status).toBe('passed');
    const end = await checkInvariant(inv, 'end', 'w', 'r', deps);
    expect(end).toMatchObject({ status: 'needs-look', state: 'unconfirmed' });
    const cited = {
      ...inv,
      source: { kind: 'rolepack' as const, ref: 'erp-backoffice/stock-non-negative' },
    };
    expect((await checkInvariant(cited, 'end', 'w', 'r', deps)).status).toBe('failed');
    const outside = {
      ...cited,
      probe: { type: 'fn' as const, module: '../../x.mjs', export: 'rows' },
    };
    const err = await checkInvariant(outside, 'end', 'w', 'r', deps);
    expect(err.status).toBe('error');
    expect(err.error).toContain('outside the repo');
  });
});
