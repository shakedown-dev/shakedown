import type { Recording, RecordingCheck, RecordingStep, Target } from '@shakedown-dev/spec';

/**
 * Replay (S11, D49): a recording turned straight into a one-Role Day and its Script, with no AI.
 * Every marked value becomes an expectation cited as `recording` (`<recording id>#<check id>`),
 * which counts as confirmed; observed values never become checks. Both files are drafts: a human
 * approves them, and the Script must pass `--verify 10` first.
 */
export interface ReplayFiles {
  day: Record<string, unknown>;
  script: Record<string, unknown>;
  /** Steps that can't be replayed (no stable target). Empty means the files are complete. */
  problems: string[];
}

function targetText(t: Target): string {
  return 'testid' in t ? `#${t.testid}` : `${t.role} "${t.name}"`;
}

function what(s: { target?: Target; context?: RecordingStep['context'] }): string {
  const c = s.context;
  if (c?.label) return `"${c.label}"`;
  if (c?.name) return `"${c.name}"${c.role ? ` (${c.role})` : ''}`;
  return s.target ? targetText(s.target) : 'an element';
}

function describeStep(s: RecordingStep): string {
  switch (s.action) {
    case 'goto':
      return `Open ${s.url}`;
    case 'click':
      return `Click ${what(s)}`;
    case 'fill':
      return s.secret ? `Enter the secret ${what(s)}` : `Fill ${what(s)} with "${s.value}"`;
    case 'select':
      return `Choose "${s.value}" in ${what(s)}`;
  }
}

function says(c: RecordingCheck): string {
  const name =
    c.context?.label ?? c.context?.name ?? ('testid' in c.target ? c.target.testid : c.target.name);
  if (c.property === 'visible') return `"${name}" is shown`;
  return `"${name}" ${c.property === 'value' ? 'holds' : 'shows'} "${c.value ?? ''}"`;
}

function routeOf(path: string | undefined): string | undefined {
  if (!path?.startsWith('/')) return undefined;
  return path.split('?')[0];
}

export function replayFiles(
  rec: Recording,
  options: { dayId?: string; scriptId?: string } = {},
): ReplayFiles {
  const dayId = options.dayId ?? rec.id;
  const scriptId = options.scriptId ?? rec.id;
  const problems: string[] = [];
  const dayStepIds = new Set(rec.steps.map((s) => s.id));
  const daySteps: Record<string, unknown>[] = [];
  const scriptSteps: Record<string, unknown>[] = [];
  const used = new Set(dayStepIds);
  const unique = (base: string) => {
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
    used.add(id);
    return id;
  };
  let previous = '';
  for (const s of rec.steps) {
    const checks = rec.checks.filter((c) => c.after === s.id);
    const route = routeOf(s.at ?? s.url);
    const routes = route && route !== previous ? [route] : [];
    if (route) previous = route;
    daySteps.push({
      id: s.id,
      role: rec.role,
      description: describeStep(s),
      ...(routes.length ? { routes } : {}),
      ...(checks.length
        ? {
            expectations: checks.map((c) => ({
              id: c.id,
              says: says(c),
              ...(c.value !== undefined && c.property !== 'visible' ? { value: c.value } : {}),
              source: { kind: 'recording', ref: `${rec.id}#${c.id}` },
            })),
          }
        : {}),
    });
    if (s.action === 'goto') {
      scriptSteps.push({ id: s.id, dayStep: s.id, action: 'goto', url: s.url });
    } else if (!s.target) {
      problems.push(
        `step "${s.id}" (${describeStep(s)}): the element has no data-testid and no unique role + name, so it can't be replayed. Add a data-testid to it and record again, or edit the Script.`,
      );
    } else {
      scriptSteps.push({
        id: s.id,
        dayStep: s.id,
        action: s.action,
        target: s.target,
        ...(s.value !== undefined ? { value: s.value } : {}),
      });
    }
    for (const c of checks) {
      const check =
        c.property === 'visible'
          ? { visible: true }
          : c.property === 'value'
            ? { value: c.value ?? '' }
            : { text: c.value ?? '' };
      scriptSteps.push({
        id: unique(`expect-${c.id.replace(/^check-/, '')}`),
        dayStep: s.id,
        action: 'expect',
        target: c.target,
        ...check,
        ...(c.property === 'visible' ? {} : { expectation: c.id }),
      });
    }
  }
  const title = rec.title ?? `${rec.role}: recorded flow`;
  const day = {
    kind: 'Day',
    version: 1,
    id: dayId,
    title,
    description: `Replayed from recording ${rec.id}. Expected values were marked by the person who recorded it.`,
    roles: [rec.role],
    variant: 'normal',
    steps: daySteps,
    status: 'draft',
  };
  const script = {
    kind: 'Script',
    version: 1,
    id: scriptId,
    role: rec.role,
    day: dayId,
    title,
    driver: rec.driver,
    steps: scriptSteps,
    status: 'draft',
  };
  return { day, script, problems };
}

/**
 * The compact form an agent reads (MCP `get_recording`): one line per step with its target and
 * the accessibility info around it, marked checks, and observed values. Screen diffs are cut to
 * one line each unless `full`.
 */
export function compactRecording(rec: Recording, options: { full?: boolean } = {}): string {
  const lines = [
    `recording ${rec.id}: Role ${rec.role}, ${rec.driver}, ${rec.steps.length} steps, ${rec.checks.length} marked checks, ${rec.observed.length} observed values${rec.title ? ` — ${rec.title}` : ''}`,
  ];
  for (const s of rec.steps) {
    const target = s.target ? targetText(s.target) : '(no stable target)';
    const c = s.context;
    const ctx = [
      c?.role && c.name ? `${c.role} "${c.name}"` : c?.role,
      c?.label && `label "${c.label}"`,
      c?.landmark && `in ${c.landmark}`,
    ]
      .filter(Boolean)
      .join(', ');
    const head =
      s.action === 'goto'
        ? `${s.id}: goto ${s.url}`
        : `${s.id}: ${s.action} ${target}${s.value !== undefined ? ` = ${JSON.stringify(s.value)}` : ''}${ctx ? `  [${ctx}]` : ''}`;
    lines.push(`${head}${s.at && s.at !== s.url ? `  -> ${s.at}` : ''}`);
    if (s.screen) {
      const screen = options.full ? s.screen : s.screen.split('\n').slice(0, 3).join(' | ');
      lines.push(
        `   screen: ${screen.length > 200 && !options.full ? `${screen.slice(0, 199)}…` : screen}`,
      );
    }
    for (const k of rec.checks.filter((x) => x.after === s.id))
      lines.push(
        `   CHECK ${k.id}: ${targetText(k.target)} ${k.property}${k.value !== undefined ? ` = ${JSON.stringify(k.value)}` : ''}  (cite as recording ${rec.id}#${k.id})`,
      );
    const seen = rec.observed.filter((o) => o.after === s.id);
    if (seen.length)
      lines.push(
        `   observed (not expectations): ${seen.map((o) => `${targetText(o.target)}=${JSON.stringify(o.value)}`).join(', ')}`,
      );
  }
  return lines.join('\n');
}
