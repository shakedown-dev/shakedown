// Job 1 of the Action (D58): runs in the pull request's own code with a read-only token and
// no secrets on fork PRs. Runs the affected Days in ci mode, then writes a bundle for the
// publishing job: the rendered comment (clips as placeholders), the clips, and a few facts.
// It never posts anything itself.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadProject, removeOwned } from '@shakedown-dev/core';
import { onlyUiChanged, prComment, readRun, readTriage } from '@shakedown-dev/report';
import { PRODUCT } from '@shakedown-dev/spec';

const env = process.env;
const cwd = resolve(env.SD_WORKDIR ?? process.cwd());
const cli = env.SD_CLI;
if (!cli) throw new Error('SD_CLI: path to the CLI is missing');
const specDir = env.SD_SPEC_DIR || PRODUCT.specDir;
const out = resolve(env.SD_BUNDLE ?? join(cwd, `${PRODUCT.stateDir}/pr-bundle`));
const baseRef = env.SD_BASE_REF || env.GITHUB_BASE_REF || 'main';
const base = env.SD_BASE || `origin/${baseRef}`;
const failOnUiChange = env.SD_FAIL_ON_UI_CHANGE === 'true';
const hasKey = Boolean(env.ANTHROPIC_API_KEY);
const notes = [];

const sh = (args, opts = {}) => {
  console.log(`$ ${PRODUCT.bin} ${args.join(' ')}`);
  return (
    spawnSync(process.execPath, [cli, ...args], { cwd, stdio: 'inherit', ...opts }).status ?? 1
  );
};

// Healing baselines (D48): restored from the base branch's cache by the workflow; rebuilt
// from the base commit when the cache had none.
const manifest = join(cwd, PRODUCT.stateDir, 'baselines', 'manifest.json');
if (!(await stat(manifest).catch(() => undefined)) && env.SD_REBUILD_BASELINES !== 'false') {
  const args = ['baselines', 'rebuild', '--from', base, '--dir', specDir];
  if (env.SD_PREPARE) args.push('--prepare', env.SD_PREPARE);
  const code = sh(args);
  notes.push(
    code === 0
      ? `No cached baselines: rebuilt them from ${base}.`
      : `No baselines (rebuild from ${base} failed): a missing element is reported as a Finding, not as a UI change.`,
  );
}

const runsDir = join(cwd, PRODUCT.stateDir, 'runs');
const before = new Set(await readdir(runsDir).catch(() => []));
const runArgs = [
  'run',
  specDir,
  '--affected',
  '--base',
  base,
  '--mode',
  'ci',
  '--clips',
  '--start-app',
];
if (env.SD_ALLOW_UNAPPROVED === 'true') runArgs.push('--allow-unapproved');
const runCode = sh(runArgs);
const fresh = (await readdir(runsDir).catch(() => [])).filter((d) => !before.has(d)).sort();
const runDir = fresh.length ? join(runsDir, fresh.at(-1)) : undefined;

// The bundle folder must be inside the workspace; never follows links (D62).
await removeOwned(out, cwd);
await mkdir(join(out, 'clips'), { recursive: true });
const sha = env.SD_SHA || env.GITHUB_SHA || '';
const runUrl =
  env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID
    ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
    : undefined;

if (!runDir) {
  const body = [
    `<!-- ${PRODUCT.slug}:pr-comment -->`,
    runCode === 0
      ? `### ✅ ${PRODUCT.name}: nothing to run`
      : `### ❌ ${PRODUCT.name}: could not run`,
    runCode === 0
      ? 'No Day or Script uses what this pull request changed.'
      : `The run stopped before any Shift started (exit ${runCode}). See the workflow log.`,
    '',
  ].join('\n');
  await writeFile(join(out, 'comment.md'), body);
  await writeFile(
    join(out, 'meta.json'),
    JSON.stringify({ sha, status: runCode === 0 ? 'passed' : 'error', clips: [] }),
  );
  process.exit(runCode === 0 ? 0 : 1);
}

let run = await readRun(runDir);
// The healing brief (no model): pasted into any coding agent, it heals the Script.
let briefs = '';
if (run.findings.some((f) => f.kind === 'drift')) {
  const r = spawnSync(process.execPath, [cli, 'heal', '--brief', '--dir', specDir], {
    cwd,
    encoding: 'utf8',
  });
  briefs = (r.stdout ?? '').trim();
}
let suggested = [];
let patch = '';
if (hasKey) {
  // Built-in mode with the user's API key secret (never on fork PRs: GitHub withholds secrets).
  if (run.findings.some((f) => f.kind === 'drift')) {
    sh(['heal']);
    patch = execFileSync('git', ['diff', '--', join(specDir, 'scripts')], {
      cwd,
      encoding: 'utf8',
    });
    suggested = [...patch.matchAll(/^\+\+\+ b\/.*\/([^/]+)\.ya?ml$/gm)].map((m) => m[1]);
  }
  if (run.findings.length || run.needsLook.length) sh(['triage']);
  run = await readRun(runDir);
}

const clips = {};
const files = [];
for (const s of run.shifts) {
  if (!s.clip) continue;
  const name = `${s.id.replace(/[^A-Za-z0-9._-]+/g, '-')}.gif`;
  await copyFile(join(runDir, s.clip), join(out, 'clips', name));
  clips[s.clip] = { url: `__CLIP__(clips/${name})`, mode: 'raw' };
  files.push(`clips/${name}`);
}
let body = prComment({
  run,
  project: await loadProject(join(cwd, specDir)),
  ...((await readTriage(runDir)) ? { triage: await readTriage(runDir) } : {}),
  clips,
  sha,
  ...(runUrl ? { runUrl, artifactUrl: `${runUrl}#artifacts` } : {}),
  specDir,
  notes,
  suggested,
});
if (patch) {
  body = body.replace(
    /(<sub>[^\n]*<\/sub>\n)$/,
    `<details><summary><b>Healed Scripts</b> (built-in mode; drafts until a human approves them)</summary>\n\n\`\`\`diff\n${patch.slice(0, 20_000)}\n\`\`\`\n\nApply locally with \`git apply\`, review, then \`${PRODUCT.bin} approve\`.\n\n</details>\n\n$1`,
  );
  await writeFile(join(out, 'healing.patch'), patch);
}
if (briefs)
  body = body.replace(
    /(<sub>[^\n]*<\/sub>\n)$/,
    `<details><summary><b>Healing brief</b> (paste into your coding agent, or let it call heal_script)</summary>\n\n\`\`\`text\n${briefs.slice(0, 15_000).replaceAll('```', "'''")}\n\`\`\`\n\n</details>\n\n$1`,
  );
await writeFile(join(out, 'comment.md'), body);
const uiOnly = onlyUiChanged(run);
await writeFile(
  join(out, 'meta.json'),
  JSON.stringify({ sha, status: run.status, uiOnly, runId: run.runId, clips: files }, null, 2),
);
console.log(`\nComment bundle: ${out}`);
process.exit(run.status === 'passed' || (uiOnly && !failOnUiChange) ? 0 : 1);
