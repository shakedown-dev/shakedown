import { loadProject } from '@shakedown-dev/core';
import { createDriver } from '@shakedown-dev/drivers';
import type { RunResult } from '@shakedown-dev/report';
import { type RunnerOptions, runScripts } from './run.js';

/**
 * What must be identical between Runs (D20, D51): per step, its status, which check failed and,
 * in a multi-user world, its shift-clock tick (the interleaving); per invariant check, its result
 * and the values that broke it.
 */
export function signature(run: RunResult): string[] {
  return [
    ...run.shifts.flatMap((shift) =>
      shift.steps.map(
        (s) =>
          `${shift.id} | ${s.id} | ${s.status} | ${s.failedCheck ?? ''}${s.tick !== undefined ? ` | t${s.tick}` : ''}`,
      ),
    ),
    ...(run.invariants ?? []).map(
      (c) =>
        `invariant ${c.world} | ${c.id} @ ${c.checkpoint} | ${c.status} | ${c.violations.map((v) => `${v.index}:${v.field}=${JSON.stringify(v.actual)}`).join(',')}`,
    ),
  ];
}

export interface VerifyDifference {
  run: number;
  expected: string | undefined;
  actual: string | undefined;
}

export function compareSignatures(
  first: string[],
  other: string[],
  run: number,
): VerifyDifference[] {
  const diffs: VerifyDifference[] = [];
  for (let i = 0; i < Math.max(first.length, other.length); i++) {
    if (first[i] !== other[i]) diffs.push({ run, expected: first[i], actual: other[i] });
  }
  return diffs;
}

export interface VerifyResult {
  stable: boolean;
  runs: Array<{ runId: string; runDir: string; status: RunResult['status'] }>;
  differences: VerifyDifference[];
  /** Results of the first Run, which the others are compared with. */
  baseline: RunResult;
}

/** Runs the same Scripts `times` times (state reset each time) and compares every step result. */
export async function verifyRuns(
  options: RunnerOptions,
  times: number,
  onRun?: (n: number, result: RunResult) => void,
): Promise<VerifyResult> {
  if (!Number.isInteger(times) || times < 2) throw new Error('verify needs at least 2 runs');
  const runs: VerifyResult['runs'] = [];
  const differences: VerifyDifference[] = [];
  let baseline: RunResult | undefined;
  let first: string[] = [];
  // One warm browser for all N runs (D45); each Shift still gets a fresh, isolated session.
  const own = options.driver
    ? undefined
    : await createDriver('web', {
        headless:
          options.headless ?? (await loadProject(options.projectDir)).config?.run.headless ?? true,
        ...(options.launch ? { launch: options.launch } : {}),
      });
  const runOptions = own ? { ...options, driver: own } : options;
  try {
    for (let n = 1; n <= times; n++) {
      const { result, runDir } = await runScripts(runOptions);
      runs.push({ runId: result.runId, runDir, status: result.status });
      onRun?.(n, result);
      if (!baseline) {
        baseline = result;
        first = signature(result);
      } else {
        differences.push(...compareSignatures(first, signature(result), n));
      }
    }
  } finally {
    await own?.close();
  }
  return { stable: differences.length === 0, runs, differences, baseline: baseline as RunResult };
}
