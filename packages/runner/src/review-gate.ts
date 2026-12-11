import type { Day, Script } from '@shakedown-dev/spec';

export interface GateDecision {
  /** Scripts that may run. */
  allowed: Script[];
  /** Human-readable reasons for refusing, empty when everything may run. */
  refusals: string[];
  /** Scripts allowed only because --allow-unapproved was passed. */
  unapproved: string[];
}

/**
 * The review gate: nothing unapproved runs. A Script must be approved, and so must the Day
 * it was compiled from. --allow-unapproved overrides this and is recorded in the output.
 */
export function reviewGate(
  scripts: Script[],
  days: Map<string, Day>,
  allowUnapproved: boolean,
): GateDecision {
  const refusals: string[] = [];
  const unapproved: string[] = [];
  for (const script of scripts) {
    const reasons: string[] = [];
    if (script.status !== 'approved') reasons.push(`Script "${script.id}" is ${script.status}`);
    const day = script.day ? days.get(script.day) : undefined;
    if (day && day.status !== 'approved') reasons.push(`its Day "${day.id}" is ${day.status}`);
    if (reasons.length === 0) continue;
    if (allowUnapproved) unapproved.push(script.id);
    else refusals.push(`${reasons.join(' and ')}.`);
  }
  return { allowed: refusals.length ? [] : scripts, refusals, unapproved };
}

export function reviewGateMessage(refusals: string[]): string {
  return [
    'Refusing to run: every Script (and its Day) must be approved by a human first.',
    ...refusals.map((r) => `  - ${r}`),
    'Approve them by setting status: approved, approvedBy and approvedAt,',
    'or pass --allow-unapproved to run anyway (this is recorded in the Run output).',
  ].join('\n');
}
