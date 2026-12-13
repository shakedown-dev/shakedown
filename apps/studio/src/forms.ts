import type { LoadedProject } from '@shakedown-dev/core';
import { esc, st } from './ui.js';

/** Review state and the approve/reject/confirm forms (D39). Forms post to Studio itself only. */
export interface ReviewUi {
  /** Per-Studio token: a form from another site can't approve anything. */
  token: string;
  /** The git user reviews are recorded as, or why there is none. */
  reviewer: { ok: true; name: string } | { ok: false; reason: string };
}

const hidden = (name: string, value: string) =>
  `<input type="hidden" name="${name}" value="${esc(value)}">`;

function form(ui: ReviewUi, fields: Record<string, string>, back: string, inner: string): string {
  return `<form method="post" action="/api/review" class="inline">${hidden('token', ui.token)}${Object.entries(
    fields,
  )
    .map(([k, v]) => hidden(k, v))
    .join('')}${hidden('back', back)}${inner}</form>`;
}

export function confirmValueForm(
  day: string,
  expectation: string,
  ui: ReviewUi,
  back: string,
): string {
  if (!ui.reviewer.ok) return '';
  return form(
    ui,
    { kind: 'Day', id: day, expectation, action: 'confirm' },
    back,
    `<button class="btn pri" title="as ${esc(ui.reviewer.name)}: the expected value is right">Confirm value</button>`,
  );
}

export function confirmInvariantForm(id: string, ui: ReviewUi, back: string): string {
  if (!ui.reviewer.ok) return '';
  return form(
    ui,
    { kind: 'Invariant', id, action: 'confirm' },
    back,
    `<button class="btn pri" title="as ${esc(ui.reviewer.name)}: this rule is right; its failures become Findings">Confirm rule</button>`,
  );
}

export interface Reviewable {
  id: string;
  status: string;
  approvedBy?: string | undefined;
  rejectionReason?: string | undefined;
}

/** The review state of a Day or Script, in words. */
export function reviewState(
  kind: 'Day' | 'Script',
  item: Reviewable,
  project: LoadedProject,
): string {
  const stale = project.staleApprovals.find((s) => s.kind === kind && s.id === item.id);
  if (stale)
    return `<span title="approved by ${esc(stale.approvedBy)} at ${esc(stale.approvedAt)}">${st('stale')}</span>`;
  const who = item.approvedBy ?? item.rejectionReason ?? '';
  return `<span${who ? ` title="${esc(who)}"` : ''}>${st(item.status)}</span>`;
}

/** Approve and reject buttons, as the git user. */
export function reviewButtons(
  kind: 'Day' | 'Script',
  item: Reviewable,
  project: LoadedProject,
  ui: ReviewUi,
  back: string,
  compact = false,
): string {
  if (!ui.reviewer.ok)
    return `<span class="note" title="${esc(ui.reviewer.reason)}">Set a git user to review.</span>`;
  const stale = project.staleApprovals.some((s) => s.kind === kind && s.id === item.id);
  const by = esc(ui.reviewer.name);
  const approve =
    item.status === 'approved' && !stale
      ? ''
      : form(
          ui,
          { kind, id: item.id, action: 'approve' },
          back,
          `<button class="btn${compact ? '' : ' pri'}" title="as ${by}">${compact ? 'Approve' : `Approve ${kind}`}</button>`,
        );
  const reject =
    item.status === 'rejected'
      ? ''
      : form(
          ui,
          { kind, id: item.id, action: 'reject' },
          back,
          `${compact ? '' : '<input name="reason" placeholder="Reason (optional)" aria-label="Reason for rejecting">'}<button class="btn${compact ? ' ghost' : ''}" title="as ${by}">Reject</button>`,
        );
  return `${approve}${reject}`;
}
