import type { PageOptions } from './ui.js';
import { esc, page } from './ui.js';

/** A Day or Script the live page can run. */
export interface LiveTarget {
  id: string;
  label: string;
  /** A multi-user Day (several Roles and a timeline). */
  multi: boolean;
}

/**
 * The live view (D53, D63): one bar for status and controls, the shift clock above, Role
 * screens two by two with each crowd as a grid of squares, and the business rules on the side.
 */
const LIVE_CSS = `
.bar{display:flex;align-items:center;gap:10px 20px;flex-wrap:wrap;padding:10px 24px;border-bottom:1px solid var(--line);background:var(--surface)}
.bar .state{display:inline-flex;align-items:center;gap:8px;font-weight:600}
.bar .state .dot{background:var(--muted);margin:0}.bar .state.running .dot{background:var(--bad)}
.bar .state.passed{color:var(--ok)}.bar .state.failed{color:var(--bad)}
.bar label{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--muted)}
.bar select{max-width:420px}
.livegrid{display:flex;flex-wrap:wrap;gap:24px;padding:16px 24px 24px}
.panels{flex:3 1 640px;min-width:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-content:start}
.panel2{border:1px solid var(--line);border-radius:var(--r-lg);overflow:hidden;display:flex;flex-direction:column;min-width:0}
.panel2.failed,.panel2.stopped{border-color:var(--bad)}
.panel2 header{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--line)}
.panel2 header b{font-weight:600}.panel2 header .end{font-size:13px}
.panel2 .now{padding:6px 12px;font-size:12px;line-height:16px;color:var(--muted);border-bottom:1px solid var(--line);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.screen{position:relative;aspect-ratio:16/10;background:var(--surface);display:flex;align-items:center;justify-content:center}
.screen img{width:100%;height:100%;object-fit:contain;transition:opacity var(--frame)}.screen img:not([src]){opacity:0}
.screen .empty2{position:absolute;color:var(--muted);font-size:12px}
.waitfor{position:absolute;inset:auto 10px 10px auto;font-size:12px;line-height:16px;padding:2px 8px;border:1px solid var(--line);border-radius:var(--r-sm);background:var(--bg)}
.crowd{padding:12px;display:flex;flex-direction:column;gap:12px}
.cells{display:grid;grid-template-columns:repeat(auto-fill,22px);gap:5px}
.cell{width:22px;height:22px;border-radius:3px;box-sizing:border-box}
.cell.done{background:var(--act)}.cell.acting{border:2px solid var(--act)}.cell.waiting{border:1px dashed var(--sync)}.cell.broken{background:var(--bad)}
.counts{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 16px;font-size:13px}
.counts li{display:flex;align-items:center;gap:8px}.counts .m{margin-inline-start:auto}.counts .cell{width:12px;height:12px}
.rail{flex:1 1 280px;min-width:0;display:flex;flex-direction:column;gap:20px}
.rules,.steps2{list-style:none;margin:0;padding:0}
.rules li{display:flex;flex-direction:column;gap:2px;padding:10px 0;border-top:1px solid var(--line)}
.rules li:last-child{border-bottom:1px solid var(--line)}
.steps2{display:flex;flex-direction:column;gap:6px;font:12px/16px var(--mono);max-height:360px;overflow:auto}
.steps2 li{display:flex;gap:10px}.steps2 .tk2{color:var(--muted);min-width:40px;flex:none}.steps2 .bad .tk2{color:inherit}
@media (prefers-reduced-motion:reduce){.screen img{transition:none}}`;

const SCRIPT = `
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const panels = new Map(), lanes = new Map(), steps = [];
let startedAt = 0, timer, maxTick = 0;
const roleOf = (shift) => (shift.split('/')[0] || shift).replace(/#\\d+$/, '');
const ICON = { passed: 'done', failed: 'failed', stopped: 'stopped', waiting: 'waiting', running: 'acting' };
function panelFor(p) {
  let x = panels.get(p.shift);
  if (!x) {
    x = el('article', 'panel2');
    const head = el('header'); const b = el('b', '', p.role); head.append(b, el('span', 'muted', p.script), el('span', 'end'));
    const screen = el('div', 'screen'); const img = el('img'); img.alt = p.role + ' screen'; screen.append(el('span', 'empty2', 'Waiting for the first frame'), img);
    x.append(head, el('div', 'now'), screen); $('panels').append(x); panels.set(p.shift, x);
  }
  return x;
}
function crowdPanel(c) {
  const key = 'crowd:' + c.role + '/' + c.script;
  let x = panels.get(key);
  if (!x) {
    x = el('article', 'panel2');
    const head = el('header'); head.append(el('b', '', c.role), el('span', 'muted', c.members + ' in a crowd'), el('span', 'end'));
    const body = el('div', 'crowd'); body.append(el('div', 'cells'), el('ul', 'counts'));
    x.append(head, el('div', 'now', 'Each square is one member of the crowd.'), body); $('panels').append(x); panels.set(key, x);
  }
  const done = c.passed, broken = c.failed, waiting = c.waiting, acting = Math.max(0, c.members - c.finished - c.waiting);
  const cells = x.querySelector('.cells'); cells.textContent = '';
  const add = (n, cls, label) => { for (let i = 0; i < n; i++) { const s = el('span', 'cell ' + cls); s.title = label; cells.append(s); } };
  add(done, 'done', 'done'); add(acting, 'acting', 'acting'); add(waiting, 'waiting', 'waiting'); add(broken, 'broken', 'a step failed');
  const counts = x.querySelector('.counts'); counts.textContent = '';
  for (const [cls, label, n] of [['done', 'done', done], ['acting', 'acting', acting], ['waiting', 'waiting', waiting], ['broken', 'failed', broken]]) {
    const li = el('li', cls === 'broken' && n ? 'bad' : ''); li.append(el('span', 'cell ' + cls), label, el('span', 'm', String(n))); counts.append(li);
  }
  x.querySelector('header .end').textContent = c.finished === c.members && c.members ? (c.failed ? 'failed' : 'done') : c.actions + ' actions, ' + c.perSecond + '/s';
  x.className = 'panel2' + (c.failed ? ' failed' : '');
}
function drawClock(s) {
  const box = $('clock'); if (!lanes.size) { box.hidden = true; return; } box.hidden = false;
  const max = Math.max(maxTick, s.tick, 10), pct = (t) => Math.min(99.8, 100 * t / max) + '%';
  const marks = [];
  for (const e of s.timeline) {
    if (e.tick === undefined) continue;
    if (e.kind === 'sync') marks.push(['mk', e.tick, e.label]);
    if (e.kind === 'invariant' && (e.status === 'failed' || e.status === 'error')) marks.push(['mk fail', e.tick, e.label]);
  }
  if (s.status === 'running') marks.push(['mk now', s.tick, 'now']);
  const list = $('lanes'); list.textContent = '';
  for (const [role, pts] of lanes) {
    const lane = el('div', 'lane'); const who = el('div', 'who'); who.append(el('b', '', role), el('span', '', pts.members.size > 1 ? ((s.crowds.find((c) => c.role === role) || {}).members || pts.members.size) + ' in a crowd' : pts.list.length + ' steps'));
    const trk = el('div', 'trk');
    let last = -1;
    for (const p of pts.list) { const seg = el('div', 'seg' + (p.failed ? ' fail' : '')); seg.style.left = pct(p.tick); seg.style.width = Math.max(0.4, 100 / max) + '%'; seg.title = role + ': ' + p.step + ', t' + p.tick; if (p.tick !== last || p.failed) trk.append(seg); last = p.tick; }
    for (const [cls, t, label] of marks) { const m = el('div', cls); m.style.left = pct(t); m.title = 't' + t + ' ' + label; trk.append(m); }
    lane.append(who, trk); list.append(lane);
  }
  const axis = $('axis'); axis.textContent = '';
  for (let i = 0; i <= 5; i++) { const t = Math.round(max * i / 5); const sp = el('span', 'tk', String(t)); if (i === 0) sp.style.left = '0'; else if (i === 5) sp.style.right = '0'; else { sp.style.left = (100 * i / 5) + '%'; sp.style.transform = 'translateX(-50%)'; } axis.append(sp); }
}
function render(s) {
  const state = $('state'); state.className = 'state ' + s.status; $('state-word').textContent = { idle: 'Not started', running: 'Running', passed: 'Passed', failed: 'Failed' }[s.status] || s.status;
  $('world').textContent = s.world ? (LABELS[s.world.day || s.world.id] || s.world.day || s.world.id).replace(/ \\([^)]*\\)$/, '') : 'Pick a Day and press Run';
  $('tick').textContent = s.status === 'idle' ? '' : 't' + s.tick;
  const total = s.world ? s.world.shifts : 0, done = s.panels.filter((p) => p.status === 'passed' || p.status === 'failed' || p.status === 'stopped').length + s.crowds.reduce((n, c) => n + c.finished, 0);
  $('shifts').textContent = total ? 'Shifts ' + done + ' of ' + total : '';
  const broke = new Set(s.invariants.filter((i) => i.status === 'failed' || i.status === 'error').map((i) => i.id)).size;
  $('broke').textContent = broke ? broke + (broke === 1 ? ' rule broke' : ' rules broke') : '';
  if (s.status === 'running' && !timer) { startedAt = Date.now(); timer = setInterval(() => { $('clock-s').textContent = ((Date.now() - startedAt) / 1000).toFixed(1) + ' s'; }, 100); }
  if (s.status !== 'running' && timer) { clearInterval(timer); timer = undefined; }
  $('run').disabled = s.status === 'running'; $('target').disabled = s.status === 'running';
  for (const p of s.panels) {
    const x = panelFor(p);
    x.className = 'panel2 ' + p.status;
    x.querySelector('header .end').textContent = ICON[p.status] || p.status;
    x.querySelector('.now').textContent = p.waitingFor ? 'Waits for ' + p.waitingFor : (p.step ? 'Step: ' + p.step : '');
    const sc = x.querySelector('.screen'); let w = sc.querySelector('.waitfor');
    if (p.waitingFor) { if (!w) { w = el('span', 'waitfor'); sc.append(w); } w.textContent = 'waits for ' + p.waitingFor; } else if (w) w.remove();
  }
  for (const c of s.crowds) crowdPanel(c);
  const inv = $('rules'); inv.textContent = '';
  const seen = new Map();
  for (const i of s.invariants) { const k = i.id + '@' + i.world; const prev = seen.get(k); if (!prev || prev.status === 'passed') seen.set(k, i); }
  for (const i of seen.values()) {
    const bad = i.status === 'failed' || i.status === 'error', look = i.status === 'needs-look';
    const li = el('li'); const top = el('span', 'st ' + (bad ? 'bad' : look ? 'warn' : 'ok'), (bad ? '✗ ' : look ? '? ' : '✓ ') + i.id);
    li.append(top, el('span', 'small', (bad ? 'Broke at ' : look ? 'Needs a look at ' : 'Held at ') + i.checkpoint + (i.state !== 'cited' ? ', ' + i.state : '')));
    if (i.message && i.status !== 'passed') li.title = i.message;
    inv.append(li);
  }
  if (!seen.size) inv.append(el('li', 'muted', 'No rule checked yet.'));
  const f = $('findings'); f.textContent = '';
  for (const x of s.findings) { const li = el('li'); li.append(el('span', 'st bad', '✗ ' + x.severity), el('span', 'small', x.title)); f.append(li); }
  for (const n of s.needsLook) { const li = el('li'); li.append(el('span', 'st warn', '? needs a look'), el('span', 'small', n.shift + ' ' + n.step)); f.append(li); }
  if (!f.children.length) f.append(el('li', 'muted', s.status === 'passed' ? 'None: every check passed.' : 'None yet.'));
  const log = $('log'); log.textContent = '';
  for (const e of steps.slice(-40).reverse()) { const li = el('li', e.failed ? 'bad' : ''); li.append(el('span', 'tk2', 't' + e.tick), el('span', '', e.text)); log.append(li); }
  drawClock(s);
  if (s.status !== 'running' && s.status !== 'idle' && s.runId) { const a = $('done'); a.hidden = false; a.href = '/runs/' + encodeURIComponent(s.runId); }
  $('hint').hidden = s.panels.length + s.crowds.length > 0;
}
const es = new EventSource('/api/events');
es.addEventListener('live', (e) => render(JSON.parse(e.data)));
es.addEventListener('run:start', () => { panels.clear(); lanes.clear(); steps.length = 0; maxTick = 0; $('panels').textContent = ''; $('done').hidden = true; });
es.addEventListener('step:result', (e) => {
  const d = JSON.parse(e.data);
  if (d.tick === undefined || d.status === 'skipped') return;
  const role = roleOf(d.shift), failed = d.status === 'failed' || d.status === 'stopped';
  const l = lanes.get(role) || { list: [], members: new Set() }; l.list.push({ tick: d.tick, failed, step: d.stepId }); l.members.add(d.shift); lanes.set(role, l);
  maxTick = Math.max(maxTick, d.tick);
  if (l.members.size === 1 || failed) steps.push({ tick: d.tick, text: role + ' ' + (d.stepId || '') + (failed ? ', failed' : ''), failed });
});
es.addEventListener('frame', (e) => { const d = JSON.parse(e.data); const x = panels.get(d.shift); if (x) { x.querySelector('img').src = d.image; const em = x.querySelector('.empty2'); if (em) em.remove(); } });
es.addEventListener('run:end', (e) => { const d = JSON.parse(e.data); if (d.error) $('world').textContent = d.error; });
$('run').addEventListener('click', async () => {
  const r = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ target: $('target').value }) });
  if (!r.ok) $('world').textContent = await r.text();
});`;

/**
 * Studio's live view: renders what the Run's read-only events say. Watching never changes a Run.
 */
export function multiLivePage(
  targets: LiveTarget[],
  selected: string | undefined,
  shell: Omit<PageOptions, 'crumbs' | 'active'>,
): string {
  const options = [
    ...targets.map(
      (t) =>
        `<option value="${esc(t.id)}"${t.id === selected ? ' selected' : ''}>${esc(t.label)}${t.multi ? ', several Roles' : ''}</option>`,
    ),
    `<option value="all"${selected === 'all' ? ' selected' : ''}>All Scripts</option>`,
  ].join('');
  const body = `<div class="bar" role="region" aria-label="Run status and controls">
<span id="state" class="state idle" role="status" aria-live="polite"><span class="dot" aria-hidden="true"></span><span id="state-word">Not started</span></span>
<span id="world">Pick a Day and press Run</span><span id="tick" class="m"></span><span id="shifts"></span><span id="clock-s" class="m"></span><span id="broke" class="bad" style="font-weight:600"></span><span>AI calls <span class="m">0</span></span>
<span class="end row"><label for="target">Run</label><select id="target">${options}</select><button id="run" type="button" class="btn pri">Run</button><span class="note" title="Runs started here are drafts: unapproved files may run">draft</span></span></div>
<section id="clock" class="sec" aria-label="Shift clock" hidden><div class="clock"><div class="lanes" id="lanes"></div><div class="lane axis" style="border:0"><div class="who small muted">tick</div><div class="trk" id="axis"></div></div></div>
<ul class="legend"><li><span class="sw"></span>a step</li><li><span class="sw fail"></span>a step failed</li><li><span class="sw sync"></span>sync point</li><li><span class="sw broke"></span>a business rule broke</li><li><span class="sw now"></span>now</li></ul></section>
<div class="livegrid"><section aria-label="Role screens" style="flex:3 1 640px;min-width:0;display:flex;flex-direction:column;gap:12px"><div id="panels" class="panels" style="flex:none"></div>
<p id="hint" class="empty">Pick a Day and press Run. Each Role gets its live screen here; a crowd shows as a grid of squares, one per member.</p>
<a id="done" class="btn pri" href="/runs" hidden style="align-self:flex-start">Open the report</a></section>
<aside class="rail" aria-label="Business rules and Findings">
<section aria-labelledby="rh"><h2 id="rh">Business rules</h2><ul id="rules" class="rules"></ul></section>
<section aria-labelledby="fh"><h2 id="fh">Findings so far</h2><ul id="findings" class="rules"></ul></section>
<section aria-labelledby="lh"><h2 id="lh">Latest steps</h2><ol id="log" class="steps2"></ol></section>
<p class="note">Watching never changes a Run: this page only reads its events. Frames are not stored.</p>
</aside></div>`;
  return page('Live', body, {
    ...shell,
    active: 'live',
    crumbs: [['Runs', '/runs'], ['Live']],
    css: LIVE_CSS,
    darkFirst: true,
    script: `const LABELS = ${JSON.stringify(Object.fromEntries(targets.map((t) => [t.id, t.label]))).replace(/</g, '\\u003c')};${SCRIPT}`,
  });
}
