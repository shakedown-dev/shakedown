import type { StaleApproval } from '@shakedown-dev/core';
import { type Day, PRODUCT, type RunMode, type Script } from '@shakedown-dev/spec';

export interface GateDecision {
  /** Scripts that may run. */
  allowed: Script[];
  /** Human-readable reasons for refusing, empty when everything may run. */
  refusals: string[];
  /** Scripts (or their Days) that run without approval: in draft mode, or via --allow-unapproved. */
  unapproved: string[];
}

function unapprovedReasons(
  script: Script,
  days: Map<string, Day>,
  stale: StaleApproval[] = [],
): string[] {
  const why = (kind: 'Day' | 'Script', id: string, status: string) => {
    const s = stale.find((x) => x.kind === kind && x.id === id);
    return s ? `changed since ${s.approvedBy} approved it (${s.approvedAt})` : status;
  };
  const reasons: string[] = [];
  if (script.status !== 'approved')
    reasons.push(`Script "${script.id}" is ${why('Script', script.id, script.status)}`);
  const day = script.day ? days.get(script.day) : undefined;
  if (day && day.status !== 'approved')
    reasons.push(`its Day "${day.id}" is ${why('Day', day.id, day.status)}`);
  return reasons;
}

function isRejected(script: Script, days: Map<string, Day>): boolean {
  const day = script.day ? days.get(script.day) : undefined;
  return script.status === 'rejected' || day?.status === 'rejected';
}

/**
 * The review gate, by run mode (docs/decisions.md S3, D30):
 * - draft: drafts run and are listed as unapproved; the whole Run is labelled "draft".
 *   Anything a reviewer rejected still never runs.
 * - ci: only approved Scripts whose Day is approved, unless --allow-unapproved, which is
 *   recorded in the output.
 * - signoff: only approved; --allow-unapproved is refused outright.
 */
export function reviewGate(
  scripts: Script[],
  days: Map<string, Day>,
  mode: RunMode,
  allowUnapproved: boolean,
  stale: StaleApproval[] = [],
): GateDecision {
  const refusals: string[] = [];
  const unapproved: string[] = [];
  if (mode === 'signoff' && allowUnapproved) {
    return {
      allowed: [],
      refusals: ['--allow-unapproved is not allowed in signoff mode.'],
      unapproved,
    };
  }
  for (const script of scripts) {
    const reasons = unapprovedReasons(script, days, stale);
    if (reasons.length === 0) continue;
    const overridable = mode === 'ci' && allowUnapproved;
    if (mode === 'draft' && !isRejected(script, days)) unapproved.push(script.id);
    else if (overridable) unapproved.push(script.id);
    else refusals.push(`${reasons.join(' and ')}.`);
  }
  return { allowed: refusals.length ? [] : scripts, refusals, unapproved };
}

/** Whether a Script is picked when no Script ids are given. */
export function selectedByDefault(
  script: Script,
  days: Map<string, Day>,
  mode: RunMode,
  allowUnapproved: boolean,
): boolean {
  if (unapprovedReasons(script, days).length === 0) return true;
  if (mode === 'draft') return !isRejected(script, days);
  return mode === 'ci' && allowUnapproved;
}

export function reviewGateMessage(refusals: string[], mode: RunMode): string {
  const list = refusals.map((r) => `  - ${r}`);
  if (mode === 'draft') {
    return [
      'Refusing to run: a reviewer rejected these.',
      ...list,
      'Set status back to draft to run them in draft mode.',
    ].join('\n');
  }
  return [
    `Refusing to run in ${mode} mode: every Script (and its Day) must be approved by a human first.`,
    ...list,
    ...(mode === 'signoff'
      ? ['Sign-off runs only Scripts and Days a human has approved.']
      : [
          `Approve them with \`${PRODUCT.bin} approve <id>\` or in Studio (a human, recorded with the git user),`,
          'or pass --allow-unapproved to run anyway (this is recorded in the Run output).',
        ]),
  ].join('\n');
}
