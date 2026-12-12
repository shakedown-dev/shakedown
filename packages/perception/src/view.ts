import type { UiNode } from '@shakedown-dev/drivers';
import type { Target } from '@shakedown-dev/spec';

/**
 * The perception ladder, cheapest first:
 *   1. compact interactive tree with short refs   (renderView 'interactive')
 *   2. diff since the last view                    (diffViews)
 *   3. targeted query                              (queryView)
 *   4. cropped, downscaled image of one element    (Perceiver.crop)
 *   5. full screenshot                             (Perceiver.screenshot)
 * Everything here is driver-neutral: it reads UiNode trees, whatever surface produced them.
 */

/** Estimated tokens for budgets and size reports: characters / 4, rounded up. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

const CONTAINERS = new Set([
  'navigation',
  'main',
  'form',
  'dialog',
  'alertdialog',
  'banner',
  'contentinfo',
  'complementary',
  'table',
  'tabpanel',
  'menu',
]);
const ALWAYS = new Set(['heading', 'alert', 'status']);

export interface ViewLine {
  ref: string;
  /** Identity across views (refs shift when the page changes): role, name, test id, nth. */
  key: string;
  depth: number;
  node: UiNode;
  /** Shown in interactive mode (not only in full mode). */
  interactive: boolean;
}

export interface View {
  location: string;
  /** Origin of the first view in a session; locations on it are shown as paths. */
  origin?: string;
  title: string;
  lines: ViewLine[];
  byRef: Map<string, UiNode>;
}

function q(s: string): string {
  return JSON.stringify(s);
}

const MAX_OPTIONS = 8;
const OPTION_CHARS = 32;

export function describeNode(node: UiNode): string {
  const parts = [node.role];
  if (node.name) parts.push(q(node.name));
  if (node.testid) parts.push(`#${node.testid}`);
  if (node.value !== undefined) parts.push(`= ${q(node.value)}`);
  if (node.states?.length) parts.push(`(${node.states.join(', ')})`);
  // Choices are shown inline on their list, not as lines of their own.
  const options = (node.children ?? []).filter((c) => c.role === 'option');
  if (options.length) {
    const shown = options
      .slice(0, MAX_OPTIONS)
      // Value first: Scripts select by value, which doesn't change with the language.
      .map((o) => `${o.value ? `${o.value}=` : ''}${q((o.name ?? '').slice(0, OPTION_CHARS))}`)
      .join(' | ');
    parts.push(
      `options: ${shown}${options.length > MAX_OPTIONS ? ` | +${options.length - MAX_OPTIONS} more` : ''}`,
    );
  }
  return parts.join(' ');
}

/** Path and query for same-site locations; the full location otherwise. */
export function shortLocation(location: string, origin?: string): string {
  try {
    const u = new URL(location);
    return origin === undefined || u.origin === origin ? `${u.pathname}${u.search}` : location;
  } catch {
    return location;
  }
}

/** Flattens a tree into lines; containers indent their children. */
export function buildView(root: UiNode, location: string, origin?: string): View {
  const lines: ViewLine[] = [];
  const byRef = new Map<string, UiNode>();
  const seen = new Map<string, number>();
  const walk = (node: UiNode, depth: number) => {
    for (const child of node.children ?? []) {
      byRef.set(child.ref, child);
      const base = `${child.role}|${child.name ?? ''}|${child.testid ?? ''}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      const container = CONTAINERS.has(child.role);
      const interactive =
        Boolean(child.interactive) || Boolean(child.testid) || ALWAYS.has(child.role) || container;
      lines.push({ ref: child.ref, key: `${base}|${n}`, depth, node: child, interactive });
      if (child.role !== 'combobox' && child.role !== 'listbox')
        walk(child, container ? depth + 1 : depth);
    }
  };
  byRef.set(root.ref, root);
  walk(root, 0);
  let o = origin;
  if (o === undefined) {
    try {
      o = new URL(location).origin;
    } catch {
      o = undefined;
    }
  }
  return { location, ...(o ? { origin: o } : {}), title: root.name ?? '', lines, byRef };
}

function lineText(line: ViewLine): string {
  const text = line.node.role === 'text' ? q(line.node.name ?? '') : describeNode(line.node);
  return `${'  '.repeat(line.depth)}${line.node.role === 'text' ? '' : `${line.ref} `}${text}`;
}

/** Drops containers that ended up with nothing shown under them. */
function prune(lines: ViewLine[]): ViewLine[] {
  const out: ViewLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as ViewLine;
    if (CONTAINERS.has(line.node.role) && !line.node.testid) {
      const next = lines[i + 1];
      if (!next || next.depth <= line.depth) continue;
    }
    out.push(line);
  }
  return out;
}

export type RenderMode = 'interactive' | 'full';

/** Rung 1: the compact view. `interactive` keeps what a user can act on, ids, headings. */
export function renderView(view: View, mode: RenderMode = 'interactive'): string {
  const chosen = mode === 'full' ? view.lines : prune(view.lines.filter((l) => l.interactive));
  return [
    `location: ${shortLocation(view.location, view.origin)}`,
    `title: ${q(view.title)}`,
    ...chosen.map(lineText),
  ].join('\n');
}

/**
 * Rung 2: what changed since `prev`, by identity rather than ref. Falls back to the full
 * interactive view when the diff would not be smaller (e.g. a new page).
 */
export function diffViews(prev: View, next: View, mode: RenderMode = 'interactive'): string {
  const pick = (v: View) => (mode === 'full' ? v.lines : v.lines.filter((l) => l.interactive));
  const before = new Map(pick(prev).map((l) => [l.key, l]));
  const after = new Map(pick(next).map((l) => [l.key, l]));
  const out: string[] = [];
  if (prev.location !== next.location)
    out.push(
      `location: ${shortLocation(prev.location, prev.origin)} -> ${shortLocation(next.location, prev.origin)}`,
    );
  if (prev.title !== next.title) out.push(`title: ${q(prev.title)} -> ${q(next.title)}`);
  for (const [key, line] of after) {
    const old = before.get(key);
    if (!old) out.push(`+ ${lineText({ ...line, depth: 0 })}`);
    else if (describeNode(old.node) !== describeNode(line.node)) {
      out.push(`~ ${lineText({ ...line, depth: 0 })}  (was ${describeNode(old.node)})`);
    }
  }
  // Removed elements: one short line, since their refs are gone anyway.
  const removed = [...before].filter(([key]) => !after.has(key)).map(([, l]) => l.node);
  if (removed.length) {
    const names = removed
      .slice(0, 12)
      .map((n) => (n.testid ? `#${n.testid}` : `${n.role}${n.name ? ` ${q(n.name)}` : ''}`));
    out.push(
      `- gone: ${names.join(', ')}${removed.length > 12 ? `, +${removed.length - 12} more` : ''}`,
    );
  }
  if (out.length === 0) return 'no changes';
  const diff = out.join('\n');
  const full = renderView(next, mode);
  return diff.length < full.length ? diff : `(page changed; full view)\n${full}`;
}

export interface ViewQuery {
  /** Case-insensitive substring of the name, value or text. */
  text?: string;
  role?: string;
  testid?: string;
  limit?: number;
}

/** Rung 3: only the lines that match, including plain text the interactive view leaves out. */
export function queryView(view: View, query: ViewQuery): string {
  const needle = query.text?.toLowerCase();
  const hits = view.lines.filter((l) => {
    const n = l.node;
    if (query.role && n.role !== query.role) return false;
    if (query.testid && n.testid !== query.testid) return false;
    if (needle) {
      const hay = `${n.name ?? ''} ${n.value ?? ''} ${n.testid ?? ''}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
  const limit = query.limit ?? 20;
  const shown = hits
    .slice(0, limit)
    .map((l) =>
      l.node.role === 'text'
        ? `${l.ref} text ${q(l.node.name ?? '')}`
        : `${l.ref} ${describeNode(l.node)}`,
    );
  if (hits.length > limit) shown.push(`... ${hits.length - limit} more`);
  return shown.length ? shown.join('\n') : 'no match';
}

/**
 * The stable Script target for a ref: data-testid first, then role + accessible name when that
 * pair is unique on the screen. Undefined when the element has neither: the Script must not
 * point at it by position or text alone.
 */
export function targetFor(view: View, ref: string): Target | undefined {
  const node = view.byRef.get(ref);
  if (!node) return undefined;
  if (node.testid) return { testid: node.testid };
  if (!node.name || node.role === 'text' || node.role === 'generic') return undefined;
  const same = view.lines.filter((l) => l.node.role === node.role && l.node.name === node.name);
  return same.length === 1 ? { role: node.role, name: node.name } : undefined;
}
