import type { Finding, Severity } from '@shakedown-dev/core';
import type { ModelProvider } from '@shakedown-dev/models';

/**
 * Advisory notes on a Finding. There is deliberately no pass/fail field here:
 * triage can explain and nudge severity by at most one level, never change a result.
 */
export interface TriageNote {
  findingId: string;
  explanation: string;
  likelyCause: string;
  reproSteps: string[];
  /** At most one level up or down from the rule-based severity. */
  severityAdjustment: -1 | 0 | 1;
  adjustedSeverity: Severity;
  reason: string;
  duplicateOf?: string;
}

export interface TriageDeps {
  model: ModelProvider;
}

/** TODO(phase-4). */
export async function triage(
  _findings: readonly Finding[],
  _deps: TriageDeps,
): Promise<TriageNote[]> {
  throw new Error('@shakedown-dev/triage is not implemented yet (planned for Phase 4).');
}
