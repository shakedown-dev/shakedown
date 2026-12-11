/**
 * Fixed severity rubric, most severe first. AI triage may later adjust within bounds,
 * but never changes pass/fail.
 */
export const SEVERITIES = [
  'data-corruption',
  'blocked-workflow',
  'wrong-value',
  'friction',
  'cosmetic',
] as const;
export type Severity = (typeof SEVERITIES)[number];

export type FindingKind = 'assertion' | 'error' | 'challenge' | 'invariant' | 'guardrail';

/** An issue found during a Run, with evidence. */
export interface Finding {
  id: string;
  kind: FindingKind;
  severity: Severity;
  title: string;
  message: string;
  shift?: string;
  stepId?: string;
  /** Paths to evidence files, relative to the Run directory. */
  evidence: string[];
}
