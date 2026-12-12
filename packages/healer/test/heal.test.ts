/**
 * Healing in the loop (Phase 3 exit check 5): a renamed data-testid in demo-marketplace makes a
 * Script fail as UI drift, the healing brief shows what changed, and a recorded agent patch
 * (only the target) fixes the Script, saved as a draft that needs approval.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createToolContext, loadProject, type ToolDefinition } from '@shakedown-dev/core';
import { runScripts } from '@shakedown-dev/runner';
import { PRODUCT, parseSpec, type Script } from '@shakedown-dev/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkPatch, HEALER_TOOLS, healingBrief } from '../src/index.js';
import { appCopy, type RunningApp, startCopy } from './modified-app.js';

let dir: string;
let app: RunningApp | undefined;
const spec = () => join(dir, PRODUCT.specDir);
const state = () => join(dir, PRODUCT.stateDir);
const baselines = () => join(state(), 'baselines');
const run = () =>
  runScripts({
    projectDir: spec(),
    scripts: ['admin-normal'],
    mode: 'draft',
    outDir: join(state(), 'runs'),
    baselines: { dir: baselines(), write: 'missing' },
  });

beforeAll(async () => {
  dir = await appCopy();
  app = await startCopy(dir);
  // A first passing Run keeps the baseline screens.
  const first = await run();
  expect(first.result.status).toBe('passed');
  await app.stop();
  // The developer renames the Suspend button's test id.
  const views = join(dir, 'src', 'views.ts');
  const text = await readFile(views, 'utf8');
  expect(text).toContain('data-testid="suspend-${');
  await writeFile(views, text.replace('data-testid="suspend-${', 'data-testid="suspend-btn-${'));
  app = await startCopy(dir);
}, 120_000);

afterAll(async () => {
  await app?.stop();
});

const tool = (name: string) =>
  HEALER_TOOLS.find((t) => t.name === name) as unknown as ToolDefinition<Record<string, unknown>>;

describe('a renamed data-testid', () => {
  it('fails as UI drift (not a check), with a healing brief that shows the rename', async () => {
    const { result, runDir } = await run();
    expect(result.status).toBe('failed');
    const step = result.shifts[0]?.steps.find((s) => s.status === 'failed');
    expect(step?.id).toBe('suspend-board');
    expect(step?.drift).toBe(true);
    expect(result.findings[0]?.kind).toBe('drift');
    expect(result.needsLook).toEqual([]);
    const brief = await healingBrief({
      project: await loadProject(spec()),
      run: result,
      runDir,
      baselineRoot: baselines(),
      script: 'admin-normal',
    });
    if (!brief.ok) throw new Error(brief.reason);
    expect(brief.text).toContain("can't find #suspend-BOARD-WALNUT");
    expect(brief.text).toContain('#suspend-btn-BOARD-WALNUT');
    expect(brief.text).toMatch(/- gone: .*#suspend-BOARD-WALNUT/);
    expect(brief.text).toContain('> {');
    expect(brief.text.length / 4).toBeLessThan(800);
  });

  it('a recorded agent patch changing only the target fixes the Script, as a draft', async () => {
    const ctx = createToolContext({ repoRoot: dir });
    const heal = await tool('heal_script').run({ script: 'admin-normal' }, ctx);
    expect(heal.isError).not.toBe(true);
    // What a coding agent submits after reading the brief: the same Script, one target changed.
    const original = await readFile(join(spec(), 'scripts', 'admin-normal.yaml'), 'utf8');
    const patched = original.replace(
      'testid: suspend-BOARD-WALNUT',
      'testid: suspend-btn-BOARD-WALNUT',
    );
    const r = await tool('submit_script_patch').run({ yaml: patched, runs: 2 }, ctx);
    expect(r.isError, r.text).not.toBe(true);
    expect(r.text).toContain('targets changed: suspend-board');
    expect(r.text).toContain('Replayed 2 times: passed, repeatable');
    expect(r.text).toContain(`${PRODUCT.bin} approve admin-normal`);
    const saved = parseSpec(
      await readFile(join(spec(), 'scripts', 'admin-normal.yaml'), 'utf8'),
      's.yaml',
    );
    if (!saved.ok || saved.document.kind !== 'Script') throw new Error('saved Script must parse');
    const s = saved.document.value as Script;
    expect(s.status).toBe('draft');
    expect(s.healed?.steps).toEqual(['suspend-board']);
    const after = await run();
    expect(after.result.status).toBe('passed');
    await ctx.close();
  });

  it('refuses a "patch" that changes what a step checks or types', async () => {
    const project = await loadProject(spec());
    const original = project.scripts.get('admin-normal')?.script as Script;
    const sneaky: Script = {
      ...original,
      steps: original.steps.map((s) =>
        s.action === 'expect' ? { ...s, text: 'active' } : s,
      ) as Script['steps'],
    };
    expect(checkPatch(original, sneaky).problems.join('\n')).toContain(
      'may only change its target',
    );
    const dropped: Script = { ...original, steps: original.steps.slice(0, -1) };
    expect(checkPatch(original, dropped).problems.join('\n')).toContain('is missing or moved');
  });
});
