import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import {
  AppProcess,
  checkTarget,
  collectSecrets,
  gitUser,
  HostRateLimiter,
  loadProject,
  userAgent,
  VerificationCache,
} from '@shakedown-dev/core';
import { createDriver } from '@shakedown-dev/drivers';
import {
  RECORDINGS_DIR,
  recordingYaml,
  replayFiles,
  startRecording,
} from '@shakedown-dev/recorder';
import { RunSetupError, summarize, verifyRuns } from '@shakedown-dev/runner';
import { formatIssue, PRODUCT } from '@shakedown-dev/spec';
import { stringify } from 'yaml';
import type { Io } from '../io.js';

export interface RecordOptions {
  role: string;
  app?: string;
  id?: string;
  title?: string;
  dir: string;
  force: boolean;
}

/**
 * `record --role <role> [--app <url>]` (S11, D49): opens a browser for a person, who uses the app
 * as that Role. Same guardrails as a Run: the target check before the browser opens, the rate
 * limit and the user-agent on every request, and nothing typed into a secret field is kept.
 */
export async function recordCommand(o: RecordOptions, io: Io): Promise<number> {
  const specDir = resolve(io.cwd, o.dir);
  const project = await loadProject(specDir);
  if (project.issues.length || !project.config) {
    for (const i of project.issues) io.err(formatIssue(i));
    io.err(`Fix the ${PRODUCT.name} files first (\`${PRODUCT.bin} validate ${o.dir}\`).`);
    return 2;
  }
  const config = project.config;
  if (!project.roles.has(o.role)) {
    io.err(`Unknown Role "${o.role}". Known: ${[...project.roles.keys()].join(', ') || '(none)'}.`);
    return 2;
  }
  const start = new URL(o.app ?? config.baseUrl, config.baseUrl);
  const baseUrl = start.origin === new URL(config.baseUrl).origin ? config.baseUrl : start.origin;
  const cache = new VerificationCache({
    file: join(io.cwd, PRODUCT.stateDir, 'verification.json'),
  });
  await cache.load();
  const targetOptions = { targets: config.targets, cache };
  const target = await checkTarget(start.toString(), targetOptions);
  if (!target.allowed) {
    io.err(target.message);
    return 2;
  }
  if (!(await AppProcess.answers(start.toString()))) {
    io.err(`Nothing answers at ${start}. Start the app first.`);
    return 2;
  }
  const n = [...project.recordings.keys()].filter((k) => k.startsWith(`${o.role}-`)).length + 1;
  const id = o.id ?? `${o.role.replaceAll('_', '-')}-${n}`;
  const file = join(specDir, RECORDINGS_DIR, `${id}.yaml`);
  if (existsSync(file) && !o.force) {
    io.err(`${relative(io.cwd, file)} exists. Pick another --id, or pass --force to replace it.`);
    return 2;
  }
  let recordedBy: string | undefined;
  try {
    recordedBy = gitUser(io.cwd);
  } catch {
    recordedBy = undefined;
  }

  const limiter = new HostRateLimiter(config.rateLimit);
  const allowed = new Set([target.host]);
  const driver = await createDriver('web', { headless: false });
  try {
    const session = await driver.openSession({
      name: `record-${id}`,
      baseUrl,
      userAgent: userAgent(),
      timeoutMs: config.run.actionTimeoutMs,
      network: {
        checkNavigation: async (host) => {
          if (allowed.has(host)) return { allowed: true };
          const d = await checkTarget(`http://${host}/`, targetOptions);
          if (d.allowed) allowed.add(host);
          return d.allowed ? { allowed: true } : { allowed: false, message: d.message };
        },
        beforeRequest: (host) => limiter.acquire(host),
      },
      ...(config.run.clock?.fixedTime ? { fixedTime: config.run.clock.fixedTime } : {}),
    });
    const handle = await startRecording({
      session,
      id,
      role: o.role,
      baseUrl,
      startPath: `${start.pathname}${start.search}`,
      secrets: collectSecrets(config.data),
      data: config.data,
      ...(o.title ? { title: o.title } : {}),
      ...(recordedBy ? { recordedBy } : {}),
      log: (l) => io.out(l),
    });
    const onSigint = () => handle.stop();
    process.once('SIGINT', onSigint);
    const rec = await handle.done;
    process.off('SIGINT', onSigint);
    await mkdir(join(specDir, RECORDINGS_DIR), { recursive: true });
    await writeFile(file, recordingYaml(rec));
    io.out('');
    io.out(
      `Saved ${relative(io.cwd, file)}: ${rec.steps.length} steps, ${rec.checks.length} marked checks, ${rec.observed.length} observed values.`,
    );
    io.out(`Next: ${PRODUCT.bin} recording replay ${id}   (a Day and a Script, verified 10 times)`);
    io.out(`  or ask your coding agent to plan from it (get_recording ${id}).`);
    return 0;
  } finally {
    await driver.close();
  }
}

/**
 * `recording replay <id>` (S11): the recording as a one-Role Day and Script (drafts), then
 * `--verify 10` against the running app. Marked values are expectations cited as `recording`.
 */
export async function replayCommand(
  id: string,
  o: { dir: string; force: boolean; verify: number },
  io: Io,
): Promise<number> {
  const specDir = resolve(io.cwd, o.dir);
  const project = await loadProject(specDir);
  const entry = project.recordings.get(id);
  if (!entry) {
    io.err(
      `No recording "${id}". Known: ${[...project.recordings.keys()].join(', ') || '(none)'}.`,
    );
    return 2;
  }
  const { day, script, problems } = replayFiles(entry.recording);
  if (problems.length) {
    io.err(`Can't replay ${id} yet:`);
    for (const p of problems) io.err(`  - ${p}`);
    return 2;
  }
  const dayFile = join(specDir, 'days', `${id}.yaml`);
  const scriptFile = join(specDir, 'scripts', `${id}.yaml`);
  for (const f of [dayFile, scriptFile])
    if (existsSync(f) && !o.force) {
      io.err(`${relative(io.cwd, f)} exists. Pass --force to replace it.`);
      return 2;
    }
  await mkdir(join(specDir, 'days'), { recursive: true });
  await mkdir(join(specDir, 'scripts'), { recursive: true });
  const header = (kind: string) =>
    `# ${kind} replayed from recording ${id} (${PRODUCT.bin} recording replay). status: draft until a human approves it.\n`;
  await writeFile(dayFile, header('Day') + stringify(day, { lineWidth: 0 }));
  await writeFile(scriptFile, header('Script') + stringify(script, { lineWidth: 0 }));
  io.out(`Wrote ${relative(io.cwd, dayFile)} and ${relative(io.cwd, scriptFile)} (drafts).`);
  const reloaded = await loadProject(specDir);
  if (reloaded.issues.length) {
    for (const i of reloaded.issues) io.err(formatIssue(i));
    return 2;
  }
  if (!o.verify) return 0;
  io.out(`Verifying: ${o.verify} runs of ${id}.`);
  try {
    const v = await verifyRuns(
      {
        projectDir: specDir,
        scripts: [id],
        mode: 'draft',
        outDir: join(io.cwd, PRODUCT.stateDir, 'runs'),
        verificationCacheFile: join(io.cwd, PRODUCT.stateDir, 'verification.json'),
        baselines: { dir: join(io.cwd, PRODUCT.stateDir, 'baselines'), write: 'always' },
      },
      o.verify,
      (k, r) => io.out(`  run ${k}/${o.verify}: ${r.status}`),
    );
    summarize(v.baseline, v.runs[0]?.runDir ?? '', io);
    if (!v.stable) {
      io.err(`✗ Not repeatable: ${v.differences.length} step result(s) differed.`);
      return 1;
    }
    io.out(`✓ Repeatable: ${o.verify}/${o.verify} identical.`);
    if (v.baseline.status === 'passed')
      io.out(`Approve when you're happy: ${PRODUCT.bin} approve day:${id} script:${id}`);
    return v.baseline.status === 'passed' ? 0 : 1;
  } catch (e) {
    if (e instanceof RunSetupError) {
      io.err(e.message);
      return 2;
    }
    throw e;
  }
}
