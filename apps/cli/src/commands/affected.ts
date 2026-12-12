import { resolve } from 'node:path';
import { loadProject } from '@shakedown-dev/core';
import { affectedScripts } from '@shakedown-dev/select';
import { formatIssue, PRODUCT } from '@shakedown-dev/spec';
import type { Io } from '../io.js';

/**
 * `run --affected` (D41): which Scripts the current change can affect, explained. Returns the
 * Script ids to run, [] when nothing is affected, or undefined on a setup problem.
 */
export async function affectedRun(
  dir: string,
  base: string | undefined,
  io: Io,
): Promise<string[] | undefined> {
  const project = await loadProject(resolve(io.cwd, dir));
  if (project.issues.length) {
    for (const i of project.issues) io.err(formatIssue(i));
    io.err(`Fix these problems first (\`${PRODUCT.bin} validate ${dir}\`).`);
    return undefined;
  }
  try {
    const a = await affectedScripts({ project, ...(base ? { base } : {}) });
    io.out(a.explanation);
    io.out('');
    return a.scripts;
  } catch (e) {
    io.err(`Can't work out what changed: ${(e as Error).message.split('\n')[0]}`);
    io.err('run --affected needs a git repository (and the --base ref, if given).');
    return undefined;
  }
}
