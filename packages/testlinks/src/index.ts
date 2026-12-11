import type { DayStep, ProductMap, TestLink } from '@shakedown-dev/spec';

export type { TestLink };

/** A test that exists in the app's repo. */
export interface KnownTest {
  kind: TestLink['kind'];
  /** "path/to/test-file#test name" */
  ref: string;
}

export interface StepLinks {
  stepId: string;
  links: TestLink[];
  /** True when no test covers the step. */
  gap: boolean;
}

/**
 * Static links: route -> handler -> tests that import or call it.
 * TODO(phase-3): static analysis; AI-suggested links (source "ai", unconfirmed);
 * TODO(phase-5): coverage-backed links (source "coverage").
 */
export function linkSteps(
  _steps: readonly DayStep[],
  _map: ProductMap,
  _tests: readonly KnownTest[],
): StepLinks[] {
  throw new Error('@shakedown-dev/testlinks is not implemented yet (planned for Phase 3).');
}

/** Steps with no links. Works today on hand-written links. */
export function gaps(steps: readonly Pick<DayStep, 'id' | 'testLinks'>[]): string[] {
  return steps.filter((s) => s.testLinks.length === 0).map((s) => s.id);
}
