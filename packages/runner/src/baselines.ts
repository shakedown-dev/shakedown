import { execFile } from 'node:child_process';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { AppProcess, loadProject } from '@shakedown-dev/core';
import type { Driver, WebLaunch } from '@shakedown-dev/drivers';
import { PRODUCT } from '@shakedown-dev/spec';
import { RunSetupError } from './errors.js';
import { runScripts } from './run.js';

const run = promisify(execFile);

/** Written next to the baselines: which commit they come from and which Scripts have one. */
export interface BaselineManifest {
  commit: string;
  ref: string;
  builtAt: string;
  scripts: { id: string; status: 'passed' | 'failed' | 'stopped'; baseline: boolean }[];
}

export interface RebuildOptions {
  /** A folder inside the app's git repository (usually the spec folder of the current checkout). */
  specDir: string;
  /** The commit (or ref) whose app and Scripts the baselines come from, e.g. origin/main. */
  from: string;
  /** Where baselines go. Default: `<repo>/.<slug>/baselines`. Replaced as a whole. */
  baselinesDir?: string;
  /**
   * Runs in the checked-out commit before the app starts, e.g. `npm ci`. A shell command from
   * the person running the rebuild, never from a spec file.
   */
  prepare?: string | ((worktree: string) => Promise<void>);
  launch?: WebLaunch;
  driver?: Driver;
  verificationCacheFile?: string;
  /** Progress lines. */
  log?: (line: string) => void;
}

async function git(cwd: string, args: string[]): Promise<string> {
  return (await run('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 })).stdout.trim();
}

/**
 * Rebuilds healing baselines (D43, D48) from another commit: checks it out in a temporary git
 * worktree, starts that commit's app with `app.start`, runs every Script that isn't rejected
 * (draft mode, no AI) and keeps the trees of the Shifts that passed. In CI the Phase 5 Action
 * caches the result from the base branch's last green run; this is the same logic by hand.
 */
export async function rebuildBaselines(options: RebuildOptions): Promise<{
  manifest: BaselineManifest;
  dir: string;
}> {
  const log = options.log ?? (() => {});
  const top = await git(options.specDir, ['rev-parse', '--show-toplevel']);
  const specRel = relative(top, options.specDir).split(sep).join('/');
  let commit: string;
  try {
    commit = await git(top, ['rev-parse', '--verify', `${options.from}^{commit}`]);
  } catch {
    throw new RunSetupError('baselines', `Unknown commit or ref "${options.from}".`);
  }
  const target = options.baselinesDir ?? join(top, PRODUCT.stateDir, 'baselines');
  const work = await mkdtemp(join(tmpdir(), `${PRODUCT.slug}-baselines-`));
  const tree = join(work, 'tree');
  log(`Checking out ${options.from} (${commit.slice(0, 12)}) in a temporary worktree.`);
  await git(top, ['worktree', 'add', '--detach', '--force', tree, commit]);
  const app = new AppProcess();
  try {
    if (typeof options.prepare === 'function') await options.prepare(tree);
    else if (options.prepare) {
      log(`Preparing: ${options.prepare}`);
      await run(options.prepare, { cwd: tree, shell: true, maxBuffer: 64 * 1024 * 1024 }).catch(
        (e: Error & { stderr?: string }) => {
          throw new RunSetupError(
            'baselines',
            `--prepare failed: ${(e.stderr || e.message).split('\n').slice(-5).join('\n')}`,
          );
        },
      );
    }
    const projectDir = join(tree, specRel);
    const project = await loadProject(projectDir);
    if (!project.config)
      throw new RunSetupError(
        'baselines',
        `No ${PRODUCT.configFile} in ${specRel} at ${options.from}.`,
      );
    const { baseUrl } = project.config;
    if (await AppProcess.answers(baseUrl))
      throw new RunSetupError(
        'baselines',
        `Something already answers at ${baseUrl}. Stop it, so the app from ${options.from} can start there.`,
      );
    if (!project.config.app)
      throw new RunSetupError(
        'baselines',
        `${PRODUCT.configFile} at ${options.from} has no app.start, so its app can't be started.`,
      );
    log(`Starting the app from ${options.from}: ${project.config.app.start}`);
    await app.start(tree, project.config.app, baseUrl).catch((e: Error) => {
      throw new RunSetupError(
        'baselines',
        `${e.message}\n${app.status().output.slice(-10).join('\n')}`,
      );
    });
    const fresh = join(work, 'baselines');
    const scripts = [...project.scripts.values()]
      .filter((s) => s.script.status !== 'rejected')
      .map((s) => s.script.id)
      .sort();
    const { result } = await runScripts({
      projectDir,
      scripts,
      mode: 'draft',
      outDir: join(work, 'runs'),
      baselines: { dir: fresh, write: 'always' },
      screenshots: 'none',
      evidence: 'none',
      ...(options.launch ? { launch: options.launch } : {}),
      ...(options.driver ? { driver: options.driver } : {}),
      ...(options.verificationCacheFile
        ? { verificationCacheFile: options.verificationCacheFile }
        : {}),
    });
    await mkdir(fresh, { recursive: true });
    const manifest: BaselineManifest = {
      commit,
      ref: options.from,
      builtAt: new Date().toISOString(),
      scripts: result.shifts.map((s) => ({
        id: s.script,
        status: s.status,
        baseline: s.status === 'passed',
      })),
    };
    await writeFile(join(fresh, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    await rm(target, { recursive: true, force: true });
    await mkdir(join(target, '..'), { recursive: true });
    await rename(fresh, target).catch(async () => {
      // Across devices (temp on another drive): copy instead.
      const { cp } = await import('node:fs/promises');
      await cp(fresh, target, { recursive: true });
    });
    return { manifest, dir: target };
  } finally {
    await app.stop();
    // A prepare command may link folders from elsewhere into the worktree (node_modules as a
    // symlink or junction). Unlink those first: a recursive delete would follow them and empty
    // the folder they point at.
    await unlinkLinks(tree).catch(() => {});
    await git(top, ['worktree', 'remove', '--force', tree]).catch(() => {});
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

/** Removes every symbolic link and junction under `dir`, without following any of them. */
export async function unlinkLinks(dir: string): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    const st = await lstat(p).catch(() => undefined);
    if (!st) continue;
    if (st.isSymbolicLink()) await unlink(p).catch(() => rm(p, { force: true }));
    else if (st.isDirectory()) await unlinkLinks(p);
  }
}

/** The manifest of the current baselines, if they were rebuilt from a commit. */
export async function readBaselineManifest(dir: string): Promise<BaselineManifest | undefined> {
  try {
    return JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as BaselineManifest;
  } catch {
    return undefined;
  }
}
