import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { defineTool, fail, lineDiff, loadProject, ok, type ToolContext } from '@shakedown-dev/core';
import type { RunResult } from '@shakedown-dev/report';
import { RunSetupError, verifyRuns, warmDriver } from '@shakedown-dev/runner';
import { Id, PRODUCT, Script, stripReview } from '@shakedown-dev/spec';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { healingBrief } from './brief.js';
import { checkPatch } from './patch.js';

/** Baseline trees live in the state folder; Runs started by the agent keep them up to date. */
export const baselineRoot = (ctx: ToolContext) => join(ctx.stateDir, 'baselines');

async function latestRun(ctx: ToolContext): Promise<{ dir: string; run: RunResult } | undefined> {
  const base = join(ctx.stateDir, 'runs');
  const ids = (await readdir(base).catch(() => [] as string[])).sort().reverse();
  for (const id of ids) {
    try {
      const run = JSON.parse(await readFile(join(base, id, 'run.json'), 'utf8')) as RunResult;
      return { dir: join(base, id), run };
    } catch {
      // an unfinished Run folder: try the previous one
    }
  }
  return undefined;
}

export const healScriptTool = defineTool({
  name: 'heal_script',
  title: 'Healing brief for a broken Script',
  description:
    'When a Run reports that a step\'s element is gone (the UI changed, kind "drift"): returns the broken step, the Script around it and what changed on the screen since it last passed, so you can propose new targets.',
  phase: 'heal',
  readOnly: true,
  input: z.strictObject({ script: Id, step: Id.optional() }),
  async run(input, ctx) {
    const last = await latestRun(ctx);
    if (!last) return fail('No Runs yet: run the Script first (run_scripts or run_affected).');
    const project = await loadProject(ctx.specDir);
    const brief = await healingBrief({
      project,
      run: last.run,
      runDir: last.dir,
      baselineRoot: baselineRoot(ctx),
      script: input.script,
      ...(input.step ? { step: input.step } : {}),
    });
    return brief.ok ? ok(brief.text) : fail(brief.reason);
  },
});

export const submitScriptPatchTool = defineTool({
  name: 'submit_script_patch',
  title: 'Submit a healed Script',
  description:
    'Validates a healing patch (the whole Script YAML with only targets changed, or waitFor steps added), shows the diff, saves it as a draft that needs a human approval, and replays it.',
  phase: 'heal',
  input: z.strictObject({
    yaml: z.string().min(1),
    runs: z.number().int().min(1).max(5).default(2),
  }),
  async run(input, ctx) {
    let raw: Record<string, unknown>;
    try {
      raw = parse(input.yaml) as Record<string, unknown>;
    } catch (e) {
      return fail(`Not valid YAML: ${(e as Error).message.split('\n')[0]}`);
    }
    if (!raw || typeof raw !== 'object') return fail('Expected a Script mapping.');
    const project = await loadProject(ctx.specDir);
    const id = String(raw.id ?? '');
    const entry = project.scripts.get(id);
    if (!entry) return fail(`No Script "${id}" to heal. Submit new Scripts with submit_script.`);
    const original = entry.script;
    const { healed: _h, ...rest } = stripReview(raw);
    const parsed = Script.safeParse({ kind: 'Script', version: 1, ...rest, status: 'draft' });
    if (!parsed.success)
      return fail(
        `Fix these and submit again:\n${parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n')}`,
      );
    const { problems, changed } = checkPatch(original, parsed.data);
    if (problems.length)
      return fail(`Not a healing patch:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    const healed: Script = {
      ...parsed.data,
      healed: { at: new Date().toISOString(), steps: changed, previousStatus: original.status },
    };
    // Spec file paths are relative to the process working directory (spec loader).
    const file = resolve(entry.file);
    const before = await readFile(file, 'utf8');
    const text = `# Script, healed after a UI change. status: draft until a human approves it.\n${stringify(healed, { lineWidth: 0 })}`;
    await writeFile(file, text);
    const lines = [
      `Saved ${PRODUCT.specDir}/scripts/${id}.yaml as a draft (targets changed: ${changed.join(', ')}).`,
      'changes:',
      lineDiff(before, text),
    ];
    try {
      const v = await verifyRuns(
        {
          projectDir: ctx.specDir,
          scripts: [id],
          mode: 'draft',
          outDir: join(ctx.stateDir, 'runs'),
          verificationCacheFile: join(ctx.stateDir, 'verification.json'),
          baselines: { dir: baselineRoot(ctx), write: 'always' },
          driver: await warmDriver(ctx),
        },
        Math.max(input.runs, 2),
      );
      const shift = v.baseline.shifts[0];
      const drifted = shift?.steps.filter((s) => s.drift).map((s) => s.id) ?? [];
      lines.push(
        '',
        `Replayed ${Math.max(input.runs, 2)} times: ${shift?.status ?? 'not run'}${v.stable ? ', repeatable' : ', NOT repeatable'}.`,
      );
      if (drifted.length) lines.push(`Still can't find elements in: ${drifted.join(', ')}.`);
      const other = v.baseline.findings.filter((f) => f.kind !== 'drift');
      if (other.length)
        lines.push(
          `Findings after healing (about the app, keep them): ${other.map((f) => f.title).join('; ')}`,
        );
    } catch (e) {
      if (e instanceof RunSetupError) lines.push('', `Not replayed: ${e.message}`);
      else throw e;
    }
    lines.push(
      '',
      `It is a draft now${original.status === 'approved' ? ' (it was approved)' : ''}: draft runs use it; ci and signoff refuse it until a human approves it (${PRODUCT.bin} approve ${id}, or Studio). Call request_approval.`,
    );
    return ok(lines.join('\n'));
  },
});

export const HEALER_TOOLS = [healScriptTool, submitScriptPatchTool];
