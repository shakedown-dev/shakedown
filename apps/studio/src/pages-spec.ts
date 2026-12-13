import { relative } from 'node:path';
import type { ApprovalRequest, LoadedProject } from '@shakedown-dev/core';
import type { RunResult } from '@shakedown-dev/report';
import {
  type Day,
  expectationState,
  invariantState,
  PRODUCT,
  type TestLink,
} from '@shakedown-dev/spec';
import { checkTick, clock, runDays, shortId } from './data.js';
import {
  confirmInvariantForm,
  confirmValueForm,
  type ReviewUi,
  reviewButtons,
  reviewState,
} from './forms.js';
import {
  copyBtn,
  esc,
  ic,
  keyHints,
  type PageOptions,
  page,
  pageHead,
  plural,
  sec,
  sortBy,
  sortHead,
  st,
  stats,
  table,
  txt,
  when,
} from './ui.js';

type Shell = Omit<PageOptions, 'crumbs' | 'active'>;

/** The spec side: Days, Scripts, Roles, rules, recordings, approvals and search. */
export interface SpecView {
  project: LoadedProject;
  /** Runs, newest first (for "last result"). */
  runs: RunResult[];
  ui: ReviewUi;
  repoRoot: string;
}

const enc = encodeURIComponent;
const rel = (v: SpecView, file: string | undefined) =>
  file ? relative(v.repoRoot, file).replaceAll('\\', '/') : '';

/** The latest Run that ran a Day, and how the Day did in it. */
function lastResult(v: SpecView, day: string): { run: RunResult; html: string } | undefined {
  const run = v.runs.find((r) => runDays(r).includes(day));
  if (!run) return undefined;
  const broke = new Set(
    (run.invariants ?? [])
      .filter((c) => c.world === day && (c.status === 'failed' || c.status === 'error'))
      .map((c) => c.id),
  );
  const ids = run.worlds?.find((w) => w.id === day)?.shifts;
  const failed = run.shifts.filter(
    (s) => (ids ? ids.includes(s.id) : s.day === day) && s.status !== 'passed',
  ).length;
  const html = broke.size
    ? st('failed', `${plural(broke.size, 'rule')} broke`)
    : failed
      ? st('failed', `${failed} failed`)
      : st('passed');
  return { run, html };
}

const runLink = (run: RunResult) =>
  `<a href="/runs/${esc(enc(run.runId))}">${esc(when(run.startedAt))}</a>`;

function testLinkChip(l: TestLink): string {
  const [file, name] = l.ref.split('#');
  return `<span class="chip" title="${esc(l.ref)} (${esc(l.source)}, ${esc(l.kind)})">${esc(l.kind)}: ${esc(name ?? file)}<span class="muted">${esc(file?.split('/').pop())}</span></span>`;
}

const gapChip = () => `<span class="st warn">${ic('look', 14)}No test</span>`;

// ---------- Days ----------

export function daysPage(v: SpecView, q: URLSearchParams, s: Shell): string {
  const text = (q.get('q') ?? '').toLowerCase();
  const role = q.get('role') ?? '';
  const status = q.get('status') ?? '';
  const days = [...v.project.days.values()].filter(
    (d) =>
      (!text || d.title.toLowerCase().includes(text) || d.id.includes(text)) &&
      (!role || d.roles.includes(role)) &&
      (!status || d.status === status),
  );
  const rows = sortBy(days, q, 'title', {
    title: (d) => d.title,
    steps: (d) => d.steps.length,
    tests: (d) => d.steps.filter((x) => x.testLinks.length).length / Math.max(1, d.steps.length),
    status: (d) => d.status,
  });
  const trs = rows.map((d) => {
    const href = `/days/${enc(d.id)}`;
    const tested = d.steps.filter((x) => x.testLinks.length).length;
    const last = lastResult(v, d.id);
    const crowd = d.roles.map((r) => {
      const n = v.project.roles.get(r)?.count;
      return n ? `${n} ${r}` : r;
    });
    return `<tr data-href="${esc(href)}"><td><div class="sub"><a href="${esc(href)}"><b>${txt(d.title)}</b></a><span class="m">${esc(d.id)}</span></div></td><td>${crowd.map(esc).join(', ')}</td><td>${esc(d.variant ?? (d.timeline.length ? 'multi-user' : ''))}</td><td class="m">${d.steps.length}</td><td class="m${d.steps.length && !tested ? ' warn' : ''}">${tested}/${d.steps.length}</td><td>${reviewState('Day', d, v.project)}</td><td>${last?.html ?? '<span class="muted">not run</span>'}</td><td>${last ? runLink(last.run) : ''}</td></tr>`;
  });
  const roles = [...v.project.roles.keys()].sort();
  const allSteps = days.flatMap((d) => d.steps);
  const tested = allSteps.filter((x) => x.testLinks.length).length;
  const head: Array<[string, string?]> = [
    [sortHead('Day', 'title', q, 'title'), '30%'],
    ['Roles', '18%'],
    ['Kind', '8%'],
    [sortHead('Steps', 'steps', q, 'title'), '6%'],
    [sortHead('Steps with tests', 'tests', q, 'title'), '10%'],
    [sortHead('Status', 'status', q, 'title'), '10%'],
    ['Last result', '10%'],
    ['Last run', '8%'],
  ];
  const body = [
    pageHead(
      '',
      'Days',
      stats([
        ['Days', days.length],
        ['Steps with tests', `${tested}/${allSteps.length}`],
        ['Drafts', days.filter((d) => d.status !== 'approved').length],
      ]),
    ),
    `<form class="filters" method="get"><label>${ic('filter')}<input type="search" name="q" value="${esc(q.get('q') ?? '')}" placeholder="Title or id" aria-label="Filter by title or id"></label><label>Role <select name="role"><option value="">Any</option>${roles.map((r) => `<option${r === role ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select></label><label>Status <select name="status"><option value="">Any</option>${['draft', 'approved', 'rejected'].map((x) => `<option${x === status ? ' selected' : ''}>${x}</option>`).join('')}</select></label><button class="btn">Filter</button><span class="note">A Day is a stretch of work by one or more Roles, with the sync points that tie them together.</span></form>`,
    v.project.days.size
      ? `<div class="sec" style="padding-top:0">${table(head, trs)}</div>`
      : `<div class="sec"><p class="empty">No Days yet. Ask your coding agent to shake down the app; it writes Days for you to review.</p></div>`,
    `<div class="sec">${keyHints([
      ['j k', 'move'],
      ['Enter', 'open'],
    ])}</div><div class="pad"></div>`,
  ].join('');
  return page('Days', body, { ...s, active: 'days', crumbs: [['Days']] });
}

/** Rules whose checkpoints fall in a Day: its sync points, and the end. */
function rulesFor(v: SpecView, day: Day) {
  const names = new Set([...day.timeline.map((t) => t.name), 'end']);
  return [...v.project.invariants.values()].filter((i) => i.checkpoints.some((c) => names.has(c)));
}

export function dayPage(v: SpecView, id: string, s: Shell): string | undefined {
  const day = v.project.days.get(id);
  if (!day) return undefined;
  const back = `/days/${enc(id)}`;
  const scripts = [...v.project.scripts.values()].filter((x) => x.script.day === id);
  const tested = day.steps.filter((x) => x.testLinks.length).length;
  const gaps = day.steps.length - tested;
  const last = lastResult(v, id);
  const file = rel(v, v.project.dayFiles.get(id));
  const lead = `<div class="row">${reviewState('Day', day, v.project)}<span class="m muted">${esc(day.id)}</span>${day.variant ? `<span class="muted">${esc(day.variant)} Day</span>` : ''}${file ? `<span class="m muted small">${esc(file)}</span>` : ''}</div>`;
  const head = `${pageHead(
    lead,
    txt(day.title),
    stats([
      ['Roles', day.roles.length],
      ['Steps with tests', `${tested}/${day.steps.length}`, gaps ? 'warn' : ''],
      ['Last result', last ? last.html : 'not run'],
    ]),
  )}<div class="sec" style="padding-top:0">${day.description ? `<p>${txt(day.description)}</p>` : ''}<div class="row">${reviewButtons('Day', day, v.project, v.ui, back)}<a class="btn" href="/live?target=${esc(enc(id))}">${ic('play')}Run this Day</a>${file ? copyBtn(file, 'Copy file path') : ''}</div></div>`;
  const steps = day.steps.map((x, n) => {
    const script = scripts.find((sc) => sc.script.role === x.role);
    const exps = x.expectations
      .map((e) => {
        const state = expectationState(e);
        const src =
          state === 'cited'
            ? `${e.source?.kind}: ${e.source?.ref}`
            : state === 'confirmed'
              ? `confirmed by ${e.confirmedBy}`
              : 'no source: a failing check is "Needs a look"';
        return `<div class="sub" style="margin-top:6px"><span class="main">${txt(e.says)}${e.value !== undefined ? ` <code>${esc(e.value)}</code>` : ''}</span><span>${st(state === 'unconfirmed' ? 'needs-look' : 'passed', state)} <span class="m">${esc(src)}</span></span>${state === 'unconfirmed' ? confirmValueForm(day.id, e.id, v.ui, back) : ''}</div>`;
      })
      .join('');
    return `<tr><td class="m">${n + 1}</td><td><div class="sub"><span class="main">${txt(x.description)}</span><span class="m">${esc(x.id)}</span></div>${exps}</td><td><a href="/roles/${esc(enc(x.role))}">${esc(x.role)}</a></td><td class="m small">${x.routes.map(esc).join('<br>')}</td><td>${x.testLinks.length ? `<div class="row">${x.testLinks.map(testLinkChip).join('')}</div>` : gapChip()}</td><td>${script ? `<a class="m small" href="/scripts/${esc(enc(script.script.id))}">${esc(script.script.id)}</a>` : '<span class="muted">none yet</span>'}</td></tr>`;
  });
  const parts = [head];
  parts.push(
    sec(
      's-h',
      'Steps',
      table(
        [
          ['#', '4%'],
          ['Step and its expected values', '40%'],
          ['Role', '11%'],
          ['Routes', '16%'],
          ['Test links', '14%'],
          ['Script', '15%'],
        ],
        steps,
      ),
      'What each Role does, what must be true after, and which of your tests already cover it',
    ),
  );
  if (gaps)
    parts.push(
      `<section class="sec" aria-labelledby="g-h"><div class="panel"><h2 id="g-h">Gaps: ${gaps} of ${day.steps.length} steps have no linked test</h2><p>${esc(PRODUCT.name)} still runs these steps and checks the business rules. A test link only says which of your own tests cover the same ground, so a failure can point at them. Add <code>testLinks</code> to the step in <span class="m">${esc(file || `${PRODUCT.specDir}/days/${id}.yaml`)}</span>.</p></div></section>`,
    );
  if (day.timeline.length) {
    const run = last?.run;
    // A sync point is reached once: by the earliest Shift that signals it.
    const tickOf = (name: string) => {
      const mark = run
        ? clock(run, id, v.project).marks.find((m) => m.kind === 'sync' && m.label === name)
        : undefined;
      return mark ? `t${mark.tick}` : '';
    };
    parts.push(
      sec(
        'y-h',
        'Sync points',
        table(
          [
            ['Sync point', '22%'],
            ['Reached when', '30%'],
            ['Lets go', '34%'],
            ['Last run', '14%'],
          ],
          day.timeline.map(
            (t) =>
              `<tr><td class="m">${esc(t.name)}</td><td>${esc(t.by)} finishes <span class="m">${esc(t.after)}</span></td><td>${t.unblocks.map((u) => `${esc(u.role)}, before <span class="m">${esc(u.before)}</span>`).join('<br>')}</td><td class="m">${tickOf(t.name)}</td></tr>`,
          ),
        ),
        'Where one Role waits for another',
      ),
    );
  }
  const rules = rulesFor(v, day);
  if (rules.length)
    parts.push(
      sec(
        'r-h',
        'Business rules checked in this Day',
        table(
          [
            ['Rule', '22%'],
            ['Says', '32%'],
            ['Checked at', '14%'],
            ['Cited from', '20%'],
            ['Last result', '12%'],
          ],
          rules.map((r) => {
            const state = invariantState(r);
            const checks = (last?.run.invariants ?? []).filter(
              (c) => c.id === r.id && c.world === id,
            );
            const res = checks.length
              ? checks.some((c) => c.status === 'failed' || c.status === 'error')
                ? st('failed', 'Broke')
                : checks.some((c) => c.status === 'needs-look')
                  ? st('needs-look')
                  : st('passed', 'Held')
              : '<span class="muted">not checked</span>';
            return `<tr><td><a class="m" href="/rules/${esc(enc(r.id))}">${esc(r.id)}</a></td><td>${txt(r.description)}</td><td class="m small">${r.checkpoints.map(esc).join('<br>')}</td><td>${state === 'cited' ? `<span class="m small">${esc(`${r.source?.kind} ${r.source?.ref}`)}</span>` : state === 'confirmed' ? `confirmed by ${esc(r.confirmedBy)}` : st('needs-look', 'not cited')}</td><td>${res}</td></tr>`;
          }),
        ),
        'Each one cites where it comes from',
      ),
    );
  parts.push(
    sec(
      'sc-h',
      'Scripts',
      scripts.length
        ? table(
            [
              ['Script', '34%'],
              ['Role', '16%'],
              ['Steps', '10%'],
              ['Status', '16%'],
              ['Review', '24%'],
            ],
            scripts.map(
              (x) =>
                `<tr data-href="/scripts/${esc(enc(x.script.id))}"><td><a class="m" href="/scripts/${esc(enc(x.script.id))}">${esc(x.script.id)}</a></td><td>${esc(x.script.role)}</td><td class="m">${x.script.steps.length}</td><td>${reviewState('Script', x.script, v.project)}</td><td><div class="row">${reviewButtons('Script', x.script, v.project, v.ui, back, true)}</div></td></tr>`,
            ),
          )
        : '<p class="empty">No Script compiled yet.</p>',
      'One per Role: the exact steps that replay the Day',
    ),
  );
  const recent = v.runs.filter((r) => runDays(r).includes(id)).slice(0, 5);
  if (recent.length)
    parts.push(
      sec(
        'rr-h',
        'Recent Runs',
        table(
          [
            ['Run', '20%'],
            ['Started', '30%'],
            ['Result', '50%'],
          ],
          recent.map(
            (r) =>
              `<tr data-href="/runs/${esc(enc(r.runId))}"><td><a class="m" href="/runs/${esc(enc(r.runId))}">${esc(shortId(r.runId))}</a></td><td>${esc(when(r.startedAt))}</td><td>${lastResult({ ...v, runs: [r] }, id)?.html ?? ''}</td></tr>`,
          ),
        ),
      ),
    );
  parts.push('<div class="pad"></div>');
  return page(day.title, parts.join(''), {
    ...s,
    active: 'days',
    crumbs: [['Days', '/days'], [esc(id)]],
  });
}

// ---------- Scripts ----------

export function scriptPage(v: SpecView, id: string, s: Shell): string | undefined {
  const entry = v.project.scripts.get(id);
  if (!entry) return undefined;
  const sc = entry.script;
  const back = `/scripts/${enc(id)}`;
  const file = rel(v, entry.file);
  const day = sc.day ? v.project.days.get(sc.day) : undefined;
  const lead = `<div class="row">${reviewState('Script', sc, v.project)}<span class="muted">Script for <a href="/roles/${esc(enc(sc.role))}">${esc(sc.role)}</a>${day ? ` in <a href="/days/${esc(enc(day.id))}">${txt(day.title)}</a>` : ''}</span><span class="m muted small">${esc(file)}</span></div>`;
  const rows = sc.steps.map((x, n) => {
    const r = x as Record<string, unknown>;
    const target = r.target ? JSON.stringify(r.target) : '';
    const detail = [
      r.url,
      target,
      r.value !== undefined ? `= ${String(r.value)}` : '',
      r.signal ? `sync ${String(r.signal)}` : '',
      r.name ? `sync ${String(r.name)}` : '',
    ]
      .filter(Boolean)
      .map((t) => esc(t))
      .join(' ');
    return `<tr><td class="m">${n + 1}</td><td class="m">${esc(x.id)}</td><td>${esc(x.action)}</td><td class="m small">${detail}</td><td class="m small">${esc(x.dayStep ?? '')}</td></tr>`;
  });
  const body = [
    pageHead(
      lead,
      `<span class="m">${esc(sc.id)}</span>`,
      stats([
        ['Steps', sc.steps.length],
        ['Seed', sc.seed],
        ['Driver', esc(sc.driver)],
      ]),
    ),
    `<div class="sec" style="padding-top:0"><div class="row">${reviewButtons('Script', sc, v.project, v.ui, back)}${copyBtn(file, 'Copy file path')}</div></div>`,
    sec(
      'st-h',
      'Steps',
      table(
        [
          ['#', '5%'],
          ['Step', '20%'],
          ['Action', '12%'],
          ['Target and value', '45%'],
          ['Day step', '18%'],
        ],
        rows,
      ),
    ),
    '<div class="pad"></div>',
  ].join('');
  return page(sc.id, body, {
    ...s,
    active: 'days',
    crumbs: [
      ['Days', '/days'],
      ...(day ? ([[esc(day.id), `/days/${enc(day.id)}`]] as Array<[string, string]>) : []),
      [esc(sc.id)],
    ],
  });
}

export function scriptsPage(v: SpecView, s: Shell): string {
  const rows = [...v.project.scripts.values()].map(
    ({ script: x }) =>
      `<tr data-href="/scripts/${esc(enc(x.id))}"><td><a class="m" href="/scripts/${esc(enc(x.id))}">${esc(x.id)}</a></td><td>${esc(x.role)}</td><td>${x.day ? `<a href="/days/${esc(enc(x.day))}">${esc(x.day)}</a>` : ''}</td><td class="m">${x.steps.length}</td><td>${reviewState('Script', x, v.project)}</td></tr>`,
  );
  const body = [
    pageHead('', 'Scripts'),
    `<div class="sec" style="padding-top:0">${table(
      [
        ['Script', '34%'],
        ['Role', '16%'],
        ['Day', '26%'],
        ['Steps', '8%'],
        ['Status', '16%'],
      ],
      rows,
    )}</div><div class="pad"></div>`,
  ].join('');
  return page('Scripts', body, { ...s, active: 'days', crumbs: [['Days', '/days'], ['Scripts']] });
}

// ---------- Roles ----------

export function rolesPage(v: SpecView, s: Shell): string {
  const roles = [...v.project.roles.values()];
  const rows = roles.map((r) => {
    const days = [...v.project.days.values()].filter((d) => d.roles.includes(r.id));
    return `<tr data-href="/roles/${esc(enc(r.id))}"><td><div class="sub"><a href="/roles/${esc(enc(r.id))}"><b>${txt(r.name)}</b></a><span class="m">${esc(r.id)}</span></div></td><td>${r.description ? txt(r.description) : ''}</td><td>${r.count ? `crowd of ${r.count}` : 'one person'}</td><td class="m">${days.length}</td></tr>`;
  });
  const body = [
    pageHead('', 'Roles'),
    roles.length
      ? `<div class="sec" style="padding-top:0">${table(
          [
            ['Role', '24%'],
            ['Who they are', '46%'],
            ['Size', '16%'],
            ['Days', '14%'],
          ],
          rows,
        )}</div>`
      : `<div class="sec"><p class="empty">No Roles yet.</p></div>`,
    '<div class="pad"></div>',
  ].join('');
  return page('Roles', body, { ...s, active: 'roles', crumbs: [['Roles']] });
}

export function rolePage(v: SpecView, id: string, s: Shell): string | undefined {
  const r = v.project.roles.get(id);
  const days = [...v.project.days.values()].filter((d) => d.roles.includes(id));
  const scripts = [...v.project.scripts.values()].filter((x) => x.script.role === id);
  if (!r && !days.length && !scripts.length) return undefined;
  const list = (items: string[], empty: string) =>
    items.length
      ? `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>`
      : `<p class="muted">${empty}</p>`;
  const body = [
    pageHead(
      `<span class="m muted">${esc(id)}</span>`,
      txt(r?.name ?? id),
      stats([
        ['Days', days.length],
        ['Scripts', scripts.length],
        ['Size', r?.count ? `crowd of ${r.count}` : 'one'],
      ]),
    ),
    `<div class="sec" style="padding-top:0">${r?.description ? `<p>${txt(r.description)}</p>` : ''}</div>`,
    r
      ? sec(
          'p-h',
          'Permissions, goals and habits',
          `<dl class="kv"><dt>Permissions</dt><dd>${r.permissions.map(esc).join(', ') || '<span class="muted">none listed</span>'}</dd><dt>Goals</dt><dd>${list(r.goals.map(esc), 'none listed')}</dd><dt>Habits</dt><dd>${list(r.habits.map(esc), 'none listed')}</dd></dl>`,
        )
      : '',
    sec(
      'd-h',
      'Days',
      table(
        [
          ['Day', '70%'],
          ['Status', '30%'],
        ],
        days.map(
          (d) =>
            `<tr data-href="/days/${esc(enc(d.id))}"><td><a href="/days/${esc(enc(d.id))}">${txt(d.title)}</a></td><td>${reviewState('Day', d, v.project)}</td></tr>`,
        ),
      ),
    ),
    sec(
      's-h',
      'Scripts',
      table(
        [
          ['Script', '70%'],
          ['Status', '30%'],
        ],
        scripts.map(
          (x) =>
            `<tr data-href="/scripts/${esc(enc(x.script.id))}"><td><a class="m" href="/scripts/${esc(enc(x.script.id))}">${esc(x.script.id)}</a></td><td>${reviewState('Script', x.script, v.project)}</td></tr>`,
        ),
      ),
    ),
    '<div class="pad"></div>',
  ].join('');
  return page(r?.name ?? id, body, {
    ...s,
    active: 'roles',
    crumbs: [['Roles', '/roles'], [esc(id)]],
  });
}

// ---------- Business rules ----------

export function rulesPage(v: SpecView, s: Shell): string {
  const all = [...v.project.invariants.values()].sort((a, b) => a.id.localeCompare(b.id));
  const latest = v.runs[0];
  const rows = all.map((r) => {
    const state = invariantState(r);
    const checks = (latest?.invariants ?? []).filter((c) => c.id === r.id);
    const broke = checks.filter((c) => c.status === 'failed' || c.status === 'error');
    const res = !checks.length
      ? '<span class="muted">not checked</span>'
      : broke.length
        ? st('failed', `Broke in ${plural(new Set(broke.map((b) => b.world)).size, 'Day')}`)
        : checks.some((c) => c.status === 'needs-look')
          ? st('needs-look')
          : st('passed', 'Held');
    return `<tr data-href="/rules/${esc(enc(r.id))}" id="invariant-${esc(r.id)}"><td><div class="sub"><a class="m" href="/rules/${esc(enc(r.id))}"><b>${esc(r.id)}</b></a><span>${txt(r.description)}</span></div></td><td class="m small">${r.checkpoints.map(esc).join(', ')}</td><td>${state === 'unconfirmed' ? `${st('needs-look', 'not cited')}<div style="margin-top:6px">${confirmInvariantForm(r.id, v.ui, '/rules')}</div>` : state === 'cited' ? `<span class="m small">${esc(`${r.source?.kind}: ${r.source?.ref}`)}</span>` : `confirmed by ${esc(r.confirmedBy)}`}</td><td>${res}</td></tr>`;
  });
  const body = [
    pageHead('', 'Business rules'),
    `<div class="sec" style="padding-top:0"><p class="note">Checked after sync points and at the end of each Day. A cited or confirmed rule fails the Run when it breaks; one nobody cited or confirmed is only "Needs a look".</p></div>`,
    all.length
      ? `<div class="sec">${table(
          [
            ['Rule', '44%'],
            ['Checked at', '14%'],
            ['Source', '26%'],
            ['Latest run', '16%'],
          ],
          rows,
        )}</div>`
      : '<div class="sec"><p class="empty">No business rules yet.</p></div>',
    '<div class="pad"></div>',
  ].join('');
  return page('Business rules', body, { ...s, active: 'rules', crumbs: [['Business rules']] });
}

export function rulePage(v: SpecView, id: string, s: Shell): string | undefined {
  const r = v.project.invariants.get(id);
  if (!r) return undefined;
  const state = invariantState(r);
  const back = `/rules/${enc(id)}`;
  const file = rel(v, v.project.invariantFiles.get(id));
  const days = [...v.project.days.values()].filter((d) => rulesFor(v, d).some((x) => x.id === id));
  const checks = v.runs
    .slice(0, 1)
    .flatMap((run) => (run.invariants ?? []).filter((c) => c.id === id).map((c) => ({ run, c })));
  const lead = `<div class="row">${state === 'unconfirmed' ? st('needs-look', 'Not cited: failures are "Needs a look"') : st('passed', state === 'cited' ? 'Cited' : 'Confirmed')}<span class="m muted small">${esc(file)}</span></div>`;
  const body = [
    pageHead(lead, `<span class="m">${esc(r.id)}</span>`),
    `<div class="sec" style="padding-top:0"><p>${txt(r.description)}</p><dl class="kv"><dt>Source</dt><dd>${state === 'cited' ? `<span class="m">${esc(`${r.source?.kind}: ${r.source?.ref}`)}</span>` : state === 'confirmed' ? `confirmed by ${esc(r.confirmedBy)}` : 'none'}</dd><dt>Checked at</dt><dd class="m">${r.checkpoints.map(esc).join(', ')}</dd><dt>How</dt><dd class="m small">${esc(`${r.probe.type} ${(r.probe as { method?: string }).method ?? ''} ${(r.probe as { path?: string }).path ?? ''}`)}</dd></dl>${state === 'unconfirmed' ? `<div class="row">${confirmInvariantForm(r.id, v.ui, back)}</div>` : ''}</div>`,
    sec(
      'd-h',
      'Days that check it',
      days.length
        ? table(
            [['Day', '100%']],
            days.map(
              (d) =>
                `<tr data-href="/days/${esc(enc(d.id))}"><td><a href="/days/${esc(enc(d.id))}">${txt(d.title)}</a></td></tr>`,
            ),
          )
        : '<p class="muted">None of the Days reaches its checkpoints.</p>',
    ),
    sec(
      'c-h',
      'In the latest Run',
      checks.length
        ? table(
            [
              ['Day', '30%'],
              ['Checkpoint', '18%'],
              ['Tick', '10%'],
              ['Saw', '28%'],
              ['Result', '14%'],
            ],
            checks.map(
              ({ run, c }) =>
                `<tr><td><a href="/days/${esc(enc(c.world))}">${esc(c.world)}</a></td><td class="m">${esc(c.checkpoint)}</td><td class="m">t${checkTick(run, c)}</td><td class="m small">${c.violations.map((x) => `${esc(x.field)} ${esc(JSON.stringify(x.actual))}, expected ${esc(x.expected)}`).join('<br>') || esc(c.error ?? '')}</td><td>${st(c.status === 'error' ? 'failed' : c.status, c.status === 'passed' ? 'Held' : c.status === 'needs-look' ? 'Needs a look' : 'Broke')}</td></tr>`,
            ),
          )
        : '<p class="muted">Not checked in the latest Run.</p>',
    ),
    '<div class="pad"></div>',
  ].join('');
  return page(r.id, body, {
    ...s,
    active: 'rules',
    crumbs: [['Business rules', '/rules'], [esc(id)]],
  });
}

// ---------- Recordings ----------

export function recordingsPage(v: SpecView, s: Shell): string {
  const recs = [...v.project.recordings.values()];
  const rows = recs.map(
    ({ recording: r }) =>
      `<tr data-href="/recordings/${esc(enc(r.id))}"><td><div class="sub"><a class="m" href="/recordings/${esc(enc(r.id))}"><b>${esc(r.id)}</b></a>${r.title ? `<span>${txt(r.title)}</span>` : ''}</div></td><td>${esc(r.role)}</td><td class="m">${r.steps.length}</td><td class="m">${r.checks.length}</td><td>${r.recordedAt ? esc(when(r.recordedAt)) : ''}</td></tr>`,
  );
  const body = [
    pageHead('', 'Recordings'),
    recs.length
      ? `<div class="sec" style="padding-top:0">${table(
          [
            ['Recording', '40%'],
            ['Role', '16%'],
            ['Steps', '12%'],
            ['Checks', '12%'],
            ['Recorded', '20%'],
          ],
          rows,
        )}</div>`
      : `<div class="sec"><p class="empty">No recordings. Record yourself using the app as one Role: <code>${esc(PRODUCT.bin)} record --role &lt;role&gt;</code>.</p></div>`,
    '<div class="pad"></div>',
  ].join('');
  return page('Recordings', body, { ...s, active: 'recordings', crumbs: [['Recordings']] });
}

export function recordingPage(v: SpecView, id: string, s: Shell): string | undefined {
  const e = v.project.recordings.get(id);
  if (!e) return undefined;
  const r = e.recording;
  const rows = r.steps.map((x, n) => {
    const y = x as Record<string, unknown>;
    return `<tr><td class="m">${n + 1}</td><td class="m">${esc(String(y.id))}</td><td>${esc(String(y.action ?? ''))}</td><td class="m small">${esc(y.target ? JSON.stringify(y.target) : String(y.url ?? ''))}</td></tr>`;
  });
  const checks = r.checks.map(
    (c) =>
      `<tr><td class="m">${esc(c.id)}</td><td class="m small">${esc(JSON.stringify(c.target))}</td><td>${esc(c.property)}</td><td class="m">${esc(c.value ?? '')}</td></tr>`,
  );
  const body = [
    pageHead(
      `<span class="muted">Recording of <a href="/roles/${esc(enc(r.role))}">${esc(r.role)}</a>${r.recordedAt ? `, ${esc(when(r.recordedAt))}` : ''}</span>`,
      `<span class="m">${esc(r.id)}</span>`,
      stats([
        ['Steps', r.steps.length],
        ['Checks', r.checks.length],
        ['Seen values', r.observed.length],
      ]),
    ),
    `<div class="sec" style="padding-top:0"><div class="row">${copyBtn(`${PRODUCT.bin} recording replay ${r.id}`, 'Copy: turn into a Script')}</div></div>`,
    sec(
      'st-h',
      'Steps',
      table(
        [
          ['#', '6%'],
          ['Step', '24%'],
          ['Action', '14%'],
          ['Target', '56%'],
        ],
        rows,
      ),
    ),
    checks.length
      ? sec(
          'c-h',
          'Checks you marked',
          table(
            [
              ['Check', '22%'],
              ['Target', '44%'],
              ['Property', '14%'],
              ['Value', '20%'],
            ],
            checks,
          ),
        )
      : '',
    '<div class="pad"></div>',
  ].join('');
  return page(r.id, body, {
    ...s,
    active: 'recordings',
    crumbs: [['Recordings', '/recordings'], [esc(id)]],
  });
}

// ---------- Approvals ----------

interface Draft {
  kind: 'Day' | 'Script';
  id: string;
  what: string;
  href: string;
  status: string;
  by: string;
  stale: boolean;
}

export function drafts(project: LoadedProject): Draft[] {
  const out: Draft[] = [];
  const stale = (kind: 'Day' | 'Script', id: string) =>
    project.staleApprovals.some((s) => s.kind === kind && s.id === id);
  for (const d of project.days.values())
    if (d.status !== 'approved' && d.status !== 'rejected')
      out.push({
        kind: 'Day',
        id: d.id,
        what: d.title,
        href: `/days/${enc(d.id)}`,
        status: d.status,
        by: 'the Planner',
        stale: stale('Day', d.id),
      });
  for (const { script: x } of project.scripts.values())
    if (x.status !== 'approved' && x.status !== 'rejected')
      out.push({
        kind: 'Script',
        id: x.id,
        what: `${x.role}, ${plural(x.steps.length, 'step')}`,
        href: `/scripts/${enc(x.id)}`,
        status: x.status,
        by: `compiled by ${PRODUCT.name}`,
        stale: stale('Script', x.id),
      });
  return out;
}

export function unconfirmed(project: LoadedProject): number {
  let n = [...project.invariants.values()].filter(
    (i) => invariantState(i) === 'unconfirmed',
  ).length;
  for (const d of project.days.values())
    for (const x of d.steps)
      n += x.expectations.filter((e) => expectationState(e) === 'unconfirmed').length;
  return n;
}

export function approvalsPage(
  v: SpecView,
  requests: ApprovalRequest[],
  q: URLSearchParams,
  s: Shell,
): string {
  const kind = q.get('kind') ?? '';
  const all = drafts(v.project);
  const list = all.filter((d) => !kind || d.kind.toLowerCase() === kind);
  const tab = (label: string, k: string, n: number) =>
    `<a href="/approvals${k ? `?kind=${k}` : ''}"${k === kind ? ' aria-current="page"' : ''}>${label}<span class="n">${n}</span></a>`;
  const ui = v.ui;
  const rows = list.map(
    (d) =>
      `<tr data-href="${esc(d.href)}"><td>${ui.reviewer.ok ? `<input type="checkbox" form="bulk" name="item" value="${esc(`${d.kind}:${d.id}`)}" aria-label="Select ${esc(d.kind)} ${esc(d.id)}">` : ''}</td><td><div class="sub"><a class="m" href="${esc(d.href)}"><b>${esc(d.id)}</b></a><span>${txt(d.what)}</span></div></td><td>${d.kind}</td><td>${esc(d.by)}</td><td>${d.stale ? st('stale') : st(d.status)}</td><td><div class="row">${reviewButtons(d.kind, { id: d.id, status: d.status }, v.project, ui, `/approvals${kind ? `?kind=${kind}` : ''}`, true)}</div></td></tr>`,
  );
  const asked = requests
    .flatMap((r) => r.items)
    .filter((i) => all.some((d) => d.kind === i.kind && d.id === i.id));
  const looks = unconfirmed(v.project);
  const bulk = ui.reviewer.ok
    ? `<form id="bulk" method="post" action="/api/review" class="row">${`<input type="hidden" name="token" value="${esc(ui.token)}"><input type="hidden" name="back" value="/approvals">`}<span class="note">Select rows (or press <kbd>x</kbd>), then</span><button class="btn pri" name="action" value="approve" title="as ${esc(ui.reviewer.name)}">Approve selected</button><button class="btn" name="action" value="reject" title="as ${esc(ui.reviewer.name)}">Reject selected</button></form>`
    : `<p class="note">Set a git user to review: <code>git config user.name</code>.</p>`;
  const body = [
    pageHead(
      '',
      'Approvals',
      stats([
        ['Drafts', all.length],
        ['Asked for by your agent', asked.length],
        ['Values to confirm', looks, looks ? 'warn' : ''],
      ]),
    ),
    `<div class="sec" style="padding-top:0"><p class="note">Drafts wait here until a person approves them. ci mode runs only approved files; approving records your git user in the file. Commit the files afterwards. The terminal does the same: <code>${esc(PRODUCT.bin)} approve &lt;id&gt;</code>.</p></div>`,
    asked.length
      ? `<div class="sec"><p class="notice">${ic('approvals')}<span><b>Your coding agent asks for a review</b> of ${asked.map((i) => `<span class="m">${esc(i.id)}</span>`).join(', ')}. Agents can ask; only you can approve.</span></p></div>`
      : '',
    `<nav class="tabs" aria-label="Kinds" style="margin-top:16px">${tab('All', '', all.length)}${tab('Days', 'day', all.filter((d) => d.kind === 'Day').length)}${tab('Scripts', 'script', all.filter((d) => d.kind === 'Script').length)}</nav>`,
    `<div class="sec">${bulk}</div>`,
    list.length
      ? `<div class="sec">${table(
          [
            ['', '4%'],
            ['Draft', '38%'],
            ['Kind', '9%'],
            ['Written by', '11%'],
            ['Status', '16%'],
            ['Decide', '22%'],
          ],
          rows,
        )}</div>`
      : '<div class="sec"><p class="empty">Nothing waits for approval.</p></div>',
    looks
      ? `<div class="sec"><p class="note">${plural(looks, 'expected value or rule')} cite no source. Confirm them on their Day or rule page so their failures count as Findings.</p></div>`
      : '',
    `<div class="sec">${keyHints([
      ['j k', 'move'],
      ['x', 'select'],
      ['Enter', 'open'],
    ])}</div><div class="pad"></div>`,
  ].join('');
  return page('Approvals', body, { ...s, active: 'approvals', crumbs: [['Approvals']] });
}

// ---------- Search ----------

export function searchPage(v: SpecView, q: string, s: Shell): string {
  const t = q.trim().toLowerCase();
  const hits: Array<[string, string, string]> = [];
  if (t) {
    for (const r of v.runs)
      if (r.runId.toLowerCase().includes(t))
        hits.push(['Run', `/runs/${enc(r.runId)}`, `${shortId(r.runId)}, ${when(r.startedAt)}`]);
    for (const d of v.project.days.values())
      if (`${d.id} ${d.title}`.toLowerCase().includes(t))
        hits.push(['Day', `/days/${enc(d.id)}`, d.title]);
    for (const { script: x } of v.project.scripts.values())
      if (x.id.toLowerCase().includes(t)) hits.push(['Script', `/scripts/${enc(x.id)}`, x.id]);
    for (const r of v.project.roles.values())
      if (`${r.id} ${r.name}`.toLowerCase().includes(t))
        hits.push(['Role', `/roles/${enc(r.id)}`, r.name]);
    for (const r of v.project.invariants.values())
      if (`${r.id} ${r.description}`.toLowerCase().includes(t))
        hits.push(['Business rule', `/rules/${enc(r.id)}`, `${r.id}: ${r.description}`]);
    for (const { recording: r } of v.project.recordings.values())
      if (r.id.toLowerCase().includes(t))
        hits.push(['Recording', `/recordings/${enc(r.id)}`, r.id]);
  }
  const rows = hits
    .slice(0, 200)
    .map(
      ([k, href, label]) =>
        `<tr data-href="${esc(href)}"><td>${k}</td><td><a href="${esc(href)}">${txt(label)}</a></td></tr>`,
    );
  const body = [
    pageHead('', t ? `Search: “${esc(q)}”` : 'Search'),
    `<div class="sec" style="padding-top:0">${
      t
        ? rows.length
          ? table(
              [
                ['Kind', '18%'],
                ['Match', '82%'],
              ],
              rows,
            )
          : '<p class="empty">Nothing matches.</p>'
        : '<p class="note">Type in the search box (press <kbd>/</kbd>) to find Runs, Days, Scripts, Roles, rules and recordings.</p>'
    }</div><div class="pad"></div>`,
  ].join('');
  return page('Search', body, { ...s, active: '', crumbs: [['Search']], q });
}
