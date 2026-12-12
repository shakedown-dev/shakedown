import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineTool, fail, loadProject, ok } from '@shakedown-dev/core';
import { type Brief, Id, PRODUCT } from '@shakedown-dev/spec';
import { stringify } from 'yaml';
import { z } from 'zod';
import { compactRecording, replayFiles } from './replay.js';

/** Recordings, compact, for teaching briefs: the given ids, or every recording of a Role. */
export async function recordingsText(
  specDir: string,
  options: { ids?: string[]; role?: string },
): Promise<{ text: string; missing: string[] }> {
  const project = await loadProject(specDir);
  const missing = (options.ids ?? []).filter((id) => !project.recordings.has(id));
  const picked = [...project.recordings.values()]
    .map((r) => r.recording)
    .filter((r) => (options.ids ? options.ids.includes(r.id) : r.role === options.role))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { text: picked.map((r) => compactRecording(r)).join('\n\n'), missing };
}

export const listRecordingsTool = defineTool({
  name: 'list_recordings',
  title: 'List recordings of real use',
  description:
    'Recordings a person made of using the app as one Role: id, Role, steps, marked checks. Read one with get_recording; they are the best example of how that Role really works.',
  phase: 'plan',
  readOnly: true,
  input: z.strictObject({ role: Id.optional() }),
  async run(input, ctx) {
    const project = await loadProject(ctx.specDir);
    const recs = [...project.recordings.values()]
      .map((r) => r.recording)
      .filter((r) => !input.role || r.role === input.role)
      .sort((a, b) => a.id.localeCompare(b.id));
    if (!recs.length)
      return ok(
        `No recordings${input.role ? ` for ${input.role}` : ''}. A person makes one with \`${PRODUCT.bin} record --role <role>\`.`,
      );
    return ok(
      recs
        .map(
          (r) =>
            `${r.id}: Role ${r.role}, ${r.steps.length} steps, ${r.checks.length} marked checks${r.title ? ` — ${r.title}` : ''}`,
        )
        .join('\n'),
    );
  },
});

export const getRecordingTool = defineTool({
  name: 'get_recording',
  title: 'Read a recording',
  description:
    'One recording, compact: each step with its stable target, the accessibility info around it and what changed on screen; marked checks (cite them as recording <id>#<check>); observed values (context only, never expectations).',
  phase: 'plan',
  readOnly: true,
  input: z.strictObject({
    id: Id,
    full: z.boolean().optional().describe('include full screen diffs (more tokens)'),
  }),
  async run(input, ctx) {
    const project = await loadProject(ctx.specDir);
    const entry = project.recordings.get(input.id);
    if (!entry)
      return fail(
        `No recording "${input.id}". Recordings: ${[...project.recordings.keys()].join(', ') || 'none'}`,
      );
    return ok(compactRecording(entry.recording, { full: input.full ?? false }));
  },
});

export const replayRecordingTool = defineTool({
  name: 'replay_recording',
  title: 'Turn a recording into a Day and Script',
  description:
    'Writes a one-Role Day and Script (drafts) that repeat the recording exactly, with its marked checks as cited expectations. No AI needed. Run them with run_scripts; a human approves.',
  phase: 'compile',
  input: z.strictObject({ id: Id, replace: z.boolean().optional() }),
  async run(input, ctx) {
    const project = await loadProject(ctx.specDir);
    const entry = project.recordings.get(input.id);
    if (!entry) return fail(`No recording "${input.id}".`);
    const { day, script, problems } = replayFiles(entry.recording);
    if (problems.length)
      return fail(`Can't replay it:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    const dayFile = join(ctx.specDir, 'days', `${input.id}.yaml`);
    const scriptFile = join(ctx.specDir, 'scripts', `${input.id}.yaml`);
    if (!input.replace && (existsSync(dayFile) || existsSync(scriptFile)))
      return fail(`A Day or Script "${input.id}" exists; pass replace: true to overwrite it.`);
    await mkdir(join(ctx.specDir, 'days'), { recursive: true });
    await mkdir(join(ctx.specDir, 'scripts'), { recursive: true });
    const header = `# Replayed from recording ${input.id}. status: draft until a human approves it.\n`;
    await writeFile(dayFile, header + stringify(day, { lineWidth: 0 }));
    await writeFile(scriptFile, header + stringify(script, { lineWidth: 0 }));
    const steps = (script.steps as unknown[]).length;
    return ok(
      `Saved Day and Script "${input.id}" (drafts, ${steps} steps). Run it: run_scripts { scripts: ["${input.id}"] }. Then request_approval.`,
    );
  },
});

/**
 * Extend (S11): one recording grows into a normal day, a busy day, edge cases and collisions
 * with other Roles. Submitted Days go through `submit_day` like any plan.
 */
export const EXTEND_BRIEF: Brief = {
  id: 'extend',
  version: '1.0.0',
  title: 'Extend a recording into Days',
  goal: 'A person recorded how one Role really uses the app. Grow that one flow into realistic Days: a normal day, a busy day, edge cases, and collisions with other Roles working at the same time.',
  inputs: [{ name: 'recordings', description: 'The recordings to extend, compact.' }],
  steps: [
    'Read the recording (given below, or `get_recording`). Its steps, targets and screens show the real flow; its CHECK lines are values the person confirmed.',
    'Call `plan_context` for its Role (and for every other Role you will involve) to see routes, tests and role-pack hints.',
    'Write a normal Day that follows the recorded flow, and a busy Day that repeats it with volume and boundaries (bigger quantities, the last item in stock, invalid input). Read the business rules in the code with `read_file` for expected values.',
    'Write collision Days: the same flow while another Role changes the shared state at the same time (a stock receipt during a sale, a price change during checkout, a removal during likes). Use the role-pack collisions. Put every Role in `roles`, and order who does what with `timeline` sync points.',
    'Cite expectations: a value the person marked is `source: { kind: recording, ref: <recording id>#<check id> }` and counts as confirmed; business rules cite `code`, `test`, `docs` or `rolepack`. Observed values are not expectations: never cite them.',
    'Submit each Day with `submit_day`, then call `next_task`.',
  ],
  rules: [
    'Never set status, approval or confirmation fields.',
    'Never turn an observed value into an expectation: the app may already be wrong.',
    'Every expected value cites a real source or is left unconfirmed.',
    'Keep Days short: 4 to 12 steps.',
  ],
  tools: ['get_recording', 'plan_context', 'get_role_pack', 'read_file', 'submit_day'],
  output: {
    kind: 'Day',
    submitWith: 'submit_day',
    example: `
id: member-busy-from-recording
title: A member books the last seat, as recorded, on a busy evening
variant: busy
roles: [member]
steps:
  - id: book-last-seat
    role: member
    description: Books the class with one seat left, as in the recording.
    routes: [POST /bookings]
    expectations:
      - id: seats-zero
        says: The class shows 0 seats left
        value: "0"
        source: { kind: recording, ref: "member-booking#check-seats-left" }
`,
  },
};

export const RECORDER_TOOLS = [listRecordingsTool, getRecordingTool, replayRecordingTool];
