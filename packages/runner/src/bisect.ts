import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { CORE_VERSION, loadProject } from '@shakedown-dev/core';
import type { BisectRecord } from '@shakedown-dev/report';
import { PRODUCT } from '@shakedown-dev/spec';
import { type RunnerOptions, runScripts } from './run.js';

const exec = promisify(execFile);

/**
 * The app's state as git sees it: HEAD, plus the content of every changed and untracked file.
 * Undefined outside git: then nothing is cached, because the app can't be identified.
 */
export async function appFingerprint(repoRoot: string): Promise<string | undefined> {
  const git = (...args: string[]) =>
    exec('git', args, { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 }).then((r) => r.stdout);
  try {
    const head = (await git('rev-parse', 'HEAD')).trim();
    const diff = await git('diff', 'HEAD', '--binary');
    const untracked = (await git('ls-files', '-o', '--exclude-standard', '-z'))
      .split('\0')
      .filter((f) => f && !f.startsWith(PRODUCT.stateDir));
    const h = createHash('sha256').update(head).update('\0').update(diff);
    for (const f of untracked.sort()) {
      h.update(`\0${f}\0`);
      h.update(await readFile(join(repoRoot, f)).catch(() => Buffer.alloc(0)));
    }
    return h.digest('hex');
  } catch {
    return undefined;
  }
}

export interface BisectOptions extends Omit<RunnerOptions, 'scripts' | 'bisect'> {
  /** The multi-user Day to replay. */
  day: string;
  /** Invariants to watch. Default: every invariant. */
  invariants?: string[];
  /** Folder for cached results. Default: `<state dir>/bisect` next to the spec folder. */
  cacheDir?: string;
  /** Ignore a cached result and replay. */
  fresh?: boolean;
}

export interface BisectOutcome {
  day: string;
  records: BisectRecord[];
  cached: boolean;
  /** The Run folder of the replay (absent when the result came from the cache). */
  runDir?: string;
  key?: string;
}

/**
 * Finds the first step after which each invariant is broken (D56): replays the Day's world on
 * the shift clock (scheduled, so the replay is exact) with a read-only probe after every tick.
 * Results are cached by everything that decides them: the spec files involved, the app's
 * git state, the tool version and the invariants watched.
 */
export async function bisectInvariants(options: BisectOptions): Promise<BisectOutcome> {
  const projectDir = resolve(options.projectDir);
  const project = await loadProject(projectDir);
  const day = project.days.get(options.day);
  if (!day) throw new Error(`No Day "${options.day}".`);
  if (day.roles.length < 2)
    throw new Error(`Day "${options.day}" has one Role: bisect works on multi-user Days.`);
  const repoRoot = dirname(projectDir);
  const app = await appFingerprint(repoRoot);
  const watch = (options.invariants ?? [...project.invariants.keys()]).slice().sort();
  let key: string | undefined;
  const cacheDir = options.cacheDir ?? join(repoRoot, PRODUCT.stateDir, 'bisect');
  if (app) {
    const h = createHash('sha256');
    h.update(`${CORE_VERSION}\0${app}\0${options.day}\0${watch.join(',')}\0`);
    // Spec files live in the repo, so the app fingerprint covers them when they're tracked;
    // hash them anyway so an ignored spec folder still keys the cache.
    const files = [
      project.configFile,
      project.dayFiles.get(options.day),
      ...[...project.scripts.values()]
        .filter((x) => x.script.day === options.day)
        .map((x) => x.file),
      ...watch.map((id) => project.invariantFiles.get(id)),
    ].filter((f): f is string => Boolean(f));
    for (const f of files.sort()) h.update(await readFile(f).catch(() => ''));
    key = h.digest('hex').slice(0, 24);
    if (!options.fresh) {
      const hit = await readFile(join(cacheDir, `${key}.json`), 'utf8').catch(() => undefined);
      if (hit)
        return { day: options.day, records: JSON.parse(hit) as BisectRecord[], cached: true, key };
    }
  }
  const { bisect: _b, ...rest } = options as BisectOptions & { bisect?: unknown };
  const { result, runDir } = await runScripts({
    ...rest,
    projectDir,
    scripts: [options.day],
    bisect: { invariants: watch },
  });
  const records = result.bisect ?? [];
  if (key) {
    await mkdir(cacheDir, { recursive: true });
    await writeFile(join(cacheDir, `${key}.json`), `${JSON.stringify(records, null, 2)}\n`);
  }
  return { day: options.day, records, cached: false, runDir, ...(key ? { key } : {}) };
}
