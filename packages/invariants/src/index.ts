import type { Invariant } from '@shakedown-dev/spec';

/**
 * Business-rule checks. Deterministic: never calls an LLM.
 * Phase 2 adds the probes (HTTP, SQL, custom function) and checkpoint scheduling.
 * The assertion evaluator below is already usable.
 */

export interface InvariantViolation {
  index: number;
  field: string;
  actual: unknown;
  expected: string;
}

export interface InvariantResult {
  invariantId: string;
  passed: boolean;
  violations: InvariantViolation[];
}

type Op = Invariant['assert']['every']['op'];

const OPS: Record<Op, (a: unknown, b: unknown) => boolean> = {
  eq: (a, b) => a === b,
  ne: (a, b) => a !== b,
  gt: (a, b) => typeof a === typeof b && (a as number) > (b as number),
  gte: (a, b) => typeof a === typeof b && (a as number) >= (b as number),
  lt: (a, b) => typeof a === typeof b && (a as number) < (b as number),
  lte: (a, b) => typeof a === typeof b && (a as number) <= (b as number),
};

/** Reads a dot path ("a.b.c"); empty path returns the value itself. */
export function select(value: unknown, path: string): unknown {
  if (!path) return value;
  let cur: unknown = value;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/** Checks `every: { field op value }` against the rows a probe returned. */
export function evaluate(invariant: Invariant, rows: unknown): InvariantResult {
  const { field, op, value } = invariant.assert.every;
  if (!Array.isArray(rows)) {
    return {
      invariantId: invariant.id,
      passed: false,
      violations: [{ index: -1, field, actual: rows, expected: 'probe to return a list' }],
    };
  }
  const violations: InvariantViolation[] = [];
  rows.forEach((row, index) => {
    const actual = select(row, field);
    if (!OPS[op](actual, value)) {
      violations.push({ index, field, actual, expected: `${op} ${JSON.stringify(value)}` });
    }
  });
  return { invariantId: invariant.id, passed: violations.length === 0, violations };
}

/** TODO(phase-2): run the probe (HTTP / SQL / fn) against the app. */
export interface Probe {
  run(invariant: Invariant): Promise<unknown>;
}
