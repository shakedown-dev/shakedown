import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadProject } from '@shakedown-dev/core';
import { healingBrief } from '@shakedown-dev/healer';
import { readRun } from '@shakedown-dev/report';
import { PRODUCT } from '@shakedown-dev/spec';
import type { Io } from '../io.js';

/**
 * `heal --brief`: prints the healing brief for each Script that drifted in the latest Run (the
 * same text \`heal_script\` gives an agent), with no model and no key. CI puts it in the PR
 * comment so the brief can be pasted into any coding agent.
 */
export async function healBriefs(dir: string, io: Io): Promise<number> {
  const specDir = resolve(io.cwd, dir);
  const repoRoot = resolve(specDir, '..');
  const runs = join(repoRoot, PRODUCT.stateDir, 'runs');
  const ids = (await readdir(runs).catch(() => [] as string[])).sort().reverse();
  for (const id of ids) {
    const run = await readRun(join(runs, id)).catch(() => undefined);
    if (!run) continue;
    const drifted = [
      ...new Set(
        run.findings
          .filter((f) => f.kind === 'drift' && f.shift)
          .map((f) => run.shifts.find((s) => s.id === f.shift)?.script)
          .filter((s): s is string => Boolean(s)),
      ),
    ];
    if (!drifted.length) {
      io.out('Nothing to heal in the latest Run.');
      return 0;
    }
    const project = await loadProject(specDir);
    for (const script of drifted) {
      const brief = await healingBrief({
        project,
        run,
        runDir: join(runs, id),
        baselineRoot: join(repoRoot, PRODUCT.stateDir, 'baselines'),
        script,
      });
      io.out(`=== ${script}`);
      io.out(brief.ok ? brief.text : brief.reason);
    }
    return 0;
  }
  io.err('No Runs yet.');
  return 2;
}
