import type { FindingKind, Severity } from './findings.js';

/**
 * What the rule-based severity looks at (D55). Facts only, all known to the Runner when the
 * Finding is made, so the same Run always gets the same severity. No AI.
 */
export interface SeverityFacts {
  kind: FindingKind;
  /** The check that failed, e.g. "expect text", "click", "guardrail target". */
  failedCheck?: string;
  /** An `expect visible: false` check failed: something showed that should not. */
  shownWhenHidden?: boolean;
  /** The failing step was the Script's last one: nothing after it was blocked. */
  lastStep?: boolean;
  /** An invariant probe could not run (the rule was not checked). */
  probeError?: boolean;
}

/**
 * The fixed rubric, first match wins (most severe first):
 *
 * | Facts | Severity |
 * |---|---|
 * | a business rule (invariant) broke | data-corruption |
 * | guardrail, bot challenge, error, a probe that could not run, the UI changed | blocked-workflow |
 * | a value check (text, value, count) disagreed | wrong-value |
 * | something showed that should be hidden | cosmetic |
 * | any other check failed on the Script's last step (the person still finished) | friction |
 * | anything else that stopped a Shift | blocked-workflow |
 */
export function ruleSeverity(f: SeverityFacts): Severity {
  if (f.kind === 'invariant') return f.probeError ? 'blocked-workflow' : 'data-corruption';
  if (f.kind === 'guardrail' || f.kind === 'challenge' || f.kind === 'error')
    return 'blocked-workflow';
  if (f.kind === 'drift') return 'blocked-workflow';
  if (f.failedCheck && /^expect (text|value|count)$/.test(f.failedCheck)) return 'wrong-value';
  if (f.shownWhenHidden) return 'cosmetic';
  if (f.lastStep) return 'friction';
  return 'blocked-workflow';
}
