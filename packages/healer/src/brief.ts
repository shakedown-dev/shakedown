import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LoadedProject } from '@shakedown-dev/core';
import type { UiNode } from '@shakedown-dev/drivers';
import { buildView, diffViews, queryView, renderView } from '@shakedown-dev/perception';
import type { RunResult } from '@shakedown-dev/report';
import { baselineDir, baselineFile } from '@shakedown-dev/runner';
import type { Brief, Script, ScriptStep } from '@shakedown-dev/spec';
import { stringify } from 'yaml';

export const HEAL_BRIEF: Brief = {
  id: 'heal',
  version: '1.0.0',
  title: 'Heal a Script after the UI changed',
  goal: "A Script step can no longer find its element because the app's screen changed (a renamed test id, a moved button), not because the app is wrong. Point the Script at the element's new identity, and nothing else.",
  inputs: [],
  steps: [
    'Call `heal_script` with the Script id (and the step, if you know it). It returns the broken step, the Script around it, and what changed on the screen since the Script last passed.',
    'Find the element the step meant in the "now" view: same role and accessible name, or a renamed test id. Use `screen_open` / `screen_query` if the brief is not enough.',
    'Write the whole Script again with only the `target` of the broken step changed (and of later steps that used the same old target). You may add a `waitFor` step for an element.',
    'Submit with `submit_script_patch`. It checks that nothing but targets changed, shows the diff and replays the Script. Then call `request_approval`: a healed Script is a draft until a human approves it.',
  ],
  rules: [
    'Never change expected values, expectations, fill values, actions or step order; never remove a step.',
    'If the element is really gone (the feature broke), do not heal: that is a Finding for the app.',
    'Targets: test id first, else role + accessible name. Never text alone.',
  ],
  tools: ['heal_script', 'screen_open', 'screen_query', 'submit_script_patch', 'request_approval'],
  output: {
    kind: 'Script',
    submitWith: 'submit_script_patch',
    example: `
id: member-busy
role: member
day: member-busy
steps:
  - { id: book, dayStep: book-last-seat, action: click, target: { testid: book-btn-12 } }
`,
  },
};

interface Snap {
  location: string;
  tree: UiNode;
}

const readSnap = async (path: string): Promise<Snap | undefined> =>
  readFile(path, 'utf8')
    .then((t) => JSON.parse(t) as Snap)
    .catch(() => undefined);

const describeTarget = (t: unknown) => {
  const x = t as Record<string, string> | undefined;
  if (!x) return '(no target)';
  return 'testid' in x ? `#${x.testid}` : `${x.role} "${x.name}"`;
};

function flow(step: ScriptStep): string {
  return stringify(step, { flow: true, lineWidth: 0 }).trim();
}

export interface HealInput {
  project: LoadedProject;
  run: RunResult;
  runDir: string;
  /** Root of the baseline trees (runner `baselines.dir`). */
  baselineRoot: string;
  script: string;
  /** The broken step. Default: the first step of the Script that drifted in this Run. */
  step?: string;
}

export type HealBrief =
  | { ok: true; text: string; script: Script; step: ScriptStep }
  | { ok: false; reason: string };

/** The healing brief for one broken step (D43): the step, its neighbours and the screen diff. */
export async function healingBrief(input: HealInput): Promise<HealBrief> {
  const entry = input.project.scripts.get(input.script);
  if (!entry) return { ok: false, reason: `No Script "${input.script}".` };
  const shift = input.run.shifts.find((s) => s.script === input.script);
  if (!shift) return { ok: false, reason: `Script "${input.script}" was not in the latest Run.` };
  const result = input.step
    ? shift.steps.find((s) => s.id === input.step)
    : shift.steps.find((s) => s.drift);
  if (!result)
    return {
      ok: false,
      reason: input.step
        ? `No step "${input.step}" in Script "${input.script}".`
        : `Nothing in Script "${input.script}" drifted in the latest Run: its failures (if any) are about the app, not the screen's structure.`,
    };
  if (!result.drift)
    return {
      ok: false,
      reason: `Step "${result.id}" failed on a check, not because its element is gone: that is a Finding, not a healing job.`,
    };
  const script = entry.script;
  const index = script.steps.findIndex((s) => s.id === result.id);
  const step = script.steps[index] as ScriptStep;
  const now = result.evidence.tree
    ? await readSnap(join(input.runDir, result.evidence.tree))
    : undefined;
  const before = await readSnap(
    join(baselineDir(input.baselineRoot, script.id), baselineFile(index, step.id)),
  );
  const target = (step as { target?: unknown }).target;
  const lines = [
    `# Heal Script ${script.id}, step "${step.id}"`,
    `The step can't find ${describeTarget(target)}: ${result.error ?? 'element not found'}`,
    '',
    'Script around it:',
    ...script.steps
      .slice(Math.max(0, index - 2), index + 3)
      .map((s) => `${s.id === step.id ? '>' : ' '} ${flow(s)}`),
  ];
  if (now) {
    const nowView = buildView(now.tree, now.location);
    if (before) {
      const was = buildView(before.tree, before.location);
      lines.push(
        '',
        'What changed on the screen since the Script last passed (+ new, ~ changed, - gone):',
      );
      lines.push(diffViews(was, nowView));
      const old = (step as { target?: Record<string, string> }).target;
      const oldNode =
        old && 'testid' in old
          ? [...was.byRef.values()].find((n) => n.testid === old.testid)
          : undefined;
      if (oldNode?.name) {
        const same = queryView(nowView, { text: oldNode.name, role: oldNode.role, limit: 5 });
        lines.push(
          '',
          `Elements now named like the old one (${oldNode.role} "${oldNode.name}"):`,
          same,
        );
      }
    } else {
      lines.push('', 'No baseline from a passing run yet. The screen now (interactive view):');
      lines.push(renderView(nowView));
    }
  } else {
    lines.push('', 'No screen tree was kept for this step; use screen_open and screen_query.');
  }
  lines.push(
    '',
    'Change only targets (see the rules), then submit the whole Script with submit_script_patch.',
  );
  return { ok: true, text: lines.join('\n'), script, step };
}
