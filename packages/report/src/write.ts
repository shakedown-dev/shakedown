import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toJUnit } from './junit.js';
import type { RunResult } from './types.js';

export const RUN_JSON = 'run.json';
export const JUNIT_XML = 'junit.xml';

/** Writes run.json and junit.xml into the Run directory. */
export async function writeRunOutputs(runDir: string, run: RunResult): Promise<string[]> {
  await mkdir(runDir, { recursive: true });
  const json = join(runDir, RUN_JSON);
  const junit = join(runDir, JUNIT_XML);
  await writeFile(json, `${JSON.stringify(run, null, 2)}\n`);
  await writeFile(junit, toJUnit(run));
  return [json, junit];
}
