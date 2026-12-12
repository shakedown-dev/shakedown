import { PRODUCT } from '@shakedown-dev/spec';
import { esc } from './render.js';

/** A Day or Script the live page can run. */
export interface LiveTarget {
  id: string;
  label: string;
  /** A multi-user Day (several Roles and a timeline). */
  multi: boolean;
}

const CSS = `
*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,sans-serif;background:#0b1020;color:#e5e7eb}
a{color:#93c5fd}header{display:flex;gap:1rem;align-items:center;padding:.6rem 1.2rem;background:#111827;border-bottom:1px solid #1f2937}
header .spacer{flex:1}header select,header button{font:inherit;padding:.35rem .7rem;border-radius:.35rem;border:1px solid #374151;background:#1f2937;color:#e5e7eb}
header button{background:#2563eb;border-color:#2563eb;color:#fff;cursor:pointer}
.wrap{display:grid;grid-template-columns:1fr 22rem;gap:1rem;padding:1rem 1.2rem;height:calc(100vh - 3.2rem)}
.title{display:flex;align-items:baseline;gap:.8rem;margin-bottom:.6rem}.title h1{font-size:1.25rem;margin:0}
.muted{color:#9ca3af}.status{padding:.1rem .55rem;border-radius:1rem;font-weight:600;font-size:.8rem;background:#374151}
.status.running{background:#1d4ed8}.status.passed{background:#15803d}.status.failed{background:#b91c1c}
.panels{display:grid;grid-template-columns:repeat(auto-fill,minmax(26rem,1fr));gap:.8rem;overflow:auto;align-content:start}
.panel{background:#111827;border:1px solid #1f2937;border-radius:.6rem;overflow:hidden;display:flex;flex-direction:column}
.panel .head{display:flex;gap:.5rem;align-items:center;padding:.45rem .7rem;border-bottom:1px solid #1f2937}
.panel .role{font-weight:700;font-size:1rem}.panel .step{margin-left:auto;font-family:ui-monospace,monospace;font-size:.8rem;color:#9ca3af}
.panel .screen{aspect-ratio:16/10;background:#020617;display:flex;align-items:center;justify-content:center;position:relative}
.panel .screen img{width:100%;height:100%;object-fit:contain}
.panel.waiting .screen::after{content:attr(data-wait);position:absolute;inset:auto .6rem .6rem auto;background:#92400e;color:#fff;padding:.15rem .55rem;border-radius:1rem;font-size:.8rem}
.panel.passed .head{box-shadow:inset 4px 0 #22c55e}.panel.failed .head,.panel.stopped .head{box-shadow:inset 4px 0 #ef4444}.panel.running .head{box-shadow:inset 4px 0 #3b82f6}.panel.waiting .head{box-shadow:inset 4px 0 #f59e0b}
.crowd .screen{flex-direction:column;gap:.4rem}.big{font-size:2.6rem;font-weight:800}.bar{width:80%;height:.5rem;background:#1f2937;border-radius:1rem;overflow:hidden}.bar i{display:block;height:100%;background:#22c55e}
.side{display:flex;flex-direction:column;gap:.8rem;overflow:hidden}.box{background:#111827;border:1px solid #1f2937;border-radius:.6rem;padding:.6rem .8rem;overflow:auto}
.box h2{font-size:.8rem;text-transform:uppercase;letter-spacing:.06em;color:#9ca3af;margin:0 0 .4rem}
.box ul{list-style:none;margin:0;padding:0}.box li{padding:.2rem 0;border-bottom:1px solid #1f2937;font-size:.85rem}
.tick{font-family:ui-monospace,monospace;color:#9ca3af;margin-right:.4rem}.sync{color:#fbbf24}.inv-passed{color:#4ade80}.inv-failed,.inv-error{color:#f87171}.inv-needs-look{color:#fbbf24}
.finding{color:#fca5a5}.look{color:#fcd34d}#timeline{flex:1}`;

const SCRIPT = `
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const panels = new Map();
let startedAt = 0, timer;
function panelFor(p) {
  let x = panels.get(p.shift);
  if (!x) {
    x = el('div', 'panel');
    const head = el('div', 'head');
    head.append(el('span', 'role', p.role), el('span', 'muted', p.script), el('span', 'step'));
    const screen = el('div', 'screen'); const img = el('img'); img.alt = p.role + ' screen'; screen.append(img);
    x.append(head, screen); $('panels').append(x); panels.set(p.shift, x);
  }
  return x;
}
function crowdPanel(c) {
  const key = 'crowd:' + c.role + '/' + c.script;
  let x = panels.get(key);
  if (!x) {
    x = el('div', 'panel crowd');
    const head = el('div', 'head'); head.append(el('span', 'role', c.role + ' × ' + c.members), el('span', 'muted', 'crowd · http'), el('span', 'step'));
    const screen = el('div', 'screen');
    screen.append(el('div', 'big'), el('div', 'bar'), el('div', 'muted'));
    screen.children[1].append(el('i'));
    x.append(head, screen); $('panels').append(x); panels.set(key, x);
  }
  const s = x.querySelector('.screen');
  s.children[0].textContent = c.finished + ' / ' + c.members;
  s.children[1].firstChild.style.width = (c.members ? (100 * c.finished / c.members) : 0) + '%';
  s.children[2].textContent = c.actions + ' actions · ' + c.perSecond + '/s · ' + c.waiting + ' waiting · ' + c.errors + ' errors';
  x.className = 'panel crowd ' + (c.finished === c.members && c.members ? (c.failed ? 'failed' : 'passed') : 'running');
}
function render(s) {
  $('run-status').textContent = s.status; $('run-status').className = 'status ' + s.status;
  $('world').textContent = s.world ? (s.world.day ? 'multi-user Day ' : 'Run ') + s.world.id : '';
  $('tick').textContent = 'tick ' + s.tick;
  if (s.status === 'running' && !timer) { startedAt = Date.now(); timer = setInterval(() => { $('clock').textContent = ((Date.now() - startedAt) / 1000).toFixed(1) + ' s'; }, 100); }
  if (s.status !== 'running' && timer) { clearInterval(timer); timer = undefined; }
  for (const p of s.panels) {
    const x = panelFor(p);
    x.className = 'panel ' + p.status;
    x.querySelector('.step').textContent = p.waitingFor ? 'waiting' : (p.step || '');
    x.querySelector('.screen').dataset.wait = p.waitingFor ? 'waits for ' + p.waitingFor : '';
  }
  for (const c of s.crowds) crowdPanel(c);
  const tl = $('timeline-list'); tl.textContent = '';
  for (const e of s.timeline) {
    const li = el('li', e.kind === 'sync' ? 'sync' : e.kind === 'invariant' ? 'inv-' + e.status : e.kind === 'finding' ? 'finding' : 'muted');
    li.append(el('span', 'tick', e.tick !== undefined ? 't' + e.tick : '—'), document.createTextNode((e.kind === 'sync' ? '⇄ ' : e.kind === 'invariant' ? (e.status === 'passed' ? '✓ ' : e.status === 'failed' ? '✗ ' : '? ') : e.kind === 'finding' ? '⚑ ' : '') + e.label));
    tl.append(li);
  }
  tl.parentElement.scrollTop = tl.parentElement.scrollHeight;
  const inv = $('invariants'); inv.textContent = '';
  for (const i of s.invariants) {
    const li = el('li', 'inv-' + i.status, (i.status === 'passed' ? '✓ ' : i.status === 'needs-look' ? '? ' : '✗ ') + i.id + ' @ ' + i.checkpoint + (i.state === 'unconfirmed' ? ' (unconfirmed)' : ''));
    if (i.message && i.status !== 'passed') li.title = i.message;
    inv.append(li);
  }
  const f = $('findings'); f.textContent = '';
  for (const x of s.findings) f.append(el('li', 'finding', '⚑ [' + x.severity + '] ' + x.title));
  for (const i of s.invariants.filter((i) => i.status === 'needs-look')) f.append(el('li', 'look', '? Needs a look: ' + i.id));
  for (const n of s.needsLook) f.append(el('li', 'look', '? Needs a look: ' + n.shift + ' ' + n.step));
  if (s.status !== 'running' && s.status !== 'idle') $('done').hidden = false;
}
const es = new EventSource('/api/events');
es.addEventListener('live', (e) => render(JSON.parse(e.data)));
es.addEventListener('run:start', () => { panels.clear(); $('panels').textContent = ''; $('done').hidden = true; });
es.addEventListener('frame', (e) => { const d = JSON.parse(e.data); const x = panels.get(d.shift); if (x) x.querySelector('img').src = d.image; });
es.addEventListener('run:end', (e) => { const d = JSON.parse(e.data); if (d.error) $('world').textContent = d.error; });
$('run').addEventListener('click', async () => {
  const r = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ target: $('target').value }) });
  if (!r.ok) $('world').textContent = await r.text();
});`;

/**
 * Studio's multi-window live view (D53): one panel per Role with its live screen, one summary
 * panel per crowd, a shared timeline with sync points, invariants turning green or red, and
 * Findings as they happen. Read-only: it renders what the Run's events say.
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
<meta name="viewport" content="width=device-width, initial-scale=1"><style>${CSS}</style><link rel="icon" href="data:,"></head><body>
<header><strong>${PRODUCT.studioTitle}</strong><a href="/">Report</a><span class="spacer"></span>
<select id="target" aria-label="What to run">${options}</select><button id="run">Run (draft)</button></header>
<div class="wrap"><section>
<div class="title"><h1 id="world">Pick a Day and press Run</h1><span id="run-status" class="status">idle</span><span id="tick" class="muted"></span><span id="clock" class="muted"></span>
<a id="done" href="/" hidden>Open the report</a></div>
<div id="panels" class="panels"></div>
<p class="muted">Watching never changes a Run: this page only reads its events. Frames are not stored.</p>
</section><aside class="side">
<div class="box" id="timeline"><h2>Timeline</h2><ul id="timeline-list"></ul></div>
<div class="box"><h2>Invariants</h2><ul id="invariants"></ul></div>
<div class="box"><h2>Findings and Needs a look</h2><ul id="findings"></ul></div>
</aside></div><script>${SCRIPT}</script></body></html>`;
}
