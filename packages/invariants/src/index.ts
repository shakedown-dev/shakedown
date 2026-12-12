import { isAbsolute, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Invariant, invariantState } from '@shakedown-dev/spec';

/**
 * Business-rule checks (D27, D50). Deterministic: never calls an LLM. Probes run between
 * steps, never concurrently with a Shift's action, so the state they read is the same on every
 * run.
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

/** Checks `every: { field op value }` (or `op { field }`) against the rows a probe returned. */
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
    const ref = typeof value === 'object' ? value.field : undefined;
    const want = ref !== undefined ? select(row, ref) : value;
    if (!OPS[op](actual, want)) {
      violations.push({
        index,
        field,
        actual,
        expected:
          ref !== undefined
            ? `${op} ${ref} (${JSON.stringify(want)})`
            : `${op} ${JSON.stringify(want)}`,
      });
    }
  });
  return { invariantId: invariant.id, passed: violations.length === 0, violations };
}

/** What a custom-function probe receives (D27). */
export interface ProbeContext {
  baseUrl: string;
  runId: string;
  /** The sync point just reached, or "end". */
  checkpoint: string;
  /** fetch with the Run's user-agent and rate limit, relative paths resolved on the base URL. */
  fetch(
    path: string,
    init?: { method?: string; body?: string; headers?: Record<string, string> },
  ): Promise<Response>;
}

export interface ProbeDeps {
  baseUrl: string;
  /** Waits for the per-host rate limiter. */
  beforeRequest(host: string): Promise<void>;
  userAgent: string;
  /** The spec folder: `fn` modules are resolved against it and must stay inside the repo. */
  specDir: string;
  repoRoot: string;
}

/** Runs one probe and returns its rows (or throws with a short message). */
export async function runProbe(
  invariant: Invariant,
  checkpoint: string,
  runId: string,
  deps: ProbeDeps,
): Promise<unknown> {
  const doFetch: ProbeContext['fetch'] = async (path, init = {}) => {
    const url = new URL(path, deps.baseUrl);
    await deps.beforeRequest(url.host);
    return fetch(url, {
      method: init.method ?? 'GET',
      headers: { 'user-agent': deps.userAgent, ...init.headers },
      ...(init.body !== undefined ? { body: init.body } : {}),
      signal: AbortSignal.timeout(15_000),
    });
  };
  const probe = invariant.probe;
  if (probe.type === 'http') {
    const res = await doFetch(probe.path, { method: probe.method });
    if (!res.ok) throw new Error(`${probe.method} ${probe.path} answered ${res.status}`);
    return select(await res.json(), probe.select);
  }
  const file = resolve(deps.specDir, probe.module);
  const rel = relative(deps.repoRoot, file);
  if (rel.startsWith('..') || isAbsolute(rel))
    throw new Error(`probe module "${probe.module}" is outside the repo`);
  const mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
  const fn = mod[probe.export];
  if (typeof fn !== 'function')
    throw new Error(`"${probe.module}" has no exported function "${probe.export}"`);
  return (fn as (ctx: ProbeContext) => unknown)({
    baseUrl: deps.baseUrl,
    runId,
    checkpoint,
    fetch: doFetch,
  });
}

/** One invariant check in a Run. */
export interface InvariantCheck {
  id: string;
  description: string;
  checkpoint: string;
  /** The world (multi-user Day id, or the single Script id) the check ran in. */
  world: string;
  state: 'cited' | 'confirmed' | 'unconfirmed';
  /** passed, failed (a Finding), needs-look (unconfirmed rule failed), error (probe failed). */
  status: 'passed' | 'failed' | 'needs-look' | 'error';
  violations: InvariantViolation[];
  error?: string;
}

/** Runs a probe and evaluates it. A probe that can't run is an error, never a pass. */
export async function checkInvariant(
  invariant: Invariant,
  checkpoint: string,
  world: string,
  runId: string,
  deps: ProbeDeps,
): Promise<InvariantCheck> {
  const state = invariantState(invariant);
  const base = { id: invariant.id, description: invariant.description, checkpoint, world, state };
  let rows: unknown;
  try {
    rows = await runProbe(invariant, checkpoint, runId, deps);
  } catch (e) {
    return {
      ...base,
      status: 'error',
      violations: [],
      error: (e as Error).message.split('\n')[0] ?? 'probe failed',
    };
  }
  const r = evaluate(invariant, rows);
  if (r.passed) return { ...base, status: 'passed', violations: [] };
  return {
    ...base,
    status: state === 'unconfirmed' ? 'needs-look' : 'failed',
    violations: r.violations.slice(0, 20),
  };
}
