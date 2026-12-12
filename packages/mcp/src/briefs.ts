import { COMPILE_BRIEF } from '@shakedown-dev/compiler';
import { DISCOVER_BRIEF } from '@shakedown-dev/discovery';
import { PLAN_BRIEF } from '@shakedown-dev/planner';
import { type Brief, renderBrief } from '@shakedown-dev/spec';

export type TaskId = 'discover' | 'plan' | 'compile';

/** Every brief the server can hand out. */
export const BRIEFS: Record<TaskId, Brief> = {
  discover: DISCOVER_BRIEF,
  plan: PLAN_BRIEF,
  compile: COMPILE_BRIEF,
};

export function renderTask(id: TaskId, inputs: Record<string, string> = {}): string {
  const brief = BRIEFS[id];
  if (!brief) throw new Error(`No "${id}" brief in this version.`);
  return renderBrief(brief, inputs);
}
