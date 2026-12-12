import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Severity } from '@shakedown-dev/core';
import type { BisectRecord, RunResult } from './types.js';
import { RUN_JSON } from './write.js';

/**
 * Advisory files sit next to run.json and never change it (D55, D56): run.json is what the
 * engine decided; bisect and triage only explain it.
 */
export const BISECT_JSON = 'bisect.json';
export const TRIAGE_JSON = 'triage.json';

/**
 * A triage note on one Finding or "Needs a look" item. There is deliberately no pass/fail
 * field: triage explains, merges duplicates and may move severity by one level, nothing else.
 */
export interface TriageNote {
  /** The issue's ref in the agent report (F1, L2, ...). */
  ref: string;
  explanation: string;
  likelyCause?: string;
  /** -1, 0 or +1 levels on the rubric; +1 is more severe. */
  severityAdjustment: -1 | 0 | 1;
  /** The rule-based severity with the adjustment applied (advisory). */
  adjustedSeverity?: Severity;
  reason?: string;
  /** Another issue's ref this one repeats. */
  duplicateOf?: string;
}

export interface TriageFile {
  runId: string;
  /** Who wrote it: the user's agent over MCP, or built-in mode with an API key. */
  by: 'agent' | 'built-in';
  briefVersion: string;
  at: string;
  notes: TriageNote[];
}

/** run.json, with a bisect result merged in when one was saved for this Run. */
export async function readRun(runDir: string): Promise<RunResult> {
  const run = JSON.parse(await readFile(join(runDir, RUN_JSON), 'utf8')) as RunResult;
  const bisect = await readFile(join(runDir, BISECT_JSON), 'utf8')
    .then((t) => JSON.parse(t) as BisectRecord[])
    .catch(() => undefined);
  return bisect && !run.bisect ? { ...run, bisect } : run;
}

export async function writeBisect(runDir: string, records: BisectRecord[]): Promise<void> {
  await writeFile(join(runDir, BISECT_JSON), `${JSON.stringify(records, null, 2)}\n`);
}

export async function readTriage(runDir: string): Promise<TriageFile | undefined> {
  return readFile(join(runDir, TRIAGE_JSON), 'utf8')
    .then((t) => JSON.parse(t) as TriageFile)
    .catch(() => undefined);
}

export async function writeTriage(runDir: string, file: TriageFile): Promise<void> {
  await writeFile(join(runDir, TRIAGE_JSON), `${JSON.stringify(file, null, 2)}\n`);
}
