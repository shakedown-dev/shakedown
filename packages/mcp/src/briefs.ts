import { DISCOVER_BRIEF } from '@shakedown-dev/discovery';
import { type Brief, renderBrief } from '@shakedown-dev/spec';

export type TaskId = 'discover' | 'plan' | 'compile';

/** Every brief the server can hand out. Plan and compile arrive with Checkpoint C. */
export const BRIEFS: Partial<Record<TaskId, Brief>> = {
  discover: DISCOVER_BRIEF,
};

export function renderTask(id: TaskId, inputs: Record<string, string> = {}): string {
  const brief = BRIEFS[id];
  if (!brief) throw new Error(`No "${id}" brief in this version.`);
  return renderBrief(brief, inputs);
}
