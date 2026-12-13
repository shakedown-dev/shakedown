import { fontFaceCss, markSvg, PRODUCT, tokensCss } from '@shakedown-dev/spec';

/**
 * Studio's shell (D63, direction D): a sidebar for the sections, a top bar with breadcrumbs and
 * back/forward, and one stylesheet on the design tokens. Server-rendered; the only script is
 * the keyboard layer and copy buttons, and every page works without it.
 */

const ESC: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c] ?? c);
/** User or app text: escaped, and laid out by its own direction (Arabic reads right to left). */
export const txt = (s: unknown) => `<bdi>${esc(s)}</bdi>`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------- icons: 16 px, stroked, decorative (the text next to them carries the meaning) ----------
const P: Record<string, string> = {
  runs: '<path d="M5 3.5l7.5 4.5L5 12.5z"/>',
  days: '<rect x="2.5" y="3.5" width="11" height="10" rx="1"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/>',
  roles: '<circle cx="8" cy="5.5" r="2.5"/><path d="M3 13.5c.8-2.6 2.7-4 5-4s4.2 1.4 5 4"/>',
  rules: '<path d="M2.5 4h11M2.5 8h7M2.5 12h5"/><path d="M10 11.5l1.6 1.6 2.9-3.4"/>',
  recordings: '<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="2"/>',
  approvals: '<path d="M2.5 8.5l3.2 3.2 7.8-7.7"/>',
  scripts: '<path d="M4 2.5h5l3 3v8H4z"/><path d="M9 2.5v3h3M6 9h4M6 11h3"/>',
  search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5l3 3"/>',
  back: '<path d="M10 3.5L5.5 8l4.5 4.5"/>',
  fwd: '<path d="M6 3.5l4.5 4.5L6 12.5"/>',
  down: '<path d="M4 6l4 4 4-4"/>',
  up: '<path d="M4 10l4-4 4 4"/>',
  link: '<path d="M7 9a2.5 2.5 0 003.5 0l2.5-2.5a2.5 2.5 0 00-3.5-3.5L8.8 3.7M9 7a2.5 2.5 0 00-3.5 0L3 9.5A2.5 2.5 0 006.5 13l.7-.7"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1"/><path d="M10.5 3.5v-1h-8v8h1"/>',
  pass: '<path d="M3 8.5l3 3 7-7"/>',
  fail: '<path d="M4 4l8 8M12 4l-8 8"/>',
  look: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.5M8 10.5v.5"/>',
  ui: '<path d="M2.5 8h7M7 5l3 3-3 3M13 3.5v9"/>',
  draft: '<circle cx="8" cy="8" r="5.5" stroke-dasharray="3 2"/>',
  wait: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3l2 1.5"/>',
  running: '<circle cx="8" cy="8" r="5.5" stroke-dasharray="26 9"/>',
  stop: '<rect x="4" y="4" width="8" height="8" rx="1"/>',
  zoomin: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5l3 3M5 7h4M7 5v4"/>',
  zoomout: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5l3 3M5 7h4"/>',
  filter: '<path d="M2.5 3.5h11l-4.2 5v4l-2.6 1v-5z"/>',
  play: '<path d="M5 3.5l7.5 4.5L5 12.5z"/>',
  key: '<rect x="1.5" y="4.5" width="13" height="7" rx="1"/><path d="M4 7h1M7 7h1M10 7h1M5 9.5h6"/>',
  theme:
    '<circle cx="8" cy="8" r="5.5"/><path d="M8 2.5v11a5.5 5.5 0 000-11z" fill="currentColor"/>',
  warn: '<path d="M8 2.5l6 11H2z"/><path d="M8 6.5v3M8 11.5v.5"/>',
};
export function ic(name: string, size = 16): string {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${P[name] ?? ''}</svg>`;
}

/** A status in words with its icon; color is never the only signal. */
const STATUS: Record<string, [string, string, string]> = {
  passed: ['pass', 'ok', 'Passed'],
  failed: ['fail', 'bad', 'Failed'],
  stopped: ['stop', 'bad', 'Stopped'],
  error: ['fail', 'bad', 'Error'],
  skipped: ['draft', 'muted', 'Skipped'],
  'needs-look': ['look', 'warn', 'Needs a look'],
  ui: ['ui', 'ui', 'UI changed'],
  draft: ['draft', 'muted', 'Draft'],
  approved: ['pass', 'ok', 'Approved'],
  rejected: ['fail', 'bad', 'Rejected'],
  stale: ['look', 'warn', 'Changed since approval'],
  running: ['running', '', 'Running'],
  waiting: ['wait', 'muted', 'Waiting'],
  idle: ['draft', 'muted', 'Not started'],
};
export function st(status: string, label?: string): string {
  const [icon, tone, word] = STATUS[status] ?? ['draft', 'muted', status];
  return `<span class="st ${tone}">${ic(icon, 14)}${label ?? word}</span>`;
}

export const btn = (label: string, kind: '' | 'pri' | 'ghost' = '', attrs = '') =>
  `<button type="button" class="btn${kind ? ` ${kind}` : ''}"${attrs}>${label}</button>`;
export const linkBtn = (href: string, label: string, kind: '' | 'pri' | 'ghost' = '', attrs = '') =>
  `<a class="btn${kind ? ` ${kind}` : ''}" href="${esc(href)}"${attrs}>${label}</a>`;
export const copyBtn = (text: string, label: string, kind: '' | 'pri' = '') =>
  `<button type="button" class="btn${kind ? ` ${kind}` : ''}" data-copy="${esc(text)}">${ic('copy')}${label}</button>`;
export const kbd = (k: string) => `<kbd>${esc(k)}</kbd>`;

/** One table with real header cells. `rows` are `<tr>` strings; a row with data-href is a link. */
export function table(head: Array<[string, string?]>, rows: string[], cls = ''): string {
  return `<div class="tbox"><table class="t${cls ? ` ${cls}` : ''}"><thead><tr>${head
    .map(([h, w]) => `<th scope="col"${w ? ` style="width:${w}"` : ''}>${h}</th>`)
    .join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

/** A sortable header: a link that sets ?sort=, keeping the other query values. */
export function sortHead(
  label: string,
  key: string,
  query: URLSearchParams,
  defaultSort: string,
): string {
  const cur = query.get('sort') ?? defaultSort;
  const desc = cur.startsWith('-');
  const active = cur.replace(/^-/, '') === key;
  const q = new URLSearchParams(query);
  q.set('sort', active && !desc ? `-${key}` : key);
  return `<a href="?${esc(q.toString())}"${active ? ` aria-sort="${desc ? 'descending' : 'ascending'}"` : ''}>${label}${active ? ic(desc ? 'down' : 'up', 12) : ''}</a>`;
}

/** Sorts rows by a `?sort=` key (a leading "-" sorts descending). */
export function sortBy<T>(
  rows: T[],
  query: URLSearchParams,
  defaultSort: string,
  keys: Record<string, (r: T) => string | number>,
): T[] {
  const cur = query.get('sort') ?? defaultSort;
  const key = keys[cur.replace(/^-/, '')];
  if (!key) return rows;
  const dir = cur.startsWith('-') ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return (
      (typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y))) * dir
    );
  });
}

// ---------- the shell ----------

export interface Counts {
  runs: number;
  days: number;
  roles: number;
  rules: number;
  recordings: number;
  approvals: number;
}
export interface ShellContext {
  project: string;
  baseUrl: string;
  counts: Counts;
  /** A Run going on now: the sidebar shows "Live now". */
  live?: { day: string; tick: number } | undefined;
}
export type Section =
  | 'runs'
  | 'days'
  | 'roles'
  | 'rules'
  | 'recordings'
  | 'approvals'
  | 'live'
  | '';

const NAV: Array<[Exclude<Section, '' | 'live'>, string, string, string]> = [
  ['runs', 'Runs', '/runs', 'r'],
  ['days', 'Days', '/days', 'd'],
  ['roles', 'Roles', '/roles', 'o'],
  ['rules', 'Business rules', '/rules', 'b'],
  ['recordings', 'Recordings', '/recordings', 'c'],
  ['approvals', 'Approvals', '/approvals', 'a'],
];

function sidebar(ctx: ShellContext, active: Section, q: string): string {
  const items = NAV.map(
    ([k, label, href, g]) =>
      `<li><a href="${href}" data-g="${g}"${k === active ? ' aria-current="page"' : ''}>${ic(k === 'rules' ? 'rules' : k)}<span>${label}</span><span class="n">${ctx.counts[k]}</span></a></li>`,
  ).join('');
  const live = ctx.live
    ? `<a class="livenow" href="/live" data-g="l"${active === 'live' ? ' aria-current="page"' : ''}><span class="dot" aria-hidden="true"></span><span><b>Live now</b><span>${txt(ctx.live.day)}, t${ctx.live.tick}</span></span></a>`
    : `<a class="navlink" href="/live" data-g="l"${active === 'live' ? ' aria-current="page"' : ''}>${ic('play')}<span>Run something</span></a>`;
  return `<nav class="side" aria-label="Studio">
<a class="brand" href="/">${markSvg()}<span>${esc(PRODUCT.name)}</span></a>
<div class="proj" title="This Studio shows one project: the repo it was started in"><b>${txt(ctx.project)}</b><span>${esc(ctx.baseUrl.replace(/^https?:\/\//, ''))}</span></div>
<form class="search" action="/search" role="search">${ic('search')}<input id="q" name="q" value="${esc(q)}" aria-label="Search Runs, Days, Scripts, Roles and rules" placeholder="Search"><kbd>/</kbd></form>
${live}
<ul class="nav">${items}</ul>
<div class="foot"><button type="button" class="navlink" data-keys>${ic('key')}<span>Shortcuts</span><kbd>?</kbd></button><button type="button" class="navlink" data-theme-toggle>${ic('theme')}<span>Theme: <span data-theme-name>system</span></span></button></div>
</nav>`;
}

export type Crumb = [label: string, href?: string];

function topbar(crumbs: Crumb[], right: string): string {
  const parts = crumbs
    .map(([label, href], i) => {
      const sep = i ? `<li class="sep" aria-hidden="true">${ic('fwd', 14)}</li>` : '';
      return `${sep}<li>${href && i < crumbs.length - 1 ? `<a href="${esc(href)}">${label}</a>` : `<span aria-current="page">${label}</span>`}</li>`;
    })
    .join('');
  return `<header class="top"><div class="hist"><button type="button" class="ib" aria-label="Back" data-hist="-1">${ic('back')}</button><button type="button" class="ib" aria-label="Forward" data-hist="1">${ic('fwd')}</button></div>
<nav class="crumbs" aria-label="Breadcrumb"><ol>${parts}</ol></nav><div class="right">${right}<button type="button" class="btn" data-copy-link>${ic('link')}Copy link<kbd>y</kbd></button></div></header>`;
}

const KEYS: Array<[string, string]> = [
  ['/', 'search'],
  ['j k', 'move down and up a list'],
  ['Enter', 'open the selected row'],
  ['g r', 'Runs'],
  ['g d', 'Days'],
  ['g o', 'Roles'],
  ['g b', 'Business rules'],
  ['g c', 'Recordings'],
  ['g a', 'Approvals'],
  ['g l', 'the live view'],
  ['[ ]', 'older and newer Run'],
  ['t', 'the timeline'],
  ['y', 'copy a link to this page'],
  ['x', 'select the row (Approvals)'],
  ['?', 'these shortcuts'],
  ['Esc', 'close, or leave a field'],
];

const keysDialog = () =>
  `<dialog id="keys" aria-labelledby="keys-h"><div class="row"><h2 id="keys-h">Keyboard shortcuts</h2><form method="dialog" class="end"><button class="btn ghost" aria-label="Close">${ic('fail')}</button></form></div>
<table class="t"><tbody>${KEYS.map(
    ([k, w]) =>
      `<tr><td>${k
        .split(' ')
        .map(kbd)
        .join(k.startsWith('g ') ? ' then ' : ' ')}</td><td>${w}</td></tr>`,
  ).join('')}</tbody></table></dialog>`;

/** Keyboard, copy, back/forward and theme. About 2 KB; nothing on the page needs it to work. */
const SCRIPT = `(()=>{const d=document,K='${PRODUCT.slug}-theme';let g=0,gt,i=-1;
const rows=()=>[...d.querySelectorAll('tr[data-href]')];
const sel=n=>{const r=rows();if(!r.length)return;i=Math.max(0,Math.min(r.length-1,n));r.forEach((x,k)=>x.classList.toggle('on',k===i));r[i].scrollIntoView({block:'nearest'})};
const typing=e=>/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
const open=s=>{const a=d.querySelector(s);if(a){location.href=a.href;return true}};
const copy=(t,b)=>navigator.clipboard?.writeText(t).then(()=>{if(!b)return;const o=b.innerHTML;b.textContent='Copied';setTimeout(()=>{b.innerHTML=o},1200)});
const name=()=>{const t=localStorage.getItem(K)||'system';d.querySelectorAll('[data-theme-name]').forEach(e=>e.textContent=t)};
d.addEventListener('keydown',e=>{if(e.metaKey||e.ctrlKey||e.altKey)return;
if(e.key==='Escape'){if(typing(e))e.target.blur();return}
if(typing(e))return;
if(g){g=0;clearTimeout(gt);if(open('[data-g="'+e.key+'"]'))e.preventDefault();return}
const k=e.key;
if(k==='/'){e.preventDefault();d.getElementById('q')?.focus()}
else if(k==='j')sel(i+1);else if(k==='k')sel(i-1);
else if(k==='Enter'&&i>=0){const r=rows()[i];if(r)location.href=r.dataset.href}
else if(k==='g'){g=1;gt=setTimeout(()=>{g=0},1500)}
else if(k==='?')d.getElementById('keys')?.showModal();
else if(k==='y')copy(location.href,d.querySelector('[data-copy-link]'));
else if(k==='x'){const c=rows()[i]?.querySelector('input[type=checkbox]');if(c)c.click()}
else open('[data-key="'+(k==='['?'older':k===']'?'newer':k)+'"]')});
d.addEventListener('click',e=>{const t=e.target;let b=t.closest('[data-copy]');if(b)return copy(b.dataset.copy,b);
if((b=t.closest('[data-copy-link]')))return copy(location.href,b);
if((b=t.closest('[data-hist]')))return history.go(+b.dataset.hist);
if(t.closest('[data-keys]'))return d.getElementById('keys')?.showModal();
if(t.closest('[data-theme-toggle]')){const n={system:'light',light:'dark',dark:'system'}[localStorage.getItem(K)||'system'];if(n==='system'){localStorage.removeItem(K);delete d.documentElement.dataset.theme}else{localStorage.setItem(K,n);d.documentElement.dataset.theme=n}return name()}
const r=t.closest('tr[data-href]');if(r&&!t.closest('a,button,input,select,label,summary'))location.href=r.dataset.href});
name()})()`;

/** Applied before paint, so a stored theme never flashes. */
const THEME_BOOT = `try{const t=localStorage.getItem('${PRODUCT.slug}-theme');if(t)document.documentElement.dataset.theme=t}catch{}`;

export const CSS = `
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/20px var(--sans)}
a{color:inherit;text-underline-offset:2px}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.skip{position:absolute;left:-9999px;top:8px;z-index:10;background:var(--bg);padding:8px 12px;border:1px solid var(--line)}.skip:focus{left:8px}
.m,code,kbd,pre{font-family:var(--mono);font-variant-numeric:tabular-nums}
code{font-size:13px;background:var(--surface);padding:0 4px;border-radius:var(--r-sm);overflow-wrap:anywhere}
kbd{font-size:12px;line-height:16px;padding:0 5px;border:1px solid var(--line);border-bottom-width:2px;border-radius:var(--r-md);background:var(--bg);color:var(--ink)}
.ic{flex:none}
.app{display:flex;flex-wrap:wrap;min-height:100vh}
.side{flex:1 1 232px;background:var(--side);border-inline-end:1px solid var(--line);display:flex;flex-direction:column;gap:12px;padding:12px}
.brand{display:flex;align-items:center;gap:8px;height:32px;padding:0 6px;font-weight:600;text-decoration:none}
.proj{display:flex;flex-direction:column;padding:6px 10px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--bg);line-height:16px}
.proj b{font-weight:600;line-height:20px}.proj span{font:12px/16px var(--mono);color:var(--muted)}
.search{display:flex;align-items:center;gap:8px;height:32px;padding:0 10px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--bg);color:var(--muted)}
.search input{border:0;background:transparent;height:30px;padding:0;flex:1;min-width:0;outline-offset:4px}
.nav{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.nav a,.navlink{display:flex;align-items:center;gap:10px;height:32px;padding:0 10px;border:0;border-radius:var(--r-md);background:transparent;text-decoration:none;color:var(--ink);font:inherit;cursor:pointer;text-align:start;width:100%}
.nav a:hover,.navlink:hover{background:var(--surface)}
.nav a[aria-current=page],.navlink[aria-current=page],.livenow[aria-current=page]{background:var(--surface2);font-weight:600}
.nav .n{margin-inline-start:auto;font:12px var(--mono);color:var(--muted)}
.livenow{display:flex;align-items:center;gap:10px;min-height:44px;padding:6px 10px;border-radius:var(--r-md);text-decoration:none;line-height:16px}
.livenow>span:last-child{display:flex;flex-direction:column}.livenow>span>span{font-size:12px;color:var(--muted)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--bad);margin:0 4px;flex:none}
.foot{margin-top:auto;border-top:1px solid var(--line);padding-top:10px;display:flex;flex-direction:column;gap:2px}.foot .navlink{color:var(--muted)}.foot kbd{margin-inline-start:auto}
main{flex:999 1 560px;min-width:0;display:flex;flex-direction:column}
.top{display:flex;align-items:center;gap:12px;min-height:56px;padding:8px 24px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.hist{display:flex;gap:4px}
.crumbs ol{display:flex;align-items:center;gap:6px;list-style:none;margin:0;padding:0;flex-wrap:wrap}
.crumbs a{color:var(--muted)}.crumbs [aria-current]{font-weight:600}.crumbs .sep{display:flex;color:var(--muted)}
.right{margin-inline-start:auto;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ib{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;border:1px solid var(--line);border-radius:var(--r-md);background:var(--bg);color:inherit;cursor:pointer;text-decoration:none}
.btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:var(--r-md);border:1px solid var(--line);background:var(--bg);color:var(--ink);font:inherit;cursor:pointer;text-decoration:none;white-space:nowrap;transition:border-color var(--fast)}
.btn:hover,.ib:hover{border-color:var(--muted)}
.btn.pri{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.btn.ghost{background:transparent;border-color:transparent}
.btn.danger{color:var(--bad)}
.btn:disabled{opacity:.55;cursor:not-allowed}
.switch{display:flex;align-items:center;border:1px solid var(--line);border-radius:var(--r-md);height:32px}
.switch a{display:flex;align-items:center;justify-content:center;width:30px;height:30px;color:inherit}
.switch a[aria-disabled]{color:var(--line);pointer-events:none}
.switch span{display:flex;align-items:center;gap:8px;height:30px;padding:0 10px;border-inline:1px solid var(--line);font-size:13px}
.ph{padding:20px 24px 16px;display:flex;flex-wrap:wrap;align-items:flex-end;gap:16px 40px}
.ph .lead{display:flex;flex-direction:column;gap:6px;flex:1 1 420px;min-width:0}
h1{margin:0;font-size:22px;line-height:30px;font-weight:600}
h2{margin:0;font-size:16px;line-height:24px;font-weight:600}
h3{margin:0;font-size:14px;line-height:20px;font-weight:600}
.stats{display:flex;flex-wrap:wrap;gap:8px 28px;margin:0}.stats div{display:flex;flex-direction:column}
.stats dt{font-size:12px;line-height:16px;color:var(--muted)}.stats dd{margin:0;font:500 16px/24px var(--mono)}.stats dd .st{font:500 14px/24px var(--sans)}
.tabs{display:flex;gap:24px;padding:0 24px;border-bottom:1px solid var(--line);overflow-x:auto}
.tabs a{display:flex;align-items:center;gap:6px;height:44px;text-decoration:none;color:var(--muted);white-space:nowrap}
.tabs a[aria-current=page]{color:var(--ink);font-weight:600;box-shadow:inset 0 -2px 0 var(--ink)}
.tabs .n{font:12px var(--mono);color:var(--muted)}
.sec{padding:20px 24px 0;display:flex;flex-direction:column;gap:12px;min-width:0}
.pad{height:32px}
.cols .sec{padding:0}
.row{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap}.row .end,.end{margin-inline-start:auto}
.cols{display:flex;flex-wrap:wrap;gap:32px;padding:20px 24px 0}.cols>.main{flex:2 1 520px;min-width:0;display:flex;flex-direction:column;gap:28px}.cols>aside{flex:1 1 320px;min-width:0;display:flex;flex-direction:column;gap:20px}
.muted{color:var(--muted)}.small{font-size:12px;line-height:16px}.note{font-size:13px;color:var(--muted);margin:0}
p{margin:0}
.st{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}.ui{color:var(--ui)}
.tbox{overflow-x:auto}
.t{width:100%;border-collapse:separate;border-spacing:0}
.t th{text-align:start;font-weight:500;font-size:12px;line-height:16px;color:var(--muted);padding:8px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
.t th a{color:inherit;text-decoration:none;display:inline-flex;align-items:center;gap:4px}.t th a[aria-sort]{color:var(--ink);font-weight:600}
.t td{padding:10px 12px;border-bottom:1px solid var(--soft);vertical-align:top}
.t tbody tr:last-child td{border-bottom:0}
.t tbody tr:hover td{background:var(--surface)}
.t tr.on td{background:var(--surface2)}
.t tr[data-href]{cursor:pointer}
.t .num{text-align:end}
.t.dense td{padding:6px 12px;font:12px/16px var(--mono)}
.sub{display:flex;flex-direction:column}.sub>span{color:var(--muted);font-size:12px;line-height:16px}.sub>.main{color:var(--ink);font-size:14px;line-height:20px}.sub>.m.main{font-size:13px}
.filters{display:flex;gap:12px;flex-wrap:wrap;align-items:center;padding:0 24px 12px}
.filters label{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--muted)}
select,input{height:32px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--bg);padding:0 8px;font:inherit;color:var(--ink)}
input[type=checkbox]{width:16px;height:16px;margin:2px 0 0}
dl.kv{margin:0;display:grid;grid-template-columns:max-content 1fr;gap:6px 16px}dl.kv dt{color:var(--muted)}dl.kv dd{margin:0;min-width:0;overflow-wrap:anywhere}
.panel{border:1px solid var(--line);border-radius:var(--r-lg);padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.notice{display:flex;gap:10px;align-items:flex-start;padding:10px 14px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface)}
.notice .ic{margin-top:2px;color:var(--warn)}
pre.code{margin:0;padding:10px 12px;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-md);font-size:13px;line-height:20px;white-space:pre-wrap;overflow-wrap:anywhere}
.keys{display:flex;gap:16px;flex-wrap:wrap;font-size:12px;line-height:16px;color:var(--muted)}
form.inline{display:inline-flex;gap:6px;margin:0;align-items:center}
.chip{display:inline-flex;align-items:center;gap:4px;font-size:12px;line-height:16px;padding:1px 6px;border:1px solid var(--line);border-radius:var(--r-sm);background:var(--surface);white-space:nowrap}
img.shot{display:block;max-width:100%;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface)}img.clip{width:100%;aspect-ratio:16/10;object-fit:contain}
figure{margin:0;display:flex;flex-direction:column;gap:8px}figcaption{font-size:12px;line-height:16px;color:var(--muted)}
details>summary{cursor:pointer;color:var(--muted)}
ol.story{margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:8px}
.empty{padding:24px;border:1px dashed var(--line);border-radius:var(--r-lg);color:var(--muted)}
dialog{border:1px solid var(--line);border-radius:var(--r-lg);background:var(--bg);color:var(--ink);padding:16px 20px;width:min(480px,92vw)}
dialog::backdrop{background:rgb(0 0 0 / .4)}
.clock{display:flex;flex-direction:column;direction:ltr}
.lane{display:flex;border-bottom:1px solid var(--soft)}.clock .lanes{border-top:1px solid var(--soft)}
.who{width:168px;flex:none;display:flex;flex-direction:column;justify-content:center;padding:4px 12px 4px 0;line-height:16px}
.who b{font-weight:500}.who span{font-size:12px;color:var(--muted)}
.trk{position:relative;flex:1;height:32px;min-width:0}.lab .trk{height:40px}
.seg{position:absolute;top:10px;height:12px;background:var(--act);border-radius:var(--r-sm);min-width:2px}
.seg.fail{background:var(--bad)}.seg.wait{top:15px;height:2px;background:var(--wait);border-radius:0}
.lab .seg{top:20px}.lab .seg.wait{top:25px}
.sl{position:absolute;top:0;height:16px;font-size:12px;line-height:16px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding-inline-end:4px}.sl.fail{color:var(--bad)}
.mk{position:absolute;top:0;bottom:0;border-inline-start:1px dashed var(--sync);pointer-events:none}.mk.fail{border-inline-start:2px solid var(--bad)}.mk.now{border-inline-start:2px solid var(--ink)}
.flags .trk,.axis .trk{height:20px}.axis .trk{height:24px;font:12px/16px var(--mono);color:var(--muted)}
.flag{position:absolute;top:0;font:600 12px/16px var(--mono);color:var(--bad);text-decoration:none;white-space:nowrap}
.tk{position:absolute;top:6px}.tkl{position:absolute;top:0;height:4px;border-inline-start:1px solid var(--line)}
.legend{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:8px 20px;font-size:12px;line-height:16px;color:var(--muted)}.legend li{display:flex;align-items:center;gap:6px}
.sw{display:inline-block;width:16px;height:10px;background:var(--act);border-radius:var(--r-sm)}.sw.wait{height:2px;background:var(--wait)}.sw.fail{background:var(--bad)}
.sw.sync,.sw.broke,.sw.now{width:0;height:14px;background:none;border-inline-start:1px dashed var(--sync);border-radius:0}.sw.broke{border-inline-start:2px solid var(--bad)}.sw.now{border-inline-start:2px solid var(--ink)}
.mini{position:relative;flex:1;border:1px solid var(--line);border-radius:var(--r-md);padding:4px 0}.mini div{position:relative;height:8px}.mini i{position:absolute;top:2px;height:4px;background:var(--act)}.mini i.fail{background:var(--bad)}
.win{position:absolute;top:-1px;bottom:-1px;border:2px solid var(--ink);border-radius:var(--r-sm)}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
@media print{.side,.top .hist,.top .right{display:none}}`;

export interface PageOptions {
  ctx: ShellContext;
  active: Section;
  crumbs: Crumb[];
  /** Controls at the right of the top bar (run switcher). */
  right?: string;
  /** Extra CSS and script for one page (the live view). */
  css?: string;
  script?: string;
  /** The value in the search box. */
  q?: string;
  darkFirst?: boolean;
}

export function page(title: string, body: string, o: PageOptions): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · ${esc(PRODUCT.studioTitle)}</title>
<script>${THEME_BOOT}</script><style>${fontFaceCss('/assets/fonts/')}${tokensCss({ darkFirst: o.darkFirst ?? false })}${CSS}${o.css ?? ''}</style><link rel="icon" href="/favicon.svg"></head><body>
<a class="skip" href="#main">Skip to content</a>
<div class="app">${sidebar(o.ctx, o.active, o.q ?? '')}<main id="main">${topbar(o.crumbs, o.right ?? '')}
${body}</main></div>${keysDialog()}<script>${SCRIPT}${o.script ? `;${o.script}` : ''}</script></body></html>`;
}

/** A small page for errors and empty states, still inside the shell. */
export function message(title: string, text: string, o: PageOptions): string {
  return page(
    title,
    `<section class="ph"><div class="lead"><h1>${esc(title)}</h1><p class="muted">${text}</p></div></section>`,
    o,
  );
}

/** The page heading with its stats beside it (C's one-line headline). */
export function pageHead(lead: string, h1: string, right = ''): string {
  return `<section class="ph"><div class="lead">${lead}<h1>${h1}</h1></div>${right}</section>`;
}

export const stats = (items: Array<[string, string | number, string?]>) =>
  `<dl class="stats">${items.map(([k, v, tone]) => `<div><dt>${k}</dt><dd${tone ? ` class="${tone}"` : ''}>${v}</dd></div>`).join('')}</dl>`;

export const tabs = (items: Array<[string, string, string?]>, active: string, label: string) =>
  `<nav class="tabs" aria-label="${esc(label)}">${items.map(([l, href, n]) => `<a href="${esc(href)}"${l === active ? ' aria-current="page"' : ''}>${l}${n ? `<span class="n">${n}</span>` : ''}</a>`).join('')}</nav>`;

export const sec = (id: string, title: string, inner: string, sub = '', right = '') =>
  `<section class="sec" aria-labelledby="${id}"><div class="row"><h2 id="${id}">${title}</h2>${sub ? `<span class="note">${sub}</span>` : ''}${right ? `<span class="end row">${right}</span>` : ''}</div>${inner}</section>`;

export const keyHints = (items: Array<[string, string]>) =>
  `<p class="keys">${items.map(([k, w]) => `<span>${k.split(' ').map(kbd).join(' ')} ${w}</span>`).join('')}</p>`;

export function when(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 86_400_000);
  if (days === 0) return `today ${hm}`;
  if (days === 1) return `yesterday ${hm}`;
  return `${d.getDate()} ${d.toLocaleString('en', { month: 'short' })} ${hm}`;
}

export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
