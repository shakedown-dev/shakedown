import { markSvg, PRODUCT, tokensCss } from '@shakedown-dev/spec';
import { BASE_CSS, esc } from './render.js';

/** A Day or Script the live page can run. */
export interface LiveTarget {
  id: string;
  label: string;
  /** A multi-user Day (several Roles and a timeline). */
  multi: boolean;
}

/** "Signal" (D61): dark-first, dense, a control room for one Run. */
const LIVE_CSS = `
body{font-size:13px;height:100vh;display:flex;flex-direction:column;overflow:hidden}
.appbar select{max-width:520px}
.live{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:16px;padding:16px 20px}
.stage{display:flex;flex-direction:column;gap:12px;min-height:0}
.title{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.title h1{font-size:20px;margin:0;letter-spacing:-.01em}
.title .meta{font-size:12px}
.status{font:600 12px/1 var(--sans);padding:5px 10px;border-radius:var(--r-pill);background:var(--surface2);color:var(--muted);transition:background var(--fast),color var(--fast)}
.status.running{color:var(--sync);background:color-mix(in srgb,var(--sync) 16%,transparent)}
.status.passed{color:var(--ok);background:color-mix(in srgb,var(--ok) 16%,transparent)}
.status.failed{color:var(--bad);background:color-mix(in srgb,var(--bad) 16%,transparent)}
.panels{flex:1;min-height:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:minmax(0,1fr);gap:12px;overflow:auto}
.panels.many{grid-template-columns:repeat(3,minmax(0,1fr))}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-sm);display:flex;flex-direction:column;min-height:0;overflow:hidden;transition:border-color var(--fast)}
.panel.failed,.panel.stopped{border-color:color-mix(in srgb,var(--bad) 60%,var(--line))}
.ph{display:flex;align-items:center;gap:8px;padding:7px 10px;border-bottom:1px solid var(--line)}
.ph .dot{width:8px;height:8px;border-radius:50%;background:var(--muted);flex:none}
.running .dot{background:var(--sync)}.passed .dot{background:var(--ok)}.failed .dot,.stopped .dot{background:var(--bad)}.waiting .dot{background:var(--warn)}
.ph b{font:600 12px var(--mono);text-transform:uppercase;letter-spacing:.06em}.ph .sub{color:var(--muted);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ph .step{margin-inline-start:auto;font:12px var(--mono);color:var(--muted);white-space:nowrap}
.screen{position:relative;flex:1;min-height:120px;background:var(--surface2);display:flex;align-items:center;justify-content:center}
.screen img{width:100%;height:100%;object-fit:contain;transition:opacity var(--frame)}.screen img:not([src]){opacity:0}
.screen .empty{position:absolute;color:var(--muted);font-size:12px}
.wait{position:absolute;inset:auto 10px 10px auto;font:600 12px var(--sans);padding:4px 10px;border-radius:var(--r-pill);background:var(--warn);color:#14171C}
.crowd .screen{flex-direction:column;gap:12px}.big{font:700 52px/1 var(--mono);font-variant-numeric:tabular-nums}.big span{font-size:22px;color:var(--muted)}
.meter{width:70%;height:8px;border-radius:var(--r-pill);background:var(--line);overflow:hidden}.meter i{display:block;height:100%;background:var(--ok);transition:width var(--fast)}
.cstats{display:flex;gap:14px;color:var(--muted);font:12px var(--mono)}
.swim{position:relative;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-sm);padding:8px 12px 10px;display:flex;flex-direction:column;gap:5px}
.swim .ruler,.lane{display:grid;grid-template-columns:120px minmax(0,1fr);align-items:center;gap:10px}
.ruler .ticks{display:flex;justify-content:space-between;font:11px var(--mono);color:var(--muted)}
.lane b{font:600 11.5px var(--mono);text-transform:uppercase;letter-spacing:.05em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.track{position:relative;height:12px;border-radius:3px;background:var(--surface2)}
.track i{position:absolute;top:2px;width:3px;height:8px;border-radius:1px;background:color-mix(in srgb,var(--sync) 75%,transparent)}
.track i.f{background:var(--bad);height:12px;top:0;width:4px}
.marks{position:absolute;inset:26px 12px 10px calc(12px + 130px);pointer-events:none}
.marks em{position:absolute;top:0;bottom:0;width:2px;background:var(--sync);opacity:.8}.marks em.bad{background:var(--bad);opacity:1}
.legend{font:11px var(--sans);color:var(--muted);display:flex;gap:10px}.legend .s{color:var(--sync)}.legend .b{color:var(--bad)}
.marks em{pointer-events:auto}
.rail{display:flex;flex-direction:column;gap:12px;min-height:0}
.box{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-sm);padding:12px 14px;min-height:0;overflow:auto}
.box.fill{flex:1}
.box h2{margin:0 0 8px;font:600 11px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
.box ul{list-style:none;margin:0;padding:0}
.rules li.foot,.fl li.foot{display:block;border:0}.rules li{display:grid;grid-template-columns:14px minmax(0,1fr);gap:2px 10px;align-items:center;padding:6px 0}
.rules small{grid-column:2;color:var(--muted)}.light{width:10px;height:10px;border-radius:50%;background:var(--muted)}
.rules .passed .light{background:var(--ok)}.rules .failed .light,.rules .error .light{background:var(--bad)}.rules .needs-look .light{background:var(--warn)}
.rules .failed,.rules .error{color:var(--bad)}.rules .passed{color:var(--ok)}.rules .needs-look{color:var(--warn)}
.pulse{animation:pulse var(--pulse) 1}@keyframes pulse{0%{box-shadow:0 0 0 0 currentColor}100%{box-shadow:0 0 0 8px transparent}}
.tl li{display:grid;grid-template-columns:44px minmax(0,1fr);gap:8px;padding:5px 0;border-bottom:1px solid var(--line)}
.tl .tick{font:12px var(--mono);color:var(--muted)}.tl .sync{color:var(--sync)}.tl .inv-passed{color:var(--ok)}.tl .inv-failed,.tl .inv-error,.tl .finding{color:var(--bad)}.tl .inv-needs-look,.tl .look{color:var(--warn)}
.fl li{padding:7px 0;border-bottom:1px solid var(--line)}.fl .sev{display:inline-block;font:600 11px/1 var(--sans);padding:3px 7px;border-radius:var(--r-pill);color:var(--bad);background:color-mix(in srgb,var(--bad) 15%,transparent);margin-inline-end:6px}
.fl .look .sev{color:var(--warn);background:color-mix(in srgb,var(--warn) 15%,transparent)}
.foot{color:var(--muted);font-size:12px;margin:0}
.hint{color:var(--muted);text-align:center;margin:auto;max-width:44ch;font-size:14px}`;

const SCRIPT = `
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const panels = new Map();
const lanes = new Map();
const marks = [];
let startedAt = 0, timer, lastRules = new Map();
const roleOf = (shift) => { const h = shift.split('/')[0]; const m = /^(.*)#\\d+$/.exec(h); return m ? m[1] : h; };
function panelFor(p) {
  let x = panels.get(p.shift);
  if (!x) {
    x = el('article', 'panel');
    const head = el('div', 'ph');
    head.append(el('span', 'dot'), el('b', '', p.role), el('span', 'sub', p.script), el('span', 'step'));
    const screen = el('div', 'screen'); const img = el('img'); img.alt = p.role + ' screen'; screen.append(el('span', 'empty', 'waiting for the first frame'), img);
    x.append(head, screen); $('panels').append(x); panels.set(p.shift, x);
  }
  return x;
}
function crowdPanel(c) {
  const key = 'crowd:' + c.role + '/' + c.script;
  let x = panels.get(key);
  if (!x) {
    x = el('article', 'panel crowd');
    const head = el('div', 'ph'); head.append(el('span', 'dot'), el('b', '', c.role + ' × ' + c.members), el('span', 'sub', 'crowd · http'), el('span', 'step'));
    const screen = el('div', 'screen');
    const big = el('div', 'big'); const meter = el('div', 'meter'); meter.append(el('i'));
    screen.append(big, meter, el('div', 'cstats'));
    x.append(head, screen); $('panels').append(x); panels.set(key, x);
  }
  const s = x.querySelector('.screen');
  s.children[0].textContent = ''; s.children[0].append(String(c.finished), el('span', '', ' / ' + c.members));
  s.children[1].firstChild.style.width = (c.members ? (100 * c.finished / c.members) : 0) + '%';
  s.children[2].textContent = c.actions + ' actions · ' + c.perSecond + '/s · ' + c.waiting + ' waiting · ' + c.errors + ' errors';
  x.className = 'panel crowd ' + (c.finished === c.members && c.members ? (c.failed ? 'failed' : 'passed') : 'running');
}
function drawSwim(maxTick) {
  const box = $('swim'); if (!lanes.size) { box.hidden = true; return; } box.hidden = false;
  const max = Math.max(maxTick, 10);
  const ticks = $('ruler'); ticks.textContent = '';
  for (let i = 0; i <= 6; i++) ticks.append(el('span', '', 't' + Math.round(max * i / 6)));
  const list = $('lanes'); list.textContent = '';
  for (const [role, steps] of lanes) {
    const lane = el('div', 'lane'); lane.append(el('b', '', role));
    const track = el('div', 'track');
    for (const s of steps) { const i = el('i', s.failed ? 'f' : ''); i.style.left = (100 * s.tick / max) + '%'; track.append(i); }
    lane.append(track); list.append(lane);
  }
  const m = $('marks'); m.textContent = '';
  const byTick = new Map();
  for (const x of marks) { const k = x.tick + (x.bad ? 'b' : 's'); const y = byTick.get(k); if (y) y.label += ', ' + x.label; else byTick.set(k, { ...x }); }
  for (const x of byTick.values()) { const e = el('em', x.bad ? 'bad' : ''); e.style.left = (100 * x.tick / max) + '%'; e.title = 't' + x.tick + ' ' + x.label; m.append(e); }
}
function render(s) {
  $('run-status').textContent = s.status; $('run-status').className = 'status ' + s.status;
  $('world').textContent = s.world ? (LABELS[s.world.day || s.world.id] || s.world.day || s.world.id).replace(/ \\([^)]*\\)$/, '') : 'Pick a Day and press Run';
  $('tick').textContent = s.status === 'idle' ? '' : 'tick ' + s.tick;
  if (s.status === 'running' && !timer) { startedAt = Date.now(); timer = setInterval(() => { $('clock').textContent = ((Date.now() - startedAt) / 1000).toFixed(1) + ' s'; }, 100); }
  if (s.status !== 'running' && timer) { clearInterval(timer); timer = undefined; }
  const count = s.panels.length + s.crowds.length;
  $('panels').classList.toggle('many', count > 4);
  for (const p of s.panels) {
    const x = panelFor(p);
    x.className = 'panel ' + p.status;
    x.querySelector('.step').textContent = p.waitingFor ? 'waits for ' + p.waitingFor : (p.step || '');
    const sc = x.querySelector('.screen');
    let w = sc.querySelector('.wait');
    if (p.waitingFor) { if (!w) { w = el('span', 'wait'); sc.append(w); } w.textContent = 'waits for ' + p.waitingFor; } else if (w) { w.textContent = ''; w.className = ''; }
  }
  for (const c of s.crowds) crowdPanel(c);
  marks.length = 0;
  const tl = $('timeline-list'); tl.textContent = '';
  for (const e of s.timeline) {
    if (e.kind === 'world') continue;
    if (e.tick !== undefined && e.kind === 'sync') marks.push({ tick: e.tick, label: '⇄ ' + e.label });
    if (e.tick !== undefined && e.kind === 'invariant' && e.status === 'failed') marks.push({ tick: e.tick, label: '✗ ' + e.label.split(' ')[0], bad: true });
    const li = el('li', e.kind === 'sync' ? 'sync' : e.kind === 'invariant' ? 'inv-' + e.status : e.kind === 'finding' ? 'finding' : '');
    li.append(el('span', 'tick', e.tick !== undefined ? 't' + e.tick : '·'), el('span', '', (e.kind === 'sync' ? '⇄ ' : e.kind === 'invariant' ? (e.status === 'passed' ? '✓ ' : e.status === 'needs-look' ? '? ' : '✗ ') : e.kind === 'finding' ? '⚑ ' : '') + e.label));
    tl.append(li);
  }
  tl.parentElement.scrollTop = tl.parentElement.scrollHeight;
  const inv = $('invariants'); inv.textContent = '';
  for (const i of s.invariants) {
    const key = i.id + '@' + i.checkpoint + '@' + i.world;
    const li = el('li', i.status);
    const light = el('span', 'light'); if (lastRules.get(key) !== i.status) light.classList.add('pulse');
    lastRules.set(key, i.status);
    li.append(light, el('span', '', i.id), el('small', '', i.checkpoint + ' · ' + i.state + (i.status === 'needs-look' ? ' · needs a look' : i.status === 'failed' ? ' · broken' : '')));
    if (i.message && i.status !== 'passed') li.title = i.message;
    inv.append(li);
  }
  if (!s.invariants.length) inv.append(el('li', 'foot', 'No rule checked yet.'));
  const f = $('findings'); f.textContent = '';
  for (const x of s.findings) { const li = el('li', ''); li.append(el('span', 'sev', x.severity), x.title); f.append(li); }
  for (const i of s.invariants.filter((i) => i.status === 'needs-look')) { const li = el('li', 'look'); li.append(el('span', 'sev', 'needs a look'), i.id); f.append(li); }
  for (const n of s.needsLook) { const li = el('li', 'look'); li.append(el('span', 'sev', 'needs a look'), n.shift + ' ' + n.step); f.append(li); }
  if (!f.children.length) f.append(el('li', 'foot', s.status === 'passed' ? 'None: every check passed.' : 'None yet.'));
  drawSwim(s.tick);
  if (s.status !== 'running' && s.status !== 'idle') $('done').hidden = false;
  $('hint').hidden = count > 0;
}
const es = new EventSource('/api/events');
es.addEventListener('live', (e) => render(JSON.parse(e.data)));
es.addEventListener('run:start', () => { panels.clear(); lanes.clear(); lastRules = new Map(); $('panels').textContent = ''; $('done').hidden = true; });
es.addEventListener('step:result', (e) => {
  const d = JSON.parse(e.data);
  if (d.tick === undefined || d.status === 'skipped') return;
  const role = roleOf(d.shift);
  const list = lanes.get(role) || []; list.push({ tick: d.tick, failed: d.status === 'failed' || d.status === 'stopped' }); lanes.set(role, list);
});
es.addEventListener('frame', (e) => { const d = JSON.parse(e.data); const x = panels.get(d.shift); if (x) { x.querySelector('img').src = d.image; const em = x.querySelector('.empty'); if (em) em.textContent = ''; } });
es.addEventListener('run:end', (e) => { const d = JSON.parse(e.data); if (d.error) $('world').textContent = d.error; });
$('run').addEventListener('click', async () => {
  const r = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ target: $('target').value }) });
  if (!r.ok) $('world').textContent = await r.text();
});`;

/**
 * Studio's multi-window live view (D53, D61 "Signal"): one panel per Role with its live screen,
 * one summary panel per crowd, a swimlane of every Role's steps on the shift clock with sync
 * points and broken rules marked, business rules as status lights, and Findings as they happen.
 * Read-only: it renders what the Run's events say.
 */
export function multiLivePage(targets: LiveTarget[], selected?: string): string {
  const options = [
    ...targets.map(
      (t) =>
        `<option value="${esc(t.id)}"${t.id === selected ? ' selected' : ''}>${t.multi ? '⇄ ' : ''}${esc(t.label)}</option>`,
    ),
    `<option value="all"${selected === 'all' ? ' selected' : ''}>All Scripts</option>`,
  ].join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Live · ${PRODUCT.studioTitle}</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>${tokensCss({ darkFirst: true })}${BASE_CSS}${LIVE_CSS}</style><link rel="icon" href="data:,"></head><body>
<a class="skip" href="#target">Skip to the Run controls</a>
<header class="appbar"><a class="brand" href="/">${markSvg()}<b>${esc(PRODUCT.studioTitle)}</b></a>
<nav aria-label="Studio"><a href="/">Report</a><a href="/live" aria-current="page">Live</a></nav><span class="grow"></span>
<span class="status" title="Runs started here are drafts: unapproved files may run">draft</span>
<select id="target" aria-label="What to run">${options}</select><button id="run" class="primary">Run</button></header>
<div class="live"><section class="stage" aria-label="The Run">
<div class="title"><h1 id="world">Pick a Day and press Run</h1><span id="run-status" class="status" role="status" aria-live="polite">idle</span><span id="tick" class="meta"></span><span id="clock" class="meta"></span>
<a id="done" href="/" hidden>Open the report →</a></div>
<div id="panels" class="panels"></div>
<p id="hint" class="hint">Each Role gets a panel with its live screen; crowds show as a counter. Multi-user Days are marked ⇄.</p>
<div id="swim" class="swim" hidden aria-label="Shift clock"><div class="ruler"><span class="legend"><span class="s">┃ sync</span><span class="b">┃ rule broke</span></span><div id="ruler" class="ticks"></div></div><div id="lanes"></div><div id="marks" class="marks"></div></div>
<p class="foot">Watching never changes a Run: this page only reads its events. Frames are not stored.</p>
</section><aside class="rail" aria-label="Rules, timeline and Findings">
<section class="box"><h2>Business rules</h2><ul id="invariants" class="rules"></ul></section>
<section class="box fill"><h2>Timeline</h2><ul id="timeline-list" class="tl"></ul></section>
<section class="box"><h2>Findings</h2><ul id="findings" class="fl"></ul></section>
</aside></div><script>const LABELS = ${JSON.stringify(Object.fromEntries(targets.map((t) => [t.id, t.label]))).replace(/</g, '\\u003c')};${SCRIPT}</script></body></html>`;
}
