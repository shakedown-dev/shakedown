import { createHash } from 'node:crypto';

/** Fields a human review writes. They are not part of what is reviewed. */
export const REVIEW_KEYS = [
  'status',
  'approvedBy',
  'approvedAt',
  'approvedHash',
  'rejectedBy',
  'rejectedAt',
  'rejectionReason',
] as const;

/** Fields a human confirmation of an expectation writes, anywhere in a Day. */
export const CONFIRMATION_KEYS = ['confirmedBy', 'confirmedAt'] as const;

/**
 * A citation anchored by its quote (D57): the line numbers in its ref are only a hint that
 * `validate --fix-citations` keeps current, so they are not part of what a human approves.
 */
function isAnchoredCitation(v: Record<string, unknown>): boolean {
  return (
    typeof v.quote === 'string' &&
    typeof v.ref === 'string' &&
    (v.kind === 'code' || v.kind === 'docs') &&
    /:\d+(-\d+)?$/.test(v.ref)
  );
}

function canonical(value: unknown, top: boolean): unknown {
  if (Array.isArray(value)) return value.map((v) => canonical(v, false));
  if (value && typeof value === 'object') {
    if (isAnchoredCitation(value as Record<string, unknown>)) {
      const c = value as { kind: string; ref: string; quote: string };
      return { kind: c.kind, quote: c.quote, ref: c.ref.replace(/:\d+(-\d+)?$/, '') };
    }
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      if (top && (REVIEW_KEYS as readonly string[]).includes(key)) continue;
      if ((CONFIRMATION_KEYS as readonly string[]).includes(key)) continue;
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = canonical(v, false);
    }
    return out;
  }
  return value;
}

/**
 * The hash a human approves (docs/decisions.md D39): the file's content as YAML data, without
 * the review fields and expectation confirmations, with keys sorted. Comments and layout don't
 * count; any change to what the file says does, so an edit after approval makes it a draft
 * again. Computed from the raw YAML data (before schema defaults), so a newer schema version
 * that adds defaults does not undo existing approvals.
 */
export function reviewHash(raw: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(raw, true)))
    .digest('hex')
    .slice(0, 16);
}

/**
 * What an agent submits, without anything only a human may write: the review fields at the top
 * and expectation confirmations anywhere. Submission tools save the result as a draft.
 */
export function stripReview<T>(raw: T): T {
  const walk = (v: unknown, top: boolean): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, false));
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        if (top && (REVIEW_KEYS as readonly string[]).includes(k)) continue;
        if ((CONFIRMATION_KEYS as readonly string[]).includes(k)) continue;
        out[k] = walk(x, false);
      }
      return out;
    }
    return v;
  };
  return walk(raw, true) as T;
}
