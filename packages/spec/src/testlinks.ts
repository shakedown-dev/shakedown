import type { TestLink } from './common.js';
import type { Day } from './day.js';
import type { Script, ScriptStep } from './script.js';

/** Test links for a Script step: its own, or those of the Day step it implements. */
export function linksForStep(step: ScriptStep, day: Day | undefined): TestLink[] {
  if (step.testLinks.length > 0) return step.testLinks;
  if (day && step.dayStep) return day.steps.find((d) => d.id === step.dayStep)?.testLinks ?? [];
  return [];
}

/** Step ids with no test links: coverage gaps. */
export function coverageGaps(script: Script, day: Day | undefined): string[] {
  return script.steps.filter((s) => linksForStep(s, day).length === 0).map((s) => s.id);
}
