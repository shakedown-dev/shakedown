// Benchmark harness v1 (docs/decisions.md D46). Fixed tasks (tasks.yaml) on the demo apps, a
// pluggable list of tools (tools/*.yaml), and for each run: tokens used by the host agent, cost,
// time and success.
//
//   node bench/run.mjs --replay                       Shakedown's side from recorded sessions
//                                                     (no model, no key): time, tool output size
//   node bench/run.mjs --model claude-sonnet-5-5 \    Real runs through your own `claude` CLI
//        [--tools shakedown,playwright-mcp,agent-browser] [--tasks id,...] [--repeat 3]
//   node bench/run.mjs --dry-run ...                  Print what would run
//
// Real runs use the Claude Code CLI you are logged in to, on your machine, as you. This harness
// never reads or handles credentials. Results go to bench/results/<timestamp>/.
import { execFileSync, spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { removeOwned } from '../packages/core/dist/index.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(join(ROOT, 'packages/mcp/package.json'));
const { parse } = require('yaml');
const { currentNames } = await import(new URL('../scripts/product-names.mjs', import.meta.url));
const names = currentNames(ROOT);
const SPEC = names.slug; // spec folder and config file follow the slug (PRODUCT)
const STATE = `.${names.slug}`;

const { values } = parseArgs({
  options: {
    replay: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    model: { type: 'string', default: 'claude-sonnet-5-5' },
    tools: { type: 'string' },
    tasks: { type: 'string' },
    repeat: { type: 'string', default: '1' },
    'max-turns': { type: 'string', default: '40' },
  },
});

const tasks = parse(await readFile(join(ROOT, 'bench/tasks.yaml'), 'utf8')).tasks.filter(
  (t) => !values.tasks || values.tasks.split(',').includes(t.id),
);
const tools = [];
for (const f of (await readdir(join(ROOT, 'bench/tools'))).sort()) {
  const tool = parse(await readFile(join(ROOT, 'bench/tools', f), 'utf8'));
  if (!values.tools || values.tools.split(',').includes(tool.id)) tools.push(tool);
}
const replayTools = values.replay ? tools.filter((t) => t.id === names.slug) : tools;

const git = (cwd, ...a) =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=bench',
      '-c',
      'user.email=bench@localhost',
      '-c',
      'core.autocrlf=false',
      ...a,
    ],
    { cwd },
  );
const estTokens = (s) => Math.ceil(s.length / 4);
const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);

/** A fresh git copy of the demo app (with or without its spec folder), pointed at the server. */
async function appRepo(task, tool) {
  const repo = await mkdtemp(join(tmpdir(), `bench-${task.id}-`));
  await cp(join(ROOT, 'examples', task.app), repo, {
    recursive: true,
    filter: (src) =>
      !/node_modules|[\\/]dist$|[\\/]eval$|\.turbo/.test(src) &&
      basename(src) !== STATE &&
      (tool.needsSpecFiles || basename(src) !== SPEC),
  });
  git(repo, 'init', '-q');
  await writeFile(join(repo, '.git', 'info', 'exclude'), 'node_modules/\n.bench-mcp.json\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'bench base');
  if (task.patch) {
    const f = join(repo, task.patch.file);
    await writeFile(f, (await readFile(f, 'utf8')).replace(task.patch.from, task.patch.to));
  }
  return repo;
}

async function startApp(app) {
  const { startServer } = await import(
    new URL(`../examples/${app}/dist/index.js`, import.meta.url)
  );
  return startServer({ port: 0, allowReset: true });
}

/**
 * Starts the app for a task: the prebuilt demo, or, when the task changes the code, the patched
 * copy from source (tsx, with node_modules linked to the demo's own).
 */
async function startFor(task, repo) {
  if (!task.patch) return startApp(task.app);
  const { symlink } = await import('node:fs/promises');
  const demo = join(ROOT, 'examples', task.app);
  await symlink(join(demo, 'node_modules'), join(repo, 'node_modules'), 'junction').catch(() => {});
  const env = { ...process.env, [`${task.app.toUpperCase().replace(/-/g, '_')}_PORT`]: '0' };
  const child = spawn(
    process.execPath,
    [join(demo, 'node_modules/tsx/dist/cli.mjs'), 'src/server.ts'],
    { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const url = await new Promise((resolve, reject) => {
    let out = '';
    const on = (d) => {
      out += d;
      const m = /listening on (http:\/\/\S+)/.exec(out);
      if (m) resolve(m[1]);
    };
    child.stdout.on('data', on);
    child.stderr.on('data', on);
    child.on('exit', (c) => reject(new Error(`app exited (${c}): ${out}`)));
  });
  return {
    url,
    close: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.kill();
      }),
  };
}

/** Points the project file at the running app (after the base commit: not part of the diff). */
async function pointAt(repo, tool, url) {
  if (!tool.needsSpecFiles) return;
  const cfg = join(repo, SPEC, `${SPEC}.yaml`);
  await writeFile(
    cfg,
    (await readFile(cfg, 'utf8'))
      .replace(/^baseUrl: .*$/m, `baseUrl: ${url}`)
      .replace(/^app:\n( {2}.*\n)+/m, ''),
  );
}

/** Shakedown's side from a recorded session: no model; tool output size and time. */
async function replay(task, tool) {
  const rec = parse(await readFile(join(ROOT, 'bench/recorded', `${task.id}.yaml`), 'utf8'));
  const repo = await appRepo(task, tool);
  const server = await startFor(task, repo);
  await pointAt(repo, tool, server.url);
  const { Client } = await import(
    new URL(
      `file:///${require.resolve('@modelcontextprotocol/sdk/client/index.js').replaceAll('\\', '/')}`,
    )
  );
  const { InMemoryTransport } = await import(
    new URL(
      `file:///${require.resolve('@modelcontextprotocol/sdk/inMemory.js').replaceAll('\\', '/')}`,
    )
  );
  const { createMcpServer } = await import(
    new URL('../packages/mcp/dist/index.js', import.meta.url)
  );
  const mcp = createMcpServer({ repoRoot: repo });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'bench-replay', version: '0' });
  await Promise.all([mcp.server.connect(a), client.connect(b)]);
  const t0 = performance.now();
  let chars = 0;
  for (const call of rec.calls) {
    const args = JSON.parse(fill(JSON.stringify(call.args ?? {}), { BASE_URL: server.url }));
    const r = await client.callTool({ name: call.tool, arguments: args });
    chars += (r.content ?? []).reduce((n, c) => n + (c.text?.length ?? 0), 0);
  }
  const secs = (performance.now() - t0) / 1000;
  await client.close();
  await mcp.close();
  await server.close();
  // Never follows links, never leaves the temp folder (D62); Windows may hold files briefly.
  for (let i = 0; i < 10; i++) {
    if (
      await removeOwned(repo, tmpdir()).then(
        () => true,
        () => false,
      )
    )
      break;
    await new Promise((r) => setTimeout(r, 300));
  }
  const success = task.success.every((re) => new RegExp(re, 'i').test(rec.answer));
  return {
    mode: 'replay',
    toolCalls: rec.calls.length,
    toolOutputTokensEst: estTokens('x'.repeat(chars)),
    seconds: Math.round(secs * 10) / 10,
    success,
    hostTokens: null,
    costUsd: null,
  };
}

/** A real run through the local `claude` CLI with a fixed model. */
async function real(task, tool) {
  const repo = await appRepo(task, tool);
  const server = await startFor(task, repo);
  await pointAt(repo, tool, server.url);
  const mcpFile = join(repo, '.bench-mcp.json');
  const servers = JSON.parse(
    fill(JSON.stringify(tool.mcpServers ?? {}), { REPO_ROOT: ROOT.replaceAll('\\', '/') }),
  );
  await writeFile(mcpFile, JSON.stringify({ mcpServers: servers }, null, 2));
  const prompt = fill(task.prompt, { BASE_URL: server.url });
  const args = [
    '-p',
    prompt,
    '--output-format',
    'json',
    '--model',
    values.model,
    '--mcp-config',
    mcpFile,
    '--strict-mcp-config',
    '--allowedTools',
    ...tool.allowedTools,
    '--append-system-prompt',
    tool.append ?? '',
    '--max-turns',
    values['max-turns'],
  ];
  if (values['dry-run']) {
    console.log(`[dry-run] (cd ${repo}) claude ${args.map((a) => JSON.stringify(a)).join(' ')}`);
    await server.close();
    return { mode: 'dry-run' };
  }
  const t0 = performance.now();
  const out = await new Promise((resolve) => {
    const child = spawn('claude', args, { cwd: repo, shell: process.platform === 'win32' });
    let s = '';
    child.stdout.on('data', (d) => (s += d));
    child.stderr.on('data', () => {});
    child.on('close', () => resolve(s));
  });
  const secs = (performance.now() - t0) / 1000;
  await server.close();
  let j;
  try {
    j = JSON.parse(out.trim().split('\n').at(-1));
  } catch {
    return { mode: 'real', error: 'no JSON result from claude', seconds: Math.round(secs) };
  }
  const u = j.usage ?? {};
  const hostTokens =
    (u.input_tokens ?? 0) +
    (u.output_tokens ?? 0) +
    (u.cache_creation_input_tokens ?? 0) +
    (u.cache_read_input_tokens ?? 0);
  return {
    mode: 'real',
    model: values.model,
    seconds: Math.round(secs * 10) / 10,
    turns: j.num_turns,
    hostTokens,
    usage: u,
    costUsd: j.total_cost_usd ?? null,
    success: !j.is_error && task.success.every((re) => new RegExp(re, 'i').test(j.result ?? '')),
    answer: (j.result ?? '').slice(0, 400),
  };
}

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
const outDir = join(ROOT, 'bench/results', `${stamp}${values.replay ? '-replay' : ''}`);
if (!values['dry-run']) await mkdir(outDir, { recursive: true });
const rows = [];
for (const task of tasks)
  for (const tool of replayTools)
    for (let n = 1; n <= Number(values.repeat); n++) {
      const r = values.replay ? await replay(task, tool) : await real(task, tool);
      const row = { task: task.id, tool: tool.id, run: n, ...r };
      rows.push(row);
      console.log(JSON.stringify(row));
    }
if (!values['dry-run']) {
  await writeFile(
    join(outDir, 'results.jsonl'),
    `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`,
  );
  const md = [
    '| task | tool | mode | success | host tokens | cost (USD) | tool output tokens (est.) | seconds |',
    '|---|---|---|---|---|---|---|---|',
  ];
  for (const r of rows)
    md.push(
      `| ${r.task} | ${r.tool} | ${r.mode} | ${r.success ?? '-'} | ${r.hostTokens ?? '-'} | ${r.costUsd ?? '-'} | ${r.toolOutputTokensEst ?? '-'} | ${r.seconds ?? '-'} |`,
    );
  await writeFile(join(outDir, 'summary.md'), `${md.join('\n')}\n`);
  console.log(`\n${md.join('\n')}\n\nWrote ${outDir}`);
}
