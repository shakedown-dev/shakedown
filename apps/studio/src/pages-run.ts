import type { ApprovalRequest, LoadedProject } from '@shakedown-dev/core';
import {
  type AgentIssue,
  dayChecks,
  dayShifts,
  formatAgentReport,
  type RunResult,
  type ShiftResult,
  type StepResult,
  type TriageFile,
  toAgentReport,
} from '@shakedown-dev/report';
import { PRODUCT, SEVERITY_STYLE } from '@shakedown-dev/spec';
import {
  checkTick,
  clock,
  clockSteps,
  durationMs,
  groupIssues,
  type IssueGroup,
  multiWorlds,
  roleKey,
  runDays,
  shortId,
} from './data.js';
import { confirmInvariantForm, confirmValueForm, type ReviewUi } from './forms.js';
import { marksInWords, minimap, swimLegend, swimlane } from './swimlane.js';
import {
  type Crumb,
  copyBtn,
  esc,
  ic,
  keyHints,
  linkBtn,
  type PageOptions,
  page,
  pageHead,
  plural,
  sec,
  seconds,
  sortBy,
  sortHead,
  st,
  stats,
  table,
  tabs,
  txt,
  when,
} from './ui.js';

/** What every Run page needs. */
export interface RunView {
  run: RunResult;
  project: LoadedProject;
  issues: AgentIssue[];
  groups: IssueGroup[];
  /** Neighbours in the Runs list, for the run switcher. */
  older?: string | undefined;
  newer?: string | undefined;
}

export function runView(
  run: RunResult,
  project: LoadedProject,
  triage?: TriageFile,
  neighbours: { older?: string | undefined; newer?: string | undefined } = {},
): RunView {
  const issues = toAgentReport(run, { project, ...(triage ? { triage } : {}) }).issues;
  return { run, project, issues, groups: groupIssues(issues, run), ...neighbours };
}

type Shell = Omit<PageOptions, 'crumbs' | 'active'>;

const runUrl = (run: RunResult, rest = '') => `/runs/${encodeURIComponent(run.runId)}${rest}`;
const dayTitle = (project: LoadedProject, id: string) => project.days.get(id)?.title ?? id;
const findings = (v: RunView) => v.groups.filter((g) => g.kind === 'finding');
const looks = (v: RunView) => v.groups.filter((g) => g.kind === 'needs-look');

function runSwitch(v: RunView): string {
  const a = (id: string | undefined, key: 'older' | 'newer', icon: string, label: string) =>
    id
      ? `<a href="/runs/${esc(encodeURIComponent(id))}" data-key="${key}" aria-label="${label}" title="${label} (${key === 'older' ? '[' : ']'})">${ic(icon)}</a>`
      : `<a aria-disabled="true" aria-label="${label}">${ic(icon)}</a>`;
  return `<div class="switch">${a(v.older, 'older', 'back', 'Older Run')}<span><span class="m">${esc(shortId(v.run.runId))}</span><span class="muted">${esc(when(v.run.startedAt))}</span></span>${a(v.newer, 'newer', 'fwd', 'Newer Run')}</div>`;
}

function crumbsFor(v: RunView, ...rest: Crumb[]): Crumb[] {
  return [['Runs', '/runs'], [`Run ${shortId(v.run.runId)}`, runUrl(v.run)], ...rest];
}

/** A Finding in a few words, for headlines and lists. */
export function groupTitle(g: IssueGroup): string {
  const i = g.issues[0] as AgentIssue;
  if (i.invariant) return i.invariant.says.replace(/\.$/, '');
  if (i.drift) return `The UI changed at ${roleKey(i.shift)}'s step "${i.step}"`;
  if (i.expected !== undefined && i.actual !== undefined && !i.actual.startsWith('(nothing'))
    return `${roleKey(i.shift)} saw ${JSON.stringify(i.actual)} instead of ${JSON.stringify(i.expected)}`;
  return `${roleKey(i.shift)} got stuck at step "${i.step}"`;
}

function severity(g: IssueGroup): string {
  const i = g.issues[0] as AgentIssue;
  if (g.kind === 'needs-look') return st('needs-look');
  if (i.drift) return st('ui');
  const s = SEVERITY_STYLE[i.severity as keyof typeof SEVERITY_STYLE];
  const label = s ? s.label[0]?.toUpperCase() + s.label.slice(1) : (i.severity ?? 'Finding');
  return `<span class="st ${s?.tone === 'warn' ? 'warn' : s?.tone === 'ui' ? 'ui' : s?.tone === 'muted' ? 'muted' : 'bad'}">${ic('fail', 14)}${esc(label)}</span>`;
}

/** Where it happened: checkpoints with ticks, or the Shift and step. */
function where(g: IssueGroup, run: RunResult): string {
  if (g.checks.length) {
    const broken = g.checks.filter((c) => c.status !== 'passed');
    return broken
      .map((c) => `<span class="m">${esc(c.checkpoint)}</span> t${checkTick(run, c)}`)
      .join('<br>');
  }
  const i = g.issues[0] as AgentIssue;
  const tick = run.shifts.find((s) => s.id === i.shift)?.steps.find((s) => s.id === i.step)?.tick;
  return `<span class="m">${esc(i.step)}</span>${tick !== undefined ? ` t${tick}` : ''}<br><span class="muted small">${esc(i.shift)}</span>`;
}

function sawVsExpected(g: IssueGroup, run: RunResult): string {
  if (g.checks.length) {
    return g.checks
      .filter((c) => c.status !== 'passed')
      .map((c) => {
        const v = c.violations[0];
        return v
          ? `${esc(v.field)} ${esc(JSON.stringify(v.actual))}, expected ${esc(v.expected)}${c.violations.length > 1 ? ` (+${c.violations.length - 1})` : ''}`
          : esc(c.error ?? c.status);
      })
      .join('<br>');
  }
  const i = g.issues[0] as AgentIssue;
  if (i.expected !== undefined) return `${esc(i.actual ?? '')}, expected ${esc(i.expected)}`;
  void run;
  return esc(i.what);
}

function groupRows(v: RunView, list: IssueGroup[]): string[] {
  return list.map((g) => {
    const i = g.issues[0] as AgentIssue;
    const href = runUrl(v.run, `/findings/${g.ref}`);
    const name = i.invariant
      ? `<a class="m" href="${esc(href)}"><b>${esc(i.invariant.id)}</b></a><span>${txt(i.invariant.says)}</span>`
      : `<a href="${esc(href)}"><b>${txt(groupTitle(g))}</b></a><span>${txt(i.summary)}</span>`;
    return `<tr data-href="${esc(href)}"><td class="m"><a href="${esc(href)}">${g.ref}</a></td><td><div class="sub">${name}</div></td><td>${severity(g)}</td><td>${where(g, v.run)}</td><td class="m small">${sawVsExpected(g, v.run)}</td><td class="m small">${i.likely[0] ? esc(i.likely[0]) : '<span class="muted">none known</span>'}</td></tr>`;
  });
}

function groupTable(v: RunView, list: IssueGroup[]): string {
  return table(
    [
      ['ID', '5%'],
      ['What broke', '33%'],
      ['Severity', '14%'],
      ['Where', '16%'],
      ['Saw vs expected', '18%'],
      ['Look at', '14%'],
    ],
    groupRows(v, list),
  );
}

export function headline(v: RunView): string {
  const f = findings(v);
  const l = looks(v);
  const shifts = v.run.shifts.length;
  if (f.length) {
    const rules = f.filter((g) => g.issues[0]?.invariant);
    const worlds = [...new Set(f.map((g) => g.world))];
    if (rules.length === f.length && worlds.length === 1 && worlds[0])
      return `${plural(f.length, 'business rule')} broke in “${txt(dayTitle(v.project, worlds[0]))}”`;
    return `${plural(f.length, 'Finding')}: ${txt(groupTitle(f[0] as IssueGroup))}`;
  }
  if (l.length)
    return `Passed; ${l.length} ${l.length === 1 ? 'thing needs' : 'things need'} a look`;
  return `All ${plural(shifts, 'Shift')} passed`;
}

function stepsWithTests(v: RunView): [number, number] {
  const steps = runDays(v.run).flatMap((d) => v.project.days.get(d)?.steps ?? []);
  return [steps.filter((s) => s.testLinks.length).length, steps.length];
}

function runHead(v: RunView): string {
  const { run } = v;
  const days = runDays(run);
  const [tested, all] = stepsWithTests(v);
  const passed = run.shifts.filter((s) => s.status === 'passed').length;
  const lead = `<div class="row">${st(run.status, `<b>${run.status === 'passed' ? 'Passed' : 'Failed'}</b>`)}<span class="muted">${esc(run.options.mode)} run of ${plural(days.length, 'Day')}${run.selection && !run.selection.all ? ' (only what the change affects)' : ''}, started ${esc(when(run.startedAt))}</span></div>`;
  return pageHead(
    lead,
    headline(v),
    stats([
      ['Findings', findings(v).length, findings(v).length ? 'bad' : ''],
      ['Needs a look', looks(v).length, looks(v).length ? 'warn' : ''],
      ['Shifts passed', `${passed}/${run.shifts.length}`],
      ['Steps with tests', all ? `${tested}/${all}` : '0'],
      ['Time', seconds(durationMs(run))],
      ['AI calls', 0],
    ]),
  );
}

function runTabs(v: RunView, active: string): string {
  return tabs(
    [
      ['Overview', runUrl(v.run)],
      ['Findings', runUrl(v.run, '/findings'), String(findings(v).length + looks(v).length)],
      ['Timeline', runUrl(v.run, '/timeline')],
      ['Days', runUrl(v.run, '/days'), String(runDays(v.run).length)],
      ['Shifts', runUrl(v.run, '/shifts'), String(v.run.shifts.length)],
      ['Output', runUrl(v.run, '/output')],
    ],
    active,
    'Run sections',
  );
}

function notices(v: RunView, requests: ApprovalRequest[]): string {
  const out: string[] = [];
  if (v.run.options.mode === 'draft')
    out.push(
      `<p class="notice">${ic('warn')}<span><b>Draft run.</b> It may include Days and Scripts nobody has approved yet: a first look, not evidence for CI or a sign-off.</span></p>`,
    );
  if (v.run.options.allowUnapproved)
    out.push(
      `<p class="notice">${ic('warn')}<span><b>Ran unapproved Scripts</b> because of --allow-unapproved: ${v.run.options.unapprovedScripts.map((s) => `<a class="m" href="/scripts/${esc(encodeURIComponent(s))}">${esc(s)}</a>`).join(', ')}.</span></p>`,
    );
  const pending = requests.filter((r) =>
    r.items.some((i) => {
      const s =
        i.kind === 'Day'
          ? v.project.days.get(i.id)?.status
          : v.project.scripts.get(i.id)?.script.status;
      return s !== undefined && s !== 'approved';
    }),
  );
  if (pending.length)
    out.push(
      `<div class="notice">${ic('approvals')}<span><b>Your coding agent asks for a review</b> of ${pending
        .flatMap((r) => r.items)
        .map(
          (i) =>
            `<a href="/${i.kind === 'Day' ? 'days' : 'scripts'}/${esc(encodeURIComponent(i.id))}">${esc(i.kind)} ${esc(i.id)}</a>`,
        )
        .join(
          ', ',
        )}. Agents can ask; only you can approve. <a href="/approvals">Open Approvals</a></span></div>`,
    );
  return out.length ? `<div class="sec">${out.join('')}</div>` : '';
}

function compactClock(v: RunView): string {
  const worlds = multiWorlds(v.run);
  const failing = findings(v).map((g) => g.world);
  const world = worlds.find((w) => failing.includes(w)) ?? worlds[0];
  if (!world) return '';
  const c = clock(v.run, world, v.project);
  const flags = findingFlags(v, world);
  return sec(
    'clock-h',
    `How “${txt(dayTitle(v.project, world))}” ran`,
    `${swimlane(c, { flags })}${swimLegend()}${marksInWords(c)}`,
    `${plural(c.lanes.length, 'Role')} over ${c.max - c.min} ticks. Hover a bar for its step.`,
    `<a href="${esc(runUrl(v.run, `/timeline?world=${encodeURIComponent(world)}`))}" data-key="t">Open the full timeline</a> ${'<kbd>t</kbd>'}`,
  );
}

function findingFlags(v: RunView, world: string): Array<[number, string, string]> {
  const at = new Map<number, string[]>();
  for (const g of findings(v)) {
    if (g.world !== world) continue;
    for (const c of g.checks.filter((x) => x.status !== 'passed')) {
      const t = checkTick(v.run, c);
      at.set(t, [...new Set([...(at.get(t) ?? []), g.ref])]);
    }
  }
  return [...at].map(([t, refs]) => [t, refs.join(' '), runUrl(v.run, `/findings/${refs[0]}`)]);
}

function daysRows(v: RunView): string[] {
  // Days with a broken rule or a failed Shift first, then in the order they ran.
  const bad = (id: string) =>
    dayChecks(v.run, id).some((c) => c.status !== 'passed') ||
    dayShifts(v.run, id).some((s) => s.status !== 'passed');
  const ids = runDays(v.run);
  return [...ids.filter(bad), ...ids.filter((d) => !bad(d))].map((id) => {
    const day = v.project.days.get(id);
    const shifts = dayShifts(v.run, id);
    const broke = dayChecks(v.run, id).filter((c) => c.status === 'failed' || c.status === 'error');
    const failed = shifts.filter((s) => s.status !== 'passed').length;
    const steps = day?.steps ?? [];
    const tested = steps.filter((s) => s.testLinks.length).length;
    const ruleCount = new Set(broke.map((b) => b.id)).size;
    const result = ruleCount
      ? st('failed', `${plural(ruleCount, 'rule')} broke`)
      : failed
        ? st('failed', `${failed} Shift${failed === 1 ? '' : 's'} failed`)
        : st('passed');
    const roles = [...new Set(shifts.map((s) => roleKey(s.id)))].map((r) => {
      const n = shifts.filter((s) => roleKey(s.id) === r).length;
      return n > 1 ? `${r} ×${n}` : r;
    });
    const reasons = v.run.selection?.days.find((d) => d.id === id)?.reasons ?? [];
    const href = `/days/${encodeURIComponent(id)}`;
    return `<tr data-href="${esc(href)}"><td><div class="sub"><a href="${esc(href)}"><b>${txt(day?.title ?? id)}</b></a><span class="m">${esc(id)}</span>${reasons.length ? `<span>picked because ${reasons.map(esc).join('; ')}</span>` : ''}</div></td><td>${roles.map(esc).join(', ')}</td><td class="m${steps.length && !tested ? ' warn' : ''}">${tested}/${steps.length}</td><td class="m">${shifts.length}</td><td>${result}</td></tr>`;
  });
}

const daysTable = (v: RunView) =>
  table(
    [
      ['Day', '40%'],
      ['Roles', '24%'],
      ['Steps with tests', '12%'],
      ['Shifts', '10%'],
      ['Result', '14%'],
    ],
    daysRows(v),
  );

export function runOverview(v: RunView, requests: ApprovalRequest[], s: Shell): string {
  const f = findings(v);
  const l = looks(v);
  const body = [
    runHead(v),
    runTabs(v, 'Overview'),
    notices(v, requests),
    f.length
      ? sec(
          'f-h',
          'Findings',
          groupTable(v, f),
          'One Finding per broken rule; each check that caught it is listed inside.',
          copyBtn(f.map((g) => agentText(g)).join('\n\n'), 'Copy all for my agent'),
        )
      : sec(
          'f-h',
          'Findings',
          `<p class="empty">No Findings: every business rule held and every check passed.</p>`,
        ),
    l.length
      ? sec(
          'l-h',
          'Needs a look',
          groupTable(v, l),
          'Checks on expected values nobody cited or confirmed. They never fail a Run.',
        )
      : '',
    compactClock(v),
    sec('d-h', 'Days in this run', daysTable(v), '', '<a href="/days">All Days</a>'),
    `<div class="sec">${keyHints([
      ['j k', 'move'],
      ['Enter', 'open'],
      ['t', 'timeline'],
      ['[ ]', 'older and newer Run'],
      ['?', 'all shortcuts'],
    ])}</div><div class="pad"></div>`,
  ].join('');
  return page(`Run ${shortId(v.run.runId)}`, body, {
    ...s,
    active: 'runs',
    crumbs: crumbsFor(v).slice(0, 2),
    right: runSwitch(v),
  });
}

export function findingsPage(v: RunView, s: Shell): string {
  const f = findings(v);
  const l = looks(v);
  const body = [
    runHead(v),
    runTabs(v, 'Findings'),
    sec(
      'f-h',
      `Findings <span class="muted m">${f.length}</span>`,
      f.length ? groupTable(v, f) : '<p class="empty">No Findings in this Run.</p>',
    ),
    sec(
      'l-h',
      `Needs a look <span class="muted m">${l.length}</span>`,
      l.length ? groupTable(v, l) : '<p class="empty">Nothing needs a look.</p>',
      'Expected values nobody cited or confirmed: the app or the Day may be wrong.',
    ),
    '<div class="pad"></div>',
  ].join('');
  return page(`Findings, run ${shortId(v.run.runId)}`, body, {
    ...s,
    active: 'runs',
    crumbs: crumbsFor(v, ['Findings']),
    right: runSwitch(v),
  });
}

export function agentText(g: IssueGroup): string {
  const lines = [`${g.ref}: ${groupTitle(g)}`];
  for (const i of g.issues) {
    lines.push(i.summary);
    if (i.expectation)
      lines.push(
        `Expected because: ${i.expectation.says} (${i.expectation.source ?? i.expectation.state})`,
      );
  }
  const first = g.issues[0] as AgentIssue;
  if (first.likely.length) lines.push(`Look at: ${first.likely.join('; ')}`);
  lines.push(`Reproduce: ${first.repro}`);
  return lines.join('\n');
}

function evidenceLinks(runId: string, step: StepResult): string {
  return Object.entries(step.evidence)
    .filter(([, p]) => p)
    .map(([k, p]) => `<a class="btn ghost" href="/evidence/${esc(runId)}/${esc(p)}">${esc(k)}</a>`)
    .join('');
}

function clipFor(
  g: IssueGroup,
  run: RunResult,
): { src: string; poster?: string; caption: string } | undefined {
  const i = g.issues[0] as AgentIssue;
  const ids = i.invariant
    ? (run.worlds?.find((w) => w.id === i.invariant?.world)?.shifts ?? [])
    : [i.shift];
  // The clip that shows the failing moment: the Shift whose last step came closest to the
  // tick where the rule broke (a Shift that finished long before shows something else).
  const broke = g.checks.find((c) => c.status !== 'passed');
  const at = broke ? checkTick(run, broke) : undefined;
  const last = (s: ShiftResult) => Math.max(-1, ...s.steps.map((x) => x.tick ?? -1));
  const withClip = run.shifts
    .filter((s) => s.clip && ids.includes(s.id))
    .sort((a, b) => (at === undefined ? 0 : Math.abs(last(a) - at) - Math.abs(last(b) - at)));
  const best = withClip[0];
  if (best?.clip)
    return {
      src: best.clip,
      ...(best.clipPoster ? { poster: best.clipPoster } : {}),
      caption: `${best.id}${last(best) >= 0 ? ` at t${last(best)}` : ''}, the moment its clip ends${withClip.length > 1 ? `. ${withClip.length - 1} more Shift${withClip.length > 2 ? 's have' : ' has'} a clip.` : '.'}`,
    };
  const step = run.shifts.find((s) => s.id === i.shift)?.steps.find((s) => s.id === i.step);
  if (step?.evidence.screenshot)
    return { src: step.evidence.screenshot, caption: 'The screen at the failing step.' };
  return undefined;
}

export function findingPage(v: RunView, ref: string, ui: ReviewUi, s: Shell): string | undefined {
  const idx = v.groups.findIndex((g) => g.ref === ref);
  const g = v.groups[idx];
  if (!g) return undefined;
  const { run } = v;
  const i = g.issues[0] as AgentIssue;
  const prev = v.groups[idx - 1];
  const next = v.groups[idx + 1];
  const nav = `<span class="small muted">${idx + 1} of ${v.groups.length}</span>${prev ? `<a class="ib" href="${esc(runUrl(run, `/findings/${prev.ref}`))}" data-key="k-prev" aria-label="Previous: ${prev.ref}">${ic('up')}</a>` : ''}${next ? `<a class="btn" href="${esc(runUrl(run, `/findings/${next.ref}`))}">${ic('down')}Next: ${next.ref}</a>` : ''}`;
  const world = g.world;
  const dayLink = world
    ? `<span class="muted">in <a href="/days/${esc(encodeURIComponent(world))}">${txt(dayTitle(v.project, world))}</a></span>`
    : '';
  const kv: string[] = [];
  if (i.invariant) {
    kv.push(
      `<dt>Business rule</dt><dd><a class="m" href="/rules/${esc(encodeURIComponent(i.invariant.id))}">${esc(i.invariant.id)}</a>: ${txt(i.invariant.says)}</dd>`,
    );
    kv.push(
      `<dt>Source</dt><dd>${i.invariant.source ? `<span class="m">${esc(i.invariant.source)}</span>` : `${esc(i.invariant.state)}: no source cited`}</dd>`,
    );
  } else {
    kv.push(`<dt>What happened</dt><dd>${txt(i.what)}</dd>`);
    kv.push(
      `<dt>Shift</dt><dd><a class="m" href="${esc(runUrl(run, `/shifts/${encodeURIComponent(i.shift)}`))}">${esc(i.shift)}</a>, step <span class="m">${esc(i.step)}</span>${i.dayStep ? ` (Day step <span class="m">${esc(i.dayStep)}</span>)` : ''}</dd>`,
    );
    if (i.expected !== undefined)
      kv.push(
        `<dt>Expected</dt><dd class="m">${esc(i.expected)}</dd><dt>Saw</dt><dd class="m">${esc(i.actual ?? '')}</dd>`,
      );
    if (i.expectation)
      kv.push(
        `<dt>Expected because</dt><dd>${txt(i.expectation.says)} <span class="muted">(${esc(i.expectation.source ?? i.expectation.state)})</span></dd>`,
      );
    if (i.after) kv.push(`<dt>Just before</dt><dd>${txt(i.after)}</dd>`);
  }
  if (i.likely.length)
    kv.push(
      `<dt>Look at</dt><dd>${i.likely.map((l) => `<span class="m">${esc(l)}</span>`).join('<br>')}</dd>`,
    );
  if (world) {
    const roles = clock(run, world, v.project).lanes.map(
      (l) => `<a href="/roles/${esc(encodeURIComponent(l.role))}">${esc(l.role)}</a>`,
    );
    if (roles.length) kv.push(`<dt>Roles in the Day</dt><dd>${roles.join(', ')}</dd>`);
  }
  const bisect = i.invariant
    ? `${PRODUCT.bin} run ${PRODUCT.specDir} ${i.invariant.world} --bisect`
    : '';
  const confirm =
    g.kind === 'needs-look'
      ? i.invariant
        ? confirmInvariantForm(i.invariant.id, ui, runUrl(run, `/findings/${g.ref}`))
        : i.day && i.expectation
          ? confirmValueForm(i.day, i.expectation.id, ui, runUrl(run, `/findings/${g.ref}`))
          : ''
      : '';
  const head = `<section class="ph" style="flex-direction:column;align-items:stretch;gap:12px;border-bottom:1px solid var(--line)">
<div class="row"><span class="m"><b>${g.ref}</b></span>${severity(g)}${dayLink}<span class="end row">${nav}</span></div>
<h1>${txt(groupTitle(g))}</h1>
<dl class="kv">${kv.join('')}</dl>
<div class="row">${copyBtn(agentText(g), 'Copy for my agent', 'pri')}${copyBtn(i.repro, 'Copy repro command')}${bisect && !i.invariant?.firstBroken ? copyBtn(bisect, 'Copy: find the exact step') : ''}${world ? `<a class="btn" data-key="t" href="${esc(runUrl(run, `/timeline?world=${encodeURIComponent(world)}${g.checks[0] ? `&from=${Math.max(0, checkTick(run, g.checks[0]) - 16)}&to=${checkTick(run, g.checks[0]) + 4}` : ''}`))}">${ic('runs')}Open in the timeline</a>` : ''}${confirm}</div>
${i.triage ? `<p class="notice">${ic('look')}<span><b>Triage, advisory (${esc(i.triage.by)}):</b> ${txt(i.triage.explanation)}${i.triage.likelyCause ? ` Likely cause: ${txt(i.triage.likelyCause)}` : ''}${i.triage.duplicateOf ? ` Same bug as ${esc(i.triage.duplicateOf)}.` : ''}${i.triage.severityAdjustment !== 0 && i.triage.adjustedSeverity ? ` Suggests ${esc(i.triage.adjustedSeverity)}; the rule-based severity stays.` : ''}</span></p>` : ''}
</section>`;
  // How it broke: the Roles around the first broken check, zoomed in.
  const main: string[] = [];
  if (i.invariant && world) {
    const first = g.checks.find((c) => c.status !== 'passed');
    const at = first ? checkTick(run, first) : clock(run, world).max;
    const c = clock(run, world, v.project);
    const from = Math.max(c.min, at - 16);
    const to = Math.min(c.max, at + 4);
    // The last few steps before the check; the earlier ones fold away.
    const before = i.invariant.before ?? [];
    const shown = before.slice(-6);
    const story = [
      ...(i.invariant.firstBroken
        ? [`<li>First broke after: ${txt(i.invariant.firstBroken)}</li>`]
        : []),
      ...shown.map((b) => `<li>${txt(b)}</li>`),
      `<li>At <span class="m">${esc(i.invariant.checkpoint)}</span>: ${txt(i.summary)}</li>`,
    ];
    const earlier = before.slice(0, -6);
    main.push(
      sec(
        'how-h',
        'How it broke',
        `${swimlane(c, { from, to: Math.max(to, from + 4), labels: true, flags: [[at, 'broke', '#where-h']] })}${earlier.length ? `<details><summary>${plural(earlier.length, 'earlier step')}</summary><ol class="story">${earlier.map((b) => `<li>${txt(b)}</li>`).join('')}</ol></details>` : ''}<ol class="story"${earlier.length ? ` start="${earlier.length + 1}"` : ''}>${story.join('')}</ol>`,
        `t${from} to t${Math.max(to, from + 4)}`,
      ),
    );
    main.push(
      sec(
        'where-h',
        'Where the rule was checked',
        table(
          [
            ['Checkpoint', '24%'],
            ['Tick', '10%'],
            ['Saw', '42%'],
            ['Result', '24%'],
          ],
          g.checks.map(
            (c) =>
              `<tr><td class="m">${esc(c.checkpoint)}</td><td class="m">t${checkTick(run, c)}</td><td class="m small">${c.violations.length ? c.violations.map((x) => `${esc(x.field)} ${esc(JSON.stringify(x.actual))}, expected ${esc(x.expected)}`).join('<br>') : esc(c.error ?? '')}</td><td>${st(c.status === 'error' ? 'failed' : c.status, c.status === 'passed' ? 'Held' : c.status === 'needs-look' ? 'Needs a look' : 'Broke')}${c.evidence ? ` <a href="/evidence/${esc(run.runId)}/${esc(c.evidence)}">probe answer</a>` : ''}</td></tr>`,
          ),
        ),
      ),
    );
    if (g.issues.length > 1)
      main.push(
        sec(
          'all-h',
          'Each check, as reported',
          `<ul class="story">${g.issues.map((x) => `<li>${txt(x.summary)}</li>`).join('')}</ul>`,
        ),
      );
  } else {
    const sh = run.shifts.find((x) => x.id === i.shift);
    if (sh) main.push(sec('steps-h', 'The Shift around it', shiftStepsTable(run, sh, i.step)));
  }
  const clip = clipFor(g, run);
  const step = run.shifts.find((x) => x.id === i.shift)?.steps.find((x) => x.id === i.step);
  const aside = `<aside aria-label="Evidence">
${clip ? `<figure><img class="shot clip" src="/evidence/${esc(run.runId)}/${esc(clip.poster ?? clip.src)}" alt="${esc(clip.caption)}"><figcaption class="row"><span>${esc(clip.caption)}</span>${clip.poster ? `<a class="btn end" href="/evidence/${esc(run.runId)}/${esc(clip.src)}">${ic('play')}Play the clip</a>` : ''}</figcaption></figure>` : '<p class="empty">No clip or screenshot for this one.</p>'}
${step && !i.invariant ? `<div class="row">${evidenceLinks(run.runId, step)}</div>` : ''}
<section class="panel" aria-labelledby="repro-h"><h2 id="repro-h">Reproduce</h2><pre class="code">${esc(i.repro)}</pre><p class="note">Same seed, same build, same result.${bisect ? ` <span class="m">--bisect</span> replays the Day to find the one step that broke the rule.` : ''}</p></section>
${i.evidence ? `<p class="note">Evidence folder: <span class="m">${esc(i.evidence)}</span></p>` : ''}
</aside>`;
  const body = `${head}<div class="cols"><div class="main">${main.join('')}</div>${aside}</div><div class="pad"></div>`;
  return page(`${g.ref} ${groupTitle(g)}`, body, {
    ...s,
    active: 'runs',
    crumbs: crumbsFor(
      v,
      ['Findings', runUrl(run, '/findings')],
      [`${g.ref} ${i.invariant ? esc(i.invariant.id) : esc(i.step)}`],
    ),
    right: runSwitch(v),
  });
}

function shiftStepsTable(run: RunResult, sh: ShiftResult, mark?: string): string {
  return table(
    [
      ['#', '5%'],
      ['Step', '33%'],
      ['Day step', '15%'],
      ['Tick', '8%'],
      ['Result', '17%'],
      ['Evidence', '22%'],
    ],
    sh.steps.map((x) => {
      const shot = x.evidence.screenshot
        ? `<details><summary>screenshot</summary><img class="shot" loading="lazy" alt="screenshot of step ${esc(x.id)}" src="/evidence/${esc(run.runId)}/${esc(x.evidence.screenshot)}"></details>`
        : '';
      return `<tr${x.id === mark ? ' class="on"' : ''}><td class="m">${x.index + 1}</td><td><div class="sub"><span class="m main">${esc(x.id)}</span><span>${esc(x.action)}${x.failedCheck ? `, check ${esc(x.failedCheck)}` : ''}</span>${x.error ? `<span class="bad">${esc(x.error)}</span>` : ''}${x.note ? `<span>${esc(x.note)}</span>` : ''}</div>${shot}</td><td class="m small">${esc(x.dayStep ?? '')}</td><td class="m">${x.tick !== undefined ? `t${x.tick}` : ''}</td><td>${st(x.drift ? 'ui' : x.status)}</td><td><div class="row">${evidenceLinks(run.runId, x)}</div></td></tr>`;
    }),
  );
}

export function timelinePage(v: RunView, q: URLSearchParams, s: Shell): string {
  const { run } = v;
  const worlds = (run.worlds ?? []).map((w) => w.id);
  const all = worlds.length ? worlds : runDays(run);
  const world =
    q.get('world') && all.includes(q.get('world') as string)
      ? (q.get('world') as string)
      : (multiWorlds(run)[0] ?? all[0]);
  if (!world)
    return page(
      'Timeline',
      `${runHead(v)}${runTabs(v, 'Timeline')}<div class="sec"><p class="empty">No steps with ticks in this Run.</p></div>`,
      { ...s, active: 'runs', crumbs: crumbsFor(v, ['Timeline']), right: runSwitch(v) },
    );
  const c = clock(run, world, v.project);
  const num = (k: string, d: number) => {
    const n = Number(q.get(k));
    return q.has(k) && Number.isFinite(n) ? Math.round(n) : d;
  };
  let from = Math.max(c.min, num('from', c.min));
  let to = Math.min(c.max, num('to', c.max));
  if (to - from < 4) to = Math.min(c.max, from + 4);
  if (to - from < 4) from = Math.max(c.min, to - 4);
  const span = to - from;
  const link = (a: number, b: number) => {
    const p = new URLSearchParams({
      world,
      from: String(Math.max(c.min, Math.round(a))),
      to: String(Math.min(c.max, Math.round(b))),
    });
    return runUrl(run, `/timeline?${p}`);
  };
  const mid = (from + to) / 2;
  const zoomIn = link(mid - span / 4, mid + span / 4);
  const zoomOut = link(mid - span, mid + span);
  const jumps = c.marks
    .map(
      (m) =>
        `<a class="btn" href="${esc(link(m.tick - Math.max(8, span / 2), m.tick + Math.max(4, span / 4)))}"${m.kind === 'fail' ? ' style="color:var(--bad)"' : ''}>${esc(m.label.split(';')[0] as string)} <span class="m muted">t${m.tick}</span></a>`,
    )
    .join('');
  const controls = `<form class="row" role="toolbar" aria-label="Timeline view" method="get" action="${esc(runUrl(run, '/timeline'))}">
<label class="row small muted">Day <select name="world">${all.map((w) => `<option value="${esc(w)}"${w === world ? ' selected' : ''}>${esc(dayTitle(v.project, w))}</option>`).join('')}</select></label>
<span class="switch"><a href="${esc(zoomOut)}" aria-label="Zoom out">${ic('zoomout')}</a><span class="m">${span} ticks</span><a href="${esc(zoomIn)}" aria-label="Zoom in">${ic('zoomin')}</a></span>
<label class="row small muted">From <input class="m" name="from" value="${from}" inputmode="numeric" size="5"></label><label class="row small muted">to <input class="m" name="to" value="${to}" inputmode="numeric" size="5"></label><button class="btn">Show</button>
${linkBtn(link(c.min, c.max), 'Whole Day')}
${jumps ? `<span class="small muted">Jump to</span>${jumps}` : ''}</form>`;
  const steps = clockSteps(run, world).filter((x) => x.tick >= from && x.tick <= to);
  // Crowd members doing the same step at the same tick with the same result share one row.
  const merged: Array<(typeof steps)[number] & { n: number }> = [];
  for (const x of steps) {
    const m = merged.find(
      (y) =>
        y.tick === x.tick &&
        y.role === x.role &&
        y.step.id === x.step.id &&
        y.step.status === x.step.status &&
        y.shift !== x.shift &&
        !x.step.error,
    );
    if (m && x.shift.includes('#')) m.n++;
    else merged.push({ ...x, n: 1 });
  }
  const cap = q.get('all') === '1' ? merged.length : 60;
  const rows = merged
    .slice(0, cap)
    .map((x): [number, string] => [
      x.tick,
      `<tr><td class="m">t${x.tick}</td><td><a href="/roles/${esc(encodeURIComponent(x.role))}">${esc(x.n > 1 ? `${x.role} ×${x.n}` : x.shift.split('/')[0])}</a></td><td><div class="sub"><span class="m main">${esc(x.step.id)}</span><span>${esc(x.step.action)}${x.step.dayStep ? `, Day step ${esc(x.step.dayStep)}` : ''}</span></div></td><td>${st(x.step.drift ? 'ui' : x.step.status)}${x.step.error ? `<br><span class="small bad">${esc(x.step.error)}</span>` : ''}</td><td>${x.n > 1 ? '' : `<a href="${esc(runUrl(run, `/shifts/${encodeURIComponent(x.shift)}`))}">Shift</a>`}</td></tr>`,
    ]);
  const checks = (run.invariants ?? []).filter(
    (x) => x.world === world && checkTick(run, x) >= from && checkTick(run, x) <= to,
  );
  const checkRows = checks.map((x): [number, string] => [
    checkTick(run, x),
    `<tr><td class="m">t${checkTick(run, x)}</td><td>business rules</td><td><div class="sub"><a class="m" href="/rules/${esc(encodeURIComponent(x.id))}">${esc(x.id)}</a><span>at ${esc(x.checkpoint)}</span></div></td><td>${st(x.status === 'error' ? 'failed' : x.status, x.status === 'passed' ? 'Held' : x.status === 'needs-look' ? 'Needs a look' : 'Broke')}</td><td></td></tr>`,
  ]);
  const twin = table(
    [
      ['Tick', '8%'],
      ['Who', '18%'],
      ['Step', '40%'],
      ['Result', '24%'],
      ['', '10%'],
    ],
    [...rows, ...checkRows].sort((a, b) => a[0] - b[0]).map((r) => r[1]),
  );
  const body = [
    runHead(v),
    runTabs(v, 'Timeline'),
    `<section class="sec" aria-labelledby="tl-h"><div class="row"><h2 id="tl-h">${txt(dayTitle(v.project, world))}</h2><a class="muted" href="/days/${esc(encodeURIComponent(world))}">Open the Day</a></div>${controls}${minimap(c, from, to)}${swimlane(c, { from, to, labels: true, flags: findingFlags(v, world) })}${swimLegend()}${marksInWords(c)}</section>`,
    sec(
      'tw-h',
      'Steps in this window',
      `${twin}${merged.length > cap ? `<p class="note">Showing the first ${cap} of ${merged.length} rows. Zoom in, or <a href="${esc(`${link(from, to)}&all=1`)}">show all</a>.</p>` : ''}`,
      `The same data as the lanes, as a table: ${plural(steps.length, 'step')} and ${plural(checks.length, 'rule check')} from t${from} to t${to}.`,
    ),
    '<div class="pad"></div>',
  ].join('');
  return page(`Timeline, run ${shortId(run.runId)}`, body, {
    ...s,
    active: 'runs',
    crumbs: crumbsFor(v, ['Timeline']),
    right: runSwitch(v),
  });
}

export function runDaysPage(v: RunView, s: Shell): string {
  const sel = v.run.selection;
  const body = [
    runHead(v),
    runTabs(v, 'Days'),
    sel && !sel.all
      ? `<div class="sec"><p class="notice">${ic('filter')}<span>Only what the change can affect ran (compared with <span class="m">${esc(sel.base)}</span>).${sel.unsure.length ? ` Unsure about ${sel.unsure.map((u) => `<span class="m">${esc(u.path)}</span>`).join(', ')}.` : ''}</span></p></div>`
      : '',
    sec('d-h', 'Days in this run', daysTable(v)),
    '<div class="pad"></div>',
  ].join('');
  return page(`Days, run ${shortId(v.run.runId)}`, body, {
    ...s,
    active: 'runs',
    crumbs: crumbsFor(v, ['Days']),
    right: runSwitch(v),
  });
}

export function shiftsPage(v: RunView, q: URLSearchParams, s: Shell): string {
  const { run } = v;
  const status = q.get('result') ?? '';
  const list = sortBy(
    run.shifts.filter((x) => !status || x.status === status),
    q,
    'shift',
    { shift: (x) => x.id, result: (x) => x.status, day: (x) => x.day ?? '' },
  );
  const head: Array<[string, string?]> = [
    [sortHead('Shift', 'shift', q, 'shift'), '34%'],
    [sortHead('Day', 'day', q, 'shift'), '22%'],
    ['Steps passed', '12%'],
    [sortHead('Result', 'result', q, 'shift'), '14%'],
    ['Evidence', '18%'],
  ];
  const rows = list.map((x) => {
    const href = runUrl(run, `/shifts/${encodeURIComponent(x.id)}`);
    const ok = x.steps.filter((y) => y.status === 'passed').length;
    return `<tr data-href="${esc(href)}"><td><div class="sub"><a class="m main" href="${esc(href)}">${esc(x.id)}</a><span>Script <span class="m">${esc(x.script)}</span>, seed ${x.seed}${x.scriptStatus !== 'approved' ? `, ${esc(x.scriptStatus)}` : ''}</span></div></td><td>${x.day ? `<a href="/days/${esc(encodeURIComponent(x.day))}">${txt(dayTitle(v.project, x.day))}</a>` : ''}</td><td class="m">${ok}/${x.steps.length}</td><td>${st(x.status)}</td><td><div class="row">${x.clip ? `<a href="/evidence/${esc(run.runId)}/${esc(x.clip)}">clip</a>` : ''}${x.traces.map((t) => `<a href="/evidence/${esc(run.runId)}/${esc(t)}">trace</a>`).join(' ')}</div></td></tr>`;
  });
  const filter = `<form class="filters" method="get"><label>Result <select name="result"><option value="">Any</option>${['passed', 'failed', 'stopped'].map((r) => `<option${r === status ? ' selected' : ''}>${r}</option>`).join('')}</select></label><button class="btn">Filter</button><span class="note">${plural(list.length, 'Shift')}</span></form>`;
  const body = [
    runHead(v),
    runTabs(v, 'Shifts'),
    `<div class="sec" style="padding-left:0;padding-right:0">${filter}</div>`,
    `<div class="sec" style="padding-top:0">${table(head, rows)}</div>`,
    '<div class="pad"></div>',
  ].join('');
  return page(`Shifts, run ${shortId(run.runId)}`, body, {
    ...s,
    active: 'runs',
    crumbs: crumbsFor(v, ['Shifts']),
    right: runSwitch(v),
  });
}

export function shiftPage(v: RunView, id: string, s: Shell): string | undefined {
  const { run } = v;
  const sh = run.shifts.find((x) => x.id === id);
  if (!sh) return undefined;
  const lead = `<div class="row">${st(sh.status)}<span class="muted">${esc(sh.role)}${sh.member ? `, crowd member ${sh.member}` : ''}, Script <a class="m" href="/scripts/${esc(encodeURIComponent(sh.script))}">${esc(sh.script)}</a>, seed ${sh.seed}</span></div>`;
  const body = [
    pageHead(
      lead,
      `<span class="m">${esc(sh.id)}</span>`,
      stats([
        ['Steps', sh.steps.length],
        ['Passed', sh.steps.filter((x) => x.status === 'passed').length],
        ['Time', seconds(sh.steps.reduce((n, x) => n + x.durationMs, 0))],
      ]),
    ),
    `<div class="sec"><div class="row">${sh.day ? `<a href="/days/${esc(encodeURIComponent(sh.day))}">Day: ${txt(dayTitle(v.project, sh.day))}</a>` : ''}${sh.clip ? linkBtn(`/evidence/${run.runId}/${sh.clip}`, 'Clip') : ''}${sh.traces.map((t) => linkBtn(`/evidence/${run.runId}/${t}`, 'Trace')).join('')}</div></div>`,
    sec('st-h', 'Steps', shiftStepsTable(run, sh)),
    '<div class="pad"></div>',
  ].join('');
  return page(sh.id, body, {
    ...s,
    active: 'runs',
    crumbs: crumbsFor(v, ['Shifts', runUrl(run, '/shifts')], [esc(sh.id)]),
    right: runSwitch(v),
  });
}

export function outputPage(v: RunView, s: Shell): string {
  const text = formatAgentReport(toAgentReport(v.run, { project: v.project }));
  const body = [
    runHead(v),
    runTabs(v, 'Output'),
    sec(
      'o-h',
      'Files',
      `<div class="row">${linkBtn(`/evidence/${v.run.runId}/run.json`, 'run.json')}${linkBtn(`/evidence/${v.run.runId}/junit.xml`, 'junit.xml')}</div>`,
      'What CI and other tools read.',
    ),
    sec(
      'a-h',
      'What your coding agent receives',
      `<pre class="code">${esc(text)}</pre>`,
      '',
      copyBtn(text, 'Copy'),
    ),
    '<div class="pad"></div>',
  ].join('');
  return page(`Output, run ${shortId(v.run.runId)}`, body, {
    ...s,
    active: 'runs',
    crumbs: crumbsFor(v, ['Output']),
    right: runSwitch(v),
  });
}

// ---------- the Runs list ----------

export interface RunRow {
  run: RunResult;
  findings: number;
  looks: number;
}

export function runRows(runs: RunResult[], project: LoadedProject): RunRow[] {
  return runs.map((run) => {
    const g = groupIssues(toAgentReport(run, { project }).issues, run);
    return {
      run,
      findings: g.filter((x) => x.kind === 'finding').length,
      looks: g.filter((x) => x.kind === 'needs-look').length,
    };
  });
}

export function runsPage(
  rows: RunRow[],
  q: URLSearchParams,
  s: Shell,
  live?: { day: string; tick: number },
): string {
  const text = (q.get('q') ?? '').toLowerCase();
  const result = q.get('result') ?? '';
  const mode = q.get('mode') ?? '';
  const filtered = rows.filter(
    (r) =>
      (!text ||
        r.run.runId.toLowerCase().includes(text) ||
        runDays(r.run).some((d) => d.toLowerCase().includes(text))) &&
      (!result || r.run.status === result || (result === 'needs-look' && r.looks > 0)) &&
      (!mode || r.run.options.mode === mode),
  );
  const list = sortBy(filtered, q, '-started', {
    started: (r) => r.run.startedAt,
    time: (r) => durationMs(r.run),
    findings: (r) => r.findings,
    result: (r) => r.run.status,
  });
  const what = (r: RunResult) => {
    const d = runDays(r);
    if (r.selection && !r.selection.all) return `affected: ${d.length}`;
    return d.length <= 2 ? d.join(', ') : `all ${d.length} Days`;
  };
  const trs = list.map(({ run, findings: f, looks: l }) => {
    const href = runUrl(run);
    return `<tr data-href="${esc(href)}"><td><a class="m" href="${esc(href)}"><b>${esc(shortId(run.runId))}</b></a></td><td>${run.status === 'passed' && l ? st('needs-look', 'Passed, needs a look') : st(run.status)}</td><td class="m small">${esc(what(run))}</td><td class="m${f ? ' bad' : ''}">${f}</td><td class="m${l ? ' warn' : ''}">${l}</td><td>${esc(run.options.mode)}</td><td style="white-space:nowrap">${esc(when(run.startedAt))}</td><td class="m num">${seconds(durationMs(run))}</td></tr>`;
  });
  if (live)
    trs.unshift(
      `<tr data-href="/live"><td><a href="/live"><b>live</b></a></td><td>${st('running', `Running, t${live.tick}`)}</td><td class="m small">${esc(live.day)}</td><td></td><td></td><td>draft</td><td>now</td><td></td></tr>`,
    );
  const head: Array<[string, string?]> = [
    ['Run', '10%'],
    [sortHead('Result', 'result', q, '-started'), '20%'],
    ['What ran', '18%'],
    [sortHead('Findings', 'findings', q, '-started'), '9%'],
    ['Needs a look', '10%'],
    ['Mode', '8%'],
    [sortHead('Started', 'started', q, '-started'), '14%'],
    [sortHead('Time', 'time', q, '-started'), '11%'],
  ];
  const sel = (name: string, label: string, cur: string, opts: Array<[string, string]>) =>
    `<label>${label} <select name="${name}"><option value="">Any</option>${opts.map(([v, l]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
  const body = [
    pageHead(
      '',
      'Runs',
      `<div class="row"><a class="btn pri" href="/live">${ic('play')}Run something</a></div>`,
    ),
    `<form class="filters" method="get"><label>${ic('filter')}<input type="search" name="q" value="${esc(q.get('q') ?? '')}" placeholder="Run id or Day" aria-label="Filter by Run id or Day"></label>${sel(
      'result',
      'Result',
      result,
      [
        ['failed', 'Failed'],
        ['passed', 'Passed'],
        ['needs-look', 'Needs a look'],
      ],
    )}${sel('mode', 'Mode', mode, [
      ['draft', 'draft'],
      ['ci', 'ci'],
      ['signoff', 'signoff'],
    ])}${q.get('sort') ? `<input type="hidden" name="sort" value="${esc(q.get('sort'))}">` : ''}<button class="btn">Filter</button><span class="note">${plural(list.length, 'Run')}${list.length !== rows.length ? ` of ${rows.length}` : ''}. Filters and sort stay in the link.</span></form>`,
    rows.length
      ? `<div class="sec" style="padding-top:0">${table(head, trs)}</div>`
      : `<div class="sec"><p class="empty">No Runs yet. Run <code>${esc(PRODUCT.bin)}</code> in this repo, or press Run something.</p></div>`,
    `<div class="sec">${keyHints([
      ['j k', 'move'],
      ['Enter', 'open'],
      ['/', 'search'],
    ])}</div><div class="pad"></div>`,
  ].join('');
  return page('Runs', body, { ...s, active: 'runs', crumbs: [['Runs']] });
}
