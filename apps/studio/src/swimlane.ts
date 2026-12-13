import type { Clock, Lane } from './data.js';
import { esc } from './ui.js';

/**
 * The shift clock (D63): one lane per Role, bars for acting, a thin line for waiting, dashed
 * lines at sync points and a red line where a rule broke. No text inside bars: on the full
 * timeline labels sit in a strip above each bar, cut to the bar's width so they can't collide;
 * elsewhere the bar's title and the table twin carry the words.
 */
export interface SwimOptions {
  from?: number;
  to?: number;
  /** Labels above the bars (the timeline page). */
  labels?: boolean;
  /** "Now" during a live Run. */
  now?: number;
  /** Finding flags above the lanes: [tick, label, href]. */
  flags?: Array<[number, string, string]>;
  /** Only these lanes (by Role). */
  lanes?: string[];
}

/** About ten round tick labels across the window, always with both ends. */
export function ticks(from: number, to: number): number[] {
  const span = Math.max(1, to - from);
  const step =
    [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => span / s <= 10) ?? 1000;
  const out = [from];
  for (let t = Math.ceil(from / step) * step; t < to; t += step)
    if (t - from >= step / 2) out.push(t);
  if (to - (out[out.length - 1] ?? from) < step / 2 && out.length > 1) out.pop();
  out.push(to);
  return out;
}

export function swimlane(c: Clock, o: SwimOptions = {}): string {
  const from = o.from ?? c.min;
  const to = Math.max(o.to ?? c.max, from + 1);
  const pct = (t: number) => +(((t - from) / (to - from)) * 100).toFixed(2);
  const lanes: Lane[] = o.lanes ? c.lanes.filter((l) => o.lanes?.includes(l.role)) : c.lanes;
  const marks = c.marks
    .filter((m) => m.tick >= from && m.tick <= to)
    .map(
      (m) =>
        `<div class="mk${m.kind === 'fail' ? ' fail' : ''}" style="left:${Math.min(pct(m.tick), 99.8)}%" title="${esc(`t${m.tick} ${m.label}`)}"></div>`,
    )
    .join('');
  const now =
    o.now !== undefined && o.now >= from && o.now <= to
      ? `<div class="mk now" style="left:${Math.min(pct(o.now), 99.8)}%" title="now, t${o.now}"></div>`
      : '';
  const rows = lanes
    .map((lane) => {
      const segs = lane.segments
        .map((s) => {
          const a = Math.max(s.from, from);
          const b = Math.min(s.to, to);
          if (b <= a) return '';
          const tip = `${lane.role}: ${s.kind === 'wait' ? 'waiting' : s.label}${s.kind === 'fail' ? ' (failed)' : ''}, t${s.from} to t${s.to}`;
          return `<div class="seg ${s.kind}" style="left:${pct(a)}%;width:${(pct(b) - pct(a)).toFixed(2)}%" title="${esc(tip)}"></div>`;
        })
        .join('');
      const labs = o.labels
        ? lane.segments
            .filter((s) => s.kind !== 'wait')
            .map((s) => {
              const a = Math.max(s.from, from);
              const b = Math.min(s.to, to);
              if (b <= a) return '';
              return `<div class="sl ${s.kind}" style="left:${pct(a)}%;width:${(pct(b) - pct(a)).toFixed(2)}%">${esc(s.label)}</div>`;
            })
            .join('')
        : '';
      return `<div class="lane"><div class="who"><b><a href="/roles/${esc(encodeURIComponent(lane.role))}">${esc(lane.name)}</a></b><span>${esc(lane.sub)}</span></div><div class="trk">${labs}${segs}${marks}${now}</div></div>`;
    })
    .join('');
  // Finding flags: one per place; a flag too close to the previous one is left out (the
  // legend and the Findings table still list it).
  let last = -100;
  const flags = (o.flags ?? [])
    .filter(([t]) => t >= from && t <= to)
    .map(([t, label, href]) => {
      const l = pct(t);
      if (l - last < 6) return '';
      last = l;
      const pos = l >= 95 ? 'right:0' : l <= 3 ? 'left:0' : `left:${l}%;transform:translateX(-50%)`;
      return `<a class="flag" href="${esc(href)}" style="${pos}">${esc(label)}</a>`;
    })
    .join('');
  const tk = ticks(from, to);
  const axis = tk
    .map((t, i) => {
      const l = pct(t);
      const pos =
        i === 0
          ? 'left:0'
          : i === tk.length - 1
            ? 'right:0'
            : `left:${l}%;transform:translateX(-50%)`;
      return `<span class="tk" style="${pos}">${t}</span><span class="tkl" style="left:${Math.min(l, 99.9)}%"></span>`;
    })
    .join('');
  return `<div class="clock${o.labels ? ' lab' : ''}">${flags ? `<div class="lane flags" style="border:0"><div class="who"></div><div class="trk">${flags}</div></div>` : ''}<div class="lanes">${rows}</div><div class="lane axis" style="border:0"><div class="who small muted">tick</div><div class="trk">${axis}</div></div></div>`;
}

export const swimLegend = (now = false) =>
  `<ul class="legend"><li><span class="sw"></span>acting</li><li><span class="sw wait"></span>waiting</li><li><span class="sw fail"></span>a step failed</li><li><span class="sw sync"></span>sync point</li><li><span class="sw broke"></span>a business rule broke</li>${now ? '<li><span class="sw now"></span>now</li>' : ''}</ul>`;

/** The sync points and breaks, in words: the legend carries the names, not the chart. */
export function marksInWords(c: Clock): string {
  const sync = c.marks.filter((m) => m.kind === 'sync');
  const fail = c.marks.filter((m) => m.kind === 'fail');
  const part = (label: string, list: typeof sync) =>
    list.length
      ? `<span>${label}: ${list.map((m) => `<span class="m">${esc(m.label)}</span> t${m.tick}`).join(', ')}</span>`
      : '';
  return `<p class="keys">${part('Sync points', sync)}${part('Broke', fail)}</p>`;
}

/** The whole Day small, with the shown window drawn on it. */
export function minimap(c: Clock, from: number, to: number): string {
  const span = Math.max(1, c.max - c.min);
  const p = (t: number) => (((t - c.min) / span) * 100).toFixed(2);
  const rows = c.lanes
    .map(
      (l) =>
        `<div>${l.segments
          .filter((s) => s.kind !== 'wait')
          .map(
            (s) =>
              `<i class="${s.kind}" style="left:${p(s.from)}%;width:${Math.max(0.3, ((s.to - s.from) / span) * 100).toFixed(2)}%"></i>`,
          )
          .join('')}</div>`,
    )
    .join('');
  return `<div class="lane" style="border:0"><div class="who small muted">whole Day, t${c.min} to t${c.max}</div><div class="mini" dir="ltr">${rows}<span class="win" style="left:${p(from)}%;width:${(((to - from) / span) * 100).toFixed(2)}%" aria-label="${esc(`shown: t${from} to t${to}`)}"></span></div></div>`;
}
