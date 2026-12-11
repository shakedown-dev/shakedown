import type { ModelProvider } from '@shakedown-dev/models';
import type { Day, ProductMap, Role } from '@shakedown-dev/spec';

export interface PlanInput {
  productMap: ProductMap;
  roles: Role[];
  /** Kinds of Day to write, e.g. a normal day and a busy one. */
  variants: Array<'normal' | 'busy'>;
}

export interface PlanDeps {
  model: ModelProvider;
}

/**
 * Writes Days as drafts. Output always has status "draft": only a human approves.
 * Every step carries test links (or an empty list for a gap).
 * TODO(phase-3).
 */
export async function planDays(_input: PlanInput, _deps: PlanDeps): Promise<Day[]> {
  throw new Error('@shakedown-dev/planner is not implemented yet (planned for Phase 3).');
}
