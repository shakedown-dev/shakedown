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
