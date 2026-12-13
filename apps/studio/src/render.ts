import type { ApprovalRequest, LoadedProject } from '@shakedown-dev/core';
import {
  type AgentIssue,
  type RunResult,
  type ShiftResult,
  type StepResult,
  type TriageFile,
  toAgentReport,
} from '@shakedown-dev/report';
import {
  type Day,
  expectationState,
  invariantState,
  markSvg,
  PRODUCT,
  SEVERITY_STYLE,
  type TestLink,
  tokensCss,
} from '@shakedown-dev/spec';

/** Server-rendered pages on the design tokens (D37, D61). Everything from files or the app is escaped. */

const ESC: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c] ?? c);
/** User or app text: escaped, and laid out by its own direction (Arabic reads right to left). */
const txt = (s: unknown) => `<bdi>${esc(s)}</bdi>`;

/** Shared chrome: base elements, the app bar, buttons, chips, focus. Used by every page. */
export const BASE_CSS = `
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 var(--sans);font-feature-settings:"tnum" 1}
a{color:var(--accent);text-underline-offset:2px}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px;border-radius:var(--r-sm)}
.skip{position:absolute;left:-9999px;top:8px;z-index:10;background:var(--surface);padding:8px 12px;border-radius:var(--r-md)}.skip:focus{left:8px}
code,.mono{font-family:var(--mono);font-size:.92em}code{background:var(--surface2);padding:1px 5px;border-radius:var(--r-sm);overflow-wrap:anywhere}
.appbar{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:var(--s4);height:56px;padding:0 var(--s6);background:var(--surface);border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:var(--s2);color:var(--accent);text-decoration:none}.brand b{color:var(--ink);font-size:15px}
.appbar nav{display:flex;gap:var(--s1)}.appbar nav a{padding:6px 12px;border-radius:var(--r-md);color:var(--muted);text-decoration:none}
.appbar nav a[aria-current=page]{background:var(--surface2);color:var(--ink);font-weight:600}
.grow{flex:1}.muted{color:var(--muted)}.meta{color:var(--muted);font:12px var(--mono)}
button,select,input{font:inherit;color:var(--ink)}
button,.btn{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:var(--r-md);border:1px solid var(--line);background:var(--surface2);cursor:pointer;transition:background var(--fast),border-color var(--fast);text-decoration:none;color:var(--ink);font-size:13px}
button:hover,.btn:hover{border-color:var(--muted)}
button.primary,button.approve{background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:600}
button.reject{background:transparent;color:var(--bad);border-color:color-mix(in srgb,var(--bad) 50%,var(--line))}
button.ghost{background:transparent}
select,input{background:var(--surface2);border:1px solid var(--line);border-radius:var(--r-md);padding:6px 10px}
.pill,.chip{display:inline-flex;align-items:center;gap:4px;font:600 11.5px/1 var(--sans);padding:4px 8px;border-radius:var(--r-pill);background:var(--surface2);color:var(--muted);white-space:nowrap}
.pill{font-size:12px;padding:5px 10px}
.t-ok{color:var(--ok);background:color-mix(in srgb,var(--ok) 14%,transparent)}
.t-bad{color:var(--bad);background:color-mix(in srgb,var(--bad) 14%,transparent)}
.t-warn{color:var(--warn);background:color-mix(in srgb,var(--warn) 15%,transparent)}
.t-sync{color:var(--sync);background:color-mix(in srgb,var(--sync) 14%,transparent)}
.t-muted{color:var(--muted)}
.passed{color:var(--ok)}.failed,.stopped{color:var(--bad)}.skipped{color:var(--muted)}.needs-look{color:var(--warn)}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}`;

const REPORT_CSS = `
.layout{display:grid;grid-template-columns:232px minmax(0,1fr);min-height:calc(100vh - 56px)}
.toc{position:sticky;top:56px;align-self:start;height:calc(100vh - 56px);padding:var(--s6) var(--s3);border-inline-end:1px solid var(--line);background:var(--surface);display:flex;flex-direction:column;gap:2px;overflow:auto}
.toc a{display:flex;justify-content:space-between;gap:var(--s2);padding:7px 12px;border-radius:var(--r-md);color:var(--muted);text-decoration:none}
.toc a:hover{background:var(--surface2);color:var(--ink)}.toc .n{font:12px var(--mono)}
main{padding:var(--s8) var(--s10) var(--s10);max-width:1320px;width:100%}
.headline h1{font-size:28px;line-height:1.2;letter-spacing:-.015em;margin:var(--s3) 0 var(--s2);max-width:46ch}
.lede{color:var(--muted);font-size:15px;margin:0;max-width:80ch}
.banner{border:1px solid color-mix(in srgb,var(--warn) 40%,var(--line));background:color-mix(in srgb,var(--warn) 8%,var(--surface));color:var(--ink);padding:10px 14px;border-radius:var(--r-md);margin:var(--s4) 0}
.banner strong{color:var(--warn)}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:var(--s3);margin:var(--s6) 0 var(--s2)}
.stat{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-lg);padding:14px 16px}
.stat b{display:block;font-size:24px;line-height:1.2;font-variant-numeric:tabular-nums}.stat span{color:var(--muted);font-size:13px}
main h2{font-size:16px;margin:var(--s8) 0 var(--s3);scroll-margin-top:72px}
main h2 .n{color:var(--muted);font-weight:500}
.issue{display:grid;grid-template-columns:150px minmax(0,1fr) auto;gap:var(--s5);background:var(--surface);border:1px solid var(--line);border-inline-start:3px solid var(--bad);border-radius:var(--r-lg);padding:16px 20px;margin:0 0 var(--s3)}
.issue.look{border-inline-start-color:var(--warn)}.issue.drift{border-inline-start-color:var(--sync)}
.issue .side{display:flex;flex-direction:column;gap:6px;align-items:flex-start}.issue .kind{color:var(--muted);font-size:12px}
.issue h3{margin:0 0 6px;font-size:15px;line-height:1.35}.issue p{margin:6px 0}
.where{color:var(--muted);font-size:13px}.note{border-inline-start:2px solid var(--line);padding-inline-start:10px;color:var(--muted);font-size:13px}
.actions{display:flex;flex-wrap:wrap;gap:var(--s2);margin-top:var(--s3)}
.clip{display:flex;flex-direction:column;gap:6px;color:var(--muted);font-size:12px;width:280px}
.clip img{width:280px;border-radius:var(--r-md);border:1px solid var(--line);background:var(--surface2)}
.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-lg);padding:16px 20px;margin:0 0 var(--s3)}
.card.bad{border-inline-start:3px solid var(--bad)}.card.warn{border-inline-start:3px solid var(--warn)}
.card h3{margin:0 0 4px;font-size:15px}.card>p{margin:4px 0}
table{width:100%;border-collapse:collapse}th,td{text-align:start;vertical-align:top;padding:8px 10px;border-top:1px solid var(--line);font-size:13px}
th{color:var(--muted);font-weight:600;font-size:12px;border-top:0}
.review{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s2);margin:var(--s2) 0}
form.inline{display:inline-flex;gap:6px;margin:0}form.inline input{font-size:12.5px;padding:4px 8px}
ul.steps{margin:4px 0;padding-inline-start:18px;font-size:13px}
details>summary{cursor:pointer;color:var(--muted);font-size:13px;margin:var(--s2) 0}
img.shot{max-width:min(100%,560px);border:1px solid var(--line);border-radius:var(--r-md);margin-top:var(--s2)}
.role{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:var(--s6) 0 var(--s2)}
@media (max-width:1100px){.layout{grid-template-columns:1fr}.toc{display:none}main{padding:var(--s6)}.issue{grid-template-columns:1fr}.clip,.clip img{width:100%}}`;

/** A small inline script: copy buttons. Everything else works without JavaScript. */
const COPY_SCRIPT = `document.addEventListener('click',(e)=>{const b=e.target.closest('[data-copy]');if(!b)return;navigator.clipboard?.writeText(b.dataset.copy).then(()=>{const t=b.textContent;b.textContent='Copied';setTimeout(()=>{b.textContent=t},1200)})})`;

export function page(
  title: string,
  body: string,
  script = '',
  options: { current?: 'report' | 'live'; css?: string; meta?: string } = {},
): string {
  const current = options.current ?? 'report';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · ${PRODUCT.studioTitle}</title>
<style>${tokensCss()}${BASE_CSS}${options.css ?? REPORT_CSS}</style><link rel="icon" href="data:,"></head><body>
<a class="skip" href="#main">Skip to content</a>
<header class="appbar"><a class="brand" href="/">${markSvg()}<b>${esc(PRODUCT.studioTitle)}</b></a>
<nav aria-label="Studio"><a href="/"${current === 'report' ? ' aria-current="page"' : ''}>Report</a><a href="/live"${current === 'live' ? ' aria-current="page"' : ''}>Live</a></nav>
<span class="grow"></span>${options.meta ? `<span class="meta">${options.meta}</span>` : ''}</header>
${body}<script>${COPY_SCRIPT}${script ? `;${script}` : ''}</script></body></html>`;
}

const ICON: Record<string, string> = {
  passed: '✓',
  failed: '✗',
  stopped: '■',
  skipped: '·',
  'needs-look': '?',
};

function severityPill(severity: string | undefined): string {
  const s = SEVERITY_STYLE[severity as keyof typeof SEVERITY_STYLE];
  if (!s) return '';
  return `<span class="pill t-${s.tone}">${esc(s.label)}</span>`;
}

function confirmButton(day: string, expectation: string, ui: ReviewUi | undefined): string {
  if (!ui?.reviewer.ok) return '';
  return `<form method="post" action="/api/review" class="inline"><input type="hidden" name="token" value="${esc(ui.token)}"><input type="hidden" name="kind" value="Day"><input type="hidden" name="id" value="${esc(day)}"><input type="hidden" name="expectation" value="${esc(expectation)}"><input type="hidden" name="action" value="confirm"><button class="approve" title="as ${esc(ui.reviewer.name)}: the expected value is right">Confirm value</button></form>`;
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
    const broken = checks.some((c) => c.status === 'failed' || c.status === 'error');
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
          ? `<br>${txt(issue.summary)}${
              issue.invariant?.firstBroken
                ? ''
                : issue.invariant?.before?.length
                  ? `<details><summary>Just before the check</summary><ul class="steps">${issue.invariant.before.map((b) => `<li>${txt(b)}</li>`).join('')}</ul><span class="muted">Exact step: <code>${esc(`${PRODUCT.bin} run ${PRODUCT.specDir} ${c.world} --bisect`)}</code></span></details>`
                  : ''
            }${c.evidence && run ? ` <a href="/evidence/${esc(run.runId)}/${esc(c.evidence)}">probe answer</a>` : ''}`
          : '';
        return `<tr><td class="${status}">${ICON[status] ?? ''} ${esc(c.status)}</td><td>${esc(c.checkpoint)}${c.tick !== undefined ? ` <span class="muted mono">t${c.tick}</span>` : ''}</td><td>${txt(c.world)}${detail}</td></tr>`;
      })
      .join('');
    return `<div class="card${broken ? ' bad' : checks.some((c) => c.status === 'needs-look') ? ' warn' : ''}" id="invariant-${esc(inv.id)}"><h3>${esc(inv.id)}</h3><p>${txt(inv.description)}</p>
<p class="review"><span class="chip ${state === 'unconfirmed' ? 't-warn' : 't-ok'}" title="${esc(source)}">${esc(state)}</span><span class="muted">${esc(source)} · checked at ${inv.checkpoints.map(esc).join(', ')}</span>${state === 'unconfirmed' ? confirmInvariantButton(inv.id, ui) : ''}</p>
${rows ? `<table><tr><th>Result</th><th>Checkpoint</th><th>World</th></tr>${rows}</table>` : '<p class="muted">Not checked in the latest Run.</p>'}</div>`;
  });
  return `<h2 id="invariants">Business rules <span class="n">${all.length}</span></h2><p class="muted">Checked after sync points and at the end of each Day. A cited or confirmed rule fails the Run when broken; an unconfirmed one is only "Needs a look".</p>${cards.join('')}`;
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
      return `<br><span class="chip ${state === 'unconfirmed' ? 't-warn' : 't-ok'}" title="${esc(detail)}">${esc(state)}</span> ${txt(e.says)}${e.value !== undefined ? ` <code>${esc(e.value)}</code>` : ''}${state === 'unconfirmed' ? confirmButton(day.id, e.id, ui) : ''}`;
    })
    .join('');
}

function linkChip(l: TestLink): string {
  const [file, name] = l.ref.split('#');
  return `<span class="chip ${l.source === 'static' ? 't-ok' : 't-sync'}" title="${esc(l.ref)} (${l.source}, ${l.kind})">${esc(l.kind[0])} ${esc(name)} <span class="muted">${esc(file?.split('/').pop())}</span></span>`;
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
  return `<p><strong class="${shift.status}">${ICON[shift.status] ?? ''} Script ${esc(shift.script)}: ${esc(shift.status)}</strong>${shift.traces.length ? ` · ${shift.traces.map((t) => `<a href="/evidence/${esc(run.runId)}/${esc(t)}">trace</a>`).join(' ')}` : ''}${shift.clip ? ` · <a href="/evidence/${esc(run.runId)}/${esc(shift.clip)}">clip</a>` : ''}</p>
<details${shift.status === 'passed' ? '' : ' open'}><summary>${shift.steps.length} steps</summary><table><tr><th>Result</th><th>Step</th><th>Evidence</th></tr>${rows}</table></details>`;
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
    ? `<span class="chip t-warn" title="approved by ${esc(stale.approvedBy)} at ${esc(stale.approvedAt)}">changed since approval</span>`
    : `<span class="chip ${item.status === 'approved' ? 't-ok' : item.status === 'rejected' ? 't-bad' : 't-warn'}" title="${esc(item.approvedBy ?? item.rejectionReason ?? '')}">${esc(item.status)}</span>`;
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
        `<tr><td>${esc(s.id)}${day.roles.length > 1 ? `<br><span class="muted">${esc(s.role)}</span>` : ''}</td><td>${txt(s.description)}${s.routes.length ? `<br><span class="muted mono">${s.routes.map(esc).join(', ')}</span>` : ''}${expectationChips(day, s, ui)}</td><td>${s.testLinks.length ? s.testLinks.map(linkChip).join(' ') : '<span class="chip t-bad">gap: no tests</span>'}</td></tr>`,
    )
    .join('');
  return `<div class="card" id="day-${esc(day.id)}"><h3>${txt(day.title)} <span class="chip">${day.roles.length > 1 ? 'multi-user' : esc(day.variant ?? 'day')}</span></h3>
<p class="muted">${esc(day.id)}${day.description ? ` · ${txt(day.description)}` : ''}</p>
<div class="review">Day ${reviewControls('Day', day, project, ui)}</div>${scripts.map((s) => `<div class="review">Script ${esc(s.id)} ${reviewControls('Script', s, project, ui)}</div>`).join('')}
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

function issueRow(i: AgentIssue, run: RunResult): string {
  const shift = run.shifts.find((s) => s.id === i.shift);
  const step = shift?.steps.find((s) => s.id === i.step);
  const clips = i.invariant
    ? run.shifts.filter(
        (s) =>
          s.clip && run.worlds?.find((w) => w.id === i.invariant?.world)?.shifts.includes(s.id),
      )
    : shift?.clip
      ? [shift]
      : [];
  const clip = clips[0]?.clip
    ? `<div class="clip"><img loading="lazy" alt="last seconds of ${esc(clips[0].id)}" src="/evidence/${esc(run.runId)}/${esc(clips[0].clip)}"><span>clip · ${esc(clips[0].id)}${clips.length > 1 ? ` (+${clips.length - 1})` : ''}</span></div>`
    : step?.evidence.screenshot
      ? `<div class="clip"><img loading="lazy" alt="screenshot of the failing step" src="/evidence/${esc(run.runId)}/${esc(step.evidence.screenshot)}"><span>screenshot</span></div>`
      : '<span></span>';
  const kind = i.drift
    ? 'UI changed'
    : i.invariant
      ? 'business rule'
      : i.kind === 'needs-look'
        ? 'unconfirmed value'
        : 'check';
  const t = i.triage;
  const title = i.invariant
    ? `Rule "${i.invariant.id}" broke at ${i.invariant.checkpoint}`
    : `${i.shift} · step "${i.step}"`;
  const agentText = [
    i.summary,
    i.expectation
      ? `Expected because: ${i.expectation.says} (${i.expectation.source ?? i.expectation.state})`
      : '',
    i.likely.length ? `Look at: ${i.likely.join('; ')}` : '',
    `Reproduce: ${i.repro}`,
  ]
    .filter(Boolean)
    .join('\n');
  return `<article class="issue${i.kind === 'needs-look' ? ' look' : i.drift ? ' drift' : ''}"><div class="side">${i.kind === 'needs-look' ? '<span class="pill t-warn">needs a look</span>' : i.drift ? '<span class="pill t-sync">UI changed</span>' : severityPill(i.severity)}${t && t.severityAdjustment !== 0 && t.adjustedSeverity ? `<span class="kind">triage suggests ${esc(t.adjustedSeverity)}</span>` : ''}<span class="kind">${kind}</span></div>
<div><h3>${txt(title)}</h3><p>${txt(i.summary)}</p>${i.kind === 'finding' && !i.invariant && step?.error ? `<p class="where">${esc(step.error)}</p>` : ''}${i.likely.length ? `<p class="where">Look at ${i.likely.map((l) => `<code>${esc(l)}</code>`).join(' · ')}</p>` : ''}${t ? `<p class="note">Triage (advisory, ${esc(t.by)}): ${txt(t.explanation)}${t.likelyCause ? `<br>Likely cause: ${txt(t.likelyCause)}` : ''}${t.duplicateOf ? `<br>Same bug as ${esc(t.duplicateOf)}` : ''}</p>` : ''}
<div class="actions"><button type="button" data-copy="${esc(i.repro)}" title="${esc(i.repro)}">Copy repro command</button><button type="button" class="ghost" data-copy="${esc(agentText)}">Copy for my agent</button>${step && i.kind === 'finding' ? evidenceLinks(run.runId, step).replace(/<a /g, '<a class="btn ghost" ') : ''}</div></div>${clip}</article>`;
}

/** A Finding in a few words, for the page headline. */
function shortTitle(i: AgentIssue): string {
  const cut = (t: string) => (t.length > 72 ? `${t.slice(0, 70).replace(/\s+\S*$/, '')}…` : t);
  if (i.invariant) return `the rule "${cut(i.invariant.says.replace(/\.$/, ''))}" broke`;
  if (i.drift) return `the UI changed at ${i.shift.split('/')[0]}'s step "${i.step}"`;
  if (i.expected !== undefined && i.actual !== undefined && !i.actual.startsWith('(nothing'))
    return `${i.shift.split('/')[0]} saw ${JSON.stringify(i.actual)} instead of ${JSON.stringify(i.expected)}`;
  return `${i.shift.split('/')[0]} got stuck at step "${i.step}"`;
}

export function reportPage(
  project: LoadedProject,
  run: RunResult | undefined,
  ui?: ReviewUi,
  requests: ApprovalRequest[] = [],
  triage?: TriageFile,
): string {
  const days = [...project.days.values()];
  const allSteps = days.flatMap((d) => d.steps);
  const gaps = allSteps.filter((s) => s.testLinks.length === 0).length;
  const roles = [...new Set(days.flatMap((d) => d.roles))].sort();
  const report = run ? toAgentReport(run, { project, ...(triage ? { triage } : {}) }) : undefined;
  const issues = report?.issues ?? [];
  const findings = issues.filter((i) => i.kind === 'finding');
  const looks = issues.filter((i) => i.kind === 'needs-look');
  const shifts = run?.shifts.length ?? 0;
  const passed = run?.shifts.filter((s) => s.status === 'passed').length ?? 0;
  const parts: string[] = [];

  const headline = !run
    ? 'No Runs yet'
    : findings.length
      ? `${findings.length} Finding${findings.length === 1 ? '' : 's'}: ${shortTitle(findings[0] as AgentIssue)}`
      : looks.length
        ? `Passed, ${looks.length} need${looks.length === 1 ? 's' : ''} a look`
        : `All ${shifts} Shift${shifts === 1 ? '' : 's'} passed`;
  parts.push(`<header class="headline" id="summary">${run ? `<span class="pill ${run.status === 'passed' ? 't-ok' : 't-bad'}">${esc(run.status)}</span>` : ''}<h1>${txt(headline)}</h1>
<p class="lede">${run ? `${shifts} Shift${shifts === 1 ? '' : 's'} of ${roles.length} Role${roles.length === 1 ? '' : 's'} ran in ${esc(run.options.mode)} mode against <span class="mono">${esc(run.baseUrl)}</span>. The same inputs give the same result on every run.` : `Ask your coding agent to shake down the app, or run <code>${esc(PRODUCT.bin)}</code>.`}</p></header>`);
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
      `<div class="banner"><strong>Your coding agent asks for a review.</strong><ul>${pending
        .map(
          (r) =>
            `<li>${r.items.map((i) => `<a href="#day-${esc(i.day ?? i.id)}">${esc(i.kind)} ${esc(i.id)}</a>`).join(', ')}${r.note ? ` · ${txt(r.note)}` : ''} <span class="muted">${esc(r.at)}</span></li>`,
        )
        .join(
          '',
        )}</ul><span class="muted">Read each Day and Script below, then approve or reject it. Agents can ask; only you can approve.</span></div>`,
    );
  parts.push(`<div class="stats">
<div class="stat"><b class="${findings.length ? 'failed' : ''}">${findings.length}</b><span>Finding${findings.length === 1 ? '' : 's'}</span></div>
<div class="stat"><b class="${looks.length ? 'needs-look' : ''}">${looks.length}</b><span>need a look</span></div>
<div class="stat"><b>${passed}/${shifts}</b><span>Shifts passed</span></div>
<div class="stat"><b>${days.length}</b><span>Days for ${roles.length} Roles</span></div>
<div class="stat"><b>${gaps}/${allSteps.length}</b><span>steps without tests</span></div></div>`);

  if (findings.length && run) {
    parts.push(`<h2 id="findings">Findings <span class="n">${findings.length}</span></h2>`);
    for (const i of findings) parts.push(issueRow(i, run));
  }
  if (looks.length && run) {
    parts.push(
      `<h2 id="needs-look">Needs a look <span class="n">${looks.length}</span></h2><p class="muted">Expected values nobody cited or confirmed. Not Findings: the app or the Day may be wrong. If the Day is right, confirm it; if the app is right, fix the Day.</p>`,
    );
    for (const i of looks) {
      const confirm =
        i.invariant || !i.day || !i.expectation ? '' : confirmButton(i.day, i.expectation.id, ui);
      parts.push(
        issueRow(i, run).replace('<div class="actions">', `<div class="actions">${confirm}`),
      );
    }
  }
  parts.push(invariantsSection(project, run, issues, ui));
  parts.push(`<h2 id="days">Days <span class="n">${days.length}</span></h2>`);
  for (const role of roles) {
    parts.push(`<h3 class="role">${esc(role)}</h3>`);
    for (const d of days.filter((x) => x.roles[0] === role))
      parts.push(dayCard(d, run, project, ui));
  }

  const toc = [
    ['summary', 'Summary', ''],
    ...(findings.length ? [['findings', 'Findings', String(findings.length)]] : []),
    ...(looks.length ? [['needs-look', 'Needs a look', String(looks.length)]] : []),
    ...(project.invariants.size
      ? [['invariants', 'Business rules', String(project.invariants.size)]]
      : []),
    ['days', 'Days', String(days.length)],
  ]
    .map(([id, label, n]) => `<a href="#${id}">${label}<span class="n">${n}</span></a>`)
    .join('');
  return page(
    'Report',
    `<div class="layout"><nav class="toc" aria-label="Sections">${toc}</nav><main id="main">${parts.join('\n')}</main></div>`,
    '',
    {
      current: 'report',
      meta: run
        ? `${esc(project.config?.name ?? '')} · run ${esc(run.runId)}`
        : esc(project.config?.name ?? ''),
    },
  );
}
