import type {
  DriverSession,
  ElementTarget,
  HumanContext,
  HumanEvent,
  UiNode,
} from '@shakedown-dev/drivers';
import { buildView, diffViews, renderView, type View } from '@shakedown-dev/perception';
import type {
  ObservedValue,
  Recording,
  RecordingCheck,
  RecordingContext,
  RecordingStep,
} from '@shakedown-dev/spec';

export interface RecordOptions {
  /** An open session on a driver with `humanCapture` (headed, for a person). */
  session: DriverSession;
  id: string;
  role: string;
  /** The app's base URL; locations are stored as paths on it. */
  baseUrl: string;
  /** Where the person starts, relative to the base URL. Default "/". */
  startPath?: string;
  title?: string;
  recordedBy?: string;
  /** The surface the session is on. Default web. */
  driver?: Recording['driver'];
  /** Known secrets (test account passwords and the like), never stored even in plain fields. */
  secrets?: ReadonlySet<string>;
  /**
   * The Project's `data` (seeded test accounts and the like). A typed value equal to one of its
   * strings is stored as the `${data.*}` reference, so a replay uses the seeded value.
   */
  data?: Record<string, unknown>;
  /** Progress lines for a terminal. */
  log?: (line: string) => void;
}

export interface RecordingHandle {
  /** Resolves when the person presses Stop, closes the window, or `stop()` is called. */
  done: Promise<Recording>;
  stop(): void;
}

const MAX_SCREEN = 600;
const MAX_OBSERVED_PER_STEP = 8;
const REDACTED = '[redacted]';

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'step'
  );
}

function pathOf(location: string, baseUrl: string): string {
  try {
    const u = new URL(location);
    const base = new URL(baseUrl);
    if (u.origin !== base.origin) return location;
    return `${u.pathname}${u.search}` || '/';
  } catch {
    return location;
  }
}

/** "users.cashier.username" -> value, for every string in the Project's data. */
function flatten(data: unknown, prefix = '', out = new Map<string, string>()): Map<string, string> {
  if (typeof data === 'string') {
    if (data.length >= 3 && !out.has(data)) out.set(data, prefix);
  } else if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const [k, v] of Object.entries(data)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  }
  return out;
}

function cleanContext(c: HumanContext | undefined): RecordingContext | undefined {
  if (!c) return undefined;
  const out: RecordingContext = {};
  for (const k of ['role', 'name', 'label', 'landmark', 'heading'] as const)
    if (c[k]) out[k] = c[k];
  return Object.keys(out).length ? out : undefined;
}

function label(target: ElementTarget | undefined, c: RecordingContext | undefined): string {
  if (c?.label) return c.label;
  if (c?.name) return c.name;
  if (target && 'testid' in target) return target.testid;
  return target?.name ?? c?.role ?? 'element';
}

/**
 * The `${data.*}` placeholder stored instead of a secret value. A password field becomes the
 * Role's seeded test account password (the same key `set_test_account` writes).
 */
export function secretPlaceholder(
  role: string,
  target: ElementTarget | undefined,
  c?: RecordingContext,
): string {
  const hint = `${c?.label ?? ''} ${c?.name ?? ''} ${target && 'testid' in target ? target.testid : ''}`;
  if (/pass/i.test(hint)) return `\${data.users.${role}.password}`;
  return `\${data.secrets.${slug(label(target, c)).replace(/-/g, '_')}}`;
}

/** Focus moves with every action; it is noise in a recording's screen diffs. */
function unfocused(n: UiNode): UiNode {
  const states = n.states?.filter((s) => s !== 'focused');
  const { states: _drop, children, ...rest } = n;
  return {
    ...rest,
    ...(states?.length ? { states } : {}),
    ...(children ? { children: children.map(unfocused) } : {}),
  };
}

/** Values with a test id that changed between two screens: stored as observed only. */
function observedBetween(
  prev: View | undefined,
  next: View,
  after: string,
  secrets: ReadonlySet<string>,
): ObservedValue[] {
  const before = new Map<string, string>();
  // A field shows its value; anything else shows its text. A field's label is not a value.
  const shown = (n: UiNode) => (n.interactive ? (n.value ?? '') : (n.value ?? n.name ?? ''));
  if (prev) for (const l of prev.lines) if (l.node.testid) before.set(l.node.testid, shown(l.node));
  const out: ObservedValue[] = [];
  const seen = new Set<string>();
  for (const l of next.lines) {
    const n = l.node;
    if (!n.testid || seen.has(n.testid)) continue;
    seen.add(n.testid);
    const v = shown(n);
    if (
      n.role === 'button' ||
      n.role === 'link' ||
      !v ||
      v === '••••' ||
      before.get(n.testid) === v
    )
      continue;
    if ([...secrets].some((s) => s && v.includes(s))) continue;
    out.push({ after, target: { testid: n.testid }, value: v });
    if (out.length >= MAX_OBSERVED_PER_STEP) break;
  }
  return out;
}

/**
 * Records one Role's real use of the app (S11, D49). Starts at `startPath`, then turns what the
 * person does into steps: typed actions on stable targets, the accessibility info around each
 * target, and the screen diff after each step (perception). Values the person marks with
 * "Check this" become checks; values the screen merely showed are kept as observed only.
 */
export async function startRecording(o: RecordOptions): Promise<RecordingHandle> {
  const { session } = o;
  if (!session.captureHuman) throw new Error('This driver cannot watch a person use the app.');
  const secrets = o.secrets ?? new Set<string>();
  const log = o.log ?? (() => {});
  const steps: RecordingStep[] = [];
  const checks: RecordingCheck[] = [];
  const observed: ObservedValue[] = [];
  const ids = new Set<string>();
  const uniqueId = (base: string) => {
    let id = base;
    for (let i = 2; ids.has(id); i++) id = `${base}-${i}`;
    ids.add(id);
    return id;
  };
  let origin: string | undefined;
  let lastPath = '';
  let actedSinceOpen = false;
  /** The step whose effect is not attributed yet, and the screen right before it. */
  let open: { step: RecordingStep; before: View | undefined } | undefined;
  let finish: (() => void) | undefined;
  const stopped = new Promise<void>((r) => {
    finish = r;
  });
  let queue = Promise.resolve();
  const known = flatten(o.data ?? {});
  const scrub = (t: string) =>
    [...secrets].reduce((x, k) => (k ? x.split(k).join(REDACTED) : x), t);

  const viewOf = (tree: UiNode | undefined, location: string): View | undefined => {
    if (!tree) return undefined;
    const v = buildView(unfocused(tree), location, origin);
    origin ??= v.origin ?? new URL(location).origin;
    return v;
  };
  const look = async (): Promise<View | undefined> => {
    try {
      return viewOf(await session.tree(), session.location());
    } catch {
      return undefined; // the page is navigating
    }
  };

  /**
   * Closes the open step with the screen as it is now (the screen right before the next event):
   * its diff, where the app ended up, and values that appeared (observed only).
   */
  const settle = (after: View | undefined, location: string) => {
    if (!open) return;
    const { step, before } = open;
    open = undefined;
    step.at = pathOf(location, o.baseUrl);
    if (!after) return;
    const diff = before ? diffViews(before, after) : renderView(after);
    if (diff !== 'no changes') {
      const clean = scrub(diff);
      step.screen = clean.length > MAX_SCREEN ? `${clean.slice(0, MAX_SCREEN - 1)}…` : clean;
    }
    observed.push(...observedBetween(before, after, step.id, secrets));
  };

  const handle = async (e: HumanEvent) => {
    const now = e.kind === 'open' ? undefined : viewOf(e.before, e.location);
    if (e.kind === 'stop') {
      settle(now ?? (await look()), e.location);
      finish?.();
      return;
    }
    if (e.kind === 'open') {
      const path = pathOf(e.location, o.baseUrl);
      if (e.location === 'about:blank' || path === lastPath) return;
      // A navigation no action explains: the person typed an address or followed a bookmark.
      if (!actedSinceOpen && steps.length > 0) {
        settle(undefined, e.location);
        const step: RecordingStep = {
          id: uniqueId(`open-${slug(path)}`),
          action: 'goto',
          url: path,
        };
        steps.push(step);
        open = { step, before: undefined };
        log(`  + goto ${path}`);
      }
      actedSinceOpen = false;
      lastPath = path;
      return;
    }
    const context = cleanContext(e.context);
    if (e.kind === 'check') {
      if (!e.target) {
        log(`  ! can't check "${label(undefined, context)}": it has no test id or unique name`);
        return;
      }
      const value = e.value !== undefined ? scrub(e.value) : undefined;
      checks.push({
        // Named after the element's test id when it has one: its text is the value itself.
        id: uniqueId(
          `check-${slug('testid' in e.target ? e.target.testid : label(e.target, context))}`,
        ),
        after: steps.at(-1)?.id ?? 'start',
        target: e.target,
        property: e.property,
        ...(value !== undefined && e.property !== 'visible' ? { value } : {}),
        ...(context ? { context } : {}),
      });
      log(
        `  ✓ check ${label(e.target, context)}${value !== undefined ? ` = "${value}"` : ' is visible'}`,
      );
      return;
    }
    // The screen right before this action is the result of the previous one.
    settle(now, e.location);
    actedSinceOpen = true;
    const what = label(e.target, context);
    const step: RecordingStep = {
      id: uniqueId(`${e.kind}-${slug(what)}`),
      action: e.kind,
      ...(e.target ? { target: e.target } : {}),
      ...(context ? { context } : {}),
    };
    if (e.kind === 'fill' || e.kind === 'select') {
      const isSecret = e.value !== undefined && [...secrets].some((k) => k && e.value === k);
      const ref = e.value !== undefined ? known.get(e.value) : undefined;
      if (e.secret || isSecret) {
        step.secret = true;
        step.value = ref ? `\${data.${ref}}` : secretPlaceholder(o.role, e.target, context);
      } else {
        step.value = ref ? `\${data.${ref}}` : scrub(e.value ?? '');
      }
    }
    steps.push(step);
    open = { step, before: now };
    log(
      `  + ${e.kind} ${what}${step.value !== undefined ? ` "${step.value}"` : ''}${e.target ? '' : '  (no stable target)'}`,
    );
  };

  await session.captureHuman({ title: `Recording: ${o.role}` }, (e) => {
    queue = queue.then(() => handle(e)).catch(() => {});
  });

  const startPath = o.startPath ?? '/';
  const first: RecordingStep = {
    id: uniqueId(`open-${slug(startPath)}`),
    action: 'goto',
    url: startPath,
  };
  steps.push(first);
  lastPath = startPath;
  const opened = await session.perform({
    kind: 'open',
    location: new URL(startPath, o.baseUrl).toString(),
  });
  if (!opened.ok) throw new Error(`Could not open ${startPath}: ${opened.error}`);
  // The goto's own effect is the first screen; later diffs start from it.
  open = { step: first, before: undefined };
  settle(await look(), session.location());
  lastPath = first.at ?? startPath;
  open = undefined;
  log(
    `Recording ${o.role} at ${first.at}. Use the app; press "Check this" to mark expected values, then Stop.`,
  );

  const done = stopped.then(async () => {
    await queue;
    if (open) settle(await look(), session.location());
    // A check marked before any action belongs to the first step.
    for (const c of checks) if (c.after === 'start') c.after = first.id;
    const recording: Recording = {
      kind: 'Recording',
      version: 1,
      id: o.id,
      role: o.role,
      ...(o.title ? { title: o.title } : {}),
      driver: o.driver ?? 'web',
      recordedAt: new Date().toISOString(),
      ...(o.recordedBy ? { recordedBy: o.recordedBy } : {}),
      steps,
      checks,
      observed,
    };
    return recording;
  });
  return { done, stop: () => finish?.() };
}
