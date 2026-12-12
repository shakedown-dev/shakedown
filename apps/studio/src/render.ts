import type { ApprovalRequest, LoadedProject } from '@shakedown-dev/core';
import {
  type AgentIssue,
  type RunResult,
  type ShiftResult,
  type StepResult,
  toAgentReport,
} from '@shakedown-dev/report';
import {
  type Day,
  expectationState,
  invariantState,
  PRODUCT,
  type TestLink,
} from '@shakedown-dev/spec';

/** Server-rendered pages. Everything from files or the app is escaped. */

const ESC: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c] ?? c);

const CSS = `
:root{--ink:#1d2433;--muted:#5d6678;--line:#e3e6ec;--bg:#f6f7f9;--ok:#1d7a46;--bad:#b42318;--warn:#a15c00;--chip:#eef1f6}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,sans-serif;color:var(--ink);background:var(--bg)}
header{display:flex;gap:1rem;align-items:center;padding:.8rem 1.5rem;background:#111827;color:#fff}
header a{color:#cbd5e1}header .spacer{flex:1}main{max-width:72rem;margin:1.5rem auto;padding:0 1.5rem}
h1{font-size:1.4rem;margin:.2rem 0}h2{font-size:1.1rem;margin:1.8rem 0 .6rem}h3{font-size:1rem;margin:0}
.card{background:#fff;border:1px solid var(--line);border-radius:.5rem;padding:1rem;margin:.6rem 0}
.chip{display:inline-block;padding:.05rem .45rem;border-radius:1rem;background:var(--chip);font-size:.78rem;color:var(--muted);margin-right:.25rem}
.draft{background:#fff4e5;color:var(--warn)}.passed{color:var(--ok)}.failed,.stopped{color:var(--bad)}.skipped{color:var(--muted)}
.static{background:#e7f6ee;color:var(--ok)}.ai{background:#eef2ff;color:#4338ca}.gap{background:#fdecec;color:var(--bad)}
table{width:100%;border-collapse:collapse}td,th{padding:.35rem .5rem;border-top:1px solid var(--line);text-align:start;vertical-align:top;font-size:.9rem}
th{color:var(--muted);font-weight:600}.muted{color:var(--muted)}.finding{border-left:4px solid var(--bad)}.look{border-left:4px solid var(--warn)}.needs-look{color:var(--warn)}
img.shot{max-width:min(100%,40rem);border:1px solid var(--line);border-radius:.3rem;margin-top:.5rem}
.banner{background:#fff4e5;border:1px solid #f5d0a0;color:var(--warn);padding:.6rem .9rem;border-radius:.4rem}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:.6rem}.stat{font-size:1.5rem;font-weight:700}
button{font:inherit;padding:.4rem .8rem;border-radius:.35rem;border:0;background:#111827;color:#fff;cursor:pointer}
#log li{margin:.15rem 0}form.inline{display:inline-flex;gap:.3rem;margin:0 .3rem}form.inline input{font:inherit;font-size:.85rem;padding:.2rem .4rem;border:1px solid var(--line);border-radius:.3rem}
ul.steps{margin:.2rem 0;padding-inline-start:1.2rem;font-size:.85rem}button.approve{background:var(--ok)}button.reject{background:#fff;color:var(--bad);border:1px solid var(--bad)}.review{margin:.3rem 0}`;

export function page(title: string, body: string, script = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · ${PRODUCT.studioTitle}</title>
<style>${CSS}</style><link rel="icon" href="data:,"></head><body>
<header><strong>${PRODUCT.studioTitle}</strong><a href="/">Report</a><a href="/live">Live</a><span class="spacer"></span>
<span class="muted">local</span></header>
<main>${body}</main>${script ? `<script>${script}</script>` : ''}</body></html>`;
}

const ICON: Record<string, string> = {
  passed: '✓',
  failed: '✗',
  stopped: '■',
  skipped: '·',
  'needs-look': '?',
};

function confirmButton(day: string, expectation: string, ui: ReviewUi | undefined): string {
  if (!ui?.reviewer.ok) return '';
  return `<form method="post" action="/api/review" class="inline"><input type="hidden" name="token" value="${esc(ui.token)}"><input type="hidden" name="kind" value="Day"><input type="hidden" name="id" value="${esc(day)}"><input type="hidden" name="expectation" value="${esc(expectation)}"><input type="hidden" name="action" value="confirm"><button class="approve" title="as ${esc(ui.reviewer.name)}: the expected value is right">Confirm</button></form>`;
}

function confirmInvariantButton(id: string, ui: ReviewUi | undefined): string {
  if (!ui?.reviewer.ok) return '';
  return `<form method="post" action="/api/review" class="inline"><input type="hidden" name="token" value="${esc(ui.token)}"><input type="hidden" name="kind" value="Invariant"><input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="action" value="confirm"><button class="approve" title="as ${esc(ui.reviewer.name)}: this rule is right; its failures become Findings">Confirm rule</button></form>`;
}

/**
 * Business rules (D50) with their state, where they are checked, and the latest Run's result
 * per check: the broken ones say what broke and the steps just before (or the bisect step).
 */
function invariantsSection(
  project: LoadedProject,
  run: RunResult | undefined,
  issues: AgentIssue[],
  ui: ReviewUi | undefined,
): string {
  const all = [...project.invariants.values()].sort((a, b) => a.id.localeCompare(b.id));
  if (!all.length) return '';
  const cards = all.map((inv) => {
    const state = invariantState(inv);
    const source =
      state === 'cited'
        ? `${inv.source?.kind}: ${inv.source?.ref}`
        : state === 'confirmed'
          ? `confirmed by ${inv.confirmedBy}`
          : 'no source and nobody confirmed it: a failure is "Needs a look"';
    const checks = (run?.invariants ?? []).filter((c) => c.id === inv.id);
    const rows = checks
      .map((c) => {
        const issue = issues.find(
          (i) =>
            i.invariant?.id === c.id &&
            i.invariant.checkpoint === c.checkpoint &&
            i.invariant.world === c.world,
        );
        const status = c.status === 'error' ? 'failed' : c.status;
        const detail = issue
          ? `<br>${esc(issue.summary)}${
              issue.invariant?.firstBroken
                ? ''
                : issue.invariant?.before?.length
                  ? `<br><span class="muted">just before:</span><ul class="steps">${issue.invariant.before.map((b) => `<li>${esc(b)}</li>`).join('')}</ul><span class="muted">exact step: <code>${PRODUCT.bin} run ${PRODUCT.specDir} ${esc(c.world)} --bisect</code></span>`
                  : ''
            }${c.evidence && run ? ` · <a href="/evidence/${esc(run.runId)}/${esc(c.evidence)}">probe answer</a>` : ''}`
          : '';
        return `<tr><td class="${status}">${ICON[status] ?? ''} ${esc(c.status)}</td><td>${esc(c.checkpoint)}${c.tick !== undefined ? ` <span class="muted">tick ${c.tick}</span>` : ''}</td><td>${esc(c.world)}${detail}</td></tr>`;
      })
      .join('');
    return `<div class="card${checks.some((c) => c.status === 'failed' || c.status === 'error') ? ' finding' : checks.some((c) => c.status === 'needs-look') ? ' look' : ''}" id="invariant-${esc(inv.id)}"><h3>${esc(inv.id)}</h3><p>${esc(inv.description)}</p>
<p><span class="chip ${state === 'unconfirmed' ? 'draft' : 'static'}" title="${esc(source)}">${esc(state)}</span><span class="muted">${esc(source)} · checked at ${inv.checkpoints.map(esc).join(', ')}</span>${state === 'unconfirmed' ? confirmInvariantButton(inv.id, ui) : ''}</p>
${rows ? `<table><tr><th>Result</th><th>Checkpoint</th><th>World</th></tr>${rows}</table>` : '<p class="muted">Not checked in the latest Run.</p>'}</div>`;
  });
  return `<h2 id="invariants">Business rules</h2><p class="muted">Invariants are checked after sync points and at the end of each Day. A cited or confirmed rule fails the Run when broken; an unconfirmed one is only "Needs a look".</p>${cards.join('')}`;
}

function expectationChips(day: Day, step: Day['steps'][number], ui: ReviewUi | undefined): string {
  return step.expectations
    .map((e) => {
      const state = expectationState(e);
      const detail =
        state === 'cited'
          ? `${e.source?.kind}: ${e.source?.ref}`
          : state === 'confirmed'
            ? `confirmed by ${e.confirmedBy}`
            : 'no source: a failing check is "Needs a look"';
      return `<br><span class="chip ${state === 'unconfirmed' ? 'draft' : 'static'}" title="${esc(detail)}">${esc(state)}</span> ${esc(e.says)}${e.value !== undefined ? ` <code>${esc(e.value)}</code>` : ''}${state === 'unconfirmed' ? confirmButton(day.id, e.id, ui) : ''}`;
    })
    .join('');
}

function linkChip(l: TestLink): string {
  const [file, name] = l.ref.split('#');
  return `<span class="chip ${l.source}" title="${esc(l.ref)} (${l.source}, ${l.kind})">${esc(l.kind[0])} ${esc(name)} <span class="muted">${esc(file?.split('/').pop())}</span></span>`;
}

function evidenceLinks(runId: string, step: StepResult): string {
  return Object.entries(step.evidence)
    .filter(([, v]) => v)
    .map(([k, v]) => `<a href="/evidence/${esc(runId)}/${esc(v)}">${esc(k)}</a>`)
    .join(' · ');
}

function scriptResult(
  run: RunResult | undefined,
  shift: ShiftResult | undefined,
  scriptId: string,
): string {
  if (!run || !shift) return `<p class="muted">Script ${esc(scriptId)}: not run yet.</p>`;
  const rows = shift.steps
    .map((s) => {
      const shot = s.evidence.screenshot
        ? `<br><img class="shot" loading="lazy" alt="screenshot of step ${esc(s.id)}" src="/evidence/${esc(run.runId)}/${esc(s.evidence.screenshot)}">`
        : '';
      return `<tr><td class="${s.status}">${ICON[s.status] ?? ''} ${esc(s.status)}</td><td>${esc(s.id)} <span class="muted">${esc(s.action)}${s.dayStep ? ` · ${esc(s.dayStep)}` : ''}</span>${s.error ? `<br><span class="failed">${esc(s.error)}</span>` : ''}${s.note ? `<br><span class="muted">${esc(s.note)}</span>` : ''}${shot}</td><td>${evidenceLinks(run.runId, s)}</td></tr>`;
    })
    .join('');
  return `<p><strong class="${shift.status}">${ICON[shift.status] ?? ''} Script ${esc(shift.script)}: ${esc(shift.status)}</strong>${shift.traces.length ? ` · ${shift.traces.map((t) => `<a href="/evidence/${esc(run.runId)}/${esc(t)}">trace</a>`).join(' ')}` : ''}</p>
<details${shift.status === 'passed' ? '' : ' open'}><summary>${shift.steps.length} steps</summary><table><tr><th></th><th>Step</th><th>Evidence</th></tr>${rows}</table></details>`;
}

/** Review state and the approve/reject buttons (D39). Forms post to Studio itself only. */
export interface ReviewUi {
  /** Per-Studio token: a form from another site can't approve anything. */
  token: string;
  /** The git user reviews are recorded as, or why there is none. */
  reviewer: { ok: true; name: string } | { ok: false; reason: string };
}

function reviewControls(
  kind: 'Day' | 'Script',
  item: {
    id: string;
    status: string;
    approvedBy?: string | undefined;
    rejectionReason?: string | undefined;
  },
  project: LoadedProject,
  ui: ReviewUi | undefined,
): string {
  const stale = project.staleApprovals.find((s) => s.kind === kind && s.id === item.id);
  const state = stale
    ? `<span class="chip draft" title="approved by ${esc(stale.approvedBy)} at ${esc(stale.approvedAt)}">changed since approval</span>`
    : `<span class="chip ${item.status === 'approved' ? 'static' : item.status === 'rejected' ? 'gap' : 'draft'}" title="${esc(item.approvedBy ?? item.rejectionReason ?? '')}">${esc(item.status)}</span>`;
  if (!ui) return state;
  if (!ui.reviewer.ok)
    return `${state} <span class="muted" title="${esc(ui.reviewer.reason)}">set a git user to review</span>`;
  const reviewer = ui.reviewer.name;
  const form = (action: 'approve' | 'reject', label: string) =>
    `<form method="post" action="/api/review" class="inline"><input type="hidden" name="token" value="${esc(ui.token)}"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="id" value="${esc(item.id)}"><input type="hidden" name="action" value="${action}">${action === 'reject' ? '<input name="reason" placeholder="reason (optional)" aria-label="reason">' : ''}<button class="${action}" title="as ${esc(reviewer)}">${label}</button></form>`;
  return `${state} ${item.status === 'approved' && !stale ? '' : form('approve', `Approve ${kind}`)}${item.status === 'rejected' ? '' : form('reject', 'Reject')}`;
}

function dayCard(
  day: Day,
  run: RunResult | undefined,
  project: LoadedProject,
  ui: ReviewUi | undefined,
): string {
  const scripts = [...project.scripts.values()]
    .map((s) => s.script)
    .filter((s) => s.day === day.id);
  const steps = day.steps
    .map(
      (s) =>
        `<tr><td>${esc(s.id)}</td><td>${esc(s.description)}${s.routes.length ? `<br><span class="muted">${s.routes.map(esc).join(', ')}</span>` : ''}${expectationChips(day, s, ui)}</td><td>${s.testLinks.length ? s.testLinks.map(linkChip).join(' ') : '<span class="chip gap">gap: no tests</span>'}</td></tr>`,
    )
    .join('');
  return `<div class="card" id="day-${esc(day.id)}"><h3>${esc(day.title)} <span class="chip">${esc(day.variant ?? 'day')}</span></h3>
<p class="review">Day: ${reviewControls('Day', day, project, ui)}${scripts.map((s) => `<br>Script ${esc(s.id)}: ${reviewControls('Script', s, project, ui)}`).join('')}</p>
<p class="muted">${esc(day.id)}${day.description ? ` · ${esc(day.description)}` : ''}</p>
<table><tr><th>Step</th><th>What happens</th><th>Test links</th></tr>${steps}</table>
${
  scripts.length
    ? scripts
        .map((s) =>
          scriptResult(
            run,
            run?.shifts.find((x) => x.script === s.id),
            s.id,
          ),
        )
        .join('')
    : '<p class="muted">No Script compiled yet.</p>'
}</div>`;
}

export function reportPage(
  project: LoadedProject,
  run: RunResult | undefined,
  ui?: ReviewUi,
  requests: ApprovalRequest[] = [],
): string {
  const days = [...project.days.values()];
  const allSteps = days.flatMap((d) => d.steps);
  const gaps = allSteps.filter((s) => s.testLinks.length === 0).length;
  const links = allSteps.flatMap((s) => s.testLinks);
  const roles = [...new Set(days.flatMap((d) => d.roles))].sort();
  const findings = run?.findings ?? [];
  const issues = run ? toAgentReport(run, { project }).issues : [];
  const parts: string[] = [];
  parts.push(
    `<h1>${esc(project.config?.name ?? 'Project')}</h1><p class="muted">${esc(project.config?.baseUrl ?? '')}</p>`,
  );
  if (run?.options.mode === 'draft')
    parts.push(
      '<p class="banner"><strong>DRAFT</strong>: this Run may include Days and Scripts no human has approved yet. A first look, not CI or sign-off evidence.</p>',
    );
  const pending = requests.filter((r) =>
    r.items.some((i) => {
      const s =
        i.kind === 'Day'
          ? project.days.get(i.id)?.status
          : project.scripts.get(i.id)?.script.status;
      return s !== undefined && s !== 'approved';
    }),
  );
  if (pending.length)
    parts.push(
      `<div class="card banner"><strong>Your coding agent asks for a review</strong><ul>${pending
        .map(
          (r) =>
            `<li>${r.items.map((i) => `<a href="#day-${esc(i.day ?? i.id)}">${esc(i.kind)} ${esc(i.id)}</a>`).join(', ')}${r.note ? ` · ${esc(r.note)}` : ''} <span class="muted">${esc(r.at)}</span></li>`,
        )
        .join(
          '',
        )}</ul><p class="muted">Read each Day and Script below, then approve or reject it. Agents can ask; only you can approve.</p></div>`,
    );
  parts.push(`<div class="grid">
<div class="card"><div class="stat ${run ? run.status : 'muted'}">${run ? esc(run.status) : '-'}</div><div class="muted">latest Run ${run ? esc(run.runId) : '(none yet)'}</div></div>
<div class="card"><div class="stat">${findings.length}</div><div class="muted">Findings</div></div>
<div class="card"><div class="stat">${(run?.needsLook ?? []).length}</div><div class="muted">need a look</div></div>
<div class="card"><div class="stat">${days.length}</div><div class="muted">Days for ${roles.length} Roles</div></div>
<div class="card"><div class="stat">${gaps}/${allSteps.length}</div><div class="muted">steps with no tests (gaps)</div></div>
<div class="card"><div class="stat">${links.filter((l) => l.source === 'static').length} / ${links.filter((l) => l.source === 'ai').length}</div><div class="muted">test links: static / ai</div></div></div>`);
  const looks = run?.needsLook ?? [];
  if (looks.length) {
    parts.push(
      '<h2>Needs a look</h2><p class="muted">Checks on expected values that cite no source and no human has confirmed. Not Findings: the app or the Day may be wrong. If the Day is right, confirm it; if the app is right, fix the Day.</p>',
    );
    for (const n of looks) {
      const step = run?.shifts.find((s) => s.id === n.shift)?.steps.find((s) => s.id === n.stepId);
      parts.push(
        `<div class="card look"><h3>${esc(n.shift)}: step "${esc(n.stepId)}"</h3><p>${esc(n.expectation.says)}</p><p>expected <code>${esc(n.expected ?? n.expectation.value ?? '?')}</code>, got <code>${esc(n.actual ?? '')}</code> <span class="muted">Day ${esc(n.day)} · ${esc(n.dayStep)} · ${esc(n.expectation.id)}</span> ${confirmButton(n.day, n.expectation.id, ui)}</p>${step && run ? evidenceLinks(run.runId, step) : ''}</div>`,
      );
    }
  }
  if (findings.length) {
    parts.push('<h2>Findings</h2>');
    for (const [n, f] of findings.entries()) {
      const shift = run?.shifts.find((s) => s.id === f.shift);
      const step = shift?.steps.find((s) => s.id === f.stepId);
      const summary = issues.find((i) => i.ref === `F${n + 1}`)?.summary;
      parts.push(`<div class="card finding"><h3>${esc(f.title)}</h3><p><span class="chip gap">${esc(f.severity)}</span><span class="chip">${esc(f.kind)}</span></p>${summary ? `<p>${esc(summary)}</p>` : ''}<p class="muted">${esc(f.message)}</p>
${step && run ? evidenceLinks(run.runId, step) : ''}${step?.evidence.screenshot && run ? `<br><img class="shot" alt="screenshot of the failing step" src="/evidence/${esc(run.runId)}/${esc(step.evidence.screenshot)}">` : ''}</div>`);
    }
  }
  parts.push(invariantsSection(project, run, issues, ui));
  for (const role of roles) {
    parts.push(`<h2>${esc(role)}</h2>`);
    for (const d of days.filter((x) => x.roles.includes(role)))
      parts.push(dayCard(d, run, project, ui));
  }
  if (!days.length)
    parts.push(
      `<p class="muted">No Days yet. Ask your coding agent to shake down the app, or run <code>${PRODUCT.bin} build</code>.</p>`,
    );
  return page('Report', parts.join('\n'));
}
