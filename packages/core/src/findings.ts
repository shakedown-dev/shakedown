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

/** `drift`: a step's element is no longer on the screen (the UI changed); healing fixes it (D43). */
export type FindingKind = 'assertion' | 'error' | 'challenge' | 'invariant' | 'guardrail' | 'drift';

/**
 * A failed check whose expected value cites no source and no human has confirmed (D40). Either
 * the app is wrong or the Day is: a human decides. Never a Finding, never fails a Run.
 */
export interface NeedsLook {
  id: string;
  shift: string;
  stepId: string;
  day: string;
  dayStep: string;
  expectation: { id: string; says: string; value?: string | number | boolean };
  expected?: string;
  actual?: string;
  message: string;
  evidence: string[];
}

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
